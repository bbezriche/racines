"""Supprimer une personne : les conséquences annoncées sont celles qui arrivent."""

from unittest.mock import patch

import pytest

from gramps_webapi.auth.const import ROLE_CONTRIBUTOR, ROLE_MEMBER
from gramps_webapi.racines import suppression as module

from . import RacinesApp
from .local_app import LocalApp, gedcom

# Claire relie ses parents à la famille de Julien, qui relie la sienne au reste
FAMILLE = (
    """0 @I1@ INDI
1 NAME Claire /Valombre/
1 SEX F
1 BIRT
2 DATE 3 MAR 1850
1 DEAT
2 DATE 1912
1 NOTE Elle brodait.
1 FAMC @F1@
1 FAMS @F2@""",
    "0 @I2@ INDI\n1 NAME Paul /Valombre/\n1 SEX M\n1 FAMS @F1@",
    "0 @I3@ INDI\n1 NAME Jeanne /Tilleux/\n1 SEX F\n1 FAMS @F1@",
    "0 @I4@ INDI\n1 NAME Julien /Montbrume/\n1 SEX M\n1 FAMS @F2@",
    "0 @I5@ INDI\n1 NAME Lucie /Montbrume/\n1 SEX F\n1 FAMC @F2@",
    "0 @I6@ INDI\n1 NAME //\n1 SEX U\n1 FAMC @F2@",
    "0 @I7@ INDI\n1 NAME Seul /Personne/\n1 SEX M",
    "0 @F1@ FAM\n1 HUSB @I2@\n1 WIFE @I3@\n1 CHIL @I1@",
    """0 @F2@ FAM
1 HUSB @I4@
1 WIFE @I1@
1 CHIL @I5@
1 CHIL @I6@
1 MARR
2 DATE 12 JUN 1872""",
)


@pytest.fixture
def app():
    found = LocalApp()
    assert found.open_file(gedcom(*FAMILLE), "famille.ged").status_code == 201
    yield found
    found.close()


def _people(app) -> dict:
    return {p["primary_name"]["first_name"]: p for p in app.get("/api/people/")}


def _deletion(app, name, home="") -> dict:
    person = _people(app)[name]
    start = _people(app)[home]["gramps_id"] if home else ""
    return app.get(f"/api/racines/people/{person['handle']}/deletion?home={start}")


def _delete(app, name):
    return app.call("DELETE", f"/api/racines/people/{_people(app)[name]['handle']}")


def _backups(app) -> list:
    found = app.get("/api/racines/backup/list")
    found = found if isinstance(found, list) else found["backups"]
    return [b for b in found if b["reason"] == "avant-suppression-fiche"]


def test_consequences(app):
    found = _deletion(app, "Claire", home="Lucie")
    assert found == {
        "name": "VALOMBRE Claire",
        "gramps_id": _people(app)["Claire"]["gramps_id"],
        "parents": ["VALOMBRE Paul", "TILLEUX Jeanne"],
        "partners": ["MONTBRUME Julien"],
        "children": ["MONTBRUME Lucie", "Nom inconnu"],
        "events": 2,
        "media": 0,
        "notes": 1,
        # Paul et Jeanne : le reste est du côté de la personne de départ
        "cut_off": 2,
        "is_home": False,
        "next": {
            "gramps_id": _people(app)["Julien"]["gramps_id"],
            "name": "MONTBRUME Julien",
        },
    }
    assert _deletion(app, "Claire", home="Paul")["cut_off"] == 3
    # sans personne de départ, le reste est le plus grand morceau
    assert _deletion(app, "Claire")["cut_off"] == 2


def test_consequences_of_a_leaf_and_of_someone_alone(app):
    leaf = _deletion(app, "Lucie", home="Lucie")
    assert leaf["cut_off"] == 0 and leaf["is_home"] is True
    assert leaf["next"]["name"] == "MONTBRUME Julien"
    alone = _deletion(app, "Seul")
    assert alone["cut_off"] == 0 and alone["next"] is None and alone["events"] == 0


def test_delete_and_undo(app):
    before = {
        kind: {o["handle"] for o in app.get(f"/api/{kind}/")}
        for kind in ("people", "events", "families", "notes")
    }
    rv = _delete(app, "Claire")
    assert rv.status_code == 200, rv.json
    assert rv.json["name"] == "VALOMBRE Claire"
    assert "Claire" not in _people(app)
    # le mariage appartient au couple : il reste, comme la note
    assert len(app.get("/api/events/")) == len(before["events"]) - 2
    assert {n["handle"] for n in app.get("/api/notes/")} == before["notes"]
    families = app.get("/api/families/")
    assert all("Claire" not in str(f) for f in families)
    assert len(_backups(app)) == 1
    undo = app.call("POST", "/api/transactions/?undo=1", json=rv.json["transaction"])
    assert undo.status_code == 200, undo.json
    after = {
        kind: {o["handle"] for o in app.get(f"/api/{kind}/")} for kind in before
    }
    assert after == before
    assert _deletion(app, "Claire", home="Lucie")["children"] == [
        "MONTBRUME Lucie",
        "Nom inconnu",
    ]


def test_shared_event_stays(app):
    """Un événement vécu à deux n'est pas effacé avec l'un des deux."""
    people = _people(app)
    shared = people["Claire"]["event_ref_list"][0]["ref"]
    paul = people["Paul"]
    paul["event_ref_list"] = [{"_class": "EventRef", "ref": shared}]
    rv = app.call("PUT", f"/api/people/{paul['handle']}", json=paul)
    assert rv.status_code == 200, rv.json
    assert _deletion(app, "Claire")["events"] == 1
    assert _delete(app, "Claire").status_code == 200
    assert shared in {e["handle"] for e in app.get("/api/events/")}


def test_one_backup_for_a_session(app):
    assert _delete(app, "Seul").status_code == 200
    assert _delete(app, "Lucie").status_code == 200
    assert len(_backups(app)) == 1


def test_nothing_is_deleted_without_a_backup(app):
    with patch.object(module, "backup_now", side_effect=OSError("disque plein")):
        rv = _delete(app, "Claire")
    assert rv.status_code == 500
    assert "Claire" in _people(app)


def test_unknown_person(app):
    for method, url in (("GET", "absent/deletion"), ("DELETE", "absent")):
        rv = app.call(method, f"/api/racines/people/{url}")
        assert rv.status_code == 404
        assert "plus dans l'arbre" in rv.json["error"]["message"]


def test_who_may_delete():
    app = RacinesApp("Racines suppression")
    try:
        people = app.client.get("/api/people/", headers=app.headers()).json
        url = f"/api/racines/people/{people[0]['handle']}"
        for role in (ROLE_MEMBER, ROLE_CONTRIBUTOR):
            assert app.client.delete(url, headers=app.headers(role)).status_code == 403
        assert app.count_people() == len(people)
    finally:
        app.close()
