"""Tests de la sauvegarde automatique : /api/racines/backup/…"""

import json
import os
import tempfile
import zipfile
from datetime import datetime, timedelta
from unittest.mock import patch

import pytest

from gramps_webapi.auth.const import ROLE_CONTRIBUTOR, ROLE_EDITOR, ROLE_MEMBER, ROLE_OWNER
from gramps_webapi.racines.backup import drives, service

from . import EXAMPLE_PEOPLE, RacinesApp, person_json

URL = "/api/racines/backup"


@pytest.fixture(scope="module")
def racines():
    app = RacinesApp("Racines sauvegarde")
    yield app
    app.close()


@pytest.fixture
def external():
    directory = tempfile.TemporaryDirectory()
    yield os.path.join(directory.name, "Racines-sauvegardes")
    directory.cleanup()


def _put(racines, settings, role=ROLE_OWNER):
    return racines.client.put(
        f"{URL}/settings", json=settings, headers=racines.headers(role)
    )


def _run(racines, role=ROLE_OWNER, **body):
    return racines.client.post(f"{URL}/run", json=body, headers=racines.headers(role))


def test_default_settings(racines):
    rv = racines.client.get(f"{URL}/settings", headers=racines.headers())
    assert rv.status_code == 200
    assert rv.json["daily"] is True
    assert rv.json["keep"] == 30
    assert rv.json["include_media"] is True
    assert rv.json["external_dir"] is None
    assert rv.json["local_dir"].startswith(racines.data_dir.name)


def test_permissions(racines):
    for role in (ROLE_MEMBER, ROLE_CONTRIBUTOR):
        headers = racines.headers(role)
        assert racines.client.get(f"{URL}/settings", headers=headers).status_code == 403
        assert racines.client.post(f"{URL}/run", headers=headers).status_code == 403
        assert racines.client.get(f"{URL}/list", headers=headers).status_code == 403
        rv = racines.client.post(f"{URL}/restore", json={}, headers=headers)
        assert rv.status_code == 403
        assert rv.json["error"]["message"].startswith("Vous n'avez pas le droit")
    assert racines.client.get(f"{URL}/settings").status_code == 401
    rv = racines.client.get(f"{URL}/settings", headers=racines.headers(ROLE_EDITOR))
    assert rv.status_code == 200


@pytest.mark.parametrize(
    "settings",
    [
        {"keep": 0},
        {"keep": "30"},
        {"keep": True},
        {"daily": "oui"},
        {"external_dir": "relatif/dossier"},
        {"external_dir": 3},
        {"inconnu": 1},
        ["pas", "un", "objet"],
    ],
)
def test_invalid_settings(racines, settings):
    rv = _put(racines, settings)
    assert rv.status_code == 422
    assert rv.json["error"]["message"]


def test_update_settings(racines):
    rv = _put(racines, {"keep": 7, "external_dir": "E:\\Racines-sauvegardes"})
    assert rv.status_code == 200
    assert rv.json["keep"] == 7
    assert rv.json["external_dir"] == "E:\\Racines-sauvegardes"
    rv = _put(racines, {"external_dir": None, "keep": 30})
    assert rv.json["external_dir"] is None
    assert rv.json["keep"] == 30


def test_run_backup_contents(racines, external):
    _put(racines, {"external_dir": external})
    rv = _run(racines)
    assert rv.status_code == 201, rv.json
    result = rv.json
    assert result["file"].startswith("racines-") and result["file"].endswith(".zip")
    assert result["size"] > 0
    assert result["counts"]["people"] == EXAMPLE_PEOPLE
    assert len(result["destinations"]) == 2
    local, copy = result["destinations"]
    assert os.path.dirname(copy) == external
    assert os.path.getsize(local) == os.path.getsize(copy)
    with zipfile.ZipFile(local) as archive:
        names = archive.namelist()
        manifest = json.loads(archive.read("manifeste.json"))
        assert archive.testzip() is None
        ged = archive.read("arbre-gedcom7.ged").decode("utf-8-sig")
    assert "arbre.gramps" in names
    # format 2 : les médias sont dans le dossier partagé, pas dans le ZIP
    assert not any(name.startswith("medias/") for name in names)
    assert manifest["format"] == "racines-sauvegarde"
    assert manifest["format_version"] == 2
    assert manifest["tree"]["id"] == racines.tree_id
    assert manifest["counts"]["people"] == EXAMPLE_PEOPLE
    assert manifest["media"]["included"] is True
    assert manifest["media"]["count"] > 0
    for entry in manifest["media"]["files"]:
        for folder in (os.path.dirname(local), external):
            blob = service.blob_path(os.path.join(folder, "racines-medias"), entry["sha256"])
            assert os.path.getsize(blob) == entry["size"]
    assert manifest["created_at"] == result["created_at"]
    assert {entry["name"] for entry in manifest["files"]} == set(names) - {"manifeste.json"}
    assert "0 HEAD" in ged and "2 VERS 7" in ged
    _put(racines, {"external_dir": None})


def test_run_without_media_and_external_absent(racines, external):
    _put(racines, {"include_media": False, "external_dir": os.path.join(external, "x", "y")})
    rv = _run(racines)
    assert rv.status_code == 201
    assert len(rv.json["destinations"]) == 1
    assert any("pas branché" in warning for warning in rv.json["warnings"])
    manifest = service.read_manifest(rv.json["destinations"][0])
    assert manifest["media"] == {"included": False}
    _put(racines, {"include_media": True, "external_dir": None})


def test_only_if_due(racines):
    rv = _run(racines)
    assert rv.status_code == 201
    rv = _run(racines, only_if_due=True)
    assert rv.status_code == 200
    assert rv.json["skipped"] is True
    assert rv.json["last_backup"]


def test_reason(racines):
    rv = _run(racines, reason="avant-fusion")
    assert rv.status_code == 201
    name = rv.json["file"]
    assert "-avant-fusion" in name
    rv = racines.client.get(f"{URL}/list", headers=racines.headers())
    entry = next(b for b in rv.json if b["file"] == name)
    assert entry["reason"] == "avant-fusion"


def test_reason_unknown(racines):
    for reason in ("../x", "nimporte-quoi", 3):
        assert _run(racines, reason=reason).status_code == 422


def test_backup_dir_from_config(racines, tmp_path):
    """Régression : RACINES_BACKUP_DIR (posé par le lanceur) était ignoré et
    les sauvegardes allaient dans un sous-dossier caché de l'arbre."""
    target = str(tmp_path / "sauvegardes")
    racines.app.config["RACINES_BACKUP_DIR"] = target
    try:
        rv = racines.client.get(f"{URL}/settings", headers=racines.headers())
        assert rv.json["local_dir"] == target
        rv = _run(racines)
        assert rv.status_code == 201
        assert os.path.isfile(os.path.join(target, rv.json["file"]))
    finally:
        racines.app.config.pop("RACINES_BACKUP_DIR")


def test_list(racines, external):
    _put(racines, {"external_dir": external})
    _run(racines)
    rv = racines.client.get(f"{URL}/list", headers=racines.headers())
    assert rv.status_code == 200
    backups = rv.json
    assert {b["location"] for b in backups} == {"local", "external"}
    files = [b["file"] for b in backups]
    assert files == sorted(files, key=service.sort_key, reverse=True)
    newest = backups[0]
    assert newest["valid"] is True
    assert newest["counts"]["people"] == EXAMPLE_PEOPLE
    _put(racines, {"external_dir": None})


def test_rotation(racines):
    """« keep » ne vaut que pour les sauvegardes quotidiennes : les sauvegardes
    d'avant fusion ou d'avant import ne sont pas emportées (B2)."""
    settings = racines.client.get(f"{URL}/settings", headers=racines.headers()).json
    assert _run(racines, reason="avant-import").status_code == 201
    _put(racines, {"keep": 2})
    for _ in range(3):
        assert _run(racines, only_if_due=False).status_code == 201
    listed = racines.client.get(f"{URL}/list", headers=racines.headers()).json
    daily = [b for b in listed if b["reason"] is None and b["valid"]]
    assert len(daily) == 2
    assert any(b["reason"] == "avant-import" for b in listed)
    assert any(b["reason"] == "avant-fusion" for b in listed)
    _put(racines, {"keep": 30})


def test_restore_end_to_end(racines):
    headers = racines.headers()
    rv = _run(racines)
    backup_file = rv.json["file"]
    original = racines.client.get("/api/people/?keys=handle", headers=headers).json
    original_handles = {p["handle"] for p in original}
    # modification : une personne ajoutée, une supprimée
    rv = racines.client.post(
        "/api/people/", json=person_json("Ajoutée", "Après"), headers=headers
    )
    assert rv.status_code == 201
    removed = sorted(original_handles)[0]
    assert racines.client.delete(f"/api/people/{removed}", headers=headers).status_code == 200
    assert racines.count_people() == EXAMPLE_PEOPLE
    rv = racines.client.post(f"{URL}/restore", json={"file": backup_file}, headers=headers)
    assert rv.status_code == 200, rv.json
    result = rv.json
    assert result["restored"] == backup_file
    assert result["safety_backup"].endswith("-avant-restauration.zip")
    assert result["changes"]["to_add"]["people"] == 1
    assert result["changes"]["to_delete"]["people"] == 1
    restored = racines.client.get("/api/people/?keys=handle", headers=headers).json
    assert {p["handle"] for p in restored} == original_handles
    # la sauvegarde de sécurité contient l'état modifié
    listed = racines.client.get(f"{URL}/list", headers=headers).json
    assert any(b["file"] == result["safety_backup"] for b in listed)


def test_restore_errors(racines):
    headers = racines.headers()
    for body in ({}, {"file": "../../etc/passwd"}, {"file": "racines-20000101-000000.zip"}):
        rv = racines.client.post(f"{URL}/restore", json=body, headers=headers)
        assert rv.status_code == 404
        assert rv.json["error"]["message"] == "Cette sauvegarde n'existe pas."
    rv = racines.client.post(
        f"{URL}/restore", json={"file": "x", "location": "nuage"}, headers=headers
    )
    assert rv.status_code == 422
    # fichier abîmé
    settings = racines.client.get(f"{URL}/settings", headers=headers).json
    broken = os.path.join(settings["local_dir"], "racines-19990101-000000.zip")
    with open(broken, "wb") as f:
        f.write(b"pas un zip")
    rv = racines.client.post(f"{URL}/restore", json={"file": os.path.basename(broken)}, headers=headers)
    assert rv.status_code == 422
    assert "lisible" in rv.json["error"]["message"]
    listed = racines.client.get(f"{URL}/list", headers=headers).json
    assert any(b["file"] == os.path.basename(broken) and not b["valid"] for b in listed)
    os.remove(broken)


def test_run_failure_is_reported(racines):
    with patch.object(service, "_export_xml", side_effect=RuntimeError("boom")):
        rv = _run(racines)
    assert rv.status_code == 500
    assert "n'a pas pu être faite" in rv.json["error"]["message"]


def test_gedcom_failure_keeps_backup(racines):
    def failing(db, path):
        raise ValueError("invalide")

    with racines.app.app_context():
        from gramps_webapi.api.util import close_db, get_db_outside_request

        db = get_db_outside_request(racines.tree_id, True, True, "owner")
        try:
            result = service.run_backup(
                db, racines.tree_id, "x", reason="test", gedcom_exporter=failing
            )
        finally:
            close_db(db)
    assert result["file"].endswith("-test.zip")
    assert any("GEDCOM 7" in w for w in result["warnings"])


def test_external_copy_failure(racines, external):
    _put(racines, {"external_dir": external})
    with patch.object(service, "_copy_verified", side_effect=OSError("plein")):
        rv = _run(racines)
    assert rv.status_code == 201
    assert len(rv.json["destinations"]) == 1
    assert any("a échoué" in w for w in rv.json["warnings"])
    _put(racines, {"external_dir": None})


def test_drives_endpoint(racines):
    with patch.object(drives, "list_drives", return_value=[{"path": "E:\\"}]):
        rv = racines.client.get(f"{URL}/drives", headers=racines.headers())
    assert rv.status_code == 200
    assert rv.json == [{"path": "E:\\"}]


def test_rotation_order_within_one_second(tmp_path):
    """Dans la même seconde, « -10 » est plus récent que « -2 »."""
    names = [
        "racines-20261220-101500.zip",
        "racines-20261220-101500-2.zip",
        "racines-20261220-101500-10.zip",
    ]
    stamp = "2026-12-20T10:15:00+01:00"
    entries = [
        {
            "name": name,
            "manifest": {"tree": {"id": "t"}, "reason": None, "created_at": stamp},
            "created": datetime.fromisoformat(stamp),
        }
        for name in names
    ]
    entries.sort(key=lambda e: (e["created"], service.sort_key(e["name"])), reverse=True)
    now = datetime.fromisoformat(stamp)
    assert service.plan_rotation(entries, "t", keep=2, now=now) == [
        "racines-20261220-101500.zip"
    ]
