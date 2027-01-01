"""Tests de l'impression d'une branche (``racines/printing``)."""

import base64
import io
import itertools
import re
from collections import Counter

import pytest
from PIL import Image

from gramps_webapi.racines.bulles_couleurs import COLORS
from gramps_webapi.auth import add_user
from gramps_webapi.auth.const import ROLE_GUEST, ROLE_OWNER
from gramps_webapi.racines import printing
from gramps_webapi.racines.printing import data, layout, photos, text
from gramps_webapi.racines.printing.data import Branch, Fact, Info, Node, Union

from . import RacinesApp

PREVIEW = "/api/racines/print/preview"
PDF = "/api/racines/print/pdf"

# Quatre générations : Léa (vivante) ← Paul (vivant) + Anne (décédée) ←
# Émile × Jeanne (cousins germains, mêmes grands-parents DURAND) ← …
GEDCOM = """0 HEAD
1 SOUR TEST
1 GEDC
2 VERS 5.5.1
2 FORM LINEAGE-LINKED
1 CHAR UTF-8
0 @I0001@ INDI
1 NAME Léa /Secret/
1 SEX F
1 BIRT
2 DATE 3 MAR 2010
2 PLAC Villecachée, Isère, France
1 FAMC @F0001@
0 @I0002@ INDI
1 NAME Paul /Secret/
1 SEX M
1 BIRT
2 DATE 5 MAY 1980
2 PLAC Villecachée, Isère, France
1 FAMS @F0001@
1 FAMC @F0002@
0 @I0003@ INDI
1 NAME Anne /Lefèvre/
1 SEX F
1 BIRT
2 DATE 14 FEB 1981
2 PLAC Lyon, Rhône, France
1 DEAT
2 DATE 1 JAN 2012
1 FAMS @F0001@
0 @I0004@ INDI
1 NAME Émile /Durand/
1 SEX M
1 BIRT
2 DATE ABT 1890
1 DEAT
2 DATE BET 1950 AND 1955
1 FAMS @F0002@
1 FAMC @F0003@
0 @I0005@ INDI
1 NAME Jeanne /Durand/
1 SEX F
1 BAPM
2 DATE 1895
2 PLAC Vienne, Isère, France
1 BURI
2 DATE BEF 1960
1 FAMS @F0002@
1 FAMS @F0005@
1 FAMC @F0004@
0 @I0006@ INDI
1 NAME Louis /Durand/
1 SEX M
1 DEAT
2 DATE 1930
1 FAMS @F0003@
1 FAMC @F0006@
0 @I0007@ INDI
1 NAME Henri /Durand/
1 SEX M
1 DEAT
2 DATE 1931
1 FAMS @F0004@
1 FAMC @F0006@
0 @I0008@ INDI
1 NAME Ancêtre /Durand/
1 SEX M
1 DEAT
2 DATE 1880
1 FAMS @F0006@
1 FAMC @F0007@
0 @I0009@ INDI
1 NAME Aïeul /Durand/
1 SEX M
1 DEAT
2 DATE 1840
1 FAMS @F0007@
0 @I0010@ INDI
1 NAME Seul /Isolé/
1 SEX M
1 DEAT
2 DATE 1800
0 @I0011@ INDI
1 NAME Marc /Second/
1 SEX M
1 DEAT
2 DATE 1970
1 FAMS @F0005@
0 @F0001@ FAM
1 HUSB @I0002@
1 WIFE @I0003@
1 CHIL @I0001@
1 MARR
2 DATE 20 JUN 2005
2 PLAC Villecachée, Isère, France
0 @F0002@ FAM
1 HUSB @I0004@
1 WIFE @I0005@
1 CHIL @I0002@
1 MARR
2 DATE 1 JUN 1920
2 PLAC Grenoble, Isère, France
0 @F0003@ FAM
1 HUSB @I0006@
1 CHIL @I0004@
0 @F0004@ FAM
1 HUSB @I0007@
1 CHIL @I0005@
0 @F0005@ FAM
1 HUSB @I0011@
1 WIFE @I0005@
0 @F0006@ FAM
1 HUSB @I0008@
1 CHIL @I0006@
1 CHIL @I0007@
0 @F0007@ FAM
1 HUSB @I0009@
1 CHIL @I0008@
0 TRLR
"""


@pytest.fixture(scope="module")
def racines():
    app = RacinesApp("Racines impression", import_example=False)
    rv = app.client.post(
        "/api/racines/gedcom/import",
        data={"file": (io.BytesIO(GEDCOM.encode()), "essai.ged")},
        headers=app.headers(ROLE_OWNER),
    )
    assert rv.status_code == 201, rv.json
    yield app
    app.close()


def preview(app, status=200, role=ROLE_OWNER, **params):
    rv = app.client.get(PREVIEW, query_string=params, headers=app.headers(role))
    assert rv.status_code == status, rv.json
    return rv.json


def texts(document):
    return [
        item["text"].replace("\u00a0", " ")
        for page in document["pages"]
        for item in page["items"]
        if item["t"] == "text"
    ]


def everything(document):
    return str({k: v for k, v in document.items()})


def update(app, endpoint, gramps_id, **changes):
    """Modifie un objet par l'API, et renvoie de quoi le remettre."""
    headers = app.headers(ROLE_OWNER)
    obj = app.client.get(f"/api/{endpoint}/?gramps_id={gramps_id}", headers=headers).json[0]
    keep = {k: v for k, v in obj.items() if k not in ("profile", "extended")}
    rv = app.client.put(
        f"/api/{endpoint}/{obj['handle']}", json={**keep, **changes}, headers=headers
    )
    assert rv.status_code == 200, rv.json


# --- protection des personnes vivantes -----------------------------------------
@pytest.mark.parametrize("direction, person", [("ancetres", "I0001"), ("descendants", "I0009"), ("les-deux", "I0002")])
def test_living_hidden_by_default(racines, direction, person):
    document = preview(racines, person=person, direction=direction)
    whole = everything(document)
    for secret in ("Secret", "SECRET", "Léa", "Paul", "Villecach", "2010", "1980", "2005"):
        assert secret not in whole
    assert "Personne vivante" in whole
    assert document["summary"]["living_masked"] == 2


def test_living_not_in_pdf_metadata_or_file_name(racines):
    rv = racines.client.get(PDF, query_string={"person": "I0001"}, headers=racines.headers())
    assert rv.status_code == 200
    assert rv.data.startswith(b"%PDF-")
    assert "Secret" not in rv.headers["Content-Disposition"]
    assert "Ancetres-d-une-personne-vivante.pdf" in rv.headers["Content-Disposition"]
    title = re.search(rb"/Title <([0-9a-f]+)>", rv.data).group(1)
    title = bytes.fromhex(title.decode()).decode("utf-16")
    assert title == "Ancêtres d’une personne vivante"


def test_living_name_only(racines):
    document = preview(racines, person="I0001", living="nom")
    whole = everything(document)
    assert "1 SECRET Léa" in texts(document)
    for secret in ("Villecach", "2010", "1980", "2005"):
        assert secret not in whole
    assert document["summary"]["living_masked"] == 2


def test_living_shown_when_asked(racines):
    document = preview(racines, person="I0001", living="tout")
    found = texts(document)
    assert "° 3 mars 2010, Villecachée" in found
    assert "x 20 juin 2005, Villecachée" in found
    assert document["summary"]["living_masked"] == 0
    assert document["title"] == "Ancêtres de SECRET Léa"


# --- contenu -------------------------------------------------------------------
def test_ancestors_in_french_with_numbers(racines):
    document = preview(racines, person="I0002")
    found = texts(document)
    assert "2 DURAND Émile" in found and "3 DURAND Jeanne" in found
    assert "° vers 1890" in found
    assert "† entre 1950 et 1955" in found
    # baptême et inhumation à défaut de naissance et de décès
    assert "bapt. 1895, Vienne" in found
    assert "inh. avant 1960" in found
    assert "x 1er juin 1920, Grenoble" in found
    assert "Parents" in found and "Grands-parents" in found
    legend = found[-2]
    for label in ("° naissance", "bapt. baptême", "inh. inhumation", "† décès", "x mariage"):
        assert label in legend
    assert "av. avant" not in legend


def test_numbers_can_be_hidden(racines):
    found = texts(preview(racines, person="I0002", numbers=0))
    assert "DURAND Émile" in found
    assert "Sosa" not in " ".join(found)


def test_descendants_unions_and_spouses(racines):
    found = texts(preview(racines, person="I0007", direction="descendants", living="tout"))
    assert "DURAND Jeanne" in found
    assert "x1 1er juin 1920, Grenoble" in found
    assert "avec DURAND Émile (v. 1890 – 1950/1955)" in found
    assert "x2 SECOND Marc († 1970)" in found
    assert "x1" in found  # l'enfant est du premier mariage
    assert "Enfants" in found and "Arrière-petits-enfants" in found


def test_common_ancestor_developed_once(racines):
    document = preview(racines, person="I0002", per_page=6)
    found = texts(document)
    assert sum("DURAND Ancêtre" in t for t in found) == 2
    assert sum("DURAND Aïeul" in t for t in found) == 1
    assert "même page" in found


def test_side_and_generations(racines):
    father = texts(preview(racines, person="I0002", side="pere"))
    assert "2 DURAND Émile" in father and "3 DURAND Jeanne" not in father
    mother = preview(racines, person="I0002", side="mere", generations=2)
    assert "3 DURAND Jeanne" in texts(mother)
    assert "2 DURAND Émile" not in texts(mother)
    assert "7 DURAND Louis" not in " ".join(texts(mother))
    assert mother["summary"]["more"] is True
    assert mother["title"] == "Ancêtres du côté de la mère d’une personne vivante"


def test_person_without_relatives(racines):
    for direction in ("ancetres", "descendants"):
        document = preview(racines, person="I0010", direction=direction)
        assert document["summary"]["pages"] == 1
        assert document["summary"]["people"] == 1
        assert document["title"].endswith("d’ISOLÉ Seul")


def test_essentials_show_years_only(racines):
    found = texts(preview(racines, person="I0002", details=0))
    assert "v. 1890 – 1950/1955" in found
    assert "Grenoble" not in " ".join(found)


def test_both_directions_and_title(racines):
    document = preview(racines, person="I0007", direction="les-deux")
    titles = [page["title"] for page in document["pages"]]
    assert titles == ["Ancêtres de DURAND Henri", "Descendants de DURAND Henri"]
    assert document["title"] == "Ancêtres et descendants de DURAND Henri"
    document = preview(racines, person="I0007", direction="les-deux", title="  Pour   Mamie ")
    assert document["pages"][0]["title"] == "Pour Mamie : ancêtres"
    assert document["file_name"] == "Pour-Mamie.pdf"


def test_private_data(racines):
    update(racines, "people", "I0006", private=True)
    try:
        document = preview(racines, person="I0004")
        assert "Louis" not in everything(document)
        assert "2 Personne non communiquée" in texts(document)
        # la branche continue au-delà
        assert "4 DURAND Ancêtre" in texts(document)
        assert document["summary"]["private_masked"] == 1
        shown = preview(racines, person="I0004", private=1)
        assert "2 DURAND Louis" in texts(shown)
        # sans droit d'accès aux données privées, on ne peut pas les demander
        with racines.app.app_context():
            add_user(name="invite", password="789", role=ROLE_GUEST)
        rv = racines.client.post(
            "/api/token/", json={"username": "invite", "password": "789"}
        )
        guest = {"Authorization": f"Bearer {rv.json['access_token']}"}
        rv = racines.client.get(PREVIEW, query_string={"person": "I0004", "private": 1}, headers=guest)
        assert rv.status_code == 200 and "Louis" not in everything(rv.json)
    finally:
        update(racines, "people", "I0006", private=False)


def test_private_family_and_event(racines):
    headers = racines.headers(ROLE_OWNER)
    person = racines.client.get("/api/people/?gramps_id=I0004", headers=headers).json[0]
    birth = racines.client.get(
        f"/api/events/{person['event_ref_list'][0]['ref']}", headers=headers
    ).json
    update(racines, "families", "F0003", private=True)
    update(racines, "events", birth["gramps_id"], private=True)
    try:
        found = " ".join(texts(preview(racines, person="I0004")))
        assert "Louis" not in found and "1890" not in found
    finally:
        update(racines, "families", "F0003", private=False)
        update(racines, "events", birth["gramps_id"], private=False)


# --- accès et paramètres ---------------------------------------------------------
@pytest.mark.parametrize(
    "params",
    [
        {},
        {"person": "I0001", "per_page": 1},
        {"person": "I0001", "per_page": 50},
        {"person": "I0001", "per_page": "abc"},
        {"person": "I0001", "paper": "a0"},
        {"person": "I0001", "living": "oui"},
        {"person": "I0001", "direction": "haut"},
        {"person": "I0001", "photos": "2"},
        {"person": "I0001", "generations": 5000},
    ],
)
def test_bad_parameters(racines, params):
    assert "error" in preview(racines, 422, **params)


def test_unknown_person_and_anonymous(racines):
    assert "arbre" in preview(racines, 404, person="I999")["error"]["message"]
    for url in (PREVIEW, PDF):
        assert racines.client.get(url, query_string={"person": "I0001"}).status_code == 401


def test_too_big(racines, monkeypatch):
    monkeypatch.setattr(printing, "MAX_PAGES", 0)
    error = preview(racines, 422, person="I0002")["error"]
    assert error["type"] == "too_many_pages"
    monkeypatch.setattr(printing, "MAX_PAGES", 400)
    monkeypatch.setattr(data, "MAX_NODES", 2)
    assert preview(racines, 422, person="I0002")["error"]["type"] == "too_many_pages"


# --- photos -----------------------------------------------------------------------
def test_photo_of_dead_only():
    app = RacinesApp("Racines impression photos")
    try:
        headers = app.headers(ROLE_OWNER)
        people = app.client.get("/api/people/", headers=headers).json
        with_photo = [p for p in people if p["media_list"]]
        assert with_photo
        person = with_photo[0]["gramps_id"]
        shown = preview(app, person=person, living="tout", private=1, generations=1)
        assert len(shown["images"]) == 1
        image = next(iter(shown["images"].values()))
        raw = base64.b64decode(image.split(",")[1])
        assert Image.open(io.BytesIO(raw)).size == (photos.PIXELS, photos.PIXELS)
        params = {"person": person, "living": "tout", "private": 1, "generations": 1}
        rv = app.client.get(PDF, query_string=params, headers=headers)
        assert b"/Subtype /Image" in rv.data
        assert preview(app, person=person, living="tout", photos=0)["images"] == {}
    finally:
        app.close()


def test_masked_person_has_no_photo():
    reader = data.Reader(None, type("L", (), {"date_displayer": None})(), photo_key=lambda p: 1 / 0)
    reader.is_hidden_private = lambda obj: False
    reader.is_alive = lambda person: True
    person = type("P", (), {"handle": "a"})()
    reader.name = lambda p: "SECRET"
    assert reader.info(person) == Info("Personne vivante", "X", masked=True)


@pytest.mark.parametrize("mode", ["RGB", "L", "P", "RGBA", "I;16"])
def test_thumbnail_modes(mode):
    buffer = io.BytesIO()
    Image.new(mode, (50, 300)).save(buffer, "PNG")
    buffer.seek(0)
    result = Image.open(io.BytesIO(photos.make_thumbnail(buffer, (10, 10, 60, 40))))
    assert result.mode == "RGB" and result.size == (photos.PIXELS, photos.PIXELS)


# --- mise en page -------------------------------------------------------------------
def tree(depth, width, generation=1, count=None):
    """Un arbre complet : ``width`` branches par personne."""
    count = count or itertools.count(1)
    name = f"A{next(count)}"
    info = Info(f"DUPONT {name}", "M", Fact("°", "14 février 1752", "1752", "Lyon"))
    node = Node(name, info, generation, sosa=1)
    if generation < depth:
        node.branches = [
            tree(depth, width, generation + 1, count) for _ in range(width)
        ]
    return node


def boxes(page):
    """Les cases d'une feuille (les rectangles à bordure)."""
    return [i for i in page["items"] if i["t"] == "rect" and i["stroke"]]


@pytest.mark.parametrize("paper", ["a4", "a3"])
@pytest.mark.parametrize("orientation", ["paysage", "portrait"])
@pytest.mark.parametrize("direction", ["ancetres", "descendants"])
@pytest.mark.parametrize("shape", [(7, 2), (4, 5), (3, 14), (2, 60), (12, 1)])
def test_layout_invariants(paper, orientation, direction, shape):
    depth, width = shape
    root = tree(depth, width)
    for per_page in range(2, layout.max_per_page(paper, orientation) + 1):
        for detailed in (True, False):
            settings = layout.Settings(per_page, paper, orientation, detailed)
            pages = layout.layout_branch(Branch(root, direction), settings, "Titre")
            layout.finish(pages, settings, "légende", "note")
            page_width, page_height = settings.page_size
            names = set()
            for number, page in enumerate(pages, 1):
                rects = boxes(page)
                assert rects
                # jamais plus de générations que demandé
                assert len({r["x"] for r in rects}) <= per_page
                for item in page["items"]:
                    if item["t"] == "rect":
                        assert layout.MARGIN - 0.01 <= item["x"]
                        assert item["x"] + item["w"] <= page_width - layout.MARGIN + 0.01
                        assert item["y"] + item["h"] <= page_height - layout.MARGIN - 3
                    if item["t"] == "text" and item["bold"]:
                        names.update(re.findall(r"DUPONT (A\d*)$", item["text"]))
                    if item.get("page"):
                        assert 1 <= item["page"] <= len(pages)
                # deux cases d'une colonne ne se touchent jamais
                columns = {}
                for rect in rects:
                    columns.setdefault(rect["x"], []).append(rect)
                for column in columns.values():
                    column.sort(key=lambda r: r["y"])
                    for above, below in zip(column, column[1:]):
                        assert above["y"] + above["h"] < below["y"]
            expected = set()
            stack = [root]
            while stack:
                node = stack.pop()
                expected.add(node.key)
                stack.extend(node.branches)
            # personne n'est oublié
            assert names == expected


def test_continuation_references_lead_to_the_person():
    settings = layout.Settings(3)
    pages = layout.layout_branch(Branch(tree(5, 2), "ancetres"), settings, "Titre")
    tags = [i for i in pages[0]["items"] if i["t"] == "text" and i.get("page")]
    assert len([i for i in tags if "→" in i["text"] or i["text"] == "plus bas"]) == 4
    for tag in [i for i in tags if "→" in i["text"]]:
        page = pages[tag["page"] - 1]
        assert any("venant de la page 1" in i.get("text", "") for i in page["items"])


def test_one_page_when_it_fits():
    # 5 générations complètes d'ancêtres : une seule feuille A4, le classique
    settings = layout.Settings(5)
    pages = layout.layout_branch(Branch(tree(5, 2), "ancetres"), settings, "T")
    assert len(pages) == 1 and pages[0]["shortened"] is True
    pages = layout.layout_branch(Branch(tree(4, 2), "ancetres"), layout.Settings(), "T")
    assert len(pages) == 1 and pages[0]["shortened"] is False


def test_many_unions_stay_in_the_page():
    node = Node("A", Info("DUPONT Jean", "M"), 1)
    node.unions = [Union(f"CONJOINTE {i}", number=i) for i in range(1, 20)]
    pages = layout.layout_branch(Branch(node, "descendants"), layout.Settings(), "T")
    assert "et 13 autres unions" in [i.get("text") for i in pages[0]["items"]]


def test_max_per_page():
    assert layout.max_per_page("a4", "portrait") < layout.max_per_page("a4", "paysage")
    assert layout.max_per_page("a3", "paysage") >= 8


# --- texte --------------------------------------------------------------------------
def test_text_helpers():
    assert text.width("", 8) == 0
    assert text.width("AA", 8) == pytest.approx(2 * text.width("A", 8))
    assert text.shorten("LEFÈVRE Pierre", 8, 100) == "LEFÈVRE Pierre"
    short = text.shorten("LEFÈVRE Pierre", 8, 12)
    assert short.endswith("…") and text.width(short, 8) <= 12
    lines = text.wrap("un deux trois quatre cinq six", 8, 12, 2)
    assert len(lines) == 2 and all(text.width(line, 8) <= 12 for line in lines)
    # caractère absent de la police : translittéré, jamais un carré vide
    assert text.printable("北 Œuvré  ß") == "Bei Œuvré ß"


def test_of_person():
    assert layout.of_person(Info("ÉMERY Paul")) == "d’ÉMERY Paul"
    assert layout.of_person(Info("MARTIN Paul")) == "de MARTIN Paul"
    assert layout.of_person(Info("Personne vivante")) == "d’une personne vivante"


def test_file_name():
    assert printing.file_name("Ancêtres d’ÉMERY : <Zoé>/..\\") == "Ancetres-d-EMERY-Zoe.pdf"
    assert printing.file_name("???") == "Arbre.pdf"


# --- la couleur donnée aux bulles ----------------------------------------------
def test_bubble_color_on_paper(racines):
    headers = racines.headers(ROLE_OWNER)
    people = {
        p["gramps_id"]: p["handle"]
        for p in racines.client.get("/api/people/", headers=headers).json
    }

    def paint(gramps_id, color):
        url = f"/api/racines/people/{people[gramps_id]}/bubble"
        rv = racines.client.put(url, json={"color": color}, headers=headers)
        assert rv.status_code == 200, rv.json

    def colored(**params):
        document = preview(racines, person="I0001", direction="ancetres", **params)
        card, border = COLORS["bleu"]
        return [
            item
            for page in document["pages"]
            for item in page["items"]
            if item["t"] == "rect" and item["fill"] == card and item["stroke"] == border
        ]

    dead, alive = "I0004", "I0001"
    assert colored() == []
    try:
        paint(dead, "bleu")
        paint(alive, "bleu")
        # rien ne distingue une « Personne vivante » d'une autre
        assert len(colored()) == 1
        assert len(colored(living="nom")) == 2
        assert len(colored(living="tout")) == 2
    finally:
        paint(dead, "")
        paint(alive, "")


def test_group_colors_on_paper(racines):
    """Les certifiées d'une couleur, les autres d'une autre, comme à l'écran."""
    headers = racines.headers(ROLE_OWNER)
    people = {
        p["gramps_id"]: p["handle"]
        for p in racines.client.get("/api/people/", headers=headers).json
    }

    def fills(**params):
        document = preview(
            racines, person="I0001", direction="ancetres", living="tout", **params
        )
        cards = {card: key for key, (card, _) in COLORS.items()}
        return Counter(
            cards[item["fill"]]
            for page in document["pages"]
            for item in page["items"]
            if item["t"] == "rect" and item["fill"] in cards
        )

    url = f"/api/racines/people/{people['I0004']}"
    groups = {"certified_color": "or", "plain_color": "vert"}
    everybody = fills(**groups)
    assert set(everybody) == {"vert"}
    try:
        rv = racines.client.put(f"{url}/certification", headers=headers)
        assert rv.status_code == 200, rv.json
        assert fills() == {}
        assert fills(certified_color="or") == {"or": 1}
        assert fills(**groups) == {"or": 1, "vert": everybody["vert"] - 1}
        # la couleur donnée à une personne passe devant
        racines.client.put(f"{url}/bubble", json={"color": "rose"}, headers=headers)
        assert fills(**groups) == {"rose": 1, "vert": everybody["vert"] - 1}
    finally:
        racines.client.put(f"{url}/bubble", json={"color": ""}, headers=headers)
        racines.client.delete(f"{url}/certification", headers=headers)
    rv = racines.client.get(
        "/api/racines/print/preview?person=I0001&plain_color=fuchsia", headers=headers
    )
    assert rv.status_code == 422
