"""Comparaison d'un GEDCOM d'origine avec un export, ligne par ligne.

Chaque ligne d'origine (hors CONC/CONT, rattachées à leur ligne) reçoit un
sort :

- ``kept`` : retrouvée à l'identique (même chemin de balises, même valeur
  normalisée) dans l'enregistrement correspondant de l'export ;
- ``converted`` : absente telle quelle mais son contenu est présent sous une
  autre forme (autre balise, enregistrement lié, chemin de fichier adapté…) ;
- ``raw`` : ni l'un ni l'autre, ou ignorée par Gramps : elle doit être
  conservée telle quelle (voir ``rawstore``) ;
- ``header`` : en-tête du fichier (``HEAD``), propre au logiciel d'origine.

La normalisation reste volontairement simple et explicable : espaces,
espaces autour du nom de famille (``Anne//``, ``Henri/Windsor/``), zéros
non significatifs dans les dates, pointeurs ``@X@`` traduits vers les
identifiants de l'export, notes partagées remplacées par leur texte.
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass

from .tokenizer import CONT_TAGS, GedFile, GedNode

POINTER_RE = re.compile(r"^@[^@#][^@]*@$")
_SPACES = re.compile(r"\s+")
_LEADING_ZEROS = re.compile(r"\b0+(\d)")
_DRIVE = re.compile(r"^[A-Za-z]:")

KEPT = "kept"
CONVERTED = "converted"
RAW = "raw"
HEADER = "header"


def is_pointer(value: str) -> bool:
    """Vrai pour une valeur de la forme @I12@ (pas @#DFRENCH R@)."""
    return bool(POINTER_RE.match(value.strip()))


def normalize_text(value: str) -> str:
    """Espaces regroupés, @@ ramené à @."""
    return _SPACES.sub(" ", value.replace("@@", "@")).strip()


def normalize_date(value: str) -> str:
    """Date en majuscules, sans zéros non significatifs ni parenthèses."""
    text = normalize_text(value).upper()
    text = text.replace("(", "").replace(")", "")
    return _LEADING_ZEROS.sub(r"\1", text).strip()


_NAME_RE = re.compile(r"^(.*?)/([^/]*)/(.*)$")


def normalize_name(value: str) -> str:
    """Nom GEDCOM comparable : ``Anne//``, ``Anne //`` et ``Anne`` sont le
    même nom, de même que ``Henri/Windsor/`` et ``Henri /Windsor/`` (PAF et
    d'autres logiciels anciens collent le nom aux prénoms)."""
    text = normalize_text(value)
    match = _NAME_RE.match(text)
    if match is None:
        return text
    given, surname, suffix = (part.strip() for part in match.groups())
    parts = [given, f"/{surname}/" if surname else "", suffix]
    return " ".join(part for part in parts if part)


def normalize_path(value: str) -> str:
    """Chemin de fichier comparable entre Windows et Linux."""
    text = normalize_text(value).replace("\\", "/")
    return _DRIVE.sub("", text).lower()


class Resolver:
    """Traduit les pointeurs d'un fichier dans un espace commun."""

    def __init__(self, gedfile: GedFile, xref_map: dict[str, str] | None = None):
        self.records = gedfile.by_xref()
        self.xref_map = xref_map

    def pointer(self, value: str) -> str:
        """Pointeur traduit (identifiant de l'export)."""
        value = value.strip()
        if self.xref_map is None:
            return value
        return self.xref_map.get(value, value)

    def note_text(self, value: str) -> str | None:
        """Texte d'une note partagée, si le pointeur en désigne une."""
        rec = self.records.get(value.strip())
        if rec is not None and rec.tag == "NOTE":
            return rec.full_value
        return None

    def value(self, node: GedNode) -> str:
        """Valeur normalisée d'une ligne."""
        raw = node.full_value
        if node.tag == "NOTE" and node.parent is not None and is_pointer(raw):
            text = self.note_text(raw)
            if text is not None:
                return "NOTE:" + normalize_text(text)
        if node.tag == "NOTE":
            return "NOTE:" + normalize_text(raw)
        if is_pointer(raw):
            return self.pointer(raw)
        if node.tag in ("DATE", "_DATE"):
            return normalize_date(raw)
        if node.tag == "NAME":
            return normalize_name(raw)
        if node.tag in ("SEX", "QUAY", "RESN"):
            return normalize_text(raw).upper()
        return normalize_text(raw)

    def key(self, node: GedNode) -> tuple[tuple[str, ...], str]:
        """Clé de comparaison : chemin de balises et valeur normalisée."""
        return node.path, self.value(node)


def data_nodes(record: GedNode):
    """Lignes porteuses de données (hors CONC/CONT)."""
    for node in record.walk():
        if node.tag not in CONT_TAGS:
            yield node


@dataclass
class LineFate:
    """Sort d'une ligne d'origine."""

    status: str
    reason: str = ""


def _values_around(record: GedNode, resolver: Resolver) -> set[str]:
    """Valeurs présentes dans un enregistrement exporté et ceux qu'il cite."""
    values: set[str] = set()
    seen = {id(record)}
    todo = [record]
    first = True
    while todo:
        rec = todo.pop()
        for node in data_nodes(rec):
            raw = node.full_value
            if is_pointer(raw):
                target = resolver.records.get(raw.strip())
                if first and target is not None and id(target) not in seen:
                    seen.add(id(target))
                    todo.append(target)
                continue
            text = normalize_text(raw)
            if text:
                values.add(text)
                values.add(text.lower())
                values.add(f"{node.tag}={text}")
                if node.tag == "FILE":
                    values.add("FILE:" + normalize_path(raw))
        first = False
    return values


def _found_elsewhere(tag: str, value: str, values: set[str]) -> bool:
    if not value:
        return False
    if value.startswith("NOTE:"):
        value = value[5:]
    if len(value) < 4:
        # valeur trop courte pour être reconnue ailleurs sans sa balise
        return f"{tag}={value}" in values
    if value in values or value.lower() in values:
        return True
    if len(value) >= 4:
        word = re.compile(r"(?<!\w)" + re.escape(value.lower()) + r"(?!\w)")
        return any(word.search(other) for other in values if len(other) > len(value))
    return False


def classify(
    original: GedFile,
    export: GedFile,
    xref_map: dict[str, str],
    flagged: set[int],
    record_map: dict[int, str] | None = None,
) -> dict[int, LineFate]:
    """Sort de chaque ligne d'origine (clé : numéro de ligne).

    ``xref_map`` traduit les identifiants d'origine (``@I1@``) en
    identifiants de l'export (``@I0001@``). ``flagged`` contient les numéros
    des lignes que Gramps a déclarées ignorées : elles sont toujours
    conservées brutes. ``record_map`` permet d'apparier des enregistrements
    sans identifiant (numéro de ligne → identifiant d'export).
    """
    orig_res = Resolver(original, xref_map)
    exp_res = Resolver(export, None)
    exp_records = export.by_xref()
    fates: dict[int, LineFate] = {}
    for record in original.records:
        if record.tag == "HEAD":
            for node in record.walk():
                fates[node.lineno] = LineFate(HEADER, "en-tête du fichier d'origine")
            continue
        if record.tag == "TRLR":
            fates[record.lineno] = LineFate(KEPT)
            continue
        target_id = None
        if record.xref:
            target_id = xref_map.get(record.xref)
        if target_id is None and record_map:
            target_id = record_map.get(record.lineno)
        if target_id is None and record.xref:
            # enregistrement inconnu de Gramps, réécrit tel quel par Racines
            target_id = record.xref
        target = exp_records.get(target_id) if target_id else None
        if target is None:
            # enregistrement que Gramps n'a pas repris (balise inconnue au
            # niveau 0, par exemple) : tout est à conserver tel quel
            for node in record.walk():
                fates[node.lineno] = LineFate(RAW, "enregistrement non repris")
            continue
        available = Counter(exp_res.key(n) for n in data_nodes(target))
        # l'enregistrement lui-même : sa balise suffit (l'identifiant change)
        fates[record.lineno] = LineFate(KEPT)
        if record.tag == "NOTE":
            same = normalize_text(record.full_value) == normalize_text(
                target.full_value
            )
            fates[record.lineno] = LineFate(KEPT if same else CONVERTED)
        values = None
        pending: list[GedNode] = []
        for node in data_nodes(record):
            if node is record:
                continue
            key = orig_res.key(node)
            if node.lineno not in flagged and available[key] > 0:
                available[key] -= 1
                fates[node.lineno] = LineFate(KEPT)
            else:
                pending.append(node)
        for node in pending:
            if node.lineno in flagged:
                fates[node.lineno] = LineFate(RAW, "ignorée par Gramps")
                continue
            if values is None:
                values = _values_around(target, exp_res)
            value = orig_res.value(node)
            if node.tag.startswith("_"):
                # balise propriétaire : on la réécrit toujours sous son nom
                fates[node.lineno] = LineFate(RAW, "balise propriétaire")
            elif (
                node.tag == "FILE"
                and "FILE:" + normalize_path(node.full_value) in values
            ):
                fates[node.lineno] = LineFate(
                    CONVERTED, "chemin du fichier adapté à l'ordinateur"
                )
            elif _found_elsewhere(node.tag, value, values):
                fates[node.lineno] = LineFate(
                    CONVERTED, "information reprise sous une autre forme"
                )
            else:
                fates[node.lineno] = LineFate(RAW, "absente de l'export")
        # une ligne de structure (sans valeur) dont le contenu a été repris
        # ailleurs est convertie, pas perdue
        for node in reversed(pending):
            fate = fates[node.lineno]
            if fate.status != RAW or node.lineno in flagged or node.full_value:
                continue
            kids = node.data_children()
            if kids and all(fates[k.lineno].status != RAW for k in kids):
                fates[node.lineno] = LineFate(
                    CONVERTED, "structure réorganisée, contenu repris"
                )
        # CONC/CONT suivent leur ligne
        for node in record.walk():
            if node.tag in CONT_TAGS and node.parent is not None:
                fates[node.lineno] = fates.get(node.parent.lineno, LineFate(KEPT))
    return fates
