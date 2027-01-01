"""Les bulles de l'arbre : couleur, petit texte, et ce qu'elles disent."""

import re
from pathlib import Path

import pytest

from gramps_webapi.auth.const import ROLE_MEMBER
from gramps_webapi.racines.bulles import COLORS, TEXT_MAX

from . import EXAMPLE_PEOPLE, RacinesApp
from .local_app import LocalApp, gedcom

URL = "/api/racines/bubbles"
WEB = Path(__file__).resolve().parents[3] / "gramps-web" / "src"

FAMILLE = (
    """0 @I1@ INDI
1 NAME Claire /Valombre/
1 SEX F
1 BIRT
2 DATE 3 MAR 1850
2 PLAC Blois, Loir-et-Cher, France
1 OCCU Couturière
1 FAMC @F1@""",
    """0 @I2@ INDI
1 NAME Paul /Valombre/
2 GIVN Paul
2 SPFX de
2 SURN Valombre
1 SEX M
1 BAPM
2 DATE 4 FEB 1820
1 FAMS @F1@""",
    """0 @F1@ FAM
1 HUSB @I2@
1 CHIL @I1@""",
)


@pytest.fixture
def app():
    found = LocalApp()
    assert found.open_file(gedcom(*FAMILLE), "famille.ged").status_code == 201
    yield found
    found.close()


def _handle(app, name) -> str:
    people = app.get("/api/people/")
    return next(
        p["handle"] for p in people if p["primary_name"]["first_name"] == name
    )


def _put(app, name, what="bubble", status=200, **changes) -> dict:
    url = f"/api/racines/people/{_handle(app, name)}/{what}"
    rv = app.call("PUT", url, json=changes)
    assert rv.status_code == status, rv.json
    return rv.json


def _essentials(app, name) -> dict:
    return app.get(f"/api/racines/people/{_handle(app, name)}/essentials")


def _date(day=0, month=0, year=0, modifier=0) -> dict:
    return {
        "_class": "Date",
        "calendar": 0,
        "modifier": modifier,
        "quality": 0,
        "dateval": [day, month, year, False],
        "text": "",
        "newyear": 0,
    }


# --- la couleur et le petit texte --------------------------------------------


def test_colors_are_those_of_the_screen():
    source = (WEB / "RacinesBubbleColors.js").read_text(encoding="utf-8")
    found = re.findall(
        r"^  (\w+): \{\n    label.*?light: \{\n"
        r"      card: '(#\w+)',\n      border: '(#\w+)'",
        source,
        re.S | re.M,
    )
    assert {key: (card, border) for key, card, border in found} == COLORS
    shared = (WEB / "RacinesBubbles.js").read_text(encoding="utf-8")
    assert f"TEXT_MAX = {TEXT_MAX}\n" in shared
    assert "'Couleur de la bulle'" in shared and "'Texte de la bulle'" in shared


def test_color_and_text(app):
    claire = _handle(app, "Claire")
    assert app.get(URL) == {"people": {claire: {"occupation": "Couturière"}}}
    assert _put(app, "Claire", color="bleu") == {"bubble": {"color": "bleu"}}
    found = _put(app, "Claire", text="  Mamie   Claire ")
    assert found == {"bubble": {"color": "bleu", "text": "Mamie Claire"}}
    assert app.get(URL)["people"][claire] == {
        "color": "bleu",
        "text": "Mamie Claire",
        "occupation": "Couturière",
    }
    _put(app, "Claire", color="vert")
    person = app.get(f"/api/people/{claire}")
    values = [a["value"] for a in person["attribute_list"]]
    assert sorted(values) == ["Mamie Claire", "vert"]
    # une valeur vide retire, et rien ne reste sur la fiche
    assert _put(app, "Claire", color="", text="") == {"bubble": {}}
    assert app.get(f"/api/people/{claire}")["attribute_list"] == []


def test_refused(app):
    _put(app, "Claire", status=422, color="fuchsia")
    _put(app, "Claire", status=422, text="x" * (TEXT_MAX + 1))
    rv = app.call("PUT", "/api/racines/people/absent/bubble", json={"color": "bleu"})
    assert rv.status_code == 404 and "plus dans l'arbre" in rv.json["error"]["message"]


def test_unknown_color_from_another_program(app):
    """Un attribut écrit ailleurs ne casse pas l'arbre."""
    handle = _handle(app, "Paul")
    _put(app, "Paul", color="bleu")
    person = app.get(f"/api/people/{handle}")
    person["attribute_list"][0]["value"] = "fuchsia"
    assert app.call("PUT", f"/api/people/{handle}", json=person).status_code == 200
    assert handle not in app.get(URL)["people"]


def test_color_survives_gedcom(app):
    """Exporter puis rouvrir : la bulle garde sa couleur et son texte."""
    _put(app, "Claire", color="corail", text="Mamie Claire")
    rv = app.call("GET", "/api/exporters/ged/file")
    assert rv.status_code == 200
    assert app.open_file(rv.data, "retour.ged").status_code == 201
    found = app.get(URL)["people"][_handle(app, "Claire")]
    assert found["color"] == "corail" and found["text"] == "Mamie Claire"


def test_reader_sees_but_cannot_change():
    app = RacinesApp("Racines bulles")
    try:
        headers = app.headers(ROLE_MEMBER)
        people = app.client.get(URL, headers=headers).json["people"]
        assert 0 < len(people) <= EXAMPLE_PEOPLE
        handle = next(iter(people))
        for what, body in (("bubble", {"color": "or"}), ("essentials", {"given": "A"})):
            rv = app.client.put(
                f"/api/racines/people/{handle}/{what}", json=body, headers=headers
            )
            assert rv.status_code == 403
    finally:
        app.close()


# --- le nom, la naissance et le décès ----------------------------------------


def test_essentials_read(app):
    found = _essentials(app, "Claire")
    assert (found["given"], found["surname"], found["text"]) == ("Claire", "Valombre", "")
    assert found["birth"]["date"]["dateval"][:3] == [3, 3, 1850]
    assert found["birth"]["place"] and "Blois" in found["birth"]["place_name"]
    assert found["death"]["place"] == "" and found["death"]["date"]["dateval"][2] == 0
    # le baptême n'est pas pris pour la naissance
    assert _essentials(app, "Paul")["birth"]["date"]["dateval"][2] == 0


def test_essentials_change_all_at_once(app):
    claire = _handle(app, "Claire")
    place = _essentials(app, "Claire")["birth"]["place"]
    history = len(app.get("/api/transactions/history/"))
    found = _put(
        app,
        "Claire",
        "essentials",
        given="Clara",
        surname="Montbrume",
        text="Mamie",
        birth={"date": _date(4, 3, 1850)},
        death={"date": _date(year=1912, modifier=3), "place": place},
    )
    assert found == _essentials(app, "Clara")
    assert (found["given"], found["surname"], found["text"]) == ("Clara", "Montbrume", "Mamie")
    # le lieu de naissance n'a pas bougé, le décès a été ajouté
    assert found["birth"]["place"] == place
    assert found["birth"]["date"]["dateval"][:3] == [4, 3, 1850]
    assert found["death"]["date"]["modifier"] == 3 and found["death"]["place"] == place
    assert len(app.get("/api/transactions/history/")) == history + 1
    profile = app.get(f"/api/people/{claire}?profile=all")["profile"]
    assert "1912" in profile["death"]["date"]


def test_essentials_keep_what_is_not_given(app):
    before = app.get(f"/api/people/{_handle(app, 'Claire')}")
    _put(app, "Claire", "essentials", given="Claire", birth={}, death={})
    after = app.get(f"/api/people/{before['handle']}")
    assert after["change"] == before["change"]
    assert after["event_ref_list"] == before["event_ref_list"]


def test_surname_prefix(app):
    name = lambda: app.get(f"/api/people/{_handle(app, 'Paul')}")["primary_name"][
        "surname_list"
    ][0]
    assert _essentials(app, "Paul")["surname"] == "de Valombre"
    _put(app, "Paul", "essentials", surname="de Valombres")
    assert (name()["prefix"], name()["surname"]) == ("de", "Valombres")
    _put(app, "Paul", "essentials", surname="Tilleux")
    assert (name()["prefix"], name()["surname"]) == ("", "Tilleux")


def test_essentials_all_or_nothing(app):
    before = _essentials(app, "Claire")
    for wrong in ({"date": _date(31, 2, 1850)}, {"place": "absent"}):
        found = _put(
            app, "Claire", "essentials", 422, given="Clara", birth=wrong
        )
        assert "n'" in found["error"]["message"]
        assert _essentials(app, "Claire") == before
