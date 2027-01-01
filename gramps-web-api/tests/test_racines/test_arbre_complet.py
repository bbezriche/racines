"""Tests de l'arbre complet (« Afficher tout »)."""

import pytest
from gramps.gen.lib import Date, Event

from gramps_webapi.auth import add_user
from gramps_webapi.auth.const import ROLE_GUEST, ROLE_OWNER
from gramps_webapi.racines import arbre_complet
from gramps_webapi.racines.common import known_name

from . import EXAMPLE_PEOPLE, RacinesApp, person_json

URL = "/api/racines/full-tree"


@pytest.fixture(scope="module")
def example():
    app = RacinesApp("Racines arbre complet")
    yield app
    app.close()


@pytest.fixture(scope="module")
def small():
    app = RacinesApp("Racines arbre complet petit", import_example=False)
    yield app
    app.close()


def _get(app, role=ROLE_OWNER, query=""):
    rv = app.client.get(URL + query, headers=app.headers(role))
    assert rv.status_code == 200, rv.json
    return rv.json


def _post(app, path, data):
    rv = app.client.post(path, json=data, headers=app.headers())
    assert rv.status_code == 201, rv.json


def test_needs_a_token(example):
    assert example.client.get(URL).status_code == 401


def test_everybody_is_there_once(example):
    data = _get(example)
    handles = [p["handle"] for p in data["people"]]
    assert len(handles) == len(set(handles)) == example.count_people() == EXAMPLE_PEOPLE


def test_same_links_as_the_families(example):
    data = _get(example)
    known = {p["handle"] for p in data["people"]}
    families = {
        f["handle"]: f
        for f in example.client.get("/api/families/", headers=example.headers()).json
    }
    assert data["families"]
    for family in data["families"]:
        source = families[family["handle"]]
        assert family["father"] == (source["father_handle"] or None)
        assert family["mother"] == (source["mother_handle"] or None)
        children = [c["handle"] for c in family["children"]]
        assert children == [ref["ref"] for ref in source["child_ref_list"]]
        assert set(children) <= known


def test_names_and_dates_as_on_the_cards(example):
    """Mêmes noms et mêmes dates que les fiches de Gramps Web, en français."""
    people = {p["handle"]: p for p in _get(example)["people"]}
    profiles = example.client.get(
        "/api/people/?profile=self&locale=fr&keys=handle,profile",
        headers=example.headers(),
    ).json
    with_date = 0
    for person in profiles:
        profile = person["profile"]
        ours = people[person["handle"]]
        assert ours["sex"] == profile["sex"]
        assert ours["name_surname"] == profile["name_surname"]
        for event in ("birth", "death"):
            date = (profile.get(event) or {}).get("date") or ""
            assert (ours.get(event) or {}).get("date", "") == date
            with_date += bool(date)
    assert with_date


def test_private_people_stay_hidden(small):
    app = small
    _post(app, "/api/people/", {**person_json("Jean", "Secret", handle="prive1"), "private": True})
    _post(app, "/api/people/", person_json("Marie", "Visible", 0, handle="visible1"))
    _post(app, "/api/people/", person_json("Paul", "Visible", handle="visible2"))
    _post(app, "/api/people/", person_json("Anne", "Seule", 0, handle="seule1"))
    _post(
        app,
        "/api/families/",
        {
            "_class": "Family",
            "handle": "famille1",
            "father_handle": "prive1",
            "mother_handle": "visible1",
            "child_ref_list": [{"_class": "ChildRef", "ref": "visible2", "frel": "Adopted", "mrel": "Adopted"}],
        },
    )
    owner = _get(app)
    assert {p["handle"] for p in owner["people"]} == {"prive1", "visible1", "visible2", "seule1"}
    assert owner["families"] == [
        {
            "handle": "famille1",
            "father": "prive1",
            "mother": "visible1",
            "children": [{"handle": "visible2", "birth": False}],
        }
    ]
    # un invité n'a pas le droit de voir les fiches privées, ni leurs liens
    with app.app.app_context():
        add_user(name="invite", password="invite", role=ROLE_GUEST)
    token = app.client.post(
        "/api/token/", json={"username": "invite", "password": "invite"}
    ).json["access_token"]
    guest = app.client.get(URL, headers={"Authorization": f"Bearer {token}"})
    assert guest.status_code == 200
    assert {p["handle"] for p in guest.json["people"]} == {"visible1", "visible2", "seule1"}
    assert guest.json["families"][0]["father"] is None
    assert "Secret" not in str(guest.json)
    assert "prive1" not in str(guest.json)


def test_broken_event_does_not_hide_the_tree(small, monkeypatch):
    """Une date illisible n'empêche pas d'afficher les personnes."""

    def broken(db, person):
        raise arbre_complet.HandleError("perdu")

    monkeypatch.setattr(arbre_complet, "get_birth_or_fallback", broken)
    monkeypatch.setattr(arbre_complet, "get_marriage_or_fallback", broken)
    data = _get(small)
    assert len(data["people"]) == small.count_people()
    assert all("birth" not in p for p in data["people"])


def test_family_of_one_person_is_left_out(small):
    _post(small, "/api/people/", person_json("Luc", "Veuf", handle="veuf1"))
    _post(small, "/api/families/", {"_class": "Family", "handle": "famille2", "father_handle": "veuf1"})
    data = _get(small)
    assert "famille2" not in {f["handle"] for f in data["families"]}
    assert "veuf1" in {p["handle"] for p in data["people"]}


def _event(app, handle, kind, date=None, place="", description="", private=False):
    data = {
        "_class": "Event",
        "handle": handle,
        "type": kind,
        "place": place,
        "description": description,
        "private": private,
    }
    if date:
        data["date"] = {"_class": "Date", "dateval": [*date, False], "modifier": 0}
    _post(app, "/api/events/", data)


def _ref(handle):
    return {"_class": "EventRef", "ref": handle, "role": "Primary"}


def test_what_the_mouse_shows(small):
    """Lieux, âge, profession et mariage ; un baptême se dit baptême."""
    app = small
    _post(app, "/api/places/", {
        "_class": "Place",
        "handle": "lieu1",
        "name": {"_class": "PlaceName", "value": "Hazebrouck, Nord, France"},
    })
    _event(app, "bapteme", "Baptism", (12, 3, 1750), "lieu1")
    _event(app, "deces", "Death", (11, 3, 1801))
    _event(app, "metier", "Occupation", description="Tisserand")
    _event(app, "cache", "Occupation", description="Contrebandier", private=True)
    _event(app, "mariage", "Marriage", (0, 0, 1775), "lieu1")
    refs = [_ref(h) for h in ("bapteme", "deces", "metier", "cache", "metier")]
    _post(app, "/api/people/", {**person_json("Noé", "Survol", handle="survol1"), "event_ref_list": refs, "death_ref_index": 1})
    _post(app, "/api/people/", person_json("Ève", "Survol", 0, handle="survol2"))
    _post(app, "/api/families/", {
        "_class": "Family",
        "handle": "famille3",
        "father_handle": "survol1",
        "mother_handle": "survol2",
        "event_ref_list": [{**_ref("mariage"), "role": "Family"}],
    })
    data = _get(app)
    person = next(p for p in data["people"] if p["handle"] == "survol1")
    assert person["birth"] == {
        "date": "1750-03-12", "year": 1750, "place": "Hazebrouck", "type": "Baptism",
    }
    # la veille de ses 51 ans
    assert person["death"] == {"date": "1801-03-11", "year": 1801, "age": 50}
    assert person["occupation"] == "Tisserand, Contrebandier"
    family = next(f for f in data["families"] if f["handle"] == "famille3")
    assert family["marriage"] == {"date": "1775", "year": 1775, "place": "Hazebrouck"}
    other = next(p for p in data["people"] if p["handle"] == "survol2")
    assert not {"birth", "death", "occupation"} & set(other)
    # l'invité créé plus haut ne voit pas ce qui est privé
    token = app.client.post(
        "/api/token/", json={"username": "invite", "password": "invite"}
    ).json["access_token"]
    guest = app.client.get(URL, headers={"Authorization": f"Bearer {token}"}).json
    person = next(p for p in guest["people"] if p["handle"] == "survol1")
    assert person["occupation"] == "Tisserand"


def _dated(year, month=0, day=0, modifier=Date.MOD_NONE):
    event = Event()
    date = Date()
    date.set(modifier=modifier, value=(day, month, year, False))
    event.set_date_object(date)
    return event


@pytest.mark.parametrize(
    "birth,death,expected",
    [
        (_dated(1750, 3, 12), _dated(1801, 3, 12), {"age": 51}),
        (_dated(1750, 3, 12), _dated(1801, 3, 11), {"age": 50}),
        (_dated(1750), _dated(1801, 3, 11), {"age": 51, "about": True}),
        (_dated(1750, 3, 12, Date.MOD_ABOUT), _dated(1801, 3, 12), {"age": 51, "about": True}),
        (_dated(1801), _dated(1750), {}),
        (_dated(1500), _dated(1750), {}),
        (Event(), _dated(1750), {}),
        (None, _dated(1750), {}),
    ],
)
def test_age_at_death(birth, death, expected):
    assert arbre_complet._age(birth, death) == expected


@pytest.mark.parametrize(
    "text,expected",
    [("Luc", "Luc"), (" N ", "N"), (",", ""), ("?", ""), ("..", ""), (";", ""), (None, "")],
)
def test_marks_for_an_unknown_name(text, expected):
    assert known_name(text) == expected
