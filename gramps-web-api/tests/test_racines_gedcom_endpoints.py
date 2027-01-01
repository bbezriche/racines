"""Tests des routes /api/racines/gedcom/*."""

import io
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from gramps.cli.clidbman import CLIDbManager
from gramps.gen.dbstate import DbState

from gramps_webapi.app import create_app
from gramps_webapi.auth import add_user, user_db
from gramps_webapi.auth.const import ROLE_EDITOR, ROLE_OWNER
from gramps_webapi.const import ENV_CONFIG_FILE, TEST_EMPTY_GRAMPS_AUTH_CONFIG

from .test_endpoints import TEST_USERS
from .test_endpoints.util import fetch_header

CORPUS = Path(__file__).resolve().parents[2] / "tools" / "gedcom-bench" / "corpus"
ELIE = CORPUS / "elie-6.2-ansi-cp1252.ged"
URL = "/api/racines/gedcom"


class TestRacinesGedcomRoutes(unittest.TestCase):
    """Analyse, import, rapports et export fidèle."""

    @classmethod
    def setUpClass(cls):
        cls.name = "racines_gedcom"
        cls.dbman = CLIDbManager(DbState())
        cls.dbpath, _ = cls.dbman.create_new_db_cli(cls.name, dbid="sqlite")
        cls.data_dir = tempfile.mkdtemp()
        with patch.dict("os.environ", {ENV_CONFIG_FILE: TEST_EMPTY_GRAMPS_AUTH_CONFIG}):
            cls.app = create_app(
                config_from_env=False,
                config={
                    "TREE": cls.name,
                    "RACINES_DATA_DIR": cls.data_dir,
                    "RATELIMIT_ENABLED": False,
                },
            )
        cls.app.config["TESTING"] = True
        cls.client = cls.app.test_client()
        with cls.app.app_context():
            user_db.create_all()
            for role in TEST_USERS:
                add_user(
                    name=TEST_USERS[role]["name"],
                    password=TEST_USERS[role]["password"],
                    role=role,
                )

    @classmethod
    def tearDownClass(cls):
        cls.dbman.remove_database(cls.name)
        shutil.rmtree(cls.data_dir, ignore_errors=True)

    def _post(self, path, data: bytes | None, role=ROLE_OWNER, name="arbre.ged"):
        headers = fetch_header(self.client, role=role)
        payload = {}
        if data is not None:
            payload["file"] = (io.BytesIO(data), name)
        return self.client.post(
            f"{URL}/{path}",
            data=payload,
            headers=headers,
            content_type="multipart/form-data",
        )

    def test_requires_token(self):
        rv = self.client.post(f"{URL}/analyze")
        self.assertEqual(rv.status_code, 401)
        rv = self.client.get(f"{URL}/reports")
        self.assertEqual(rv.status_code, 401)

    def test_requires_owner(self):
        rv = self._post("analyze", ELIE.read_bytes(), role=ROLE_EDITOR)
        self.assertEqual(rv.status_code, 403)

    def test_missing_and_bad_file(self):
        self.assertEqual(self._post("analyze", None).status_code, 400)
        self.assertEqual(self._post("analyze", b"").status_code, 400)
        rv = self._post("analyze", b"%PDF-1.4 pas un gedcom")
        self.assertEqual(rv.status_code, 422)
        self.assertIn("GEDCOM", rv.json["error"]["message"])

    def test_analyze_gedcom_7(self):
        data = (
            b"0 HEAD\n1 GEDC\n2 VERS 7.0\n0 @I1@ INDI\n1 NAME Jean /Durand/\n0 TRLR\n"
        )
        rv = self._post("analyze", data)
        self.assertEqual(rv.status_code, 200, rv.json)
        self.assertEqual(rv.json["format"], "gedcom7")
        self.assertEqual(rv.json["people"], 1)

    def test_analyze_elie(self):
        rv = self._post("analyze", ELIE.read_bytes())
        self.assertEqual(rv.status_code, 200)
        body = rv.json
        self.assertEqual(body["source_software"], "ELIE 6.2")
        self.assertEqual(body["gedcom_version"], "5.5.1")
        self.assertEqual(body["charset_detected"], "Windows-1252 (ANSI)")
        self.assertEqual(body["charset_declared"], "ANSI")
        self.assertEqual(body["people"], 9)
        self.assertEqual(body["families"], 4)
        self.assertEqual(body["sources"], 1)
        self.assertEqual(body["media"], 1)
        self.assertEqual(body["date_range"]["min"], 1470)
        tags = {t["tag"]: t for t in body["unknown_tags"]}
        for tag in ("_UGVN", "_SOSA", "_MODI", "_BUBL", "ASSO"):
            self.assertIn(tag, tags)
        self.assertEqual(body["preview"]["lost"], 0)
        # rien n'a été importé
        with self.app.app_context():
            headers = fetch_header(self.client, role=ROLE_OWNER)
        rv = self.client.get("/api/people/", headers=headers)
        self.assertEqual(rv.json, [])

    def test_import_report_and_export(self):
        rv = self._post("import", ELIE.read_bytes(), name="Famille.ged")
        self.assertEqual(rv.status_code, 201, rv.json)
        report_id = rv.json["report_id"]
        self.assertEqual(rv.json["summary"]["lost"], 0)
        # sauvegarde automatique avant import
        backup = rv.json["backup_file"]
        self.assertTrue(os.path.isfile(backup))
        self.assertTrue(backup.startswith(self.data_dir))
        # régression : c'était un .gramps à part, absent de l'écran
        # « Sauvegardes » et impossible à restaurer depuis l'application
        self.assertTrue(backup.endswith("-avant-import.zip"), backup)
        headers = fetch_header(self.client, role=ROLE_OWNER)
        rv = self.client.get("/api/racines/backup/list", headers=headers)
        self.assertIn(os.path.basename(backup), [b["file"] for b in rv.json])

        headers = fetch_header(self.client, role=ROLE_OWNER)
        rv = self.client.get(f"{URL}/reports/{report_id}", headers=headers)
        self.assertEqual(rv.status_code, 200)
        report = rv.json
        self.assertEqual(report["file_name"], "Famille.ged")
        self.assertEqual(report["people_imported"], 9)
        self.assertGreater(report["summary"]["kept_as_note"], 0)
        by_tag = {t["tag"]: t for t in report["by_tag"]}
        self.assertEqual(by_tag["_UGVN"]["kept_as_note"], 1)
        self.assertTrue(all(w["message_fr"] for w in report["warnings"]))
        self.assertEqual(
            sum(
                report["summary"][k]
                for k in ("kept", "converted", "kept_as_note", "lost")
            ),
            report["summary"]["lines_total"],
        )

        rv = self.client.get(f"{URL}/reports", headers=headers)
        self.assertEqual(rv.status_code, 200)
        self.assertIn(report_id, [r["report_id"] for r in rv.json])

        rv = self.client.get(f"{URL}/reports/{'0' * 32}", headers=headers)
        self.assertEqual(rv.status_code, 404)
        rv = self.client.get(f"{URL}/reports/..%2Fsecret", headers=headers)
        self.assertEqual(rv.status_code, 404)

        # accents conservés
        rv = self.client.get("/api/people/?keys=primary_name", headers=headers)
        surnames = {p["primary_name"]["surname_list"][0]["surname"] for p in rv.json}
        self.assertIn("LEFÈVRE", surnames)

        # l'export GEDCOM standard réécrit les balises d'origine
        rv = self.client.get("/api/exporters/ged/file", headers=headers)
        self.assertEqual(rv.status_code, 200)
        text = rv.data.decode("utf-8")
        self.assertIn("2 _UGVN Baptiste", text)
        self.assertIn("1 _SOSA 8", text)
        self.assertIn("4 _MODI 8", text)
        self.assertIn("3 NOTE Witn : Claude /BŒUF/, laboureur, marraine absente", text)
        self.assertNotIn("GEDCOM d'origine", text)
        self.assertNotIn("@@RACINES-GEDCOM", text)
