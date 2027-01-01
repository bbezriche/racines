"""Les lieux de l'arbre sur la carte : routes, mémoire, import, réunion."""

from concurrent.futures import ThreadPoolExecutor

import pytest

from gramps_webapi.racines.lieux import service

from .local_app import LocalApp, gedcom

MILLAM = (50.8547, 2.2492)


def person(number, name, *events):
    lines = [f"0 @I{number}@ INDI", f"1 NAME {name}"]
    for tag, place in events:
        lines += [f"1 {tag}", f"2 PLAC {place}"]
    return "\n".join(lines)


TREE = gedcom(
    person(1, "Jean /MOREL/", ("BIRT", "Millam"), ("DEAT", "Ledrinhem")),
    person(2, "Marie /DUBOIS/", ("BIRT", "Bailleul"), ("DEAT", "Hazebrouck")),
    person(3, "Paul /MOREL/", ("BIRT", "Bierne ou Bergues"), ("DEAT", "Zubrek")),
    "0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n1 MARR\n2 PLAC Hazebrouck",
)


@pytest.fixture
def app():
    local = LocalApp()
    yield local
    local.close()


def coordinates(app):
    return {
        p["name"]: (p["lat"], p["long"])
        for p in app.get("/api/places/coordinates/")
        if p["lat"] is not None
    }


def handle(app, name):
    return next(
        p["handle"] for p in app.get("/api/places/") if p["name"]["value"] == name
    )


def put(app, name, **body):
    return app.call(
        "PUT", f"/api/racines/places/location/{handle(app, name)}", json=body
    )


def overview(app):
    return app.get("/api/racines/places/location")


def names(items):
    return [i["name"] for i in items]


def test_opening_a_file_places_its_towns(app):
    """Plus rien à saisir : les communes sont sur la carte dès l'ouverture."""
    assert app.open_file(TREE).status_code == 201
    points = coordinates(app)
    assert points["Millam"] == MILLAM
    assert set(points) == {"Millam", "Ledrinhem", "Bailleul", "Hazebrouck"}
    data = overview(app)
    assert names(data["check"]) == ["Bierne ou Bergues", "Zubrek"]
    doubt, unknown = data["check"]
    assert [o["label"] for o in doubt["options"]] == ["Bierne (Nord)", "Bergues (Nord)"]
    assert doubt["people"] == ["Paul MOREL"] and doubt["events"] == 1
    assert unknown["options"] == []
    how = {i["name"]: i["how"] for i in data["placed"]}
    assert how["Ledrinhem"] == "spelling"
    # les noms écrits par l'utilisatrice ne changent jamais
    assert "Ledrinhem" in {p["name"]["value"] for p in app.get("/api/places/")}


def test_importing_into_a_tree_places_its_towns(app):
    rv = app.upload("/api/racines/gedcom/import", TREE)
    assert rv.status_code == 201, rv.json
    assert coordinates(app)["Millam"] == MILLAM


def test_a_failure_never_loses_the_import(app, monkeypatch):
    def broken(*_args):
        raise RuntimeError("liste illisible")

    monkeypatch.setattr(service, "locate_tree", broken)
    assert app.open_file(TREE).status_code == 201
    assert coordinates(app) == {}
    monkeypatch.undo()
    # la carte réessaie quand on l'ouvre
    rv = app.call("POST", "/api/racines/places/locate")
    assert rv.json == {"placed": 4, "to_check": 2}
    assert len(coordinates(app)) == 4


def test_second_pass_has_nothing_to_do(app, monkeypatch):
    app.open_file(TREE)

    def never(*_args):
        raise AssertionError("rien n'a changé : pas de nouvelle recherche")

    app.call("POST", "/api/racines/places/locate")
    monkeypatch.setattr(service.Tree, "locate", never)
    rv = app.call("POST", "/api/racines/places/locate")
    assert rv.json == {"placed": 0, "to_check": 2}


def test_new_place_is_placed_when_the_map_opens(app):
    app.open_file(TREE)
    place = {"_class": "Place", "name": {"_class": "PlaceName", "value": "Watten"}}
    assert app.call("POST", "/api/places/", json=place).status_code == 201
    assert app.call("POST", "/api/racines/places/locate").json["placed"] == 1
    assert "Watten" in coordinates(app)


def test_choosing_then_removing(app):
    app.open_file(TREE)
    option = overview(app)["check"][0]["options"][1]
    rv = put(app, "Bierne ou Bergues", **option)
    assert rv.status_code == 200, rv.json
    assert coordinates(app)["Bierne ou Bergues"] == (option["lat"], option["long"])
    data = overview(app)
    assert names(data["check"]) == ["Zubrek"]
    chosen = next(i for i in data["placed"] if i["name"] == "Bierne ou Bergues")
    assert (chosen["label"], chosen["how"]) == ("Bergues (Nord)", "chosen")

    url = f"/api/racines/places/location/{handle(app, 'Bierne ou Bergues')}"
    assert app.call("DELETE", url).status_code == 200
    app.call("POST", "/api/racines/places/locate")
    assert "Bierne ou Bergues" not in coordinates(app)
    data = overview(app)
    assert names(data["left"]) == ["Bierne ou Bergues"]
    assert names(data["check"]) == ["Zubrek"]
    # et elle peut changer d'avis
    assert app.call("POST", f"{url}/again").status_code == 200
    assert "Bierne ou Bergues" in names(overview(app)["check"])


def edit_place(app, old, **changes):
    place = app.get(f"/api/places/{handle(app, old)}")
    place.update(changes)
    rv = app.call("PUT", f"/api/places/{place['handle']}", json=place)
    assert rv.status_code == 200, rv.json


def test_her_own_position_is_never_replaced(app):
    app.open_file(TREE)
    edit_place(app, "Millam", lat="50.1", long="2.1")
    app.call("POST", "/api/racines/places/locate")
    assert coordinates(app)["Millam"] == (50.1, 2.1)
    assert overview(app)["own"] == 1


def test_position_removed_by_hand_does_not_come_back(app):
    app.open_file(TREE)
    edit_place(app, "Millam", lat="", long="")
    app.call("POST", "/api/racines/places/locate")
    assert "Millam" not in coordinates(app)
    assert names(overview(app)["left"]) == ["Millam"]


def test_corrected_name_moves_the_place(app):
    app.open_file(TREE)
    name = app.get(f"/api/places/{handle(app, 'Millam')}")["name"]
    edit_place(app, "Millam", name={**name, "value": "Watten"})
    app.call("POST", "/api/racines/places/locate")
    points = coordinates(app)
    assert points["Watten"] != MILLAM
    # un nouveau nom inconnu : l'ancienne position serait fausse
    edit_place(app, "Watten", name={**name, "value": "Zzyzx"})
    app.call("POST", "/api/racines/places/locate")
    assert "Zzyzx" not in coordinates(app)
    assert "Zzyzx" in names(overview(app)["check"])


def test_placing_does_not_look_like_an_edit(app):
    """La liste « modifié récemment » ne se remplit pas de lieux."""
    rv = app.call(
        "POST",
        "/api/places/",
        json={"_class": "Place", "name": {"_class": "PlaceName", "value": "Millam"}},
    )
    assert rv.status_code == 201
    before = app.get(f"/api/places/{handle(app, 'Millam')}")["change"]
    app.call("POST", "/api/racines/places/locate")
    after = app.get(f"/api/places/{handle(app, 'Millam')}")
    assert after["lat"] and after["change"] == before


def test_positions_follow_the_exported_file(app):
    """Le GEDCOM exporté garde les positions (MAP, LATI, LONG)."""
    app.open_file(TREE)
    text = app.call("GET", "/api/exporters/ged/file").data.decode()
    block = text[text.index("PLAC Millam") :][:80]
    assert "MAP" in block and "N50.8547" in block and "E2.2492" in block


def test_merged_tree_keeps_and_completes_the_positions(app):
    app.open_file(TREE, "un.ged")
    option = overview(app)["check"][0]["options"][0]
    put(app, "Bierne ou Bergues", **option)
    first = app.current
    app.open_file(gedcom(person(1, "Luc /PETIT/", ("BIRT", "Watten"))), "deux.ged")
    rv = app.call(
        "POST",
        "/api/racines/trees/merge",
        json={"first": first, "second": app.current, "name": "Réunis", "pairs": []},
    )
    assert rv.status_code == 201, rv.json
    app.use(rv)
    points = coordinates(app)
    assert {"Millam", "Watten"} <= set(points)
    assert points["Bierne ou Bergues"] == (option["lat"], option["long"])


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"lat": "50", "long": 2},
        {"lat": 95, "long": 2},
        {"lat": 50, "long": 181},
        {"lat": True, "long": 2},
        {"lat": float("nan"), "long": 2},
    ],
)
def test_bad_positions_are_refused(app, body):
    app.open_file(TREE)
    assert put(app, "Zubrek", **body).status_code == 422
    assert "Zubrek" not in coordinates(app)


def test_unknown_place(app):
    url = "/api/racines/places/location/inconnu"
    assert app.call("PUT", url, json={"lat": 50, "long": 2}).status_code == 404
    assert app.call("DELETE", url).status_code == 404
    assert app.call("POST", f"{url}/again").status_code == 404


def test_search_puts_the_region_of_the_tree_first(app):
    app.open_file(TREE)
    found = app.get("/api/racines/places/directory?q=Saint-Nicolas")
    assert found[0]["label"] == "Saint-Nicolas, à Bourbourg (Nord)"
    assert set(found[0]) == {"label", "lat", "long"}
    assert app.get("/api/racines/places/directory?q=") == []


def test_damaged_memory_file_is_ignored(app):
    app.open_file(TREE)
    path = next(app.tmp.rglob(service.STATE_FILE))
    path.write_text('{"placed": [1], "left": 3, "seen": "x"}', encoding="utf-8")
    assert overview(app)["placed"] == []
    assert app.call("POST", "/api/racines/places/locate").json["placed"] == 0


def test_needs_the_right_to_edit(app):
    assert app.client.post("/api/racines/places/locate").status_code == 401
    assert app.client.get("/api/racines/places/location").status_code == 401


def test_simultaneous_requests_do_not_block_each_other(app):
    """La carte et l'écran des lieux demandent souvent en même temps."""
    app.open_file(TREE)
    url = f"/api/racines/places/location/{handle(app, 'Zubrek')}"
    body = {"lat": 50.9, "long": 2.3, "label": "Ici"}
    calls = [
        ("PUT", url, {"json": body}),
        ("POST", "/api/racines/places/locate", {"json": {}}),
        ("GET", "/api/racines/places/location", {}),
        ("DELETE", url, {}),
    ] * 4
    with ThreadPoolExecutor(8) as pool:
        results = list(pool.map(lambda c: app.call(c[0], c[1], **c[2]), calls))
    assert [r.status_code for r in results] == [200] * len(calls)
