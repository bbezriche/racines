"""Textes RTF et dates révolutionnaires d'ELIE (personnes inventées)."""

import pytest
from gramps.gen.db.utils import make_database

from gramps_webapi.racines.gedcom.importer import build_report, import_gedcom
from gramps_webapi.racines.gedcom.tidy import republican_date, rtf_to_text, tidy_lines
from gramps_webapi.racines.gedcom.tokenizer import parse

HEAD = (
    "{\\rtf1\\ansi\\ansicpg1252\\deff0\\nouicompat\\deflang1036"
    "{\\fonttbl{\\f0\\fswiss\\fprq2\\fcharset0 Arial;}}\n"
    "{\\colortbl ;\\red45\\green45\\blue45;}\n"
    "{\\*\\generator Riched20 10.0.26100}\\viewkind4\\uc1 \n"
)


@pytest.mark.parametrize(
    "body,expected",
    [
        ("\\pard\\cf1\\f0\\fs17 Meunier\\par\n}", "Meunier"),
        ("\\pard D\\'e9c\\'e8s \\'e0 No\\'ebl\\par\n}", "Décès à Noël"),
        ("\\pard un\\par\n\\par\n\\par\n\\par\ndeux\\line trois\\par}", "un\n\ndeux\ntrois"),
        ("\\pard gras \\b fort\\b0  fin\\par}", "gras fort fin"),
        ("\\pard \\u8217?\\u233\\'e9t\\u-10179?\\u-8704?\\par}", "’ét😀"),
        ("\\pard\\uc0\\u339 uvre\\par}", "œuvre"),
        ("\\trowd\\cellx1\\pard\\intbl gauche\\cell droite\\cell\\row}", "gauche droite"),
        ("\\pard \\{a\\} 1\\~h x\\_y z\\-t C:\\\\img\\par}", "{a} 1\u00a0h x-y zt C:\\img"),
        ("\\pard \\ldblquote mot\\rdblquote\\tab\\bullet\\endash\\par}", "“mot” •–"),
        # un document coupé donne ce qu'on peut y lire
        ("\\pard Fin coup\\'e9e", "Fin coupée"),
        ("}}} reste", "reste"),
        ("\\pard\\par}", ""),
    ],
)
def test_rtf(body, expected):
    assert rtf_to_text(HEAD + body) == expected


def test_rtf_links():
    link = '{{\\field{\\*\\fldinst{HYPERLINK "%s"}}{\\fldrslt{\\ul\\cf1 %s}}}}\\f0 , fin\\par}'
    web = "https://archives.example.org/acte?n=3"
    assert rtf_to_text(HEAD + link % (web, "l'acte")) == f"l'acte ({web}), fin"
    assert rtf_to_text(HEAD + link % (web, web)) == f"{web}, fin"
    # un lien interne d'un site ne mène nulle part : son texte suffit
    assert rtf_to_text(HEAD + link % ("page?n=x", "Jean BON")) == "Jean BON, fin"


def test_rtf_other_code_page():
    rtf = "{\\rtf1\\ansi\\ansicpg1250 \\'b3\\'f3d\\'9f}"
    assert rtf_to_text(rtf) == "łódź"
    assert rtf_to_text("{\\rtf1\\ansicpg99999 \\'e9}") == "é"


@pytest.mark.parametrize(
    "value,expected",
    [
        ("@#DFRENCH R@ 29 FRIM An VI", "@#DFRENCH R@ 29 FRIM 6"),
        ("@#DFRENCH R@ 1 VEND an XIII", "@#DFRENCH R@ 1 VEND 13"),
        ("@#DFRENCH R@ An IX", "@#DFRENCH R@ 9"),
        ("@#DFRENCH R@ 3 MESS An 4", "@#DFRENCH R@ 3 MESS 4"),
        ("@#DFRENCH R@ 3 MESS 4", "@#DFRENCH R@ 3 MESS 4"),
        ("(an VI environ)", "(an VI environ)"),
    ],
)
def test_republican_dates(value, expected):
    assert republican_date(value) == expected


def _lines(level: int, tag: str, text: str) -> list[str]:
    first, *rest = text.split("\n")
    return [f"{level} {tag} {first}", *(f"{level + 1} CONT {t}" for t in rest)]


def test_tidy_lines_keeps_the_rest_and_the_numbering():
    long = "mot@exemple.org " * 60
    lines = [
        "0 @I1@ INDI",
        "1 NAME Rose /Petit/",
        *_lines(1, "OCCU", HEAD + "\\pard Meunier\\par\n\\'e9chevin\\par\n}"),
        "1 NOTE Texte simple",
        "2 CONT {\\rtf n'est pas au début}",
        "",
        "0 @N1@ NOTE " + (HEAD + "\\pard").replace("\n", " "),
        f"1 CONC  {long}\\par un \\par deux}}".replace("@", "@@"),
        "1 CHAN",
        "0 TRLR",
    ]
    before = list(lines)
    done = tidy_lines(lines)
    assert done.texts == 2 and done.dates == 0
    tree = parse(lines)
    person, note = tree.records[0], tree.records[1]
    assert person.children[1].full_value == "Meunier, échevin"
    assert person.children[2].full_value == "Texte simple\n{\\rtf n'est pas au début}"
    assert note.xref == "@N1@"
    assert note.full_value.replace("@@", "@") == f"{long.strip()}\nun\ndeux"
    assert note.children[-1].tag == "CHAN"
    assert max(map(len, lines)) < 255
    for text in ("1 NOTE Texte simple", "1 CHAN", "0 TRLR"):
        assert done.numbers[before.index(text) + 1] == lines.index(text) + 1


def test_import_shows_plain_text():
    ged = "\r\n".join(
        [
            "0 HEAD",
            "1 SOUR ELIE (R)",
            "1 GEDC",
            "2 VERS 5.5",
            "1 CHAR ANSI",
            "0 @I1@ INDI",
            "1 NAME Rose /Petit/",
            "1 BIRT",
            "2 DATE @#DFRENCH R@ 29 FRIM An VI",
            "2 NOTE @T1@",
            *_lines(1, "OCCU", HEAD + "\\pard Fermi\\'e8re\\par\n}"),
            "0 @T1@ NOTE",
            *("1 CONC " + (HEAD + "\\pard Vu aux archives\\par\n}")).replace(
                "\n", "\r\n1 CONT "
            ).split("\r\n"),
            "0 TRLR",
            "",
        ]
    )
    db = make_database("sqlite")
    db.load(":memory:")
    result = import_gedcom(db, ged.encode("cp1252"))
    report = build_report(result, "r", "elie.ged")
    assert report["summary"]["lost"] == 0
    texts = [w["message_fr"] for w in report["warnings"]]
    assert any(t.startswith("2 texte(s) mis en forme") for t in texts)
    assert any(t.startswith("1 date(s) du calendrier") for t in texts)
    events = {str(e.get_type()): e for e in db.iter_events()}
    assert events["Occupation"].get_description() == "Fermière"
    date = events["Birth"].get_date_object()
    assert (date.get_year(), date.get_month(), date.get_day()) == (6, 3, 29)
    assert date.to_calendar("gregorian").get_ymd() == (1797, 12, 19)
    assert "Vu aux archives" in [n.get() for n in db.iter_notes()]
    assert not any("rtf" in n.get() for n in db.iter_notes())
