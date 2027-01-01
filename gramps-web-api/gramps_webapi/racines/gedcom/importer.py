"""Import GEDCOM sans perte silencieuse, avec rapport de migration.

Étapes :

1. détection du jeu de caractères réel et réécriture en UTF-8 (``encoding``),
   réparation des lignes coupées sans ``CONT`` ;
2. import par le lecteur de Gramps (``RacinesGedcomParser``, sous-classe qui
   relève les lignes ignorées au lieu d'en faire des notes « GEDCOM import ») ;
3. export de contrôle et comparaison ligne à ligne (``compare``) ;
4. conservation brute de tout ce qui n'a pas été repris (``rawstore``) ;
5. second export, complet, pour vérifier que chaque ligne conservée est bien
   réécrite : ce qui ne l'est pas est compté « perdu » dans le rapport.

Voir ``docs/adr/0004-balises-inconnues.md``.
"""

from __future__ import annotations

import os
import re
import tempfile
import time
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any

from gramps.gen.const import GRAMPS_LOCALE as glocale
from gramps.gen.db import DbTxn
from gramps.gen.db.base import DbWriteBase
from gramps.gen.lib import Attribute, AttributeType, Note, NoteType
from gramps.gen.user import User
from gramps.plugins.lib.libgedcom import GedcomParser, GedcomStageOne
from gramps.plugins.lib.libmixin import DbMixin

from . import compare, rawstore
from .encoding import DecodedGedcom, detect
from .exporter import export_gedcom_text
from .tidy import Tidied, tidy_lines
from .tokenizer import CONT_TAGS, GedFile, parse, repair_lines

_ = glocale.translation.gettext

# Messages de Gramps qui signifient « cette ligne n'a pas été reprise ».
_DROPPED = {
    _("Line ignored as not understood"),
    _("Tag recognized but not supported"),
    _("Skipped subordinate line"),
    _("Unknown tag"),
    _("REFN ignored"),
    _("A second PLAC ignored"),
    _("Multiple FILE in a single OBJE ignored"),
    _("Only one phone number supported"),
    _("Empty note ignored"),
}

_RECORD_MAPS = {
    "INDI": "pid_map",
    "FAM": "fid_map",
    "SOUR": "sid_map",
    "OBJE": "oid_map",
    "REPO": "rid_map",
    "NOTE": "nid_map",
}

EVENT_TAGS = {
    "BIRT",
    "CHR",
    "BAPM",
    "DEAT",
    "BURI",
    "CREM",
    "ADOP",
    "BARM",
    "BASM",
    "BLES",
    "CHRA",
    "CONF",
    "FCOM",
    "ORDN",
    "NATU",
    "EMIG",
    "IMMI",
    "CENS",
    "PROB",
    "WILL",
    "GRAD",
    "RETI",
    "EVEN",
    "MARR",
    "MARB",
    "MARC",
    "MARL",
    "MARS",
    "DIV",
    "DIVF",
    "ENGA",
    "ANUL",
    "RESI",
    "OCCU",
    "EDUC",
    "RELI",
    "TITL",
    "PROP",
    "NATI",
    "CAST",
    "DSCR",
    "IDNO",
    "SSN",
    "NCHI",
    "NMR",
}

MEDIA_ORIGINAL_PATH = "Chemin d'origine du fichier"


class RacinesGedcomParser(GedcomParser):
    """Lecteur GEDCOM de Gramps qui relève les lignes qu'il écarte.

    Seule ``__add_msg`` (méthode privée, d'où son nom « mangé ») est
    redéfinie : chaque message lié à une ligne est enregistré avec son
    numéro, et il n'est plus recopié dans une note « GEDCOM import » (le
    rapport Racines et les notes « GEDCOM d'origine » le remplacent).
    """

    def __init__(self, *args, **kwargs):
        self.racines_messages: list[tuple[str, int | None, str]] = []
        super().__init__(*args, **kwargs)

    def _GedcomParser__add_msg(self, problem, line=None, state=None):
        if not hasattr(self, "racines_messages"):
            self.racines_messages = []
        if problem:
            text = ""
            lineno = None
            if line is not None:
                lineno = line.line
                text = f"{line.level} {line.token_text} {line.data}"
            self.racines_messages.append((problem.strip(), lineno, text))
        super()._GedcomParser__add_msg(problem, line, None)


@dataclass
class ImportResult:
    """Résultat brut d'un import (avant mise en forme du rapport)."""

    decoded: DecodedGedcom
    original: GedFile
    repairs: list[tuple[int, str, str]]
    xref_map: dict[str, str]
    record_map: dict[int, str]
    messages: list[tuple[str, int | None, str]]
    fates: dict[int, compare.LineFate]
    stored_lines: set[int] = field(default_factory=set)
    lost_lines: set[int] = field(default_factory=set)
    tidied: Tidied = field(default_factory=Tidied)
    people_imported: int = 0
    duration_s: float = 0.0


def run_gramps_parser(db: DbWriteBase, path: str) -> RacinesGedcomParser:
    """Importe le fichier UTF-8 préparé avec le lecteur de Gramps."""
    # comme importgedcom.importData : le lecteur a besoin des méthodes find_*
    if DbMixin not in db.__class__.__bases__:
        db.__class__.__bases__ = (DbMixin,) + db.__class__.__bases__
    with open(path, "rb") as ifile:
        stage_one = GedcomStageOne(ifile)
        stage_one.parse()
        ifile.seek(0)
        parser = RacinesGedcomParser(db, ifile, path, User(), stage_one, None, None)
        read_only = db.readonly
        db.readonly = False
        try:
            parser.parse_gedcom_file(False)
        finally:
            db.readonly = read_only
    return parser


def _xref_map(parser: RacinesGedcomParser, original: GedFile) -> tuple[dict, dict]:
    xref_map: dict[str, str] = {}
    for attr in _RECORD_MAPS.values():
        for key, gid in getattr(parser, attr).map().items():
            xref_map.setdefault(f"@{key}@", f"@{gid}@")
    record_map: dict[int, str] = {}
    # Gramps ne garde qu'un auteur (celui cité par HEAD.SUBM, sinon le
    # premier) : les autres SUBM sont conservés tels quels
    head = original.head()
    main_subm = None
    if head is not None:
        main_subm = next(
            (c.value.strip() for c in head.children if c.tag == "SUBM"), None
        )
    subms = [rec for rec in original.records if rec.tag == "SUBM"]
    if subms and main_subm not in {rec.xref for rec in subms}:
        main_subm = subms[0].xref
    for rec in subms:
        if rec.xref == main_subm or (rec.xref is None and rec is subms[0]):
            if rec.xref:
                xref_map[rec.xref] = "@SUBM@"
            record_map[rec.lineno] = "@SUBM@"
    return xref_map, record_map


def _dropped_lines(messages, original: GedFile) -> set[int]:
    flagged: set[int] = set()
    for problem, lineno, _text in messages:
        if lineno is None or problem not in _DROPPED:
            continue
        node = original.by_line.get(lineno)
        if node is None:
            continue
        for sub in node.walk():
            flagged.add(sub.lineno)
    return flagged


def _object_for(db: DbWriteBase, tag: str, gramps_id: str):
    getter = {
        "INDI": db.get_person_from_gramps_id,
        "FAM": db.get_family_from_gramps_id,
        "SOUR": db.get_source_from_gramps_id,
        "OBJE": db.get_media_from_gramps_id,
        "REPO": db.get_repository_from_gramps_id,
    }.get(tag)
    return getter(gramps_id) if getter else None


def _commit(db: DbWriteBase, tag: str, obj, trans) -> None:
    {
        "INDI": db.commit_person,
        "FAM": db.commit_family,
        "SOUR": db.commit_source,
        "OBJE": db.commit_media,
        "REPO": db.commit_repository,
    }[tag](obj, trans, change_time=obj.get_change_time())


def store_raw_entries(
    db: DbWriteBase, entries: list[rawstore.RawEntry], trans
) -> set[int]:
    """Crée les notes « GEDCOM d'origine » ; renvoie les lignes rangées."""
    stored: set[int] = set()
    for entry in entries:
        note = Note()
        note.set(rawstore.note_text(entry))
        note_type = NoteType()
        note_type.set((NoteType.CUSTOM, rawstore.RAW_NOTE_TYPE))
        note.set_type(note_type)
        db.add_note(note, trans)
        if entry.export_id and entry.record_tag in rawstore.RECORD_OBJECTS:
            obj = _object_for(db, entry.record_tag, entry.export_id)
            if obj is not None:
                obj.add_note(note.handle)
                _commit(db, entry.record_tag, obj, trans)
        for block in entry.blocks:
            stored.update(block.linenos)
    return stored


def _keep_media_paths(db, original: GedFile, fates, xref_map, trans) -> None:
    """Garde le chemin Windows d'origine d'un média dont Gramps a changé le chemin."""
    for rec in original.records:
        if rec.tag != "OBJE" or not rec.xref:
            continue
        files = [n for n in rec.walk() if n.tag == "FILE"]
        changed = [
            n
            for n in files
            if fates.get(n.lineno, compare.LineFate(compare.KEPT)).status
            == compare.CONVERTED
        ]
        if not changed:
            continue
        gid = xref_map.get(rec.xref, "").strip("@")
        media = db.get_media_from_gramps_id(gid) if gid else None
        if media is None:
            continue
        attr = Attribute()
        attr.set_type(AttributeType((AttributeType.CUSTOM, MEDIA_ORIGINAL_PATH)))
        attr.set_value(changed[0].full_value)
        media.add_attribute(attr)
        db.commit_media(media, trans, change_time=media.get_change_time())


def _parse_export(text: str) -> GedFile:
    from .tokenizer import LINE_SPLIT_RE

    lines = LINE_SPLIT_RE.split(text.lstrip("\ufeff"))
    if lines and lines[-1] == "":
        lines.pop()
    return parse(lines)


def import_gedcom(db: DbWriteBase, data: bytes) -> ImportResult:
    """Importe un GEDCOM 5.x dans ``db`` sans perte silencieuse."""
    start = time.monotonic()
    decoded = detect(data)
    repairs = repair_lines(decoded.lines)
    tidied = tidy_lines(decoded.lines)
    repairs = [(tidied.numbers[number], old, new) for number, old, new in repairs]
    original = parse(decoded.lines)
    people_before = db.get_number_of_people()
    with tempfile.TemporaryDirectory(prefix="racines-import-") as tmp:
        path = os.path.join(tmp, "import.ged")
        with open(path, "wb") as handle:
            handle.write(decoded.to_utf8_bytes())
        parser = run_gramps_parser(db, path)
    messages = parser.racines_messages
    xref_map, record_map = _xref_map(parser, original)
    flagged = _dropped_lines(messages, original)
    export1 = _parse_export(export_gedcom_text(db))
    fates = compare.classify(original, export1, xref_map, flagged, record_map)
    entries = rawstore.build_entries(original, fates, xref_map, export1)
    with DbTxn("Racines : conservation des données d'origine", db) as trans:
        stored = store_raw_entries(db, entries, trans)
        _keep_media_paths(db, original, fates, xref_map, trans)
    # vérification : chaque ligne conservée doit revenir à l'export
    export2 = _parse_export(export_gedcom_text(db))
    check = compare.classify(original, export2, xref_map, set(), record_map)
    lost: set[int] = set()
    for lineno, fate in fates.items():
        if fate.status != compare.RAW:
            continue
        if lineno not in stored or check[lineno].status == compare.RAW:
            lost.add(lineno)
    return ImportResult(
        decoded=decoded,
        original=original,
        repairs=repairs,
        tidied=tidied,
        xref_map=xref_map,
        record_map=record_map,
        messages=messages,
        fates=fates,
        stored_lines=stored,
        lost_lines=lost,
        people_imported=db.get_number_of_people() - people_before,
        duration_s=round(time.monotonic() - start, 2),
    )


# --------------------------------------------------------------------------
# Rapport
# --------------------------------------------------------------------------

_YEAR_RE = re.compile(r"\b(\d{1,4})\b")
_CALENDAR_RE = re.compile(r"@#D([A-Z ]+)@")


def date_years(value: str) -> list[int]:
    """Années (grégoriennes approchées) citées dans une date GEDCOM.

    Une date peut mêler les calendriers (``BET @#DJULIAN@ 1570 AND …``) :
    chaque morceau prend le calendrier qui le précède. Pour le calendrier
    républicain, l'an N est compté 1791 + N (début de l'an I : 1792).
    """
    years: list[int] = []
    calendar = "GREGORIAN"
    for part in re.split(r"(@#D[A-Z ]+@|\bAND\b|\bTO\b)", value.upper()):
        match = _CALENDAR_RE.fullmatch(part.strip())
        if match:
            calendar = match.group(1).strip()
            continue
        numbers = [int(n) for n in _YEAR_RE.findall(part)]
        if not numbers:
            continue
        if calendar.startswith("FRENCH"):
            years.append(1791 + numbers[-1])
        else:
            plausible = [n for n in numbers if 100 <= n <= 2100]
            if plausible:
                years.append(plausible[-1])
    return years


def _date_range(original: GedFile) -> dict[str, int | None]:
    years: list[int] = []
    for node in original.nodes():
        if node.tag == "DATE" and node.parent is not None:
            if node.record.tag == "HEAD":
                continue
            if node.parent.tag == "CHAN":
                continue
            years.extend(date_years(node.value))
    return {"min": min(years) if years else None, "max": max(years) if years else None}


def _source_software(original: GedFile) -> str | None:
    head = original.head()
    if head is None:
        return None
    for node in head.children:
        if node.tag == "SOUR":
            name = node.value.strip()
            parts = [name] if name else []
            for child in node.children:
                if child.tag == "NAME" and child.value.strip() not in parts:
                    parts.append(child.value.strip())
                if child.tag == "VERS":
                    parts.append(child.value.strip())
            return " ".join(parts) or None
    return None


def _gedcom_version(original: GedFile) -> str | None:
    head = original.head()
    if head is None:
        return None
    for node in head.children:
        if node.tag == "GEDC":
            for child in node.children:
                if child.tag == "VERS":
                    return child.value.strip()
    return None


def file_stats(original: GedFile) -> dict[str, Any]:
    """Comptes et métadonnées lus directement dans le fichier."""
    counts: dict[str, int] = defaultdict(int)
    events = 0
    for rec in original.records:
        counts[rec.tag] += 1
        if rec.tag in ("INDI", "FAM"):
            events += sum(1 for c in rec.children if c.tag in EVENT_TAGS)
    return {
        "source_software": _source_software(original),
        "gedcom_version": _gedcom_version(original),
        "people": counts["INDI"],
        "families": counts["FAM"],
        "events": events,
        "sources": counts["SOUR"],
        "media": counts["OBJE"],
        "date_range": _date_range(original),
    }


def _is_custom(tag: str) -> bool:
    return tag.startswith("_")


def unknown_tags(original: GedFile, fates: dict[int, compare.LineFate] | None):
    """Balises propriétaires (_xxx) et balises que Gramps n'a pas reprises."""
    found: dict[str, dict[str, Any]] = {}
    for node in original.nodes():
        if node.tag in CONT_TAGS or node.record.tag == "HEAD":
            continue
        raw = (
            fates is not None
            and fates.get(node.lineno, None) is not None
            and (fates[node.lineno].status == compare.RAW)
        )
        if not (_is_custom(node.tag) or raw):
            continue
        item = found.setdefault(
            node.tag, {"tag": node.tag, "count": 0, "example": node.text()[:120]}
        )
        item["count"] += 1
    return sorted(found.values(), key=lambda x: (-x["count"], x["tag"]))


def _message_fr(problem: str) -> tuple[str, str]:
    """Traduit un message de Gramps pour une débutante : (niveau, texte)."""
    if problem.startswith(_("Could not import %s").split("%s")[0].strip()):
        name = problem.split(" ", 3)[-1] if " " in problem else problem
        return (
            "attention",
            "Une photo ou un document lié n'a pas été trouvé sur cet ordinateur "
            f"({name.strip()}). Le lien est gardé : vous pourrez rattacher le "
            "fichier plus tard.",
        )
    if problem in _DROPPED:
        return (
            "info",
            "Une information propre à votre ancien logiciel a été gardée telle "
            "quelle (note « GEDCOM d'origine ») et sera réécrite à l'export.",
        )
    if "ADDR" in problem:
        return ("attention", "Une adresse en double a été fusionnée avec la première.")
    if problem.startswith(_("GEDCOM version not supported")):
        return (
            "info",
            "La version GEDCOM annoncée par le fichier est inhabituelle ; "
            "l'import s'est fait quand même.",
        )
    return ("info", f"Remarque technique de l'import : {problem}")


def suggest_home_person(result: ImportResult) -> str | None:
    """Identifiant Gramps de la personne de départ de l'arbre après import.

    Celle de plus petit numéro Sosa (``_SOSA`` d'ELIE, 1 = la personne
    dont on fait l'arbre), sinon la première personne du fichier.
    """
    first = None
    best: tuple[int, str] | None = None
    for rec in result.original.records:
        if rec.tag != "INDI" or not rec.xref:
            continue
        gid = result.xref_map.get(rec.xref, "").strip("@")
        if not gid:
            continue
        first = first or gid
        for child in rec.children:
            value = child.value.strip()
            if child.tag == "_SOSA" and value.isdigit():
                if best is None or int(value) < best[0]:
                    best = (int(value), gid)
    return best[1] if best else first


def build_report(result: ImportResult, report_id: str, file_name: str) -> dict:
    """Rapport de migration au format de docs/api-racines.md."""
    by_tag: dict[str, dict[str, Any]] = {}
    summary = {
        "lines_total": 0,
        "kept": 0,
        "converted": 0,
        "kept_as_note": 0,
        "lost": 0,
    }
    repaired = {lineno for lineno, _a, _b in result.repairs} | result.tidied.lines
    for node in result.original.nodes():
        fate = result.fates.get(node.lineno)
        if fate is None:
            continue
        if fate.status == compare.KEPT:
            bucket = "converted" if node.lineno in repaired else "kept"
        elif fate.status in (compare.CONVERTED, compare.HEADER):
            bucket = "converted"
        elif node.lineno in result.lost_lines:
            bucket = "lost"
        else:
            bucket = "kept_as_note"
        summary["lines_total"] += 1
        summary[bucket] += 1
        tag = node.tag
        item = by_tag.setdefault(
            tag,
            {
                "tag": tag,
                "total": 0,
                "kept": 0,
                "converted": 0,
                "kept_as_note": 0,
                "lost": 0,
            },
        )
        item["total"] += 1
        item[bucket] += 1
    # lignes illisibles que le découpage n'a pas pu rattacher
    for _lineno, _text in result.original.malformed:
        summary["lines_total"] += 1
        summary["lost"] += 1

    warnings: list[dict[str, Any]] = []
    for text in result.decoded.warnings:
        warnings.append({"level": "attention", "message_fr": text, "line": None})
    for lineno, old, _new in result.repairs:
        warnings.append(
            {
                "level": "info",
                "message_fr": "Une ligne de texte coupée a été rattachée à la "
                f"précédente : « {old[:60]} ».",
                "line": lineno,
            }
        )
    if result.tidied.texts:
        warnings.append(
            {
                "level": "info",
                "message_fr": f"{result.tidied.texts} texte(s) mis en forme par votre "
                "ancien logiciel ont été repris en texte simple. Tous les mots "
                "sont là ; seules la police et les couleurs changent.",
                "line": None,
            }
        )
    if result.tidied.dates:
        warnings.append(
            {
                "level": "info",
                "message_fr": f"{result.tidied.dates} date(s) du calendrier "
                "révolutionnaire (« An VI ») ont été reconnues.",
                "line": None,
            }
        )
    seen: set[tuple[str, int | None]] = set()
    dropped_info = 0
    for problem, lineno, _text in result.messages:
        if problem in _DROPPED:
            dropped_info += 1
            continue
        level, text = _message_fr(problem)
        if (text, lineno) in seen:
            continue
        seen.add((text, lineno))
        warnings.append({"level": level, "message_fr": text, "line": lineno})
    if summary["kept_as_note"]:
        warnings.append(
            {
                "level": "info",
                "message_fr": f"{summary['kept_as_note']} ligne(s) propres à votre "
                "ancien logiciel ont été gardées telles quelles dans des notes "
                "« GEDCOM d'origine ». Rien n'est perdu : elles reviennent à "
                "l'identique dans vos exports GEDCOM.",
                "line": None,
            }
        )
    for lineno in sorted(result.lost_lines):
        node = result.original.by_line.get(lineno)
        warnings.append(
            {
                "level": "erreur",
                "message_fr": "Cette ligne n'a pas pu être conservée : "
                f"« {node.text()[:80] if node else ''} ». Gardez votre fichier "
                "d'origine et signalez-le à votre aidant.",
                "line": lineno,
            }
        )
    for lineno, text in result.original.malformed:
        warnings.append(
            {
                "level": "erreur",
                "message_fr": f"Ligne illisible ignorée : « {text[:80]} ».",
                "line": lineno,
            }
        )
    stats = file_stats(result.original)
    return {
        "id": report_id,
        "file_name": file_name,
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "source_software": stats["source_software"],
        "gedcom_version": stats["gedcom_version"],
        "charset_declared": result.decoded.declared,
        "charset_detected": result.decoded.label,
        "summary": summary,
        "by_tag": sorted(by_tag.values(), key=lambda x: (-x["total"], x["tag"])),
        "people_imported": result.people_imported,
        "suggested_home_person": suggest_home_person(result),
        "duration_s": result.duration_s,
        "warnings": warnings,
        "header": [
            n.text()
            for h in result.original.records
            if h.tag == "HEAD"
            for n in h.walk()
        ],
    }
