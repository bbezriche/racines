"""Tests unitaires du service de sauvegarde et des outils communs."""

import hashlib
import json
import os
import zipfile
from datetime import datetime, timedelta
from unittest.mock import patch

import pytest

from gramps_webapi.racines import common
from gramps_webapi.racines.backup import service

from . import RacinesApp


@pytest.fixture(scope="module")
def racines():
    app = RacinesApp("Racines service", import_example=False)
    yield app
    app.close()


@pytest.fixture
def ctx(racines):
    with racines.app.app_context():
        yield racines.tree_id


def _zip(path, members, manifest=None):
    with zipfile.ZipFile(path, "w") as archive:
        for name, content in members.items():
            archive.writestr(name, content)
        if manifest is not None:
            archive.writestr("manifeste.json", json.dumps(manifest))
    return str(path)


def _manifest(members, **changes):
    manifest = {
        "format": "racines-sauvegarde",
        "format_version": 1,
        "files": [
            {"name": n, "size": len(c), "sha256": hashlib.sha256(c).hexdigest()}
            for n, c in members.items()
        ],
    }
    manifest.update(changes)
    return manifest


def test_verify_zip_valid(tmp_path):
    members = {"arbre.gramps": b"data"}
    path = _zip(tmp_path / "ok.zip", members, _manifest(members))
    assert service.verify_zip(path)["format"] == "racines-sauvegarde"


@pytest.mark.parametrize(
    "members,manifest,message",
    [
        ({"arbre.gramps": b"x"}, None, "pas une sauvegarde Racines"),
        ({"arbre.gramps": b"x"}, {"format": "autre"}, "pas une sauvegarde Racines"),
        ({"arbre.gramps": b"x"}, {"format": "racines-sauvegarde", "format_version": 9}, "plus récente"),
        ({"arbre.gramps": b"x"}, {"format": "racines-sauvegarde", "format_version": 1, "files": "x"}, "pas une sauvegarde"),
        ({"autre": b"x"}, "auto", "ne contient pas l'arbre"),
    ],
)
def test_verify_zip_rejects(tmp_path, members, manifest, message):
    if manifest == "auto":
        manifest = _manifest(members)
    path = _zip(tmp_path / "bad.zip", members, manifest)
    with pytest.raises(service.BackupFileError, match=message):
        service.verify_zip(path)


def test_verify_zip_checksum_and_missing(tmp_path):
    members = {"arbre.gramps": b"data"}
    manifest = _manifest(members)
    manifest["files"][0]["sha256"] = "0" * 64
    with pytest.raises(service.BackupFileError, match="abîmée"):
        service.verify_zip(_zip(tmp_path / "a.zip", members, manifest))
    manifest = _manifest({"arbre.gramps": b"data", "absent": b"x"})
    with pytest.raises(service.BackupFileError, match="incomplète"):
        service.verify_zip(_zip(tmp_path / "b.zip", members, manifest))


def test_verify_zip_corrupted_member(tmp_path):
    members = {"arbre.gramps": b"A" * 1000}
    path = _zip(tmp_path / "c.zip", members, _manifest(members))
    raw = bytearray(open(path, "rb").read())
    offset = raw.index(b"A" * 100)
    raw[offset] = ord("B")
    open(path, "wb").write(bytes(raw))
    with pytest.raises(service.BackupFileError, match="abîmé"):
        service.verify_zip(path)


def test_verify_zip_huge_manifest(tmp_path):
    with patch.object(service, "MAX_MANIFEST_BYTES", 5):
        members = {"arbre.gramps": b"x"}
        path = _zip(tmp_path / "d.zip", members, _manifest(members))
        with pytest.raises(service.BackupFileError):
            service.verify_zip(path)


def test_verify_zip_manifest_not_json(tmp_path):
    path = _zip(tmp_path / "e.zip", {"manifeste.json": b"{pas du json"})
    with pytest.raises(service.BackupFileError):
        service.read_manifest(path)
    with pytest.raises(service.BackupFileError, match="lisible"):
        service.read_manifest(str(tmp_path / "absent.zip"))


def test_settings_file_corrupt(ctx):
    path = service._settings_path(ctx)
    common.write_json_atomic(path, {"keep": "beaucoup"})
    assert service.get_settings(ctx)["keep"] == 30
    assert service.update_settings(ctx, {"daily": False})["daily"] is False
    common.write_json_atomic(path, ["liste"])
    assert service.update_settings(ctx, {"keep": 3})["keep"] == 3
    assert service.update_settings(ctx, {"local_dir": ""})["local_dir"] == (
        service.default_local_dir(ctx)
    )
    service.update_settings(ctx, {"daily": True, "keep": 30})


def test_is_due(ctx):
    state = os.path.join(common.get_tree_data_dir(ctx), service.STATE_FILE)
    now = datetime.now().astimezone()
    common.write_json_atomic(state, {})
    assert service.is_due(ctx)
    common.write_json_atomic(state, {"last_backup": "pas une date"})
    assert service.is_due(ctx)
    common.write_json_atomic(state, {"last_backup": now.isoformat()})
    assert not service.is_due(ctx, now=now + timedelta(hours=1))
    assert service.is_due(ctx, now=now + timedelta(hours=25))
    common.write_json_atomic(state, ["x"])
    assert service.get_state(ctx) == {}
    service.update_settings(ctx, {"daily": False})
    assert not service.is_due(ctx)
    service.update_settings(ctx, {"daily": True})


def test_new_file_name(tmp_path):
    now = datetime(2026, 12, 20, 10, 15, 0)
    assert service._new_file_name(str(tmp_path), now, None) == "racines-20261220-101500.zip"
    (tmp_path / "racines-20261220-101500-avant-import.zip").write_bytes(b"")
    assert (
        service._new_file_name(str(tmp_path), now, "avant-import")
        == "racines-20261220-101500-avant-import-2.zip"
    )
    # « -3 » existe mais plus « -2 » ni le premier : on continue à « -4 »
    (tmp_path / "racines-20261220-101500-3.zip").write_bytes(b"")
    assert service._new_file_name(str(tmp_path), now, None) == "racines-20261220-101500-4.zip"


def test_invalid_reason(ctx):
    with pytest.raises(ValueError):
        service.run_backup(None, ctx, "x", reason="../mauvais")


def test_write_zip_cleans_up_on_error(tmp_path):
    source = tmp_path / "f.txt"
    source.write_text("x")
    with patch.object(service, "verify_zip", side_effect=service.BackupFileError("x")):
        with pytest.raises(service.BackupFileError):
            service._write_zip(str(tmp_path / "out" / "a.zip"), [(str(source), "f.txt")], {})
        with pytest.raises(service.BackupFileError):
            service._copy_verified(str(source), str(tmp_path / "copie"))
    assert os.listdir(tmp_path / "out") == []
    assert os.listdir(tmp_path / "copie") == []


def test_media_files(ctx, racines):
    class FakeMedia:
        def __init__(self, handle, gramps_id):
            self.handle, self.gramps_id = handle, gramps_id

    class FakeDb:
        def iter_media(self):
            return [FakeMedia("a", "O1"), FakeMedia("b", "O2"), FakeMedia("c", "O3")]

    class Handler:
        def __init__(self, exists):
            self.exists = exists
            self.path_rel = "photos/x.jpg"
            self.path_abs = "/abs/photos/x.jpg"

        def file_exists(self):
            return self.exists

    handlers = {"a": Handler(True), "b": Handler(True), "c": Handler(False)}

    class MediaHandler:
        def get_file_handler(self, handle, db_handle):
            return handlers[handle]

    with patch.object(service, "LocalFileHandler", Handler), patch.object(
        service, "get_media_handler", return_value=MediaHandler()
    ):
        files, missing = service._media_files(FakeDb(), ctx)
    assert files == [("/abs/photos/x.jpg", "photos/x.jpg")]
    assert missing == ["O3"]


def test_list_skips_missing_dir(ctx):
    service.update_settings(ctx, {"local_dir": "/chemin/absent/racines"})
    assert service.list_backups(ctx) == []
    service.update_settings(ctx, {"local_dir": None})


def test_rotate_ignores_delete_errors(tmp_path):
    now = datetime.now().astimezone()
    for day in (1, 2):
        members = {"arbre.gramps": b"x"}
        manifest = _manifest(
            members,
            tree={"id": "t"},
            created_at=(now - timedelta(days=day)).isoformat(),
        )
        _zip(tmp_path / f"racines-2026010{day}-000000.zip", members, manifest)
    with patch.object(service.os, "remove", side_effect=OSError):
        assert service.rotate(str(tmp_path), "t", keep=1, now=now) == []
    assert len(os.listdir(tmp_path)) == 2


def test_common_tree_dir_and_json(ctx, tmp_path):
    for bad in ("", "..", "a/b"):
        with pytest.raises(ValueError):
            common.get_tree_data_dir(bad)
    assert common.read_json(str(tmp_path / "absent.json"), {"x": 1}) == {"x": 1}
    with patch.object(common.json, "dump", side_effect=TypeError("x")):
        with pytest.raises(TypeError):
            common.write_json_atomic(str(tmp_path / "a.json"), {})
    assert os.listdir(tmp_path) == []


def test_default_data_dir(racines, tmp_path):
    with racines.app.app_context():
        with patch.dict(racines.app.config, {"RACINES_DATA_DIR": ""}), patch.object(
            common, "USER_DATA", str(tmp_path)
        ):
            assert common.get_data_dir() == os.path.join(str(tmp_path), "racines")
