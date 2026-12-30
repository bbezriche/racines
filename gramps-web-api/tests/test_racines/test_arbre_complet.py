"""Tests de l'arbre complet (« Afficher tout »)."""

import pytest

from gramps_webapi.auth import add_user
from gramps_webapi.auth.const import ROLE_GUEST, ROLE_OWNER
from gramps_webapi.racines import arbre_complet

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
    data = _get(small)
    assert len(data["people"]) == small.count_people()
    assert all("birth" not in p for p in data["people"])


def test_family_of_one_person_is_left_out(small):
    _post(small, "/api/people/", person_json("Luc", "Veuf", handle="veuf1"))
    _post(small, "/api/families/", {"_class": "Family", "handle": "famille2", "father_handle": "veuf1"})
    data = _get(small)
    assert "famille2" not in {f["handle"] for f in data["families"]}
    assert "veuf1" in {p["handle"] for p in data["people"]}
