"""La certification d'une fiche : la poser, la retirer, savoir ce qui a changé."""

import gzip
import re
from pathlib import Path

import pytest
from gramps.plugins.db.dbapi.sqlite import SQLite

from gramps_webapi.auth.const import ROLE_MEMBER
from gramps_webapi.racines import certification as module
from gramps_webapi.racines.certification import Certification, parse

from . import EXAMPLE_PEOPLE, EXAMPLE_TREE, RacinesApp, person_json
from .local_app import ELIE, LocalApp, gedcom

URL = "/api/racines/certifications"

FAMILLE = (
    """0 @I1@ INDI
1 NAME Claire /Valombre/
1 SEX F
1 BIRT
2 DATE 3 MAR 1850
2 PLAC Blois, Loir-et-Cher, France
1 DEAT
2 DATE ABT 1912
1 OCCU Couturière
1 FAMC @F1@
1 FAMS @F2@""",
    """0 @I2@ INDI
1 NAME Paul /Valombre/
1 SEX M
1 DEAT Y
1 FAMS @F1@""",
    """0 @I3@ INDI
1 NAME Jeanne /Tilleux/
1 SEX F
1 DEAT Y
1 FAMS @F1@""",
    """0 @I4@ INDI
1 NAME Julien /Montbrume/
1 SEX M
1 DEAT Y
1 FAMS @F2@""",
    """0 @F1@ FAM
1 HUSB @I2@
1 WIFE @I3@
1 CHIL @I1@""",
    """0 @F2@ FAM
1 HUSB @I4@
1 WIFE @I1@
1 DIV Y
1 MARR
2 DATE 12 JUN 1872""",
)


@pytest.fixture
def app():
    found = LocalApp()
    assert found.open_file(gedcom(*FAMILLE), "famille.ged").status_code == 201
    yield found
    found.close()


def _by_name(app) -> dict:
    return {p["primary_name"]["first_name"]: p for p in app.get("/api/people/")}


def _certify(app, *names) -> None:
    people = _by_name(app)
    for name in names:
        rv = app.call("PUT", f"/api/racines/people/{people[name]['handle']}/certification")
        assert rv.status_code == 200, rv.json
        assert rv.json["certification"]["changed"] == []


def _changed(app, name) -> list | None:
    """Ce qui a changé, None si la personne n'est pas certifiée."""
    found = app.get(URL)["people"].get(_by_name(app)[name]["handle"])
    return found and found["changed"]


def _put(app, kind, obj, **changes) -> None:
    rv = app.call("PUT", f"/api/{kind}/{obj['handle']}", json={**obj, **changes})
    assert rv.status_code == 200, rv.json


def _event(app, person, kind) -> dict:
    handles = [ref["ref"] for ref in person["event_ref_list"]]
    events = [app.get(f"/api/events/{handle}") for handle in handles]
    return next(e for e in events if e["type"] == kind)


# --- La valeur de l'attribut ------------------------------------------------


def test_value_is_read_back():
    written = Certification("2027-01-01", ("3fa2b1", "0c1de0") * 3)
    assert parse(str(written)) == written
    # sur une seule ligne d'un fichier GEDCOM, avec « 1 FACT »
    assert len(str(written)) < 70


@pytest.mark.parametrize(
    "value, date",
    [
        ("oui", ""),
        ("", ""),
        ("2027-01-01", "2027-01-01"),
        ("2027-01-01 [v9 3fa2b1]", "2027-01-01"),
        ("2027-01-01 [v1 3fa2b1]", "2027-01-01"),
    ],
)
def test_other_values_are_certified_without_follow_up(value, date):
    assert parse(value) == Certification(date)


# --- Poser et retirer ---------------------------------------------------------


def test_put_then_remove(app):
    assert app.get(URL) == {"people": {}}
    before = _by_name(app)["Claire"]
    _certify(app, "Claire")
    people = app.get(URL)["people"]
    assert list(people) == [before["handle"]]
    assert re.fullmatch(r"\d{4}-\d\d-\d\d", people[before["handle"]]["date"])
    # une seule marque, même certifiée deux fois
    _certify(app, "Claire")
    after = _by_name(app)["Claire"]
    marks = [a for a in after["attribute_list"] if a["type"] == module.ATTRIBUTE]
    assert len(marks) == 1
    rv = app.call("DELETE", f"/api/racines/people/{before['handle']}/certification")
    assert (rv.status_code, rv.json) == (200, {"certification": None})
    assert app.get(URL) == {"people": {}}
    again = _by_name(app)["Claire"]
    for person in (before, again):
        person.pop("change")
    assert again == before  # le reste de la fiche n'a pas bougé


def test_unknown_person(app):
    for method in ("PUT", "DELETE"):
        rv = app.call(method, "/api/racines/people/inconnu/certification")
        assert rv.status_code == 404


def test_mark_written_by_hand(app):
    person = _by_name(app)["Paul"]
    _put(
        app,
        "people",
        person,
        attribute_list=[
            {"_class": "Attribute", "type": "Certifié", "value": "oui"},
            {"_class": "Attribute", "type": "Nickname", "value": "Certifié"},
        ],
    )
    assert app.get(URL)["people"] == {person["handle"]: {"date": None, "changed": []}}


def test_rights():
    shared = RacinesApp("Racines certification", import_example=False)
    try:
        rv = shared.client.post(
            "/api/people/",
            json=person_json("Jean", "Martin", handle="jean"),
            headers=shared.headers(),
        )
        assert rv.status_code == 201
        path = "/api/racines/people/jean/certification"
        assert shared.client.get(URL).status_code == 401
        member = shared.headers(ROLE_MEMBER)
        assert shared.client.get(URL, headers=member).status_code == 200
        assert shared.client.put(path, headers=member).status_code == 403
        assert shared.client.delete(path, headers=member).status_code == 403
        body = {"handles": ["jean"]}
        assert shared.client.post(URL, json=body, headers=member).status_code == 403
        assert shared.client.get(URL, headers=member).json == {"people": {}}
    finally:
        shared.close()


# --- Plusieurs fiches d'un coup ------------------------------------------------


def _mark_ok(app, *names) -> None:
    """« VALOMBRE OK » : vérifiée, dans l'ancien logiciel."""
    for name in names:
        person = _by_name(app)[name]
        primary = person["primary_name"]
        (surname,) = primary["surname_list"]
        surname = {**surname, "surname": f"{surname['surname']} OK"}
        _put(app, "people", person, primary_name={**primary, "surname_list": [surname]})


def test_people_marked_ok_are_certified_at_once(app):
    _mark_ok(app, "Claire", "Julien", "Paul")
    _certify(app, "Paul")
    found = app.get(f"{URL}/review")
    assert found["certified"] == 1 and found["to_check"] == []
    julien, claire = found["marked_ok"]
    assert julien["name"] == "Julien MONTBRUME OK"
    assert claire["name"] == "Claire VALOMBRE OK"
    assert (claire["sex"], claire["birth"], claire["death"]) == (
        "F",
        {"year": 1850},
        {"year": 1912},
    )
    assert julien["birth"] == {}
    handles = [claire["handle"], julien["handle"]]
    # une personne supprimée entre-temps n'empêche rien
    rv = app.call("POST", URL, json={"handles": [*handles, "disparue"]})
    assert (rv.status_code, rv.json) == (200, {"count": 2})
    people = app.get(URL)["people"]
    assert all(people[handle]["changed"] == [] for handle in handles)
    assert app.get(f"{URL}/review") == {"certified": 3, "to_check": [], "marked_ok": []}
    # annuler : seules ces fiches perdent le badge
    rv = app.call("POST", URL, json={"handles": handles, "certified": False})
    assert rv.json == {"count": 2}
    assert list(app.get(URL)["people"]) == [_by_name(app)["Paul"]["handle"]]
    assert len(app.get(f"{URL}/review")["marked_ok"]) == 2


def test_review_lists_what_changed(app):
    _certify(app, "Claire", "Paul")
    _put(app, "events", _event(app, _by_name(app)["Claire"], "Birth"), place="")
    found = app.get(f"{URL}/review")
    assert found["certified"] == 1
    assert [(p["name"], p["changed"]) for p in found["to_check"]] == [
        ("Claire VALOMBRE", ["naissance"])
    ]


@pytest.mark.parametrize(
    "body",
    [None, [], {}, {"handles": []}, {"handles": "a"}, {"handles": [1]},
     {"handles": ["a"], "certified": "non"}],
)  # fmt: skip
def test_post_needs_people(app, body):
    assert app.call("POST", URL, json=body).status_code == 422


def test_post_of_unknown_people_changes_nothing(app):
    assert app.call("POST", URL, json={"handles": ["disparue"]}).json == {"count": 0}


# --- Ce qui a changé ------------------------------------------------------------


def test_each_change_is_named(app):
    _certify(app, "Claire")
    claire = _by_name(app)["Claire"]

    birth = _event(app, claire, "Birth")
    _put(app, "events", birth, date={**birth["date"], "dateval": [4, 3, 1850, False]})
    assert _changed(app, "Claire") == ["naissance"]

    death = _event(app, claire, "Death")
    _put(app, "events", death, date={**death["date"], "modifier": 0})
    assert _changed(app, "Claire") == ["naissance", "deces"]

    name = {**claire["primary_name"], "first_name": "Clarisse"}
    _put(app, "people", claire, primary_name=name)
    assert _changed(app, "Clarisse") == ["nom", "naissance", "deces"]

    # certifier de nouveau repart de la fiche d'aujourd'hui
    _certify(app, "Clarisse")
    assert _changed(app, "Clarisse") == []


def test_going_back_is_not_a_change(app):
    _certify(app, "Claire")
    birth = _event(app, _by_name(app)["Claire"], "Birth")
    _put(app, "events", birth, date={**birth["date"], "dateval": [4, 3, 1850, False]})
    assert _changed(app, "Claire") == ["naissance"]
    _put(app, "events", birth)
    assert _changed(app, "Claire") == []


def test_changes_around_the_person(app):
    _certify(app, "Claire")
    people = _by_name(app)
    # une autre mère, puis un mariage retiré
    jeanne = people["Jeanne"]
    name = {**jeanne["primary_name"], "first_name": "Marguerite"}
    _put(app, "people", jeanne, primary_name=name)
    assert _changed(app, "Claire") == ["parents"]
    family = app.get(f"/api/families/{people['Claire']['family_list'][0]}")
    _put(app, "families", family, event_ref_list=[])
    assert _changed(app, "Claire") == ["parents", "unions"]
    claire = _by_name(app)["Claire"]
    job = _event(app, claire, "Occupation")
    _put(app, "events", job, description="Lingère")
    assert _changed(app, "Claire") == ["parents", "unions", "evenements"]


def test_what_does_not_call_for_a_check(app):
    """Accents, lieu complété, photo, note, source, enfant : rien à revérifier."""
    _certify(app, "Claire", "Julien")
    people = _by_name(app)
    claire = people["Claire"]
    note = app.call("POST", "/api/notes/", json={"_class": "Note", "handle": "note1"})
    assert note.status_code == 201
    surname = {**claire["primary_name"]["surname_list"][0], "surname": "VALOMBRÉ OK"}
    _put(
        app,
        "people",
        claire,
        primary_name={**claire["primary_name"], "surname_list": [surname]},
        note_list=["note1"],
    )
    place = app.get(f"/api/places/{_event(app, claire, 'Birth')['place']}")
    _put(app, "places", place, name={**place["name"], "value": "BLOIS"})
    child = person_json("Hugo", "Montbrume", handle="hugo")
    assert app.call("POST", "/api/people/", json=child).status_code == 201
    family = app.get(f"/api/families/{claire['family_list'][0]}")
    _put(
        app,
        "families",
        family,
        child_ref_list=[{"_class": "ChildRef", "ref": "hugo"}],
    )
    assert _changed(app, "Claire") == []
    assert _changed(app, "Julien") == []


# --- Elle suit la fiche -----------------------------------------------------------


@pytest.mark.parametrize("source", ["famille", "elie", "exemple"])
def test_survives_a_gedcom_file(source):
    """Exporter puis rouvrir : tout le monde est certifié, rien à revérifier."""
    app = LocalApp()
    try:
        if source == "exemple":
            path = Path(EXAMPLE_TREE)
            data = path.read_bytes() if path.is_file() else gzip.open(f"{path}.gz").read()
            rv = app.open_file(data, "exemple.gramps")
        else:
            data = gedcom(*FAMILLE) if source == "famille" else ELIE.read_bytes()
            rv = app.open_file(data, "arbre.ged")
        assert rv.status_code == 201, rv.json
        handles = [p["handle"] for p in app.get("/api/people/")]
        assert source != "exemple" or len(handles) == EXAMPLE_PEOPLE
        for handle in handles:
            rv = app.call("PUT", f"/api/racines/people/{handle}/certification")
            assert rv.status_code == 200
        exported = app.call("GET", "/api/exporters/ged/file")
        assert exported.status_code == 200
        assert exported.data.decode().count("2 TYPE Certifié") == len(handles)
        assert app.open_file(exported.data, "copie.ged").status_code == 201
        people = app.get(URL)["people"]
        assert len(people) == len(handles)
        assert {h: p["changed"] for h, p in people.items() if p["changed"]} == {}
        assert all(p["date"] for p in people.values())
    finally:
        app.close()


def test_survives_a_backup(app):
    _certify(app, "Claire")
    backup = app.call("POST", "/api/racines/backup/run", json={"reason": "manuelle"})
    assert backup.status_code == 201, backup.json
    handle = _by_name(app)["Claire"]["handle"]
    app.call("DELETE", f"/api/racines/people/{handle}/certification")
    rv = app.call(
        "POST",
        "/api/racines/backup/restore",
        json={"file": backup.json["file"], "location": "local"},
    )
    assert rv.status_code == 200, rv.json
    assert _changed(app, "Claire") == []


def test_hidden_living_people_do_not_take_it_out(app):
    """L'export « vivants masqués » ne dit pas qu'un vivant est certifié."""
    living = person_json("Léa", "Montbrume", 0, handle="lea")
    assert app.call("POST", "/api/people/", json=living).status_code == 201
    event = {
        "_class": "Event",
        "handle": "lea-naissance",
        "type": "Birth",
        "date": {"_class": "Date", "dateval": [1, 1, 2001, False], "modifier": 0},
    }
    assert app.call("POST", "/api/events/", json=event).status_code == 201
    ref = {"_class": "EventRef", "ref": "lea-naissance", "role": "Primary"}
    _put(app, "people", _by_name(app)["Léa"], event_ref_list=[ref], birth_ref_index=0)
    _certify(app, "Claire", "Léa")
    text = app.call(
        "GET", "/api/exporters/ged/file?living=ReplaceCompleteName"
    ).data.decode()
    assert "Montbrume" in text and "Léa" not in text
    assert text.count("2 TYPE Certifié") == 1


def test_union_of_two_trees(app):
    """Réunir deux arbres garde les certifications, et signale ce qui change."""
    _certify(app, "Claire", "Paul")
    first = app.current
    other = [r.replace("2 DATE ABT 1912", "2 DATE 7 MAY 1913") for r in FAMILLE]
    assert app.open_file(gedcom(*other), "autre.ged").status_code == 201
    second = app.current
    _certify(app, "Jeanne")
    both = {"first": first, "second": second}
    pairs = app.call("POST", "/api/racines/trees/merge/preview", json=both).json["pairs"]
    rv = app.call(
        "POST",
        "/api/racines/trees/merge",
        json={
            **both,
            "name": "Les deux",
            "pairs": [[p["first"]["handle"], p["second"]["handle"]] for p in pairs],
        },
    )
    app.wait()
    assert rv.status_code == 201, rv.json
    app.use(rv)
    assert len(app.get("/api/people/")) == 4
    assert _changed(app, "Paul") == []
    assert _changed(app, "Jeanne") == []
    assert _changed(app, "Claire") == ["deces"]


def test_merge_of_duplicates_keeps_the_latest(app):
    """Deux fiches certifiées puis réunies : la plus récente des deux dates."""
    claire = _by_name(app)["Claire"]
    _certify(app, "Claire")
    mark = next(
        a for a in _by_name(app)["Claire"]["attribute_list"] if a["type"] == "Certifié"
    )
    old = {**mark, "value": "2020-02-02 [v1 000000 000000 000000 000000 000000 000000]"}
    _put(app, "people", _by_name(app)["Claire"], attribute_list=[old, mark])
    found = app.get(URL)["people"][claire["handle"]]
    assert found["date"] == mark["value"][:10]
    assert found["changed"] == []


def test_broken_links_do_not_hide_the_others(app, monkeypatch):
    """Un événement introuvable n'empêche pas de lire les certifications."""
    _certify(app, "Claire")

    def broken(*_args):
        raise module.HandleError("perdu")

    for name in ("get_event_from_handle", "get_family_from_handle"):
        monkeypatch.setattr(SQLite, name, broken)
    found = app.get(URL)["people"]
    assert len(found) == 1
    assert "nom" not in next(iter(found.values()))["changed"]
