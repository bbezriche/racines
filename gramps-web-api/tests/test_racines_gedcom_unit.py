"""Tests unitaires du paquet racines.gedcom."""

from pathlib import Path

import pytest
from gramps.gen.db.utils import make_database
from gramps.gen.lib import Date
from gramps.gen.proxy import LivingProxyDb
from gramps.gen.user import User
from gramps.plugins.export.exportgedcom import export_data

from gramps_webapi.racines.gedcom import compare, encoding, rawstore, tokenizer
from gramps_webapi.racines.gedcom.exporter import (
    collect_raw_entries,
    export_gedcom,
    export_gedcom_text,
    postprocess_file,
    postprocess_text,
    protected_ids,
)
from gramps_webapi.racines.gedcom.importer import (
    RacinesGedcomParser,
    build_report,
    date_years,
    file_stats,
    import_gedcom,
    unknown_tags,
)

CORPUS = Path(__file__).resolve().parents[2] / "tools" / "gedcom-bench" / "corpus"

HEAD = "0 HEAD\r\n1 GEDC\r\n2 VERS 5.5.1\r\n2 FORM LINEAGE-LINKED\r\n"


def _db():
    db = make_database("sqlite")
    db.load(":memory:")
    return db


# --------------------------------------------------------------------------
# Jeu de caractères
# --------------------------------------------------------------------------


def _ged(char: str | None, body: str) -> str:
    text = HEAD
    if char:
        text += f"1 CHAR {char}\r\n"
    return text + body + "0 TRLR\r\n"


BODY = "0 @I1@ INDI\r\n1 NAME Benoîte /BŒUF/\r\n1 NOTE l’œuvre de François, « été »\r\n"


@pytest.mark.parametrize(
    "char,codec,expected",
    [
        ("ANSI", "cp1252", "cp1252"),
        (None, "cp1252", "cp1252"),
        ("ANSEL", "cp1252", "cp1252"),  # annoncé ANSEL, écrit en Windows-1252
        ("UTF-8", "cp1252", "cp1252"),  # annoncé UTF-8, écrit en Windows-1252
        ("ANSI", "utf-8", "utf-8"),  # annoncé ANSI, écrit en UTF-8
        ("IBMPC", "cp850", "cp850"),
    ],
)
def test_detect_real_charset(char, codec, expected):
    body = BODY if codec != "cp850" else "0 @I1@ INDI\r\n1 NAME Benoîte /FAURÉ/\r\n"
    data = _ged(char, body).encode(codec, errors="strict")
    result = encoding.detect(data)
    assert result.encoding == expected
    text = "\n".join(result.lines)
    assert "Benoîte /BŒUF/" in text if codec != "cp850" else "Benoîte /FAURÉ/" in text
    if codec == "cp1252":
        assert "l’œuvre de François, « été »" in text
    assert result.replaced_chars == 0


def test_detect_warns_when_declared_differs():
    result = encoding.detect(_ged("ANSEL", BODY).encode("cp1252"))
    assert any("en réalité" in w for w in result.warnings)
    result = encoding.detect(_ged(None, BODY).encode("cp1252"))
    assert any("n'indique pas" in w for w in result.warnings)
    result = encoding.detect(_ged("KLINGON", BODY).encode("cp1252"))
    assert any("inconnu" in w for w in result.warnings)


def test_detect_bom_and_utf16():
    text = _ged("UTF-8", BODY)
    result = encoding.detect(b"\xef\xbb\xbf" + text.encode("utf-8"))
    assert result.encoding == "utf-8-sig" and result.bom
    result = encoding.detect(text.replace("UTF-8", "UNICODE").encode("utf-16"))
    assert result.encoding == "utf-16"
    assert "Benoîte /BŒUF/" in "\n".join(result.lines)


def test_detect_real_ansel():
    data = (CORPUS / "ansel-reel.ged").read_bytes()
    result = encoding.detect(data)
    assert result.encoding == "ansel"
    text = "\n".join(result.lines)
    assert "Hélène /LŒUILLET/" in text
    assert "sœur de Zoë" in text
    assert result.warnings == []


def test_ansel_invalid_bytes_are_counted():
    text, errors = encoding._decode_ansel(b"abc\xff\xe2")
    assert errors == 2
    assert text.startswith("abc")


def test_ascii_and_line_endings():
    result = encoding.detect(b"0 HEAD\r1 CHAR ASCII\r0 TRLR\r")
    assert result.encoding == "ascii"
    assert result.lines == ["0 HEAD", "1 CHAR ASCII", "0 TRLR"]
    assert result.label == "ASCII (sans accents)"
    assert encoding.declared_charset(b"0 HEAD\n0 TRLR\n") is None


# --------------------------------------------------------------------------
# Découpage
# --------------------------------------------------------------------------


def test_tokenizer_tree_and_values():
    lines = [
        "0 @N1@ NOTE Début",
        "1 CONC  suite",
        "1 CONT ligne 2",
        "0 @I1@ INDI",
        "1 BIRT",
        "2 DATE ABT 1450",
        "",
        "0 TRLR",
    ]
    ged = tokenizer.parse(lines)
    assert [r.tag for r in ged.records] == ["NOTE", "INDI", "TRLR"]
    assert ged.records[0].full_value == "Début suite\nligne 2"
    date = ged.by_line[6]
    assert date.path == ("INDI", "BIRT", "DATE")
    assert date.record.xref == "@I1@"
    assert [a.tag for a in date.ancestors()] == ["BIRT", "INDI"]
    assert ged.blank_lines == 1
    assert ged.by_xref()["@I1@"].tag == "INDI"
    assert ged.records[0].subtree_lines(2) == [
        "2 @N1@ NOTE Début",
        "3 CONC  suite",
        "3 CONT ligne 2",
    ]


def test_repair_lines_without_level():
    lines = ["0 @I1@ INDI", "1 NOTE début", "suite sans niveau", "2 CONT x", "0 TRLR"]
    repairs = tokenizer.repair_lines(lines)
    assert repairs == [(3, "suite sans niveau", "2 CONT suite sans niveau")]
    assert lines[2] == "2 CONT suite sans niveau"
    assert tokenizer.parse_line("pas une ligne") is None


# --------------------------------------------------------------------------
# Comparaison et conservation
# --------------------------------------------------------------------------


def test_normalizers():
    assert compare.normalize_date("ABT 0450") == "ABT 450"
    assert compare.normalize_date("(vers 1650)") == "VERS 1650"
    assert compare.normalize_path("C:\\Photos\\A.JPG") == "/photos/a.jpg"
    assert compare.is_pointer("@I1@")
    assert not compare.is_pointer("@#DFRENCH R@ 1 VEND 2")


@pytest.mark.parametrize(
    "original, exported",
    [
        ("Albert Augustus Charles//", "Albert Augustus Charles"),
        ("Albert Augustus Charles//", "Albert Augustus Charles //"),
        ("Henry William Frederick/Windsor/", "Henry William Frederick /Windsor/"),
        ('Alexandra of_Denmark "Alix"//', 'Alexandra of_Denmark "Alix"'),
        ("/LEFÈVRE/ Pierre", "/LEFÈVRE/ Pierre"),
        ("Jean /DUPONT/  Jr", "Jean /DUPONT/ Jr"),
    ],
)
def test_normalize_name_equivalent_forms(original, exported):
    """Formes équivalentes d'un même nom (fichiers PAF comme royal92.ged)."""
    assert compare.normalize_name(original) == compare.normalize_name(exported)


def test_normalize_name_keeps_real_differences():
    assert compare.normalize_name("Jean /DUPONT/") != compare.normalize_name("Jean /DURAND/")
    assert compare.normalize_name("Jean /DUPONT/") != compare.normalize_name("Jean DUPONT")


def test_note_text_roundtrip():
    entry = rawstore.RawEntry(record_tag="INDI", export_id="I0001")
    entry.blocks.append(
        rawstore.RawBlock(
            anchor=[("BIRT", "", 0)], lines=["2 ASSO @I0002@", "3 RELA Parrain"]
        )
    )
    entry.blocks.append(rawstore.RawBlock(anchor=[], lines=["1 _SOSA 8"]))
    text = rawstore.note_text(entry)
    parsed = rawstore.parse_note_text(text)
    assert parsed is not None
    assert parsed.export_id == "I0001"
    assert parsed.blocks[0].anchor == [("BIRT", "", 0)]
    assert parsed.blocks[0].lines == ["2 ASSO @I0002@", "3 RELA Parrain"]
    assert parsed.blocks[1].lines == ["1 _SOSA 8"]


@pytest.mark.parametrize(
    "text",
    [
        "texte sans marque",
        f"{rawstore.MAGIC}\n2 ASSO",
        f"{rawstore.MAGIC}\n@@OBJET INDI",
        f"{rawstore.MAGIC}\n@@ANCRE []",
        f"{rawstore.MAGIC}\n@@OBJET INDI I1\n@@ANCRE pas du json",
        f"{rawstore.MAGIC}\n@@OBJET INDI I1\n1 _X sans ancre",
    ],
)
def test_parse_note_text_rejects_damaged_notes(text):
    assert rawstore.parse_note_text(text) is None


def test_remap_line():
    xmap = {"@I2@": "@I0002@"}
    assert rawstore.remap_line("2 ASSO @I2@", xmap) == "2 ASSO @I0002@"
    assert rawstore.remap_line("2 ASSO @I9@", xmap) == "2 ASSO @I9@"
    assert rawstore.remap_line("2 NOTE texte", xmap) == "2 NOTE texte"


def test_rename_custom_events_and_graft():
    ged = tokenizer.parse(
        [
            "0 @I1@ INDI",
            "1 EVEN 8",
            "2 TYPE _SOSA",
            "1 EVEN",
            "2 TYPE Testament",
            "0 TRLR",
        ]
    )
    assert rawstore.rename_custom_events(ged) == 1
    entry = rawstore.RawEntry(record_tag="INDI", export_id="I1")
    entry.blocks.append(
        rawstore.RawBlock(anchor=[("NOPE", "", 0)], lines=["5 _X a", "6 _Y b"])
    )
    entry.blocks.append(rawstore.RawBlock(anchor=[("_SOSA", "8", 0)], lines=["2 _Z c"]))
    absent = rawstore.RawEntry(record_tag="INDI", export_id="I404")
    absent.blocks.append(rawstore.RawBlock(anchor=[], lines=["1 _W"]))
    exact, approx, stale = rawstore.apply_entries(ged, [(entry, None), (absent, None)])
    assert (exact, approx, stale) == (1, 1, 0)
    assert rawstore.serialize(ged).splitlines() == [
        "0 @I1@ INDI",
        "1 _SOSA 8",
        "2 _Z c",
        "1 EVEN",
        "2 TYPE Testament",
        "1 _X a",
        "2 _Y b",
        "0 TRLR",
    ]


def test_date_years():
    assert date_years("ABT 1450") == [1450]
    assert date_years("BET 1498 AND 1502") == [1498, 1502]
    assert date_years("@#DFRENCH R@ 3 PLUV 0007") == [1798]
    assert date_years("@#DFRENCH R@ COMP 0011") == [1802]
    assert date_years("@#DJULIAN@ 12 MAR 1498") == [1498]
    assert date_years("12 MAR") == []
    assert date_years("1 JAN 1700/01") == [1700]


# --------------------------------------------------------------------------
# Import complet
# --------------------------------------------------------------------------


def test_parser_still_intercepts_gramps_messages():
    """Garde-fou : la redéfinition de la méthode privée de Gramps agit encore."""
    assert "_GedcomParser__add_msg" in vars(RacinesGedcomParser)
    data = (_ged("UTF-8", "0 @I1@ INDI\r\n1 NAME A /B/\r\n2 _UGVN A\r\n")).encode()
    db = _db()
    result = import_gedcom(db, data)
    problems = [m for m in result.messages if m[1] == 8]
    assert problems, result.messages
    assert result.fates[8].status == compare.RAW
    # pas de note « GEDCOM import » de Gramps : remplacée par la note Racines
    types = [str(n.get_type()) for n in db.iter_notes()]
    assert types == [rawstore.RAW_NOTE_TYPE]


def test_import_elie_content():
    db = _db()
    result = import_gedcom(db, (CORPUS / "elie-6.2-ansi-cp1252.ged").read_bytes())
    people = {p.gramps_id: p for p in db.iter_people()}
    assert len(people) == 9
    surnames = {p.get_primary_name().get_surname() for p in people.values()}
    assert "LEFÈVRE" in surnames
    notes = "\n".join(n.get() for n in db.iter_notes())
    assert "chef-d’œuvre" in notes
    assert "Œillet" in notes
    assert "Claude /BŒUF/" in notes
    # calendrier républicain gardé comme tel
    calendars = {
        db.get_event_from_handle(ref.ref).get_date_object().get_calendar()
        for p in people.values()
        for ref in p.get_event_ref_list()
    }
    assert Date.CAL_FRENCH in calendars
    # chemin Windows d'origine gardé sur le média
    media = list(db.iter_media())
    assert len(media) == 1
    attrs = {str(a.get_type()): a.get_value() for a in media[0].get_attribute_list()}
    assert any("Photos" in v and v.startswith("C:") for v in attrs.values())
    # un import n'efface pas la date de dernière modification d'ELIE
    stats = file_stats(result.original)
    assert stats["source_software"] == "ELIE 6.2"
    assert stats["date_range"] == {"min": 1470, "max": 1871}
    tags = {t["tag"] for t in unknown_tags(result.original, result.fates)}
    assert {"_UGVN", "_SOSA", "ASSO", "RESN"} <= tags
    report = build_report(result, "id", "f.ged")
    assert report["summary"]["lost"] == 0
    assert report["header"][0] == "0 HEAD"


def test_export_gedcom_file_and_collect(tmp_path):
    db = _db()
    import_gedcom(db, (CORPUS / "balises-inconnues.ged").read_bytes())
    entries, note_ids = collect_raw_entries(db)
    assert entries and note_ids
    path = tmp_path / "sortie.ged"
    stats = export_gedcom(db, str(path))
    text = path.read_text(encoding="utf-8")
    assert "4 _NOTE2 détail au quatrième niveau" in text
    assert "0 @X1@ _TODO Vérifier la date du mariage" in text
    assert stats["blocks_approx"] == 0
    raw = export_gedcom_text(db, postprocess=False)
    assert "@@RACINES-GEDCOM" in raw  # sans réécriture, la note brute sortirait
    assert "@@RACINES-GEDCOM" not in postprocess_text(db, raw)[0]


def test_malformed_and_repaired_lines_are_reported():
    db = _db()
    result = import_gedcom(db, (CORPUS / "notes-longues.ged").read_bytes())
    report = build_report(result, "id", "f.ged")
    assert len(result.repairs) == 2
    assert sum(1 for w in report["warnings"] if "coupée" in w["message_fr"]) == 2
    notes = "\n".join(n.get() for n in db.iter_notes())
    assert "la suite est sur une ligne sans niveau ni CONT" in notes


def test_report_counts_lost_lines():
    db = _db()
    result = import_gedcom(db, (CORPUS / "unions-adoptions.ged").read_bytes())
    result.fates[9] = compare.LineFate(compare.RAW)
    result.lost_lines.add(9)
    result.original.malformed.append((999, "???"))
    report = build_report(result, "id", "f.ged")
    assert report["summary"]["lost"] == 2
    levels = [w["level"] for w in report["warnings"]]
    assert levels.count("erreur") == 2


def test_postprocess_leaves_unparsable_export_untouched():
    db = _db()
    text = "0 HEAD\n1 NOTE x\nligne sans niveau\n0 TRLR\n"
    assert postprocess_text(db, text) == (
        text,
        {
            "renamed_events": 0,
            "blocks_exact": 0,
            "blocks_approx": 0,
            "blocks_stale": 0,
            "living_families": 0,
        },
    )


def test_original_line_replaces_gramps_version_until_edited():
    """Une date que Gramps réécrit est rendue telle quelle… sauf si on la corrige."""
    from gramps.gen.db import DbTxn

    db = _db()
    import_gedcom(db, (CORPUS / "dates-incertaines.ged").read_bytes())
    text = export_gedcom_text(db)
    assert "2 DATE BET @#DJULIAN@ 1570 AND @#DGREGORIAN@ 1590" in text
    assert "<julian>" not in text  # pas de doublon avec la version de Gramps
    person = next(p for p in db.iter_people() if p.gramps_id == "I0004")
    event = next(
        db.get_event_from_handle(r.ref)
        for r in person.get_event_ref_list()
        if str(db.get_event_from_handle(r.ref).get_type()) == "Death"
    )
    date = Date()
    date.set_yr_mon_day(1580, 5, 2)
    event.set_date_object(date)
    with DbTxn("correction", db) as trans:
        db.commit_event(event, trans)
    _ged_text, stats = postprocess_text(db, export_gedcom_text(db, postprocess=False))
    assert stats["blocks_stale"] == 1
    assert "1570 AND" not in _ged_text
    assert "2 DATE 2 MAY 1580" in _ged_text


def test_note_text_keeps_replacement():
    entry = rawstore.RawEntry(record_tag="INDI", export_id="I1")
    entry.blocks.append(
        rawstore.RawBlock(
            anchor=[("DEAT", "", 0)], lines=["2 DATE 1700/01"], replaces="1 JAN 1701"
        )
    )
    parsed = rawstore.parse_note_text(rawstore.note_text(entry))
    assert parsed is not None and parsed.blocks[0].replaces == "1 JAN 1701"
    damaged = f"{rawstore.MAGIC}\n@@OBJET INDI I1\n@@ANCRE []\n@@REMPLACE {{pas json"
    assert rawstore.parse_note_text(damaged) is None
    assert rawstore.parse_note_text(f'{rawstore.MAGIC}\n@@REMPLACE "x"') is None


def test_elie_corpus_has_a_duplicate_pair():
    """Le scénario de bout en bout fusionne un doublon du corpus ELIE."""
    from gramps_webapi.racines.duplicates.engine import (
        PlaceNames,
        find_duplicates,
        load_records,
    )

    db = _db()
    import_gedcom(db, (CORPUS / "elie-6.2-ansi-cp1252.ged").read_bytes())
    ids = {p.handle: p.gramps_id for p in db.iter_people()}
    pairs = find_duplicates(load_records(db), PlaceNames(db), threshold=0.7)
    found = [{ids[p["handle1"]], ids[p["handle2"]]} for p in pairs]
    assert {"I0001", "I0009"} in found


def test_suggested_home_person():
    """Régression : après import, « Voir mon arbre » montrait un arbre vide
    faute de personne de départ."""
    from gramps_webapi.racines.gedcom.importer import suggest_home_person

    db = _db()
    result = import_gedcom(db, (CORPUS / "elie-6.2-ansi-cp1252.ged").read_bytes())
    # Pierre LEFÈVRE porte le plus petit Sosa (4) du fichier
    gid = suggest_home_person(result)
    person = db.get_person_from_gramps_id(gid)
    assert person.get_primary_name().get_first_name() == "Pierre"
    assert build_report(result, "id", "f.ged")["suggested_home_person"] == gid
    # sans Sosa : la première personne du fichier
    db = _db()
    result = import_gedcom(db, (CORPUS / "unions-adoptions.ged").read_bytes())
    first = next(r for r in result.original.records if r.tag == "INDI")
    assert suggest_home_person(result) == result.xref_map[first.xref].strip("@")


# --------------------------------------------------------------------------
# Personnes vivantes : les lignes d'origine ne doivent rien faire ressortir
# --------------------------------------------------------------------------

VIVANTS = (
    "0 @I1@ INDI\r\n1 NAME Charles /VIVANT/\r\n1 SEX M\r\n1 BIRT\r\n2 DATE 14 NOV 1948\r\n"
    "1 _SURN_SECRET secret-de-vivant\r\n1 FAMS @F1@\r\n"
    "0 @I2@ INDI\r\n1 NAME Diana /VIVANTE/\r\n1 SEX F\r\n1 BIRT\r\n2 DATE 1 JUL 1951\r\n"
    "1 FAMS @F1@\r\n"
    "0 @I3@ INDI\r\n1 NAME Albert /ANCIEN/\r\n1 SEX M\r\n1 BIRT\r\n2 DATE 26 AUG 1819\r\n"
    "1 DEAT\r\n2 DATE 14 DEC 1861\r\n1 _SURN_SECRET souvenir-ancien\r\n1 FAMS @F2@\r\n"
    "0 @I4@ INDI\r\n1 NAME Victoria /ANCIENNE/\r\n1 SEX F\r\n1 BIRT\r\n2 DATE 24 MAY 1819\r\n"
    "1 DEAT\r\n2 DATE 22 JAN 1901\r\n1 FAMS @F2@\r\n"
    "0 @F1@ FAM\r\n1 HUSB @I1@\r\n1 WIFE @I2@\r\n1 DIV Y\r\n1 _UID famille-vivante\r\n"
    "0 @F2@ FAM\r\n1 HUSB @I3@\r\n1 WIFE @I4@\r\n1 DIV N\r\n1 _UID famille-ancienne\r\n"
)


def _export_with(db, tmp_path, living_mode):
    from gramps_webapi.api.export import ExportOptions

    options = ExportOptions()
    options.living = living_mode
    options.current_year = 2026
    path = tmp_path / f"export-{living_mode}.ged"
    assert export_data(db, str(path), User(), options)
    postprocess_file(db, str(path), options)
    return path.read_text(encoding="utf-8")


@pytest.mark.parametrize(
    "mode",
    [
        LivingProxyDb.MODE_REPLACE_COMPLETE_NAME,
        LivingProxyDb.MODE_INCLUDE_LAST_NAME_ONLY,
        LivingProxyDb.MODE_EXCLUDE_ALL,
    ],
)
def test_protected_export_does_not_leak_original_lines(tmp_path, mode):
    """Un export « vivants protégés » ne réécrit pas les lignes d'origine des
    vivants (ni le divorce d'un couple vivant), mais garde celles des morts."""
    db = _db()
    import_gedcom(db, _ged("UTF-8", VIVANTS).encode("utf-8"))
    text = _export_with(db, tmp_path, mode)
    assert "secret-de-vivant" not in text
    assert "famille-vivante" not in text
    assert "1 DIV Y" not in text
    assert "1948" not in text and "1951" not in text
    assert "Charles" not in text and "Diana" not in text
    # les ancêtres décédés sortent intacts, lignes d'origine comprises
    assert "souvenir-ancien" in text
    assert "famille-ancienne" in text
    assert "1 DIV N" in text
    assert "Albert" in text and "14 DEC 1861" in text


def test_full_export_keeps_everything(tmp_path):
    db = _db()
    import_gedcom(db, _ged("UTF-8", VIVANTS).encode("utf-8"))
    text = _export_with(db, tmp_path, LivingProxyDb.MODE_INCLUDE_ALL)
    for expected in ("secret-de-vivant", "famille-vivante", "1 DIV Y", "Charles", "14 NOV 1948"):
        assert expected in text


def test_protected_ids_without_filter_is_empty():
    db = _db()
    import_gedcom(db, _ged("UTF-8", VIVANTS).encode("utf-8"))
    assert protected_ids(db, None) == (set(), set())
