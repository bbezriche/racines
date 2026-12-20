"""Import GEDCOM sûr : tout ou rien, pas de doublon au réimport, photos copiées.

Revue v0.1 : I2 (ADR 0007) et I10.
"""

import io
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from gramps.cli.clidbman import CLIDbManager
from gramps.gen.config import config as gramps_config
from gramps.gen.dbstate import DbState

from gramps_webapi.app import create_app
from gramps_webapi.auth import add_user, user_db
from gramps_webapi.auth.const import ROLE_OWNER
from gramps_webapi.const import ENV_CONFIG_FILE, TEST_EMPTY_GRAMPS_AUTH_CONFIG
from gramps_webapi.racines.gedcom import atomic, media

from .test_endpoints import TEST_USERS
from .test_endpoints.util import fetch_header

CORPUS = Path(__file__).resolve().parents[2] / "tools" / "gedcom-bench" / "corpus"
ELIE = CORPUS / "elie-6.2-ansi-cp1252.ged"
URL = "/api/racines/gedcom"

PHOTO_BYTES = b"\x89PNG\r\n\x1a\n" + b"photo-de-test" * 10


def gedcom_with_media(photo_abs: str) -> bytes:
    """Petit GEDCOM avec trois médias : relatif au .ged, absolu, introuvable."""
    lines = [
        "0 HEAD",
        "1 SOUR Heredis",
        "1 GEDC",
        "2 VERS 5.5.1",
        "1 CHAR UTF-8",
        "0 @I1@ INDI",
        "1 NAME Jean /Lefèvre/",
        "1 OBJE @O1@",
        "1 OBJE @O2@",
        "1 OBJE @O3@",
        "0 @O1@ OBJE",
        "1 FILE C:\\Users\\Mamie\\Documents\\Généalogie\\Photos\\portrait.png",
        "2 FORM png",
        "2 TITL Portrait de Jean",
        "0 @O2@ OBJE",
        f"1 FILE {photo_abs}",
        "2 FORM png",
        "2 TITL Mariage",
        "0 @O3@ OBJE",
        "1 FILE C:\\Users\\Mamie\\Documents\\Perdu\\absente.jpg",
        "2 FORM jpg",
        "2 TITL Photo perdue",
        "0 TRLR",
        "",
    ]
    return "\n".join(lines).encode("utf-8")


class _Base(unittest.TestCase):
    local_mode = False

    def setUp(self):
        self.name = f"racines_import_sur_{id(self)}"
        self.dbman = CLIDbManager(DbState())
        self.dbman.create_new_db_cli(self.name, dbid="sqlite")
        self.tmp = Path(tempfile.mkdtemp())
        self.media_dir = self.tmp / "medias"
        self.media_dir.mkdir()
        self.search_dir = self.tmp / "Documents"
        self.search_dir.mkdir()
        self._date_format = gramps_config.get("preferences.date-format")
        with patch.dict("os.environ", {ENV_CONFIG_FILE: TEST_EMPTY_GRAMPS_AUTH_CONFIG}):
            self.app = create_app(
                config_from_env=False,
                config={
                    "TREE": self.name,
                    "RACINES_DATA_DIR": str(self.tmp / "donnees"),
                    "RATELIMIT_ENABLED": False,
                    "MEDIA_BASE_DIR": str(self.media_dir),
                    "RACINES_LOCAL_MODE": self.local_mode,
                    "RACINES_MEDIA_SEARCH_DIRS": [str(self.search_dir)],
                },
            )
        self.app.config["TESTING"] = True
        self.client = self.app.test_client()
        with self.app.app_context():
            user_db.create_all()
            user = TEST_USERS[ROLE_OWNER]
            add_user(name=user["name"], password=user["password"], role=ROLE_OWNER)

    def tearDown(self):
        gramps_config.set("preferences.date-format", self._date_format)
        self.dbman.remove_database(self.name)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def post(self, data: bytes, name="arbre.ged", **form):
        headers = fetch_header(self.client, role=ROLE_OWNER)
        payload = {"file": (io.BytesIO(data), name), **form}
        return self.client.post(
            f"{URL}/import",
            data=payload,
            headers=headers,
            content_type="multipart/form-data",
        )

    def people_count(self) -> int:
        headers = fetch_header(self.client, role=ROLE_OWNER)
        rv = self.client.get("/api/people/", headers=headers)
        return len(rv.json)

    def reports(self) -> list:
        headers = fetch_header(self.client, role=ROLE_OWNER)
        return self.client.get(f"{URL}/reports", headers=headers).json


class TestAtomicImport(_Base):
    """I2 : un import qui échoue au milieu ne laisse rien."""

    def test_failure_after_gramps_import_leaves_tree_untouched(self):
        # panne après la transaction du lecteur Gramps (c'était le cas
        # dangereux : personnes validées, balises inconnues perdues)
        with patch(
            "gramps_webapi.racines.gedcom.importer.store_raw_entries",
            side_effect=MemoryError("mémoire saturée"),
        ):
            rv = self.post(ELIE.read_bytes())
        self.assertEqual(rv.status_code, 500)
        self.assertEqual(rv.json["error"]["type"], "import_failed")
        self.assertIn("n'a pas été modifié", rv.json["error"]["message"])
        self.assertEqual(self.people_count(), 0)
        self.assertEqual(self.reports(), [])
        # nouvel essai : l'arbre n'est importé qu'une fois
        rv = self.post(ELIE.read_bytes())
        self.assertEqual(rv.status_code, 201, rv.json)
        self.assertEqual(self.people_count(), 9)

    def test_failure_in_control_export_leaves_tree_untouched(self):
        with patch(
            "gramps_webapi.racines.gedcom.importer.export_gedcom_text",
            side_effect=RuntimeError("fichier exotique"),
        ):
            rv = self.post(ELIE.read_bytes())
        self.assertEqual(rv.status_code, 500)
        self.assertEqual(self.people_count(), 0)

    def test_atomic_refuses_db_without_connection(self):
        with self.assertRaises(atomic.AtomicImportUnavailable):
            with atomic.atomic(object()):
                pass


class TestReimport(_Base):
    """I2 : un second import du même fichier ne duplique jamais l'arbre."""

    def test_same_file_twice_is_refused_with_choices(self):
        data = ELIE.read_bytes()
        rv = self.post(data, name="Famille.ged")
        self.assertEqual(rv.status_code, 201)
        first_report = rv.json["report_id"]
        rv = self.post(data, name="Famille-copie.ged")
        self.assertEqual(rv.status_code, 409)
        error = rv.json["error"]
        self.assertEqual(error["type"], "already_imported")
        self.assertIn("Remplacer", error["message"])
        self.assertIn("Annuler", error["message"])
        self.assertIn("Famille.ged", error["message"])
        self.assertEqual(error["previous_import"]["report_id"], first_report)
        self.assertEqual(error["choices"], ["replace", "cancel"])
        self.assertEqual(self.people_count(), 9)

    def test_cancel(self):
        data = ELIE.read_bytes()
        self.post(data)
        rv = self.post(data, if_already_imported="cancel")
        self.assertEqual(rv.status_code, 200)
        self.assertEqual(rv.json, {"cancelled": True})
        self.assertEqual(self.people_count(), 9)
        self.assertEqual(len(self.reports()), 1)

    def test_replace_empties_the_tree_first(self):
        data = ELIE.read_bytes()
        first = self.post(data).json["report_id"]
        rv = self.post(data, if_already_imported="replace")
        self.assertEqual(rv.status_code, 201, rv.json)
        self.assertEqual(self.people_count(), 9)
        headers = fetch_header(self.client, role=ROLE_OWNER)
        report = self.client.get(
            f"{URL}/reports/{rv.json['report_id']}", headers=headers
        ).json
        self.assertEqual(report["replaced_previous_import"], first)
        self.assertEqual(len(report["file_sha256"]), 64)

    def test_unknown_choice(self):
        rv = self.post(ELIE.read_bytes(), if_already_imported="fusionner")
        self.assertEqual(rv.status_code, 422)

    def test_reimport_into_empty_tree_is_allowed(self):
        # l'arbre a été vidé (restauration, suppression) : rien à doubler
        data = ELIE.read_bytes()
        self.post(data)
        headers = fetch_header(self.client, role=ROLE_OWNER)
        rv = self.client.post("/api/objects/delete/", headers=headers)
        self.assertLess(rv.status_code, 300, rv.json)
        self.assertEqual(self.people_count(), 0)
        self.assertEqual(self.post(data).status_code, 201)

    def test_unreadable_report_is_ignored(self):
        data = ELIE.read_bytes()
        self.post(data)
        reports = next((self.tmp / "donnees").rglob("rapports"))
        (reports / ("f" * 32 + ".json")).write_text("{tronqué", encoding="utf-8")
        self.assertEqual(self.post(data).status_code, 409)
        self.assertEqual(len(self.reports()), 1)


class TestMediaOutsideLocalMode(_Base):
    """Hors mode local, l'import ne lit aucun fichier du serveur."""

    def test_media_not_checked(self):
        photo = self.tmp / "ailleurs.png"
        photo.write_bytes(PHOTO_BYTES)
        rv = self.post(gedcom_with_media(str(photo)))
        self.assertEqual(rv.status_code, 201, rv.json)
        self.assertFalse(rv.json["media"]["checked"])
        self.assertEqual(rv.json["media"]["copied"], 0)
        self.assertEqual(list(self.media_dir.iterdir()), [])


class TestMediaLocalMode(_Base):
    """I10 : les photos trouvées sont copiées, les absentes listées."""

    local_mode = True

    def setUp(self):
        super().setUp()
        self.ged_dir = self.search_dir / "Généalogie"
        (self.ged_dir / "Photos").mkdir(parents=True)
        (self.ged_dir / "Photos" / "portrait.png").write_bytes(PHOTO_BYTES)
        self.other = self.tmp / "Images" / "mariage.png"
        self.other.parent.mkdir()
        self.other.write_bytes(PHOTO_BYTES + b"2")
        self.data = gedcom_with_media(str(self.other))
        # le fichier .ged choisi par l'utilisatrice est à côté de ses photos
        (self.ged_dir / "famille.ged").write_bytes(self.data)

    def test_photos_copied_and_missing_listed(self):
        rv = self.post(self.data, name="famille.ged")
        self.assertEqual(rv.status_code, 201, rv.json)
        self.assertEqual(
            rv.json["media"],
            {"checked": True, "copied": 2, "in_place": 0, "missing": 1, "refused": 0},
        )
        folder = self.media_dir / "Photos importées" / "famille"
        self.assertEqual(
            sorted(p.name for p in folder.iterdir()), ["mariage.png", "portrait.png"]
        )
        # originaux intacts
        self.assertEqual(
            (self.ged_dir / "Photos" / "portrait.png").read_bytes(), PHOTO_BYTES
        )
        headers = fetch_header(self.client, role=ROLE_OWNER)
        report = self.client.get(
            f"{URL}/reports/{rv.json['report_id']}", headers=headers
        ).json
        self.assertEqual(report["media"]["missing"][0]["title"], "Photo perdue")
        texts = " ".join(w["message_fr"] for w in report["warnings"])
        self.assertIn("n'ont pas été trouvés sur cet ordinateur", texts)
        self.assertIn("ont été copiés dans Racines", texts)
        # les médias pointent vers les copies : l'API les trouve
        rv = self.client.get(
            "/api/media/?keys=path,desc,attribute_list", headers=headers
        )
        by_title = {m["desc"]: m for m in rv.json}
        self.assertEqual(
            by_title["Portrait de Jean"]["path"],
            "Photos importées/famille/portrait.png",
        )
        original = [
            a["value"]
            for a in by_title["Portrait de Jean"]["attribute_list"]
            if a["type"] == media.MEDIA_ORIGINAL_PATH
        ]
        self.assertTrue(original and original[0].endswith("portrait.png"))
        # média introuvable : laissé tel quel (Gramps récrit « C:\\ » hors Windows)
        self.assertTrue(by_title["Photo perdue"]["path"].endswith("absente.jpg"))

    def test_explicit_source_dir(self):
        # le .ged n'est pas dans les dossiers habituels : dossier donné à la main
        (self.ged_dir / "famille.ged").unlink()
        rv = self.post(self.data, name="famille.ged", source_dir=str(self.ged_dir))
        self.assertEqual(rv.json["media"]["copied"], 2)

    def test_without_ged_folder_only_absolute_paths_are_found(self):
        (self.ged_dir / "famille.ged").unlink()
        rv = self.post(self.data, name="famille.ged")
        self.assertEqual(rv.json["media"]["copied"], 1)
        self.assertEqual(rv.json["media"]["missing"], 2)

    def test_copies_removed_when_import_fails(self):
        with patch(
            "gramps_webapi.racines.gedcom.media.create_checksum",
            side_effect=[b"x", OSError("disque plein")],
        ):
            rv = self.post(self.data, name="famille.ged")
        self.assertEqual(rv.status_code, 500)
        self.assertEqual(self.people_count(), 0)
        copies = list((self.media_dir / "Photos importées").rglob("*.png"))
        self.assertEqual(copies, [])

    def test_file_types_outside_media_are_refused(self):
        secret = self.tmp / "motsdepasse.kdbx"
        secret.write_bytes(b"secret")
        data = gedcom_with_media(str(secret))
        (self.ged_dir / "famille.ged").write_bytes(data)
        rv = self.post(data, name="famille.ged")
        self.assertEqual(rv.json["media"]["refused"], 1)
        self.assertFalse(any(self.media_dir.rglob("*.kdbx")))

    def test_same_photo_is_not_copied_twice(self):
        self.post(self.data, name="famille.ged")
        headers = fetch_header(self.client, role=ROLE_OWNER)
        self.client.post("/api/objects/delete/", headers=headers)
        self.post(self.data, name="famille.ged")
        folder = self.media_dir / "Photos importées" / "famille"
        self.assertEqual(len(list(folder.iterdir())), 2)


class TestMediaHelpers(unittest.TestCase):
    def test_path_parts(self):
        self.assertEqual(
            media.path_parts("C:\\Users\\Mamie\\..\\Photos\\x.jpg"),
            ["Users", "Mamie", "Photos", "x.jpg"],
        )
        self.assertEqual(media.path_parts("./Photos/x.jpg"), ["Photos", "x.jpg"])
        self.assertTrue(media.is_absolute("D:/Photos/x.jpg"))
        self.assertTrue(media.is_absolute("\\\\serveur\\partage\\x.jpg"))
        self.assertFalse(media.is_absolute("Photos\\x.jpg"))

    def test_find_source_dirs_skips_hidden_and_checks_size(self):
        root = Path(tempfile.mkdtemp())
        try:
            (root / "a" / "b").mkdir(parents=True)
            (root / ".cache").mkdir()
            (root / "a" / "b" / "f.ged").write_bytes(b"12345")
            (root / "a" / "f.ged").write_bytes(b"123")
            (root / ".cache" / "f.ged").write_bytes(b"12345")
            found = media.find_source_dirs("f.ged", 5, [root, root / "absent"])
            self.assertEqual(found, [root / "a" / "b"])
        finally:
            shutil.rmtree(root)


if __name__ == "__main__":  # pragma: no cover
    os.sys.exit(unittest.main())
