"""Impression d'une branche : mise en page, de l'arbre aux feuilles.

Tout est calculé ici, en millimètres depuis le coin haut gauche. Le résultat
est une liste de feuilles faites d'éléments simples (rectangles, traits,
textes, images) que l'aperçu et le PDF ne font que dessiner : ce que l'on
voit à l'écran est exactement ce qui sort de l'imprimante.

Principe :

- chaque feuille montre N générations, une par colonne (le choix de
  l'utilisatrice) ;
- une personne de la dernière colonne dont la branche continue porte un
  renvoi « p. 5 », et cette page reprend à partir d'elle ;
- un bloc trop haut pour une feuille se simplifie d'abord (dates et lieux,
  puis années), puis se partage entre plusieurs feuilles, jamais au milieu
  d'une case ;
- les petites suites se partagent une même feuille, pour économiser le papier.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
from typing import Any

from unidecode import unidecode

from ..bulles_couleurs import COLORS as CARD_COLORS
from .data import (
    ANCESTORS,
    LABEL_LIVING,
    LABEL_PRIVATE,
    Branch,
    Fact,
    Info,
    Node,
    years,
)
from .text import MM_PER_POINT, printable, shorten, width, wrap

PAPERS = {"a4": (210.0, 297.0), "a3": (297.0, 420.0)}
LANDSCAPE = "paysage"
PORTRAIT = "portrait"
ORIENTATIONS = (LANDSCAPE, PORTRAIT)

MARGIN = 10.0
HEADER = 11.0
FOOTER = 7.0
CAPTION = 6.0  # noms des générations
BLOCK_TITLE = 6.0  # « Suite de … »
BLOCK_GAP = 7.0
COLUMN_GAP = 7.0
TAG = 14.5  # place des renvois, à droite de la dernière colonne
BOX_MAX = 82.0
BOX_MIN = 30.0  # plus étroit, un nom ne se lit plus
PAD = 1.5
SHORT_PAD = 0.9
STRIPE = 1.1
PHOTO = 9.5
MAX_UNIONS = 6

NAME_SIZE = 8.0
TEXT_SIZE = 6.8
SMALL_SIZE = 6.2
LEADING = 1.24

# niveaux de détail d'une case
FULL, MEDIUM, SHORT = "complet", "moyen", "court"
SIBLING_GAP = {FULL: 2.2, MEDIUM: 1.8, SHORT: 1.3}
COUSIN_GAP = {FULL: 3.4, MEDIUM: 2.8, SHORT: 2.0}
STRETCH_MAX = 7.0  # espace ajouté au plus entre deux cases sur une page aérée

LABELS_OF = {
    LABEL_LIVING: "d’une personne vivante",
    LABEL_PRIVATE: "d’une personne non communiquée",
}

INK = "#1d2420"
MUTED = "#56605a"
LINE = "#8b958f"
BORDER = "#b9c1bc"
ACCENT = "#1f5c46"
PAPER = "#ffffff"
COLORS = {"M": "#4f8a73", "F": "#c98a5b", "U": "#a3aaa5", "X": "#d5dad7"}

ANCESTOR_CAPTIONS = ("", "Parents", "Grands-parents", "Arrière-grands-parents")
DESCENDANT_CAPTIONS = ("", "Enfants", "Petits-enfants", "Arrière-petits-enfants")


@dataclass
class Settings:
    """Les choix de l'utilisatrice pour la mise en page."""

    per_page: int = 4
    paper: str = "a4"
    orientation: str = LANDSCAPE
    detailed: bool = True  # dates et lieux ; sinon les années seulement
    numbers: bool = True  # numéros Sosa des ancêtres

    @property
    def page_size(self) -> tuple[float, float]:
        """Largeur et hauteur de la feuille."""
        short, long = PAPERS[self.paper]
        return (long, short) if self.orientation == LANDSCAPE else (short, long)

    @property
    def content_height(self) -> float:
        """Hauteur disponible entre l'en-tête et le pied de page."""
        return self.page_size[1] - 2 * MARGIN - HEADER - FOOTER

    @property
    def box_width(self) -> float:
        """Largeur d'une case pour le nombre de générations choisi."""
        usable = self.page_size[0] - 2 * MARGIN - TAG
        gaps = (self.per_page - 1) * COLUMN_GAP
        return min(BOX_MAX, (usable - gaps) / self.per_page)


def of_person(info: Info) -> str:
    """« de LEFÈVRE Pierre », « d’ANDRÉ Marie », « d’une personne vivante »."""
    if info.name in LABELS_OF:  # jamais le nom d'une personne masquée
        return LABELS_OF[info.name]
    if unidecode(info.name[:1]).upper() in tuple("AEIOU"):
        return f"d’{info.name}"
    return f"de {info.name}"


def max_per_page(paper: str, orientation: str) -> int:
    """Le plus grand nombre de générations lisible sur une feuille."""
    count = 2
    while Settings(count + 1, paper, orientation).box_width >= BOX_MIN:
        count += 1
    return count


@dataclass
class Box:
    """Une case prête à dessiner : ses lignes de texte et sa hauteur."""

    lines: list[tuple[str, float, bool, str]]
    height: float
    photo: str = ""


@dataclass
class Placed:
    """Une personne placée dans un bloc."""

    node: Node
    box: Box
    column: int
    y: float  # haut de la case, dans le bloc
    children: list["Placed"] = field(default_factory=list)

    @property
    def middle(self) -> float:
        """Le milieu de la case, d'où partent les traits."""
        return self.y + self.box.height / 2


@dataclass
class Block:
    """Un morceau de branche qui tient sur une feuille."""

    root: Node
    placed: Placed
    height: float
    level: str
    part: int = 1
    parts: int = 1
    is_first: bool = False
    leaves: list[Placed] = field(default_factory=list)
    page: int = 0


class Boxes:
    """Compose les cases, et s'en souvient (elles servent plusieurs fois)."""

    def __init__(self, settings: Settings, direction: str):
        self.settings = settings
        self.direction = direction
        self._cache: dict[tuple[int, str], Box] = {}

    def get(self, node: Node, level: str) -> Box:
        """La case d'une personne pour un niveau de détail."""
        key = (id(node), level)
        if key not in self._cache:
            self._cache[key] = self._compose(node, level)
        return self._cache[key]

    def _compose(self, node: Node, level: str) -> Box:
        info = node.info
        photo = info.photo if level != SHORT else ""
        room = self.settings.box_width - STRIPE - 2 * PAD
        if photo:
            room -= PHOTO + PAD
        lines: list[tuple[str, float, bool, str]] = []
        name_lines = 1 if level == SHORT else 2
        number = ""
        if self.settings.numbers and self.direction == ANCESTORS:
            number = f"{node.sosa} "
        color = MUTED if info.sex == "X" else INK
        for line in wrap(printable(number + info.name), NAME_SIZE, room, name_lines, True):
            lines.append((line, NAME_SIZE, True, color))

        def add(text: str, count: int = 1, size: float = TEXT_SIZE) -> None:
            for part in wrap(printable(text), size, room, count):
                lines.append((part, size, False, MUTED))

        if level == SHORT:
            if years(info):
                add(years(info))
        else:
            for fact in (info.birth, info.death):
                if fact:
                    add(*self._fact(fact, level, room))
        if node.marriage and level != SHORT:
            add(*self._fact(node.marriage, level, room))
        for union in node.unions[:MAX_UNIONS]:
            mark = f"x{union.number}" if union.number else "x"
            if level == SHORT:
                if union.spouse:
                    add(f"{mark} {union.spouse}")
                continue
            if union.marriage:
                symbol = Fact(mark, union.marriage.date, union.marriage.year)
                symbol.place = union.marriage.place
                add(*self._fact(symbol, level, room))
                mark = "avec"
            if union.spouse:
                text = f"{mark} {union.spouse}"
                add(f"{text} ({union.spouse_years})" if union.spouse_years else text, 2)
        hidden = len(node.unions) - MAX_UNIONS
        if hidden > 0:
            add(f"et {hidden} autre{'s' if hidden > 1 else ''} union{'s' if hidden > 1 else ''}")
        height = 2 * (SHORT_PAD if level == SHORT else PAD) + sum(size * MM_PER_POINT * LEADING for _, size, _, _ in lines)
        if photo:
            height = max(height, PHOTO + 2 * PAD)
        return Box(lines, height, photo)

    @staticmethod
    def _fact(fact: Fact, level: str, room: float) -> tuple[str, int]:
        """Le texte d'un événement, et le nombre de lignes permis."""
        date = fact.date
        full = ", ".join(part for part in (date, fact.place) if part)
        text = f"{fact.symbol} {full}"
        if level == FULL:
            return text, 2
        if width(printable(text), TEXT_SIZE) > room and fact.year:
            # sur une ligne : l'année et le lieu disent plus qu'une date coupée
            text = ", ".join(p for p in (f"{fact.symbol} {fact.year}", fact.place) if p)
        return text, 1


def _window(root: Node, per_page: int) -> list[list[Node]]:
    """Les chemins (de la racine à chaque bout) visibles sur une feuille."""
    paths: list[list[Node]] = []
    stack = [[root]]
    while stack:
        path = stack.pop()
        node = path[-1]
        if len(path) == per_page or not node.branches:
            paths.append(path)
            continue
        for child in reversed(node.branches):
            stack.append(path + [child])
    return paths


def _place(paths: list[list[Node]], boxes: Boxes, level: str, extra: float = 0.0):
    """Place un ensemble de chemins ; renvoie (racine, bouts, hauteur).

    Chaque case est centrée sur ses branches ; une case plus haute que ses
    branches les écarte, sans jamais recouvrir la voisine de sa colonne.
    """
    leaves: list[Placed] = []

    def shift(item: Placed, delta: float) -> None:
        stack = [item]
        while stack:
            current = stack.pop()
            current.y += delta
            stack.extend(current.children)

    def contour(item: Placed) -> dict[int, tuple[float, float]]:
        found: dict[int, tuple[float, float]] = {}
        stack = [item]
        while stack:
            current = stack.pop()
            top, bottom = current.y, current.y + current.box.height
            low, high = found.get(current.column, (top, bottom))
            found[current.column] = (min(low, top), max(high, bottom))
            stack.extend(current.children)
        return found

    def build(group: list[list[Node]], depth: int) -> Placed:
        node = group[0][depth]
        item = Placed(node, boxes.get(node, level), depth, 0.0)
        children: list[list[list[Node]]] = []
        for path in group:
            if len(path) > depth + 1:
                if children and children[-1][0][depth + 1] is path[depth + 1]:
                    children[-1].append(path)
                else:
                    children.append([path])
        if not children:
            leaves.append(item)
            return item
        columns: dict[int, float] = {}
        for child_group in children:
            child = build(child_group, depth + 1)
            outline = contour(child)
            delta = 0.0
            if columns:
                delta = max(
                    columns[column]
                    - outline[column][0]
                    + (SIBLING_GAP if column == depth + 1 else COUSIN_GAP)[level]
                    + extra
                    for column in outline
                    if column in columns
                )
                shift(child, delta)
            for column, (_, bottom) in outline.items():
                columns[column] = max(columns.get(column, bottom + delta), bottom + delta)
            item.children.append(child)
        middle = (item.children[0].middle + item.children[-1].middle) / 2
        item.y = middle - item.box.height / 2
        return item

    root = build(paths, 0)
    outline = contour(root)
    top = min(low for low, _ in outline.values())
    bottom = max(high for _, high in outline.values())
    shift(root, -top)
    return root, leaves, bottom - top


def _split(paths: list[list[Node]], boxes: Boxes, level: str, limit: float):
    """Partage des chemins entre feuilles, de préférence entre deux familles."""
    parts = []
    start = 0
    while start < len(paths):
        # recherche du plus grand nombre de bouts qui tiennent
        low, high = 1, len(paths) - start
        while low < high:
            middle = (low + high + 1) // 2
            if _place(paths[start : start + middle], boxes, level)[2] <= limit:
                low = middle
            else:
                high = middle - 1
        count = low
        if start + count < len(paths):
            # couper là où les deux bouts voisins sont les moins parents
            best, best_depth = count, None
            for candidate in range(count, max(0, int(count * 0.6)), -1):
                before = paths[start + candidate - 1]
                after = paths[start + candidate]
                depth = sum(1 for a, b in zip(before, after) if a is b)
                if best_depth is None or depth < best_depth:
                    best, best_depth = candidate, depth
            count = best
        parts.append(paths[start : start + count])
        start += count
    return parts


def _blocks(branch: Branch, settings: Settings) -> list[Block]:
    """Découpe toute la branche en blocs, dans l'ordre de lecture."""
    boxes = Boxes(settings, branch.direction)
    blocks: list[Block] = []
    queue = deque([branch.root])
    while queue:
        root = queue.popleft()
        first = root is branch.root
        limit = settings.content_height - CAPTION - (0 if first else BLOCK_TITLE)
        paths = _window(root, settings.per_page)
        levels = (FULL, MEDIUM, SHORT) if settings.detailed else (SHORT,)
        chosen = None
        for level in levels:
            placed, leaves, height = _place(paths, boxes, level)
            if height <= limit:
                chosen = [Block(root, placed, height, level, leaves=leaves)]
                break
        if chosen is None:
            level = MEDIUM if settings.detailed else SHORT
            limit = settings.content_height - CAPTION - BLOCK_TITLE
            chosen = []
            for part in _split(paths, boxes, level, limit):
                placed, leaves, height = _place(part, boxes, level)
                chosen.append(Block(root, placed, height, level, leaves=leaves))
        for number, block in enumerate(chosen, 1):
            block.part, block.parts = number, len(chosen)
            block.is_first = first
            blocks.append(block)
        queue.extend(path[-1] for path in paths if path[-1].branches)
    return blocks


def _block_height(block: Block) -> float:
    return block.height + CAPTION + (BLOCK_TITLE if _has_title(block) else 0)


def _has_title(block: Block) -> bool:
    return not block.is_first or block.part > 1


def _pages(blocks: list[Block], settings: Settings) -> list[list[Block]]:
    """Range les blocs sur les feuilles, en gardant leur ordre."""
    pages: list[list[Block]] = []
    left = 0.0
    for block in blocks:
        need = _block_height(block)
        if pages and need + BLOCK_GAP <= left:
            pages[-1].append(block)
            left -= need + BLOCK_GAP
        else:
            pages.append([block])
            left = settings.content_height - need
    return pages


def layout_branch(
    branch: Branch, settings: Settings, title: str, first_page: int = 1
) -> list[dict[str, Any]]:
    """Met en page une branche ; les feuilles sont numérotées à partir de
    ``first_page``. L'en-tête et le pied sont posés par ``finish``."""
    blocks = _blocks(branch, settings)
    pages = _pages(blocks, settings)
    continued: dict[int, int] = {}  # personne reprise → page de sa suite
    appears: dict[int, int] = {}  # personne → page de sa case
    for number, page in enumerate(pages, first_page):
        for block in page:
            block.page = number
            continued.setdefault(id(block.root), number)
            stack = [block.placed]
            while stack:
                item = stack.pop()
                appears.setdefault(id(item.node), number)
                stack.extend(item.children)
    boxes = Boxes(settings, branch.direction)
    out = []
    for page in pages:
        # les dates et les lieux n'ont pas tenu : l'écran le dit
        shortened = settings.detailed and any(b.level == SHORT for b in page)
        items: list[dict[str, Any]] = []
        spare = settings.content_height - sum(_block_height(b) for b in page)
        spare -= BLOCK_GAP * (len(page) - 1)
        if len(page) == 1 and spare > 0:
            _stretch(page[0], boxes, spare)
        y = MARGIN + HEADER
        for block in page:
            y = _draw_block(items, block, y, branch, settings, continued, appears)
            y += BLOCK_GAP
        out.append({"title": title, "items": items, "shortened": shortened})
    return out


def _paths_of(item: Placed) -> list[list[Node]]:
    if not item.children:
        return [[item.node]]
    return [
        [item.node] + path for child in item.children for path in _paths_of(child)
    ]


def _stretch(block: Block, boxes: Boxes, spare: float) -> None:
    """Aère un bloc seul sur sa feuille, sans l'étirer démesurément."""
    if len(block.leaves) < 2:
        return
    extra = min(STRETCH_MAX, spare / (len(block.leaves) - 1))
    placed, leaves, height = _place(_paths_of(block.placed), boxes, block.level, extra)
    if height <= block.height + spare:
        block.placed, block.leaves, block.height = placed, leaves, height


# --- dessin -------------------------------------------------------------------
def _text(x, y, text, size, color=INK, bold=False, anchor="start", link=0):
    item = {
        "t": "text",
        "x": round(x, 3),
        "y": round(y, 3),
        "text": text,
        "size": size,
        "color": color,
        "bold": bold,
        "anchor": anchor,
        "w": round(width(text, size, bold), 3),
    }
    if link:
        item["page"] = link
    return item


def _line(points, color=LINE, thickness=0.25):
    return {
        "t": "line",
        "points": [[round(x, 3), round(y, 3)] for x, y in points],
        "color": color,
        "sw": thickness,
    }


def _rect(x, y, w, h, fill=PAPER, stroke="", radius=0.0, link=0):
    item = {
        "t": "rect",
        "x": round(x, 3),
        "y": round(y, 3),
        "w": round(w, 3),
        "h": round(h, 3),
        "fill": fill,
        "stroke": stroke,
        "r": radius,
    }
    if link:
        item["page"] = link
    return item


def _caption(direction: str, generation: int) -> str:
    names = ANCESTOR_CAPTIONS if direction == ANCESTORS else DESCENDANT_CAPTIONS
    if generation <= len(names):
        return names[generation - 1]
    return f"Génération {generation}"


def _draw_block(items, block, y, branch, settings, continued, appears) -> float:
    step = settings.box_width + COLUMN_GAP
    if _has_title(block):
        name = printable(of_person(block.root.info))
        text, link = f"Suite {name}", appears.get(id(block.root), 0)
        if block.root is branch.root:
            link = 0
        if block.parts > 1:
            text = f"{text} (partie {block.part} sur {block.parts})"
        if link and link != block.page:
            text = f"{text}, venant de la page {link}"
        else:
            link = 0
        limit = settings.page_size[0] - 2 * MARGIN
        items.append(
            _text(MARGIN, y + 3.4, shorten(text, NAME_SIZE, limit, True), NAME_SIZE,
                  ACCENT, True, link=link)
        )
        items.append(_line([(MARGIN, y + 4.7), (MARGIN + limit, y + 4.7)], BORDER, 0.2))
        y += BLOCK_TITLE
    columns = set()
    stack = [block.placed]
    while stack:
        item = stack.pop()
        columns.add(item.column)
        stack.extend(item.children)
    for column in sorted(columns):
        caption = _caption(branch.direction, block.root.generation + column)
        if caption:
            caption = shorten(caption, SMALL_SIZE, settings.box_width)
            items.append(_text(MARGIN + column * step, y + 2.8, caption, SMALL_SIZE, MUTED))
    y += CAPTION
    boxes_items: list[dict[str, Any]] = []
    stack = [block.placed]
    while stack:
        item = stack.pop()
        x = MARGIN + item.column * step
        _draw_links(items, item, x, y, settings)
        _draw_box(boxes_items, item, x, y, settings)
        _draw_tag(boxes_items, item, x, y, block, settings, continued, appears)
        stack.extend(item.children)
    items.extend(boxes_items)
    return y + block.height


def _draw_links(items, item: Placed, x: float, y: float, settings: Settings) -> None:
    if not item.children:
        return
    start = x + settings.box_width
    bend = start + COLUMN_GAP / 2
    end = start + COLUMN_GAP
    middle = y + item.middle
    points = [y + child.middle for child in item.children]
    items.append(_line([(start, middle), (bend, middle)]))
    top, bottom = min(points + [middle]), max(points + [middle])
    if bottom - top > 0.01:
        items.append(_line([(bend, top), (bend, bottom)]))
    for child, point in zip(item.children, points):
        items.append(_line([(bend, point), (end, point)]))
        if child.node.union_number:
            items.append(
                _text(end - 0.5, point - 0.7, f"x{child.node.union_number}", 5.2,
                      MUTED, anchor="end")
            )


def _draw_box(items, item: Placed, x: float, y: float, settings: Settings) -> None:
    info, box = item.node.info, item.box
    top = y + item.y
    # la couleur donnée à la bulle dans l'arbre
    fill, border = CARD_COLORS.get(info.color, (PAPER, BORDER))
    items.append(_rect(x, top, settings.box_width, box.height, fill, border, 0.9))
    items.append(_rect(x, top + 0.9, STRIPE, box.height - 1.8, COLORS[info.sex]))
    left = x + STRIPE + PAD
    if box.photo:
        items.append(
            {"t": "image", "x": round(left, 3), "y": round(top + PAD, 3),
             "w": PHOTO, "h": PHOTO, "image": box.photo}
        )
        left += PHOTO + PAD
    text_height = sum(size * MM_PER_POINT * LEADING for _, size, _, _ in box.lines)
    baseline = top + (box.height - text_height) / 2
    for text, size, bold, color in box.lines:
        advance = size * MM_PER_POINT * LEADING
        items.append(_text(left, baseline + advance * 0.78, text, size, color, bold))
        baseline += advance


def _draw_tag(items, item, x, y, block, settings, continued, appears) -> None:
    """Le renvoi à droite de la case : « → p. 5 », « voir p. 2 », « plus bas »."""
    node = item.node
    page = 0
    if node.duplicate_of is not None:
        page = continued.get(id(node.duplicate_of)) or appears.get(id(node.duplicate_of), 0)
        text = "même page" if page == block.page else f"voir p. {page}"
    elif not item.children and node.branches:
        page = continued.get(id(node), 0)
        text = "plus bas" if page == block.page else f"→ p. {page}"
    if not page:
        return
    w = width(text, SMALL_SIZE, True) + 2
    h = 4.0
    left, top = x + settings.box_width + 0.8, y + item.middle - h / 2
    items.append(_rect(left, top, w, h, "#e6efe9", "", 1.0, link=page))
    items.append(_text(left + 1, top + 2.85, text, SMALL_SIZE, ACCENT, True, link=page))


def finish(pages: list[dict[str, Any]], settings: Settings, legend: str, note: str) -> None:
    """Pose l'en-tête (titre, numéro) et le pied (légende, date) des feuilles."""
    page_width, page_height = settings.page_size
    right = page_width - MARGIN
    for number, page in enumerate(pages, 1):
        label = f"Page {number} sur {len(pages)}"
        room = page_width - 2 * MARGIN - width(label, 8) - 6
        header = [
            _text(MARGIN, MARGIN + 4.4, shorten(printable(page["title"]), 13, room, True),
                  13, INK, True),
            _text(right, MARGIN + 4.4, label, 8, MUTED, anchor="end"),
            _line([(MARGIN, MARGIN + 7.4), (right, MARGIN + 7.4)], ACCENT, 0.5),
        ]
        base = page_height - MARGIN
        room = page_width - 2 * MARGIN - width(note, SMALL_SIZE) - 6
        footer = [
            _text(MARGIN, base, shorten(legend, SMALL_SIZE, room), SMALL_SIZE, MUTED),
            _text(right, base, note, SMALL_SIZE, MUTED, anchor="end"),
        ]
        page["items"] = header + page["items"] + footer
        page["number"] = number
