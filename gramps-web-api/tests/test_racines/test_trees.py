"""Plusieurs arbres sur le même ordinateur (menu « Fichier », ADR 0011)."""

import io
import json
import os
import tarfile

import pytest
from werkzeug.http import parse_options_header

from gramps_webapi.racines.trees import store

from .local_app import ELIE, LocalApp, gedcom

TREES = "/api/racines/trees"
DURAND = gedcom(
    "0 @I1@ INDI\n1 NAME Marie /Durand/\n1 SEX F\n1 FAMC @F1@",
    "0 @I2@ INDI\n1 NAME Paul /Durand/\n1 SEX M\n1 FAMS @F1@",
    "0 @F1@ FAM\n1 HUSB @I2@\n1 CHIL @I1@",
)
MARTIN = gedcom("0 @I1@ INDI\n1 NAME Lucie /Martin/\n1 SEX F")


@pytest.fixture
def racines():
    app = LocalApp()
    yield app
    app.close()


def with_photo(name: str, path: str) -> bytes:
    return gedcom(
        f"0 @I1@ INDI\n1 NAME {name}\n1 OBJE @O1@",
        f"0 @O1@ OBJE\n1 FILE {path}\n2 FORM png\n2 TITL Portrait",
    )


# --- ouvrir un fichier ------------------------------------------------------


def test_first_file_fills_the_empty_tree(racines):
    rv = racines.open_file(DURAND, "Famille Durand.ged")
    assert rv.status_code == 201, rv.json
    assert rv.json["tree"]["id"] == racines.first  # « Mon arbre » vide réutilisé
    assert rv.json["tree"]["name"] == "Famille Durand"
    assert rv.json["people_imported"] == 2
    assert list(racines.trees()) == ["Famille Durand"]


def test_open_file_makes_a_separate_tree(racines):
    racines.open_file(DURAND, "Durand.ged")
    durand = racines.current
    before = store_signature(racines, durand)
    rv = racines.open_file(MARTIN, "Martin.ged")
    assert rv.status_code == 201, rv.json
    assert racines.current == rv.json["tree"]["id"] != durand
    assert racines.names() == {"Lucie Martin"}
    # l'arbre d'avant n'a pas bougé
    assert store_signature(racines, durand) == before
    racines.open(durand)
    assert racines.names() == {"Marie Durand", "Paul Durand"}
    trees = racines.trees()
    assert trees["Durand"]["current"] and not trees["Martin"]["current"]
    assert trees["Durand"]["people"] == 2
    assert trees["Martin"]["source_file"] == "Martin.ged"


def store_signature(racines, tree):
    with racines.app.app_context():
        return store.signature(tree)


def test_old_token_stays_on_its_own_tree(racines):
    racines.open_file(DURAND, "Durand.ged")
    old = racines.token
    racines.open_file(MARTIN, "Martin.ged")
    # une page restée ouverte sur l'ancien arbre n'écrit pas dans le nouveau
    rv = racines.call(
        "POST",
        "/api/people/",
        token=old,
        json={"_class": "Person", "primary_name": {"_class": "Name", "first_name": "Z"}},
    )
    assert rv.status_code == 201
    assert racines.names() == {"Lucie Martin"}


def test_open_tree_is_kept_at_next_login_and_told_to_launcher(racines):
    racines.open_file(DURAND, "Durand.ged")
    racines.open_file(MARTIN, "Martin.ged")
    martin = racines.current
    racines.login()
    assert racines.current == martin
    assert racines.changes[-1] == (martin, "Martin")


def test_same_file_twice(racines):
    racines.open_file(DURAND, "Durand.ged")
    racines.open_file(MARTIN, "Martin.ged")
    rv = racines.open_file(DURAND, "copie de Durand.ged")
    assert rv.status_code == 409
    assert rv.json["error"]["type"] == "already_open"
    assert rv.json["error"]["tree"]["name"] == "Durand"
    assert len(racines.trees()) == 2
    rv = racines.open_file(DURAND, "Durand.ged", if_already_open="copy")
    assert rv.status_code == 201
    assert rv.json["tree"]["name"] == "Durand (2)"


def test_chosen_name(racines):
    rv = racines.open_file(DURAND, "export.ged", name="  Côté   de Papa ")
    assert rv.json["tree"]["name"] == "Côté de Papa"


@pytest.mark.parametrize(
    "data, name, words",
    [
        (b"%PDF-1.4", "facture.pdf", "ne sait pas lire"),
        (b"PK\x03\x04", "racines-20260101-000000.zip", "sauvegarde de Racines"),
        (b"PK\x03\x04", "lettre.docx", "ne sait pas lire"),
        (b"<xml", "arbre.gramps", "abîmé"),
        (b"pas une archive", "arbre.gpkg", "abîmé"),
    ],
)
def test_unreadable_file_leaves_nothing_behind(racines, data, name, words):
    racines.open_file(DURAND, "Durand.ged")
    current = racines.current
    rv = racines.open_file(data, name)
    assert rv.status_code == 422, rv.json
    assert words in rv.json["error"]["message"]
    assert racines.current == current
    assert list(racines.trees()) == ["Durand"]
    assert os.listdir(racines.trees_dir) == [current]
    assert not [p for p in racines.media.iterdir()]


def test_failure_on_first_file_restores_the_placeholder_name(racines):
    assert racines.open_file(b"<xml", "arbre.gramps").status_code == 422
    assert list(racines.trees()) == ["Mon arbre"]


def test_internal_error_is_undone(racines, monkeypatch):
    racines.open_file(DURAND, "Durand.ged")

    def boom(*_args, **_kwargs):
        raise MemoryError("plein")

    monkeypatch.setattr("gramps_webapi.racines.gedcom.importer.store_raw_entries", boom)
    rv = racines.open_file(ELIE.read_bytes(), "Elie.ged")
    assert rv.status_code == 500
    assert "n'ont pas été modifiés" in rv.json["error"]["message"]
    assert list(racines.trees()) == ["Durand"]


def test_elie_file_keeps_its_report(racines):
    racines.open_file(DURAND, "Durand.ged")
    rv = racines.open_file(ELIE.read_bytes(), "Elie.ged")
    report = racines.get(f"/api/racines/gedcom/reports/{rv.json['report_id']}")
    assert report["summary"]["lost"] == 0
    assert report["people_imported"] == 9
    assert racines.get("/api/search/?query=*")  # index de recherche fait


def test_gedcom_7_and_gramps_and_gpkg(racines):
    v7 = gedcom("0 @I1@ INDI\n1 NAME Jean /Sept/").replace(b"5.5.1", b"7.0")
    assert racines.open_file(v7, "sept.ged").status_code == 201
    assert racines.names() == {"Jean Sept"}
    # aller-retour par le format Gramps
    photo = b"\x89PNG\r\n\x1a\n" + b"photo" * 9
    (racines.documents / "p.png").write_bytes(photo)
    rv = racines.open_file(
        with_photo("Anne /Photo/", str(racines.documents / "p.png")), "photo.ged"
    )
    assert rv.json["media"]["copied"] == 1
    xml = racines.call("POST", "/api/exporters/gramps/file")
    exported = racines.call("GET", f"/api/exporters/gramps/file/processed/{xml.json['file_name']}") if xml.is_json else xml
    gramps = exported.data
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive, mode="w:gz") as tar:
        media = racines.get("/api/media/")[0]["path"]
        for name, data in (("data.gramps", gramps), (media, photo)):
            info = tarfile.TarInfo(name)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    (racines.documents / "p.png").unlink()
    for data, name in ((gramps, "arbre.gramps"), (archive.getvalue(), "paquet.gpkg")):
        rv = racines.open_file(data, name)
        assert rv.status_code == 201, rv.json
        assert racines.names() == {"Anne Photo"}
        report = racines.get(f"/api/racines/gedcom/reports/{rv.json['report_id']}")
        assert report["suggested_home_person"]
    # la photo du paquet est dans le dossier du nouvel arbre
    assert rv.json["media"]["copied"] == 1
    handle = racines.get("/api/media/")[0]["handle"]
    assert racines.call("GET", f"/api/media/{handle}/file").data == photo


def test_analyze_other_formats(racines):
    data = b"fam Durand Paul + Martin Lucie\nbeg\n- h Jean\nend\n"
    rv = racines.upload("/api/racines/gedcom/analyze", data, "base.gw")
    assert rv.status_code == 200, rv.json
    assert rv.json["people"] == 3
    rv = racines.upload("/api/racines/gedcom/analyze", b"<x", "a.gramps")
    assert rv.status_code == 422


def test_gpkg_cannot_write_outside(racines):
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive, mode="w:gz") as tar:
        info = tarfile.TarInfo("../../evade.txt")
        info.size = 1
        tar.addfile(info, io.BytesIO(b"x"))
    rv = racines.open_file(archive.getvalue(), "piege.gpkg")
    assert rv.status_code == 422


# --- importer dans l'arbre ouvert -------------------------------------------


def test_import_never_mixes_without_a_choice(racines):
    racines.open_file(DURAND, "Durand.ged")
    rv = racines.upload("/api/racines/gedcom/import", MARTIN, "Martin.ged")
    assert rv.status_code == 409
    assert rv.json["error"]["type"] == "tree_not_empty"
    assert "« Durand »" in rv.json["error"]["message"]
    assert racines.names() == {"Marie Durand", "Paul Durand"}
    rv = racines.upload(
        "/api/racines/gedcom/import", MARTIN, "Martin.ged", if_not_empty="add"
    )
    assert rv.status_code == 201, rv.json
    assert "avant-import" in rv.json["backup_file"]
    assert racines.names() == {"Marie Durand", "Paul Durand", "Lucie Martin"}


# --- photos -----------------------------------------------------------------


def test_each_tree_has_its_own_photos(racines):
    """Deux fichiers du même nom, un par arbre : chacun garde la sienne."""
    photos = {}
    for tree in ("Un", "Deux"):
        folder = racines.documents / tree
        folder.mkdir()
        photos[tree] = b"\x89PNG\r\n\x1a\n" + tree.encode() * 20
        (folder / "portrait.png").write_bytes(photos[tree])
    ids = {}
    for tree in photos:
        rv = racines.open_file(
            with_photo(f"Anne /{tree}/", str(racines.documents / tree / "portrait.png")),
            "famille.ged",
        )
        ids[tree] = rv.json["tree"]["id"]
    for tree, content in photos.items():
        racines.open(ids[tree])
        handle = racines.get("/api/media/")[0]["handle"]
        assert racines.call("GET", f"/api/media/{handle}/file").data == content
    # l'arbre d'origine reste à la racine, l'autre a son dossier
    assert (racines.media / "Photos importées" / "famille" / "portrait.png").is_file()
    assert (
        racines.media / ids["Deux"] / "Photos importées" / "famille" / "portrait.png"
    ).is_file()


# --- créer, renommer --------------------------------------------------------


def test_create_and_rename(racines):
    rv = racines.call("POST", TREES, json={"name": "Côté Maman"})
    assert rv.status_code == 201, rv.json
    racines.use(rv)
    tree = racines.current
    assert racines.names() == set()
    assert racines.call("POST", TREES, json={"name": "côté maman"}).status_code == 422
    assert racines.call("POST", TREES, json={"name": "  "}).status_code == 422
    assert racines.call("POST", TREES, json={"name": "x" * 81}).status_code == 422
    assert racines.call("POST", TREES, json=["x"]).status_code == 422
    rv = racines.call("PUT", f"{TREES}/{tree}", json={"name": "Maman"})
    assert rv.json["name"] == "Maman"
    assert racines.changes[-1] == (tree, "Maman")
    rv = racines.call("PUT", f"{TREES}/{tree}", json={"name": "Mon arbre"})
    assert rv.status_code == 422
    assert racines.get("/api/racines/status")["tree_name"] == "Maman"


def test_failed_creation_leaves_nothing(racines, monkeypatch):
    monkeypatch.setattr(
        "gramps_webapi.racines.backup.service.copy_settings",
        lambda *_a: (_ for _ in ()).throw(OSError("disque")),
    )
    with pytest.raises(OSError):
        racines.call("POST", TREES, json={"name": "Raté"})
    monkeypatch.undo()
    assert list(racines.trees()) == ["Mon arbre"]
    assert os.listdir(racines.trees_dir) == [racines.first]


@pytest.mark.parametrize("tree", ["inconnu", "..", "a.b", "%2e%2e"])
def test_unknown_tree(racines, tree):
    for method, path in (
        ("POST", f"{TREES}/{tree}/open"),
        ("PUT", f"{TREES}/{tree}"),
        ("DELETE", f"{TREES}/{tree}"),
    ):
        rv = racines.call(method, path, json={"name": "x"})
        assert rv.status_code in (404, 405, 308), (method, tree, rv.status_code)


def test_reserved_to_the_owner_in_local_mode(racines):
    rv = racines.client.post("/api/token/", json={"username": "cousin", "password": "y"})
    cousin = rv.json["access_token"]
    assert racines.call("GET", TREES, token=cousin).status_code == 403
    racines.app.config["RACINES_LOCAL_MODE"] = False
    rv = racines.call("GET", TREES)
    assert rv.status_code == 403
    assert rv.json["error"]["type"] == "local_mode_off"
    racines.app.config["RACINES_LOCAL_MODE"] = True


# --- supprimer --------------------------------------------------------------


def test_delete_current_tree_opens_the_other(racines):
    racines.open_file(DURAND, "Durand.ged")
    durand = racines.current
    photo = racines.documents / "x.png"
    photo.write_bytes(b"\x89PNG\r\n\x1a\nxxxx")
    racines.open_file(with_photo("Lucie /Martin/", str(photo)), "Martin.ged")
    martin = racines.current
    rv = racines.call("DELETE", f"{TREES}/{martin}")
    assert rv.status_code == 200, rv.json
    assert "avant-suppression" in rv.json["backup"]
    assert rv.json["tree"]["id"] == durand
    racines.use(rv)
    assert racines.names() == {"Marie Durand", "Paul Durand"}
    assert list(racines.trees()) == ["Durand"]
    assert os.listdir(racines.trees_dir) == [durand]
    assert not (racines.media / martin).exists()
    assert not (racines.tmp / "trees" / martin).exists()
    assert not (racines.tmp / martin).exists()
    assert photo.is_file()  # le fichier de l'utilisatrice n'est pas touché
    # et l'arbre supprimé revient, photo comprise, depuis sa sauvegarde
    backup = next(
        b
        for b in racines.get("/api/racines/backup/list")
        if b["reason"] == "avant-suppression"
    )
    assert backup["other_tree"]
    rv = racines.call(
        "POST",
        "/api/racines/backup/restore",
        json={"file": backup["file"], "as_new_tree": True},
    )
    assert rv.status_code == 200, rv.json
    racines.use(rv)
    assert rv.json["tree"]["name"] == "Martin"
    assert racines.names() == {"Lucie Martin"}
    handle = racines.get("/api/media/")[0]["handle"]
    assert racines.call("GET", f"/api/media/{handle}/file").data == photo.read_bytes()


def test_delete_original_tree_spares_the_others(racines):
    """L'arbre d'origine a ses photos à la racine, à côté des autres dossiers."""
    for name in ("Un", "Deux"):
        (racines.documents / f"{name}.png").write_bytes(b"\x89PNG\r\n\x1a\n" + name.encode())
        racines.open_file(
            with_photo(f"A /{name}/", str(racines.documents / f"{name}.png")), f"{name}.ged"
        )
    (racines.media / "autre.txt").write_text("posé là par quelqu'un")
    second = racines.current
    rv = racines.call("DELETE", f"{TREES}/{racines.first}")
    assert rv.status_code == 200, rv.json
    assert "tokens" not in rv.json  # l'arbre ouvert ne change pas
    assert not (racines.media / "Photos importées" / "Un" / "Un.png").exists()
    assert (racines.media / second / "Photos importées" / "Deux" / "Deux.png").is_file()
    assert (racines.media / "autre.txt").is_file()
    racines.login()
    assert racines.current == second


def test_last_tree_is_not_deleted(racines):
    rv = racines.call("DELETE", f"{TREES}/{racines.first}")
    assert rv.status_code == 409
    assert rv.json["error"]["type"] == "last_tree"


@pytest.mark.parametrize("error, status", [(OSError("x"), 500), ("plein", 507)])
def test_no_deletion_without_a_backup(racines, monkeypatch, error, status):
    from gramps_webapi.racines.backup import service

    racines.open_file(DURAND, "Durand.ged")
    racines.open_file(MARTIN, "Martin.ged")
    if error == "plein":
        error = service.BackupSpaceError("Le disque est presque plein")

    def fail(*_args, **_kwargs):
        raise error

    monkeypatch.setattr(service, "run_backup", fail)
    rv = racines.call("DELETE", f"{TREES}/{racines.current}")
    assert rv.status_code == status
    assert set(racines.trees()) == {"Durand", "Martin"}


def test_leftovers_are_hidden_then_cleaned(racines, monkeypatch):
    """Sous Windows, un fichier ouvert empêche d'effacer le dossier."""
    racines.open_file(DURAND, "Durand.ged")
    racines.open_file(MARTIN, "Martin.ged")
    martin = racines.current
    monkeypatch.setattr(store.shutil, "rmtree", lambda *_a, **_k: None)
    monkeypatch.setattr(store.time, "sleep", lambda _s: None)
    rv = racines.call("DELETE", f"{TREES}/{martin}")
    assert rv.status_code == 200
    racines.use(rv)
    assert (racines.trees_dir / martin).is_dir()
    assert list(racines.trees()) == ["Durand"]
    monkeypatch.undo()
    assert list(racines.trees()) == ["Durand"]
    assert not (racines.trees_dir / martin).exists()


# --- sauvegardes ------------------------------------------------------------


def backups_of(racines, name):
    return [
        b for b in racines.get("/api/racines/backup/list") if b["tree_name"] == name
    ]


def test_every_tree_is_backed_up(racines):
    racines.open_file(DURAND, "Durand.ged")
    racines.open_file(MARTIN, "Martin.ged")
    assert len(backups_of(racines, "Durand")) == 1  # faite à l'ouverture
    rv = racines.call(
        "POST",
        "/api/racines/backup/run",
        json={"reason": "avant-mise-a-jour", "all_trees": True},
    )
    assert rv.status_code == 201, rv.json
    assert rv.json["others"] == []  # Durand n'a pas changé depuis
    # on change Durand, puis on rouvre Martin
    martin = racines.current
    durand = racines.trees()["Durand"]["id"]
    racines.open(durand)
    racines.call(
        "POST",
        "/api/people/",
        json={"_class": "Person", "primary_name": {"_class": "Name", "first_name": "Z"}},
    )
    racines.open(martin)
    rv = racines.call(
        "POST",
        "/api/racines/backup/run",
        json={"reason": "avant-mise-a-jour", "all_trees": True},
    )
    assert [o["tree"] for o in rv.json["others"]] == [durand]
    assert len(backups_of(racines, "Durand")) == 2


def test_daily_backup_covers_the_other_trees(racines, monkeypatch):
    from datetime import timedelta

    from gramps_webapi.racines.backup import service

    racines.open_file(DURAND, "Durand.ged")
    racines.open_file(MARTIN, "Martin.ged")
    run = {"only_if_due": True, "all_trees": True}
    rv = racines.call("POST", "/api/racines/backup/run", json=run)
    assert rv.json["skipped"]
    durand = racines.trees()["Durand"]["id"]
    state = racines.tmp / "trees" / durand / service.STATE_FILE
    data = json.loads(state.read_text())
    data["signature"] = "ancienne"
    data["last_backup"] = "2020-01-01T00:00:00+01:00"
    state.write_text(json.dumps(data))
    rv = racines.call("POST", "/api/racines/backup/run", json={**run, "background": True})
    assert rv.status_code == 202
    racines.wait()
    assert len(backups_of(racines, "Durand")) == 2
    assert len(backups_of(racines, "Martin")) == 1
    monkeypatch.setattr(service, "DAILY_INTERVAL", timedelta(0))
    rv = racines.call("POST", "/api/racines/backup/run", json=run)
    assert rv.status_code == 201


def test_one_failure_does_not_stop_the_others(racines, monkeypatch):
    from gramps_webapi.racines.backup import service

    racines.open_file(DURAND, "Durand.ged")
    racines.open_file(MARTIN, "Martin.ged")
    martin = racines.current
    monkeypatch.setattr(service, "has_changed", lambda _t: True)
    real = service.run_backup

    def flaky(db, tree, *args, **kwargs):
        if tree == martin:
            raise OSError("panne")
        return real(db, tree, *args, **kwargs)

    monkeypatch.setattr(service, "run_backup", flaky)
    rv = racines.call(
        "POST",
        "/api/racines/backup/run",
        json={"reason": "avant-mise-a-jour", "all_trees": True},
    )
    assert rv.status_code == 500  # la mise à jour ne se fera pas
    assert len(backups_of(racines, "Durand")) == 2


def test_backup_settings_are_shared(racines):
    racines.open_file(DURAND, "Durand.ged")
    disk = str(racines.tmp / "cle-usb")
    os.mkdir(disk)
    rv = racines.call(
        "PUT", "/api/racines/backup/settings", json={"external_dir": disk, "keep": 7}
    )
    assert rv.status_code == 200, rv.json
    racines.open_file(MARTIN, "Martin.ged")  # nouvel arbre : hérite
    assert racines.get("/api/racines/backup/settings")["external_dir"] == disk
    assert (racines.tmp / "cle-usb" / "Racines-sauvegardes").is_dir()
    racines.call("PUT", "/api/racines/backup/settings", json={"keep": 9})
    racines.open(racines.first)  # et l'autre arbre suit
    assert racines.get("/api/racines/backup/settings")["keep"] == 9


def test_backup_of_another_tree_never_replaces_the_open_one(racines):
    racines.open_file(DURAND, "Durand.ged")
    racines.open_file(MARTIN, "Martin.ged")
    backup = backups_of(racines, "Durand")[0]
    rv = racines.call(
        "POST", "/api/racines/backup/restore", json={"file": backup["file"]}
    )
    assert rv.status_code == 409
    assert rv.json["error"]["type"] == "other_tree"
    assert racines.names() == {"Lucie Martin"}
    # dans un arbre vide (nouvel ordinateur), rien à perdre : elle est restaurée
    racines.use(racines.call("POST", TREES, json={"name": "Neuf"}))
    rv = racines.call(
        "POST", "/api/racines/backup/restore", json={"file": backup["file"]}
    )
    assert rv.status_code == 200, rv.json
    assert racines.names() == {"Marie Durand", "Paul Durand"}


def test_damaged_backup_makes_no_tree(racines):
    racines.open_file(DURAND, "Durand.ged")
    file = backups_of(racines, "Durand")[0]["file"]
    path = racines.backups / file
    data = bytearray(path.read_bytes())
    data[200:260] = b"\0" * 60
    path.write_bytes(bytes(data))
    rv = racines.call(
        "POST", "/api/racines/backup/restore", json={"file": file, "as_new_tree": True}
    )
    assert rv.status_code == 422, rv.json
    assert list(racines.trees()) == ["Durand"]


# --- fichiers téléchargés ----------------------------------------------------


@pytest.mark.parametrize(
    "tree_name, file_name",
    [
        ("Côté mère", "Côté mère"),
        ("Durand / Martin : 1900 ?", "Durand Martin 1900"),
        ("???", "mon-arbre"),
    ],
)
def test_exported_files_have_the_name_of_the_tree(racines, tree_name, file_name):
    racines.open_file(DURAND, "Durand.ged", name=tree_name)
    with racines.app.app_context():
        name = store.tree_name(racines.current)
        assert store.download_name(racines.current, ".ged") == f"{file_name}.ged"
        assert (
            store.download_name(racines.current, ".zip", "photos")
            == f"{file_name} - photos.zip"
        )
        assert store.download_name(None, ".ged") is None
        racines.app.config["RACINES_LOCAL_MODE"] = False
        assert store.download_name(racines.current, ".ged") is None
        racines.app.config["RACINES_LOCAL_MODE"] = True
    assert name == tree_name
    rv = racines.call("POST", "/api/exporters/ged/file")
    assert rv.status_code == 201, rv.json
    rv = racines.call("GET", rv.json["url"])
    assert rv.status_code == 200
    # tel que le navigateur le lit (RFC 6266)
    _, options = parse_options_header(rv.headers["Content-Disposition"])
    assert options["filename"] == f"{file_name}.ged"
