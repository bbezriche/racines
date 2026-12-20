"""Lecture d'un GEDCOM en arbre de lignes, sans interprétation.

Sert à trois choses : retrouver le sous-arbre exact d'une ligne que Gramps
ignore, comparer un fichier à son export, et analyser un fichier sans
l'importer. Chaque ligne garde son numéro physique (1 = première ligne), le
même que celui qu'utilise le lecteur de Gramps.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Iterator

_LINE_RE = re.compile(
    r"^\s*(?P<level>\d+)\s+(?:(?P<xref>@[^@]+@)\s+)?(?P<tag>\S+)(?: (?P<value>.*))?$"
)

CONT_TAGS = ("CONC", "CONT")

# Fins de ligne reconnues par Gramps (lecture « universal newline »).
LINE_SPLIT_RE = re.compile(r"\r\n|\r|\n")


@dataclass(eq=False)
class GedNode:
    """Une ligne GEDCOM et ses sous-lignes."""

    lineno: int
    level: int
    tag: str
    value: str = ""
    xref: str | None = None
    parent: GedNode | None = None
    children: list[GedNode] = field(default_factory=list)
    repaired: bool = False

    @property
    def full_value(self) -> str:
        """Valeur avec les CONC/CONT recollés."""
        text = self.value
        for child in self.children:
            if child.tag == "CONC":
                text += child.value
            elif child.tag == "CONT":
                text += "\n" + child.value
        return text

    @property
    def record(self) -> GedNode:
        """Enregistrement de niveau 0 qui contient la ligne."""
        node = self
        while node.parent is not None:
            node = node.parent
        return node

    @property
    def path(self) -> tuple[str, ...]:
        """Balises depuis l'enregistrement, par ex. ('INDI', 'BIRT', 'DATE')."""
        tags = []
        node: GedNode | None = self
        while node is not None:
            tags.append(node.tag)
            node = node.parent
        return tuple(reversed(tags))

    def ancestors(self) -> Iterator[GedNode]:
        """Parents successifs, du plus proche au niveau 0."""
        node = self.parent
        while node is not None:
            yield node
            node = node.parent

    def walk(self) -> Iterator[GedNode]:
        """Cette ligne puis toutes ses sous-lignes, dans l'ordre du fichier."""
        yield self
        for child in self.children:
            yield from child.walk()

    def data_children(self) -> list[GedNode]:
        """Sous-lignes hors CONC/CONT."""
        return [c for c in self.children if c.tag not in CONT_TAGS]

    def text(self) -> str:
        """La ligne telle qu'écrite (niveau, xref, balise, valeur)."""
        parts = [str(self.level)]
        if self.xref:
            parts.append(self.xref)
        parts.append(self.tag)
        line = " ".join(parts)
        if self.value != "" or self.tag in CONT_TAGS:
            line += " " + self.value
        return line

    def subtree_lines(self, base_level: int | None = None) -> list[str]:
        """Lignes de ce sous-arbre, niveaux recalculés à partir de base_level."""
        shift = 0 if base_level is None else base_level - self.level
        out = []
        for node in self.walk():
            parts = [str(node.level + shift)]
            if node.xref:
                parts.append(node.xref)
            parts.append(node.tag)
            line = " ".join(parts)
            if node.value != "" or node.tag in CONT_TAGS:
                line += " " + node.value
            out.append(line)
        return out


@dataclass
class GedFile:
    """Fichier découpé en enregistrements."""

    records: list[GedNode]
    by_line: dict[int, GedNode]
    malformed: list[tuple[int, str]]
    blank_lines: int

    def head(self) -> GedNode | None:
        """L'enregistrement HEAD."""
        for rec in self.records:
            if rec.tag == "HEAD":
                return rec
        return None

    def by_xref(self) -> dict[str, GedNode]:
        """Enregistrements indexés par identifiant (@I1@ → nœud)."""
        return {rec.xref: rec for rec in self.records if rec.xref}

    def nodes(self) -> Iterator[GedNode]:
        """Toutes les lignes, dans l'ordre."""
        for rec in self.records:
            yield from rec.walk()


def parse_line(text: str) -> tuple[int, str | None, str, str] | None:
    """Découpe une ligne ; None si elle n'a pas la forme « niveau balise »."""
    match = _LINE_RE.match(text)
    if not match:
        return None
    return (
        int(match.group("level")),
        match.group("xref"),
        match.group("tag"),
        match.group("value") or "",
    )


def repair_lines(lines: list[str]) -> list[tuple[int, str, str]]:
    """Répare en place les lignes sans niveau (texte coupé sans CONT).

    Certains logiciels anciens coupent les longues notes sans écrire
    ``CONT``. Gramps ignore alors la ligne. On la transforme en ``CONT`` du
    niveau attendu, sur la même ligne (la numérotation ne change pas).
    Renvoie (numéro, ancienne ligne, nouvelle ligne) pour le rapport.
    """
    repairs = []
    last_level = 0
    for index, text in enumerate(lines):
        if not text.strip():
            continue
        parsed = parse_line(text)
        if parsed is None:
            new = f"{last_level + 1} CONT {text}"
            repairs.append((index + 1, text, new))
            lines[index] = new
            continue
        if parsed[2] not in CONT_TAGS:
            last_level = parsed[0]
    return repairs


def parse(lines: list[str]) -> GedFile:
    """Construit l'arbre des lignes."""
    records: list[GedNode] = []
    by_line: dict[int, GedNode] = {}
    malformed: list[tuple[int, str]] = []
    blank = 0
    stack: list[GedNode] = []
    for index, text in enumerate(lines):
        lineno = index + 1
        if not text.strip():
            blank += 1
            continue
        parsed = parse_line(text)
        if parsed is None:
            malformed.append((lineno, text))
            continue
        level, xref, tag, value = parsed
        node = GedNode(lineno=lineno, level=level, tag=tag, value=value, xref=xref)
        while stack and stack[-1].level >= level:
            stack.pop()
        if level == 0 or not stack:
            node.level = level
            records.append(node)
        else:
            node.parent = stack[-1]
            stack[-1].children.append(node)
        stack.append(node)
        by_line[lineno] = node
    return GedFile(
        records=records, by_line=by_line, malformed=malformed, blank_lines=blank
    )
