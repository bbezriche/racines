"""Non-régression des corrections de la revue v0.1 (sauvegarde et restauration).

B1 fsync sous Windows, B2 conservation par catégorie, I3 sauvegarde d'avant
import restaurable, I6 restauration (médias, vérifications, zip slip, dossier
externe), I9 médias partagés et sauvegarde en tâche de fond, chemins.
"""

import errno
import fcntl
import hashlib
import json
import os
import shutil
import tempfile
import zipfile
from datetime import datetime, timedelta
from unittest.mock import patch

import pytest

import gramps_webapi.racines.backup as backup_module
from gramps_webapi.racines.backup import backup_now, service

from . import EXAMPLE_DIR, RacinesApp, person_json

URL = "/api/racines/backup"
REAL_FSYNC = os.fsync


def windows_fsync(fd):
    """Comme Windows : FlushFileBuffers refuse un descripteur en lecture seule."""
    if fcntl.fcntl(fd, fcntl.F_GETFL) & os.O_ACCMODE == os.O_RDONLY:
        raise OSError(errno.EBADF, "Bad file descriptor")
    return REAL_FSYNC(fd)


@pytest.fixture(scope="module")
def racines():
    app = RacinesApp("Racines robustesse")
    media = tempfile.TemporaryDirectory()
    for name in os.listdir(EXAMPLE_DIR):
        if name.lower().endswith((".jpg", ".png")):
            shutil.copy(os.path.join(EXAMPLE_DIR, name), media.name)
    app.app.config["MEDIA_BASE_DIR"] = media.name
    app.media_dir = media.name
    yield app
    media.cleanup()
    app.close()


@pytest.fixture
def ctx(racines):
    with racines.app.app_context():
        yield racines.tree_id


def _put(racines, settings):
    rv = racines.client.put(f"{URL}/settings", json=settings, headers=racines.headers())
    assert rv.status_code == 200, rv.json
    return rv.json


def _run(racines, **body):
    return racines.client.post(f"{URL}/run", json=body, headers=racines.headers())


def _restore(racines, **body):
    return racines.client.post(f"{URL}/restore", json=body, headers=racines.headers())


def _local_dir(racines):
    return racines.client.get(f"{URL}/settings", headers=racines.headers()).json[
        "local_dir"
    ]


# ---------------------------------------------------------------------------
# B1 : fsync portable
# ---------------------------------------------------------------------------


def test_windows_fsync_simulation_is_faithful(tmp_path):
    """Le faux fsync échoue bien sur un fichier ouvert en lecture (code d'avant)."""
    path = tmp_path / "f"
    path.write_bytes(b"x")
    with open(path, "rb") as f, pytest.raises(OSError):
        windows_fsync(f.fileno())


def test_backup_and_restore_work_with_windows_fsync(racines):
    with patch.object(service.os, "fsync", windows_fsync):
        rv = _run(racines)
        assert rv.status_code == 201, rv.json
        rv = _restore(racines, file=rv.json["file"])
        assert rv.status_code == 200, rv.json


def test_atomic_write_fsyncs_the_written_descriptor(tmp_path):
    calls = []

    def spy(fd):
        calls.append(fcntl.fcntl(fd, fcntl.F_GETFL) & os.O_ACCMODE)
        return REAL_FSYNC(fd)

    with patch.object(service.os, "fsync", spy):
        service.atomic_write(str(tmp_path / "a.bin"), lambda f: f.write(b"abc"))
    assert (tmp_path / "a.bin").read_bytes() == b"abc"
    assert calls[0] == os.O_WRONLY or calls[0] == os.O_RDWR
    assert [n for n in os.listdir(tmp_path) if n.endswith(".part")] == []


def test_fsync_dir_skipped_on_windows(tmp_path):
    with patch.object(service.os, "name", "nt"), patch.object(
        service.os, "open", side_effect=AssertionError("pas de dossier sous Windows")
    ):
        service.fsync_dir(str(tmp_path))


def test_atomic_write_no_overwrite(tmp_path):
    target = tmp_path / "photo.jpg"
    target.write_bytes(b"actuelle")
    with pytest.raises(FileExistsError):
        service.atomic_write(str(target), lambda f: f.write(b"autre"), overwrite=False)
    assert target.read_bytes() == b"actuelle"
    assert os.listdir(tmp_path) == ["photo.jpg"]


# ---------------------------------------------------------------------------
# B2 : conservation par catégorie
# ---------------------------------------------------------------------------

NOW = datetime(2026, 12, 20, 12, 0, tzinfo=datetime.now().astimezone().tzinfo)


def _entry(name, days_ago, reason=None, tree="t", media=True):
    created = NOW - timedelta(days=days_ago)
    return {
        "name": name,
        "manifest": {
            "tree": {"id": tree},
            "reason": reason,
            "created_at": created.isoformat(),
            "media": {"included": media},
        },
        "created": created,
    }


def _plan(entries, keep=3):
    entries = sorted(entries, key=lambda e: e["created"], reverse=True)
    return set(service.plan_rotation(entries, "t", keep, NOW))


def test_rotation_daily_keeps_n():
    entries = [_entry(f"d{i}", i) for i in range(6)]
    assert _plan(entries, keep=3) == {"d3", "d4", "d5"}


def test_rotation_merge_session_does_not_erase_daily():
    """Scénario de la revue : 35 fusions ne suppriment pas la quotidienne."""
    entries = [_entry("quotidienne", 0.5)]
    entries += [_entry(f"f{i}", 0.01 * i, "avant-fusion") for i in range(35)]
    assert _plan(entries, keep=1) == set()


def test_rotation_events_keep_ten_and_recent():
    old = [_entry(f"old{i}", 40 + i, "avant-import") for i in range(12)]
    assert _plan(old) == {"old10", "old11"}
    recent = [_entry(f"r{i}", i, "avant-import") for i in range(15)]
    assert _plan(recent) == set()  # toutes ont moins de 30 jours
    mixed = recent + old
    assert _plan(mixed) == {f"old{i}" for i in range(12)}


def test_rotation_never_deletes_newest_of_category_nor_only_complete():
    entries = [_entry("seule-fusion", 400, "avant-fusion")]
    entries += [_entry(f"d{i}", i, media=False) for i in range(5)]
    entries.append(_entry("complete", 10, media=True))
    plan = _plan(entries, keep=2)
    assert "seule-fusion" not in plan
    assert "complete" not in plan
    assert plan == {"d2", "d3", "d4"}


def test_rotation_ignores_other_trees_and_unreadable():
    entries = [_entry(f"d{i}", i) for i in range(3)]
    entries.append(_entry("autre-arbre", 100, tree="autre"))
    entries.append(
        {"name": "illisible", "manifest": None, "created": NOW - timedelta(days=200)}
    )
    assert _plan(entries, keep=1) == {"d1", "d2"}


def test_rotation_on_disk_external_files_untouched(tmp_path):
    (tmp_path / "photo-de-vacances.jpg").write_bytes(b"x")
    (tmp_path / "racines-20200101-000000.zip").write_bytes(b"pas une sauvegarde")
    members = {"arbre.gramps": b"x"}
    for i in range(3):
        manifest = {
            "format": "racines-sauvegarde",
            "format_version": 2,
            "tree": {"id": "t"},
            "created_at": (NOW - timedelta(days=i)).isoformat(),
            "files": [],
        }
        with zipfile.ZipFile(tmp_path / f"racines-2026121{i}-000000.zip", "w") as z:
            z.writestr("arbre.gramps", members["arbre.gramps"])
            z.writestr("manifeste.json", json.dumps(manifest))
    deleted = service.rotate(str(tmp_path), "t", keep=1, now=NOW)
    assert sorted(deleted) == [
        "racines-20261211-000000.zip",
        "racines-20261212-000000.zip",
    ]
    assert sorted(os.listdir(tmp_path)) == [
        "photo-de-vacances.jpg",
        "racines-20200101-000000.zip",
        "racines-20261210-000000.zip",
    ]


def test_rotation_order_uses_manifest_date_not_name():
    """M8 : un nom en heure locale décalée ne fait pas supprimer la plus récente."""
    entries = [
        # nom « plus ancien » mais sauvegarde la plus récente (horloge décalée)
        _entry("racines-20200101-000000.zip", 0),
        _entry("racines-20261219-000000.zip", 1),
    ]
    assert _plan(entries, keep=1) == {"racines-20261219-000000.zip"}


# ---------------------------------------------------------------------------
# I9 : médias partagés, ménage, place libre, tâche de fond
# ---------------------------------------------------------------------------


def test_media_not_duplicated(racines):
    local = _local_dir(racines)
    _run(racines)
    store = os.path.join(local, "racines-medias")

    def blobs():
        return sorted(
            os.path.join(d, f) for d, _, files in os.walk(store) for f in files
        )

    first = blobs()
    assert first
    mtimes = [os.path.getmtime(b) for b in first]
    for _ in range(3):
        assert _run(racines).status_code == 201
    assert blobs() == first
    assert [os.path.getmtime(b) for b in first] == mtimes  # pas recopiés
    for blob in first:
        with open(blob, "rb") as f:
            assert hashlib.sha256(f.read()).hexdigest() == os.path.basename(blob)


def test_media_changed_is_stored_again(racines):
    photo = "O0.jpg"  # photos référencées par l'arbre d'exemple : O0.jpg à O5.jpg
    path = os.path.join(racines.media_dir, photo)
    original = open(path, "rb").read()
    try:
        with open(path, "ab") as f:
            f.write(b"retouche")
        rv = _run(racines)
        manifest = service.read_manifest(rv.json["destinations"][0])
        entry = next(e for e in manifest["media"]["files"] if e["path"] == photo)
        assert entry["sha256"] == hashlib.sha256(original + b"retouche").hexdigest()
    finally:
        with open(path, "wb") as f:
            f.write(original)


def test_garbage_collection(tmp_path):
    store = tmp_path / "racines-medias"
    kept = "a" * 64
    orphan_old = "b" * 64
    orphan_new = "c" * 64
    for digest in (kept, orphan_old, orphan_new):
        blob = store / digest[:2] / digest
        blob.parent.mkdir(parents=True, exist_ok=True)
        blob.write_bytes(b"x")
    part = tmp_path / ".racines-abc.part"
    part.write_bytes(b"x")
    old = (NOW - timedelta(days=2)).timestamp()
    os.utime(store / "bb" / orphan_old, (old, old))
    os.utime(part, (old, old))
    manifest = {
        "format": "racines-sauvegarde",
        "format_version": 2,
        "tree": {"id": "t"},
        "media": {
            "included": True,
            "files": [{"path": "p.jpg", "sha256": kept, "size": 1}],
        },
        "files": [],
    }
    with zipfile.ZipFile(tmp_path / "racines-20261220-000000.zip", "w") as z:
        z.writestr("manifeste.json", json.dumps(manifest))
    # un ZIP illisible : on ne supprime aucun média
    (tmp_path / "racines-20261221-000000.zip").write_bytes(b"abime")
    service.collect_garbage(str(tmp_path), now=NOW)
    assert (store / "bb" / orphan_old).exists()
    assert not part.exists()
    os.remove(tmp_path / "racines-20261221-000000.zip")
    service.collect_garbage(str(tmp_path), now=NOW)
    assert (store / "aa" / kept).exists()
    assert not (store / "bb" / orphan_old).exists()
    assert (store / "cc" / orphan_new).exists()  # peut-être une sauvegarde en cours


def test_disk_full(racines):
    with patch.object(service.shutil, "disk_usage") as usage:
        usage.return_value.free = 1000
        rv = _run(racines)
    assert rv.status_code == 507
    assert "presque plein" in rv.json["error"]["message"]


def test_background_backup(racines):
    before = racines.client.get(f"{URL}/status", headers=racines.headers()).json
    rv = _run(racines, background=True)
    assert rv.status_code == 202
    assert rv.json["running"] is True
    backup_module._background["thread"].join(timeout=60)
    status = racines.client.get(f"{URL}/status", headers=racines.headers()).json
    assert status["running"] is False
    assert status["error"] is None
    assert status["last_backup"] >= (before["last_backup"] or "")
    assert backup_module._background["result"]["file"]
    # déjà faite aujourd'hui : rien n'est lancé
    rv = _run(racines, background=True, only_if_due=True)
    assert rv.status_code == 200 and rv.json["skipped"] is True


def test_background_backup_error_is_reported(racines):
    with patch.object(service, "_export_xml", side_effect=RuntimeError("boom")):
        assert _run(racines, background=True).status_code == 202
        backup_module._background["thread"].join(timeout=60)
    status = racines.client.get(f"{URL}/status", headers=racines.headers()).json
    assert "n'a pas pu être faite" in status["error"]


def test_state_write_retries_permission_error(tmp_path):
    calls = []
    real = service.write_json_atomic

    def flaky(path, data):
        calls.append(path)
        if len(calls) < 3:
            raise PermissionError("fichier ouvert ailleurs")
        real(path, data)

    with patch.object(service, "write_json_atomic", flaky):
        service._write_state(str(tmp_path / "etat.json"), {"a": 1})
    assert len(calls) == 3
    with patch.object(service, "write_json_atomic", side_effect=PermissionError):
        with pytest.raises(PermissionError):
            service._write_state(str(tmp_path / "etat.json"), {}, attempts=2)


# ---------------------------------------------------------------------------
# Fusions : une sauvegarde par séance (B2.4)
# ---------------------------------------------------------------------------


def test_merge_backup_once_per_session(racines):
    rv = _run(racines, reason="avant-fusion")
    assert rv.status_code == 201
    first = rv.json["file"]
    rv = _run(racines, reason="avant-fusion")
    assert rv.status_code == 200
    assert rv.json["reused"] is True and rv.json["file"] == first
    with racines.app.app_context():
        later = datetime.now().astimezone() + timedelta(minutes=16)
        assert service.recent_merge_backup(racines.tree_id, now=later) is None


# ---------------------------------------------------------------------------
# I3 : sauvegarde d'avant import listée et restaurable
# ---------------------------------------------------------------------------


def test_before_import_backup_listed_and_restorable(racines):
    with racines.app.app_context():
        result = backup_now(racines.tree_id, "owner", reason="avant-import")
    listed = racines.client.get(f"{URL}/list", headers=racines.headers()).json
    entry = next(b for b in listed if b["file"] == result["file"])
    assert entry["reason"] == "avant-import" and entry["valid"]
    assert entry["other_tree"] is False
    rv = _restore(racines, file=result["file"], location="local")
    assert rv.status_code == 200, rv.json


# ---------------------------------------------------------------------------
# I6 : restauration
# ---------------------------------------------------------------------------


def test_restore_brings_back_deleted_media(racines):
    rv = _run(racines)
    name = rv.json["file"]
    lost, changed = "O1.jpg", "O2.jpg"
    lost_bytes = open(os.path.join(racines.media_dir, lost), "rb").read()
    os.remove(os.path.join(racines.media_dir, lost))
    changed_path = os.path.join(racines.media_dir, changed)
    original = open(changed_path, "rb").read()
    with open(changed_path, "ab") as f:
        f.write(b"modifiee")
    try:
        rv = _restore(racines, file=name)
        assert rv.status_code == 200, rv.json
        assert rv.json["media"]["restored"] == 1
        assert rv.json["media"]["kept_current"] == 1
        assert any("version actuelle" in w for w in rv.json["warnings"])
        assert open(os.path.join(racines.media_dir, lost), "rb").read() == lost_bytes
        # un fichier existant n'est jamais écrasé
        assert open(changed_path, "rb").read() == original + b"modifiee"
    finally:
        with open(changed_path, "wb") as f:
            f.write(original)


def test_restore_from_external_uses_its_media(racines, tmp_path):
    external = str(tmp_path / "cle")
    os.makedirs(external)
    _put(racines, {"external_dir": external})
    try:
        rv = _run(racines)
        assert len(rv.json["destinations"]) == 2
        copy = rv.json["destinations"][1]
        assert os.path.dirname(copy) == os.path.join(external, "Racines-sauvegardes")
        # le PC a tout perdu : sauvegardes locales et une photo
        shutil.rmtree(os.path.join(_local_dir(racines), "racines-medias"))
        photo = "O3.jpg"
        os.remove(os.path.join(racines.media_dir, photo))
        rv = _restore(racines, file=rv.json["file"], location="external")
        assert rv.status_code == 200, rv.json
        assert os.path.isfile(os.path.join(racines.media_dir, photo))
    finally:
        _put(racines, {"external_dir": None})


def test_restore_missing_media_still_restores_tree(racines):
    rv = _run(racines)
    name = rv.json["file"]
    photo = "O4.jpg"
    saved = open(os.path.join(racines.media_dir, photo), "rb").read()
    os.remove(os.path.join(racines.media_dir, photo))
    shutil.rmtree(os.path.join(_local_dir(racines), "racines-medias"))
    try:
        rv = _restore(racines, file=name)
        assert rv.status_code == 200
        assert rv.json["media"]["missing"] == 1
        assert any("n'ont pas pu être remis" in w for w in rv.json["warnings"])
    finally:
        with open(os.path.join(racines.media_dir, photo), "wb") as f:
            f.write(saved)


def _tamper_manifest(path, change):
    with zipfile.ZipFile(path) as z:
        items = {n: z.read(n) for n in z.namelist()}
    manifest = json.loads(items["manifeste.json"])
    change(manifest)
    items["manifeste.json"] = json.dumps(manifest).encode()
    with zipfile.ZipFile(path, "w") as z:
        for n, data in items.items():
            z.writestr(n, data)


def _safety_backups(racines):
    listed = racines.client.get(f"{URL}/list", headers=racines.headers()).json
    return {b["file"] for b in listed if b["reason"] == "avant-restauration"}


def test_restore_checks_counts_before_touching_tree(racines):
    rv = _run(racines)
    path = rv.json["destinations"][0]

    def wrong(manifest):
        manifest["counts"]["people"] += 1

    _tamper_manifest(path, wrong)
    before_safety = _safety_backups(racines)
    before_people = racines.count_people()
    rv = _restore(racines, file=os.path.basename(path))
    assert rv.status_code == 422
    assert "cohérente" in rv.json["error"]["message"]
    assert _safety_backups(racines) == before_safety  # rien n'a été fait
    assert racines.count_people() == before_people
    os.remove(path)


def test_restore_aborts_if_safety_backup_fails(racines):
    name = _run(racines).json["file"]
    headers = racines.headers()
    rv = racines.client.post(
        "/api/people/", json=person_json("Gardée", "Test"), headers=headers
    )
    assert rv.status_code == 201
    count = racines.count_people()
    with patch.object(service, "_export_xml", side_effect=OSError("disque")):
        rv = _restore(racines, file=name)
    assert rv.status_code == 500
    assert "pas été modifié" in rv.json["error"]["message"]
    assert racines.count_people() == count


def test_restore_refuses_unlisted_names(racines, tmp_path):
    outside = tmp_path / "racines-20260101-000000.zip"
    outside.write_bytes(b"x")
    for body in (
        {"file": str(outside)},
        {"file": "..\\racines-20260101-000000.zip"},
        {"file": "C:racines-20260101-000000.zip"},
        {"file": ["racines-20260101-000000.zip"]},
        {"file": "racines-20260101-000000.zip"},
    ):
        rv = _restore(racines, **body)
        assert rv.status_code == 404, body
    name = _run(racines).json["file"]
    assert _restore(racines, file=name, location="external").status_code == 404


@pytest.mark.parametrize(
    "rel",
    [
        "/etc/passwd",
        "\\Windows\\win.ini",
        "C:\\Windows\\win.ini",
        "C:photo.jpg",
        "../photo.jpg",
        "a/../../photo.jpg",
        "a\\..\\..\\photo.jpg",
        "",
        "a/b:flux",
    ],
)
def test_safe_media_target_refuses(tmp_path, rel):
    assert service.safe_media_target(str(tmp_path), rel) is None


def test_safe_media_target_symlink_and_ok(tmp_path):
    base = tmp_path / "medias"
    base.mkdir()
    (base / "lien").symlink_to(tmp_path)
    assert service.safe_media_target(str(base), "lien/x.jpg") is None
    assert service.safe_media_target(str(base), "photos\\2020/x.jpg") == str(
        base / "photos" / "2020" / "x.jpg"
    )


def test_restore_v1_zip_with_zip_slip(racines, tmp_path):
    """Une ancienne sauvegarde (format 1, médias dans le ZIP) se restaure ; un
    nom de membre piégé n'écrit rien hors du dossier des médias."""
    name = _run(racines).json["file"]
    path = os.path.join(_local_dir(racines), name)
    with zipfile.ZipFile(path) as z:
        items = {n: z.read(n) for n in z.namelist()}
    manifest = json.loads(items.pop("manifeste.json"))
    photo = "O5.jpg"
    photo_bytes = open(os.path.join(racines.media_dir, photo), "rb").read()
    items[f"medias/{photo}"] = photo_bytes
    items["medias/../../evade.txt"] = b"x"
    manifest["format_version"] = 1
    manifest["media"] = {"included": True, "count": 1, "missing": []}
    manifest["files"] = [
        {"name": n, "size": len(d), "sha256": hashlib.sha256(d).hexdigest()}
        for n, d in items.items()
    ]
    v1 = os.path.join(_local_dir(racines), "racines-20250101-000000.zip")
    with zipfile.ZipFile(v1, "w") as z:
        for n, d in items.items():
            z.writestr(n, d)
        z.writestr("manifeste.json", json.dumps(manifest))
    os.remove(os.path.join(racines.media_dir, photo))
    rv = _restore(racines, file=os.path.basename(v1))
    assert rv.status_code == 200, rv.json
    assert rv.json["media"]["restored"] == 1
    assert rv.json["media"]["refused"] == 1
    assert open(os.path.join(racines.media_dir, photo), "rb").read() == photo_bytes
    parent = os.path.dirname(os.path.dirname(racines.media_dir))
    assert not os.path.exists(os.path.join(parent, "evade.txt"))
    assert not os.path.exists(
        os.path.join(os.path.dirname(racines.media_dir), "evade.txt")
    )
    os.remove(v1)


def test_list_flags_other_tree(racines):
    local = _local_dir(racines)
    name = _run(racines).json["file"]
    other = os.path.join(local, "racines-20240101-000000.zip")
    shutil.copy(os.path.join(local, name), other)
    _tamper_manifest(
        other, lambda m: m.update(tree={"id": "autre", "name": "Arbre de Paul"})
    )
    # le manifeste n'est pas dans « files » : la sauvegarde reste valide
    listed = racines.client.get(f"{URL}/list", headers=racines.headers()).json
    entry = next(b for b in listed if b["file"] == os.path.basename(other))
    assert entry["other_tree"] is True
    assert entry["tree_name"] == "Arbre de Paul"
    with racines.app.app_context():
        service.rotate(local, racines.tree_id, keep=1)
    assert os.path.exists(other)  # jamais supprimée par notre rotation
    os.remove(other)


# ---------------------------------------------------------------------------
# Chemins des réglages
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "value",
    [
        "relatif",
        "..\\x",
        "E:\\Racines\\..\\Windows",
        "/home/../etc",
        "C:\\Windows\\Temp",
        "c:/program files/Racines",
        "C:\\ProgramData\\x",
        "/etc/racines",
        "/",
        "/usr/local/x",
        "/proc/self",
        "E:\\\x01",
        "\\\\serveur",
    ],
)
def test_settings_dirs_refused(racines, value):
    for key in ("local_dir", "external_dir"):
        rv = racines.client.put(
            f"{URL}/settings", json={key: value}, headers=racines.headers()
        )
        assert rv.status_code == 422, (key, value)


@pytest.mark.parametrize(
    "value",
    [
        "E:\\",
        "E:\\Racines-sauvegardes",
        "D:/Sauvegardes",
        "\\\\nas\\famille",
        "/media/usb",
        "/run/media/marie/CLE",
        "/home/marie/sauv",
    ],
)
def test_settings_dirs_accepted(value):
    assert service.validate_dir(value) == value


@pytest.mark.parametrize(
    "value,expected",
    [
        ("E:\\", "E:\\Racines-sauvegardes"),
        ("E:\\Racines-sauvegardes", "E:\\Racines-sauvegardes"),
        ("E:\\racines-sauvegardes\\", "E:\\racines-sauvegardes\\"),
        ("E:\\Famille", "E:\\Famille\\Racines-sauvegardes"),
        ("/media/usb", "/media/usb/Racines-sauvegardes"),
        (None, None),
    ],
)
def test_external_folder_is_racines_own(value, expected):
    assert service.external_backup_dir(value) == expected
