"""Deux enregistrements en même temps : chacun son tour, rien n'est perdu."""

from concurrent.futures import ThreadPoolExecutor

import pytest

from gramps_webapi.api import write_lock
from gramps_webapi.racines.bulles import COLORS

from .local_app import LocalApp, gedcom

FAMILLE = tuple(
    f"0 @I{i}@ INDI\n1 NAME Claire{i} /Valombre/\n1 SEX F\n1 BIRT\n2 PLAC Blois, Loir-et-Cher" for i in range(1, 5)
)


@pytest.fixture
def app():
    found = LocalApp()
    assert found.open_file(gedcom(*FAMILLE), "famille.ged").status_code == 201
    yield found
    found.close()


def _together(app, calls):
    with ThreadPoolExecutor(len(calls)) as pool:
        return [
            rv.status_code
            for rv in pool.map(lambda c: app.call("PUT", c[0], json=c[1]), calls)
        ]


def test_writes_at_the_same_time_all_succeed(app):
    handles = [p["handle"] for p in app.get("/api/people/")]
    for color in list(COLORS)[:5]:
        url = "/api/racines/people/{}/bubble"
        calls = [(url.format(h), {"color": color}) for h in handles]
        assert _together(app, calls) == [200] * len(calls)
        people = app.get("/api/racines/bubbles")["people"]
        assert {people[h]["color"] for h in handles} == {color}


def test_two_changes_of_a_person_are_both_kept(app):
    """Le second relit la fiche après le premier, au lieu de l'effacer."""
    handle = app.get("/api/people/")[0]["handle"]
    url = f"/api/racines/people/{handle}"
    for color in list(COLORS)[:5]:
        calls = [
            (f"{url}/bubble", {"color": color}),
            (f"{url}/bubble", {"text": f"Mamie {color}"}),
            (f"{url}/certification", None),
        ]
        assert _together(app, calls) == [200] * 3
        bubble = app.get("/api/racines/bubbles")["people"][handle]
        assert (bubble["color"], bubble["text"]) == (color, f"Mamie {color}")
        assert handle in app.get("/api/racines/certifications")["people"]


def test_placing_on_the_map_takes_its_turn(app):
    handles = [p["handle"] for p in app.get("/api/people/")]
    (place,) = app.get("/api/places/")
    spot = f"/api/racines/places/location/{place['handle']}"
    for i, color in enumerate(list(COLORS)[:5]):
        calls = [
            (f"/api/racines/people/{h}/bubble", {"color": color}) for h in handles[:2]
        ] + [(spot, {"lat": 47 + i, "long": 1, "label": "Blois"})]
        assert _together(app, calls) == [200] * 3
        (place,) = app.get("/api/places/")
        assert float(place["lat"]) == 47 + i


def test_a_stuck_write_is_said_and_gives_its_turn_back(app, monkeypatch):
    handle = app.get("/api/people/")[0]["handle"]
    url = f"/api/racines/people/{handle}/bubble"
    monkeypatch.setattr(write_lock, "TIMEOUT", 0.1)
    # une requête refusée en route rend aussi le verrou
    rv = app.call("PUT", "/api/racines/people/inconnu/bubble", json={})
    assert rv.status_code == 404
    lock = write_lock._locks[app.current]
    with lock, ThreadPoolExecutor(1) as pool:
        rv = pool.submit(app.call, "PUT", url, json={"color": "bleu"}).result()
        assert rv.status_code == 503
        assert rv.json["error"]["message"] == write_lock.BUSY
    assert app.call("PUT", url, json={"color": "bleu"}).status_code == 200
