"""Conservation des lignes GEDCOM que Gramps ne sait pas classer.

Une ligne ignorée (balise inconnue ``_xxx``, ``ASSO`` sous un événement,
``RESN`` sur un média…) est gardée avec tout son sous-arbre dans une note de
type « Racines : GEDCOM d'origine » rattachée à l'objet de son
enregistrement (personne, famille, source, média, dépôt). La note dit aussi
*où* la ligne se trouvait (« ancre » : chemin de balises depuis
l'enregistrement), pour la réécrire au même endroit à l'export.

Format du texte de la note (stable, versionné) ::

    Racines a gardé ces informations du fichier d'origine […]
    @@RACINES-GEDCOM 1
    @@OBJET INDI I0001
    @@ANCRE [["BIRT", "", 0]]
    2 ASSO @I0002@
    3 RELA Parrain

Les pointeurs (``@I2@``) sont traduits vers les identifiants Gramps au moment
de l'import, ceux qu'utilise l'export.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field

from .compare import KEPT, RAW, LineFate, Resolver, is_pointer
from .tokenizer import CONT_TAGS, GedFile, GedNode

RAW_NOTE_TYPE = "Racines : GEDCOM d'origine"
MAGIC = "@@RACINES-GEDCOM 1"
INTRO = (
    "Racines a gardé ces informations du fichier d'origine telles quelles, "
    "car elles n'ont pas d'équivalent dans Racines. Elles seront réécrites à "
    "l'identique dans vos exports GEDCOM. Merci de ne pas modifier les lignes "
    "ci-dessous."
)
_POINTER_IN_LINE = re.compile(r"^(\d+ (?:@[^@]+@ )?\S+ )(@[^@#][^@]*@)$")

# Balises à valeur unique : si Gramps les a réécrites autrement, la ligne
# d'origine remplace la version de Gramps au lieu de s'y ajouter.
SINGLE_TAGS = {
    "DATE",
    "PLAC",
    "ADDR",
    "AGE",
    "CAUS",
    "PAGE",
    "QUAY",
    "SEX",
    "FORM",
    "FILE",
}

# Enregistrement GEDCOM → type d'objet Gramps qui peut porter une note.
RECORD_OBJECTS = {
    "INDI": "Person",
    "FAM": "Family",
    "SOUR": "Source",
    "OBJE": "Media",
    "REPO": "Repository",
}


@dataclass
class RawBlock:
    """Un sous-arbre d'origine à réécrire à un endroit précis."""

    anchor: list[tuple[str, str, int]]
    lines: list[str]
    linenos: list[int] = field(default_factory=list)
    # valeur normalisée que Gramps a exportée à la place de la ligne
    # d'origine, au moment de l'import : la ligne d'origine la remplace tant
    # que l'utilisatrice ne l'a pas modifiée
    replaces: str | None = None


@dataclass
class RawEntry:
    """Ensemble des blocs d'un même enregistrement."""

    record_tag: str
    export_id: str | None  # identifiant dans l'export (sans @), None si niveau 0
    blocks: list[RawBlock] = field(default_factory=list)


def _occurrence(node: GedNode, resolver: Resolver) -> tuple[str, str, int]:
    """Position d'une ligne parmi ses sœurs de même balise et même valeur."""
    value = resolver.value(node)
    index = 0
    assert node.parent is not None
    for sibling in node.parent.children:
        if sibling is node:
            break
        if sibling.tag == node.tag and resolver.value(sibling) == value:
            index += 1
    return node.tag, value, index


def remap_line(line: str, xref_map: dict[str, str]) -> str:
    """Traduit le pointeur en fin de ligne (``2 ASSO @I2@`` → ``@I0002@``)."""
    match = _POINTER_IN_LINE.match(line)
    if match and match.group(2) in xref_map:
        return match.group(1) + xref_map[match.group(2)]
    return line


def build_entries(
    original: GedFile,
    fates: dict[int, LineFate],
    xref_map: dict[str, str],
    export: GedFile | None = None,
) -> list[RawEntry]:
    """Regroupe les lignes à conserver par enregistrement.

    ``export`` (l'export de contrôle) permet de repérer les lignes que Gramps
    a réécrites autrement (date, lieu…) : voir ``RawBlock.replaces``.
    """
    resolver = Resolver(original, xref_map)
    exp_resolver = Resolver(export, None) if export is not None else None
    exp_records = export.by_xref() if export is not None else {}
    entries: list[RawEntry] = []
    for record in original.records:
        if record.tag in ("HEAD", "TRLR"):
            continue
        fate = fates.get(record.lineno)
        if fate is not None and fate.status == RAW:
            # tout l'enregistrement est conservé, au niveau 0
            lines = [remap_line(x, xref_map) for x in record.subtree_lines()]
            entry = RawEntry(record_tag=record.tag, export_id=None)
            entry.blocks.append(
                RawBlock(
                    anchor=[],
                    lines=lines,
                    linenos=[n.lineno for n in record.walk()],
                )
            )
            entries.append(entry)
            continue
        export_ref = xref_map.get(record.xref or "", "")
        entry = RawEntry(record_tag=record.tag, export_id=export_ref.strip("@") or None)
        for node in record.walk():
            if node is record or node.tag in CONT_TAGS:
                continue
            if fates[node.lineno].status != RAW:
                continue
            parent = node.parent
            assert parent is not None
            if parent is not record and fates[parent.lineno].status == RAW:
                continue  # déjà dans le bloc de son parent
            # remonter jusqu'au premier ancêtre retrouvé tel quel
            chain: list[GedNode] = []
            anchor_node = parent
            while (
                anchor_node is not record and fates[anchor_node.lineno].status != KEPT
            ):
                chain.append(anchor_node)
                assert anchor_node.parent is not None
                anchor_node = anchor_node.parent
            anchor = [_occurrence(a, resolver) for a in _chain_to(anchor_node, record)]
            lines = [remap_line(a.text(), xref_map) for a in reversed(chain)]
            lines += [remap_line(x, xref_map) for x in node.subtree_lines()]
            linenos = [n.lineno for n in node.walk()]
            replaces = None
            if not chain and exp_resolver is not None and node.tag in SINGLE_TAGS:
                replaces = _replaced_value(
                    node, anchor, exp_records.get(export_ref), exp_resolver
                )
            entry.blocks.append(
                RawBlock(anchor=anchor, lines=lines, linenos=linenos, replaces=replaces)
            )
        if entry.blocks:
            entries.append(entry)
    return entries


def _replaced_value(node, anchor, exp_record, exp_resolver) -> str | None:
    """Valeur de la ligne que Gramps a écrite à la place de ``node``."""
    if exp_record is None or _is_custom_tag(node):
        return None
    target = _find_anchor(exp_record, anchor, exp_resolver)
    if target is None:
        return None
    assert node.parent is not None
    index = [c for c in node.parent.children if c.tag == node.tag].index(node)
    same = [c for c in target.children if c.tag == node.tag]
    if index < len(same):
        return exp_resolver.value(same[index])
    return None


def _is_custom_tag(node: GedNode) -> bool:
    """Balise propriétaire (_xxx) : Gramps n'en écrit jamais d'équivalent."""
    return node.tag.startswith("_")


def _chain_to(node: GedNode, record: GedNode) -> list[GedNode]:
    chain = []
    while node is not record:
        chain.append(node)
        assert node.parent is not None
        node = node.parent
    return list(reversed(chain))


def note_text(entry: RawEntry) -> str:
    """Texte de la note qui porte une entrée."""
    out = [INTRO, MAGIC, f"@@OBJET {entry.record_tag} {entry.export_id or '-'}"]
    for block in entry.blocks:
        out.append("@@ANCRE " + json.dumps(block.anchor, ensure_ascii=False))
        if block.replaces is not None:
            out.append("@@REMPLACE " + json.dumps(block.replaces, ensure_ascii=False))
        out.extend(block.lines)
    return "\n".join(out)


def parse_note_text(text: str) -> RawEntry | None:
    """Relit une note ; None si ce n'est pas une note Racines valide."""
    lines = text.split("\n")
    try:
        start = lines.index(MAGIC)
    except ValueError:
        return None
    entry: RawEntry | None = None
    for line in lines[start + 1 :]:
        if line.startswith("@@OBJET "):
            parts = line.split(" ")
            if len(parts) < 3:
                return None
            export_id = None if parts[2] == "-" else parts[2]
            entry = RawEntry(record_tag=parts[1], export_id=export_id)
        elif line.startswith("@@ANCRE "):
            if entry is None:
                return None
            try:
                anchor = [
                    (str(a[0]), str(a[1]), int(a[2])) for a in json.loads(line[8:])
                ]
            except (ValueError, TypeError, IndexError):
                return None
            entry.blocks.append(RawBlock(anchor=anchor, lines=[]))
        elif line.startswith("@@REMPLACE "):
            if entry is None or not entry.blocks:
                return None
            try:
                entry.blocks[-1].replaces = str(json.loads(line[11:]))
            except ValueError:
                return None
        elif line.strip():
            if entry is None or not entry.blocks:
                return None
            entry.blocks[-1].lines.append(line)
    return entry


# --------------------------------------------------------------------------
# Réécriture dans un export
# --------------------------------------------------------------------------


def _find_anchor(record: GedNode, anchor, resolver: Resolver) -> GedNode | None:
    node = record
    for tag, value, index in anchor:
        same_tag = [c for c in node.children if c.tag == tag]
        exact = [c for c in same_tag if resolver.value(c) == value]
        if len(exact) > index:
            node = exact[index]
        elif exact:
            node = exact[-1]
        elif len(same_tag) > index:
            node = same_tag[index]
        else:
            return None
    return node


def _graft(parent: GedNode, lines: list[str], position: int | None = None) -> None:
    """Ajoute des lignes texte comme sous-arbre de parent (niveaux recalés).

    ``position`` : rang parmi les enfants de parent (par défaut à la fin).
    """
    from .tokenizer import parse_line  # import local : évite un cycle

    parsed = [parse_line(line) for line in lines]
    parsed = [p for p in parsed if p is not None]
    if not parsed:
        return
    shift = parent.level + 1 - parsed[0][0]
    stack = [parent]
    for level, xref, tag, value in parsed:
        level += shift
        node = GedNode(lineno=0, level=level, tag=tag, value=value, xref=xref)
        while len(stack) > 1 and stack[-1].level >= level:
            stack.pop()
        node.parent = stack[-1]
        if stack[-1] is parent and position is not None:
            parent.children.insert(position, node)
            position += 1
        else:
            stack[-1].children.append(node)
        stack.append(node)


def apply_entries(
    export: GedFile, entries: list[tuple[RawEntry, str | None]]
) -> tuple[int, int, int]:
    """Réécrit les blocs dans l'export.

    ``entries`` : (entrée, identifiant actuel de l'objet porteur ou None).
    Renvoie (blocs placés à leur endroit, blocs placés en fin
    d'enregistrement faute d'avoir retrouvé l'endroit, blocs écartés parce
    que l'utilisatrice a modifié depuis l'import l'information qu'ils
    remplaçaient).
    """
    from .tokenizer import parse_line

    resolver = Resolver(export, None)
    records = export.by_xref()
    exact = approx = stale = 0
    trailer = [r for r in export.records if r.tag == "TRLR"]
    for entry, current_id in entries:
        if entry.export_id is None:
            # enregistrement entier conservé : avant TRLR
            for block in entry.blocks:
                parsed = [parse_line(x) for x in block.lines]
                root = None
                stack: list[GedNode] = []
                for item in parsed:
                    if item is None:
                        continue
                    level, xref, tag, value = item
                    node = GedNode(
                        lineno=0, level=level, tag=tag, value=value, xref=xref
                    )
                    while stack and stack[-1].level >= level:
                        stack.pop()
                    if stack:
                        node.parent = stack[-1]
                        stack[-1].children.append(node)
                    else:
                        root = node
                    stack.append(node)
                if root is not None:
                    index = (
                        export.records.index(trailer[0])
                        if trailer
                        else len(export.records)
                    )
                    export.records.insert(index, root)
                    exact += 1
            continue
        record = records.get(f"@{current_id or entry.export_id}@")
        if record is None:
            continue  # objet exclu de l'export (filtre, vivants…)
        for block in entry.blocks:
            target = _find_anchor(record, block.anchor, resolver)
            if target is None:
                target = record
                approx += 1
            else:
                exact += 1
            position = None
            if block.replaces is not None:
                first = parse_line(block.lines[0]) if block.lines else None
                tag = first[2] if first else ""
                current = [
                    c
                    for c in target.children
                    if c.tag == tag and resolver.value(c) == block.replaces
                ]
                if not current:
                    # modifiée dans Racines depuis l'import : la saisie gagne
                    stale += 1
                    exact -= 1
                    continue
                position = target.children.index(current[0])
                target.children.remove(current[0])
            _graft(target, block.lines, position)
    return exact, approx, stale


def rename_custom_events(export: GedFile) -> int:
    """``1 EVEN x`` + ``2 TYPE _TAG`` → ``1 _TAG x``.

    Gramps range une balise personnalisée inconnue (``1 _SOSA 12``) dans un
    événement dont le type est le nom de la balise. On remet la balise
    d'origine à l'export.
    """
    count = 0
    for node in list(export.nodes()):
        if node.tag != "EVEN":
            continue
        types = [c for c in node.children if c.tag == "TYPE"]
        if len(types) == 1 and re.match(r"^_[A-Z0-9_]+$", types[0].value.strip()):
            node.tag = types[0].value.strip()
            node.children.remove(types[0])
            count += 1
    return count


def remove_notes(export: GedFile, note_ids: set[str]) -> None:
    """Retire de l'export les notes Racines et les renvois vers elles."""
    pointers = {f"@{nid}@" for nid in note_ids}
    export.records = [
        r for r in export.records if not (r.tag == "NOTE" and r.xref in pointers)
    ]
    for record in export.records:
        for node in list(record.walk()):
            node.children = [
                c
                for c in node.children
                if not (c.tag == "NOTE" and c.value.strip() in pointers)
            ]


def serialize(export: GedFile) -> str:
    """Texte GEDCOM de l'export modifié."""
    out: list[str] = []
    for record in export.records:
        out.extend(_lines(record))
    return "\n".join(out) + "\n"


def _lines(node: GedNode) -> list[str]:
    result = [node.text()]
    for child in node.children:
        result.extend(_lines(child))
    return result


__all__ = [
    "RAW_NOTE_TYPE",
    "RawBlock",
    "RawEntry",
    "apply_entries",
    "build_entries",
    "is_pointer",
    "note_text",
    "parse_note_text",
    "remove_notes",
    "rename_custom_events",
    "serialize",
]
