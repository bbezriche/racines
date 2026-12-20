"""Tests des routes /api/racines/duplicates."""

import pytest

from gramps_webapi.auth.const import ROLE_CONTRIBUTOR, ROLE_EDITOR, ROLE_MEMBER, ROLE_OWNER
from gramps_webapi.racines import duplicates

from . import RacinesApp, person_json

URL = "/api/racines/duplicates"


@pytest.fixture(scope="module")
def racines():
    app = RacinesApp("Racines doublons", import_example=False)
    headers = app.headers(ROLE_OWNER)
    for first, surname in [("Jean", "Dupont"), ("Jean", "Dupond"), ("Paul", "Morel"), ("Paul", "Morel")]:
        rv = app.client.post("/api/people/", json=person_json(first, surname), headers=headers)
        assert rv.status_code == 201
    yield app
    app.close()


def test_default_threshold_hides_name_only_matches(racines):
    rv = racines.client.get(URL, headers=racines.headers())
    assert rv.status_code == 200
    assert rv.json == {"pairs": [], "total": 0}


def test_pairs_and_ignore(racines):
    headers = racines.headers(ROLE_EDITOR)
    rv = racines.client.get(f"{URL}?threshold=0.3&limit=1", headers=headers)
    assert rv.status_code == 200
    assert rv.json["total"] == 2
    assert len(rv.json["pairs"]) == 1
    rv = racines.client.get(f"{URL}?threshold=0.3", headers=headers)
    pairs = rv.json["pairs"]
    morel = next(p for p in pairs if "même nom de famille" in p["reasons_fr"])
    dupont = next(p for p in pairs if p is not morel)
    assert "noms qui se prononcent pareil (Dupont / Dupond)" in dupont["reasons_fr"] or (
        "noms qui se prononcent pareil (Dupond / Dupont)" in dupont["reasons_fr"]
    )
    assert morel["score"] > dupont["score"]
    rv = racines.client.post(
        f"{URL}/ignore",
        json={"handle1": morel["handle2"], "handle2": morel["handle1"]},
        headers=headers,
    )
    assert rv.status_code == 201
    assert rv.json == {"handle1": morel["handle1"], "handle2": morel["handle2"], "ignored": True}
    rv = racines.client.get(f"{URL}?threshold=0.3", headers=headers)
    assert [p["handle1"] for p in rv.json["pairs"]] == [dupont["handle1"]]
    with racines.app.app_context():
        assert duplicates.load_ignored(racines.tree_id) == {(morel["handle1"], morel["handle2"])}


@pytest.mark.parametrize(
    "query", ["threshold=abc", "threshold=2", "limit=0", "limit=100000"]
)
def test_bad_parameters(racines, query):
    rv = racines.client.get(f"{URL}?{query}", headers=racines.headers())
    assert rv.status_code == 422
    assert "paramètre" in rv.json["error"]["message"]


@pytest.mark.parametrize(
    "body",
    [None, {}, {"handle1": "a"}, {"handle1": "a", "handle2": "a"}, {"handle1": 1, "handle2": "b"}],
)
def test_bad_ignore(racines, body):
    rv = racines.client.post(f"{URL}/ignore", json=body, headers=racines.headers())
    assert rv.status_code == 422


def test_permissions(racines):
    for role in (ROLE_MEMBER, ROLE_CONTRIBUTOR):
        headers = racines.headers(role)
        assert racines.client.get(URL, headers=headers).status_code == 403
        rv = racines.client.post(
            f"{URL}/ignore", json={"handle1": "a", "handle2": "b"}, headers=headers
        )
        assert rv.status_code == 403


def test_corrupt_ignore_file(racines, tmp_path):
    with racines.app.app_context():
        path = duplicates._ignored_path(racines.tree_id)
        with open(path, "w", encoding="utf-8") as f:
            f.write('{"pairs": [["a"], ["b", "c"], "x", ["", "d"]]}')
        assert duplicates.load_ignored(racines.tree_id) == {("b", "c")}
        with open(path, "w", encoding="utf-8") as f:
            f.write("pas du json")
        assert duplicates.load_ignored(racines.tree_id) == set()
