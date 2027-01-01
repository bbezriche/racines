"""Impression d'une branche en PDF (ADR 0010).

- ``GET /api/racines/print/preview`` : les feuilles, telles qu'elles seront
  imprimées, et un résumé (pages, personnes, vivants masqués) ;
- ``GET /api/racines/print/pdf`` : les mêmes feuilles en PDF.

Les deux routes ont les mêmes paramètres et passent par ``build`` : l'aperçu
et le fichier ne peuvent pas différer.
"""

from __future__ import annotations

import base64
import re
from dataclasses import dataclass, field
from datetime import date
from io import BytesIO
from typing import Any, Callable

from flask import jsonify, request, send_file
from gramps.gen.lib import Date, Person
from unidecode import unidecode

from ...api.media import get_media_handler
from ...api.util import (
    abort_with_message,
    get_db_handle,
    get_locale_for_language,
    get_tree_from_jwt_or_fail,
)
from .. import racines_bp
from ..bulles_couleurs import COLORS, color_of
from ..common import require
from ..formats import DATE_FORMAT_DAY_MONTH_YEAR
from .data import (
    ANCESTORS,
    DESCENDANTS,
    LIVING_HIDE,
    LIVING_MODES,
    SIDE_ALL,
    SIDES,
    Reader,
    TooManyPeople,
    read_branch,
)
from .layout import (
    LANDSCAPE,
    ORIENTATIONS,
    PAPERS,
    Settings,
    finish,
    layout_branch,
    max_per_page,
    of_person,
)
from .pdf import render_pdf
from .photos import Photos
from .text import printable

BOTH = "les-deux"
DIRECTIONS = (ANCESTORS, DESCENDANTS, BOTH)
MAX_PAGES = 400
MAX_GENERATIONS = 100
MAX_TITLE = 100

HEADINGS = {
    (ANCESTORS, "tous"): "Ancêtres",
    (ANCESTORS, "pere"): "Ancêtres du côté du père",
    (ANCESTORS, "mere"): "Ancêtres du côté de la mère",
    (DESCENDANTS, "tous"): "Descendants",
}

LEGEND = (
    (r"°[ \u00a0]", "° naissance"),
    (r"bapt\. ", "bapt. baptême"),
    (r"x\d* |^x\d+$", "x mariage"),
    (r"†[ \u00a0]", "† décès"),
    (r"inh\. ", "inh. inhumation"),
    (r"\bv\. \d", "v. vers"),
    (r"\bav\. \d", "av. avant"),
    (r"\bap\. \d", "ap. après"),
)


@dataclass
class Options:
    """Les choix de l'écran « Imprimer », vérifiés."""

    person: str
    direction: str
    side: str
    generations: int
    living: str
    include_private: bool
    photos: bool
    title: str
    # les couleurs communes des bulles, comme à l'écran ; vide = carte blanche
    certified_color: str
    plain_color: str
    settings: Settings


@dataclass
class Document:
    """Un document prêt à afficher ou à écrire."""

    pages: list[dict[str, Any]]
    size: tuple[float, float]
    title: str
    file_name: str
    images: dict[str, bytes]
    summary: dict[str, Any] = field(default_factory=dict)


def _choice(name: str, default: str, choices) -> str:
    value = request.args.get(name, default)
    if value not in choices:
        abort_with_message(422, f"Le paramètre « {name} » n'est pas reconnu.")
    return value


def _number(name: str, default: int, low: int, high: int) -> int:
    raw = request.args.get(name, str(default))
    if not re.fullmatch(r"\d{1,4}", raw) or not low <= int(raw) <= high:
        abort_with_message(
            422, f"Le paramètre « {name} » doit être un nombre de {low} à {high}."
        )
    return int(raw)


def _flag(name: str, default: bool) -> bool:
    return _choice(name, "1" if default else "0", ("0", "1")) == "1"


def read_options() -> Options:
    """Lit et vérifie les paramètres de la requête."""
    person = request.args.get("person", "")
    if not person or len(person) > 100:
        abort_with_message(422, "Choisissez d'abord une personne.")
    paper = _choice("paper", "a4", PAPERS)
    orientation = _choice("orientation", LANDSCAPE, ORIENTATIONS)
    # au-delà de ce qui reste lisible sur cette feuille, on s'en tient au maximum
    per_page = min(_number("per_page", 4, 2, 20), max_per_page(paper, orientation))
    return Options(
        person=person,
        direction=_choice("direction", ANCESTORS, DIRECTIONS),
        side=_choice("side", SIDE_ALL, SIDES),
        generations=_number("generations", 0, 0, MAX_GENERATIONS),
        living=_choice("living", LIVING_HIDE, LIVING_MODES),
        include_private=_flag("private", False),
        photos=_flag("photos", True),
        title=" ".join(request.args.get("title", "").split())[:MAX_TITLE],
        certified_color=_choice("certified_color", "", ("", *COLORS)),
        plain_color=_choice("plain_color", "", ("", *COLORS)),
        settings=Settings(
            per_page=per_page,
            paper=paper,
            orientation=orientation,
            detailed=_flag("details", True),
            numbers=_flag("numbers", True),
        ),
    )


def _today() -> str:
    today = date.today()
    value = Date()
    value.set_yr_mon_day(today.year, today.month, today.day)
    return _locale().date_displayer.display(value)


def _locale():
    return get_locale_for_language(
        "fr", default=True, date_format=DATE_FORMAT_DAY_MONTH_YEAR
    )


def _legend(pages: list[dict[str, Any]], numbers: bool) -> str:
    """Seulement les abréviations qui figurent dans le document."""
    texts = [
        item["text"] for page in pages for item in page["items"] if item["t"] == "text"
    ]
    used = [
        label
        for pattern, label in LEGEND
        if any(re.search(pattern, text) for text in texts)
    ]
    if numbers:
        used.append("numéro devant le nom : numérotation Sosa")
    return "  ·  ".join(used).replace("  ", "\u00a0 ")


def _card_color(db, options: Options) -> Callable[[Person], str]:
    """La couleur d'une carte : la sienne, sinon celle de son groupe."""
    # certification.py se sert de printing/data.py
    from ..certification import is_certified

    groups = options.certified_color, options.plain_color

    def color(person: Person) -> str:
        own = color_of(person)
        if own or not any(groups):
            return own
        return groups[0] if is_certified(db, person) else groups[1]

    return color


def build(options: Options) -> Document:
    """Le document demandé, en lisant l'arbre de l'utilisatrice."""
    db = get_db_handle()
    person = db.get_person_from_gramps_id(options.person)
    if person is None:
        abort_with_message(404, "Cette personne n'est pas dans l'arbre.")
    photos = None
    if options.photos:
        tree = get_tree_from_jwt_or_fail()
        photos = Photos(db, tree, get_media_handler(db, tree), options.include_private)
    reader = Reader(
        db,
        _locale(),
        living=options.living,
        include_private=options.include_private,
        photo_key=photos.key if photos else None,
        color=_card_color(db, options),
    )
    directions = [options.direction]
    if options.direction == BOTH:
        directions = [ANCESTORS, DESCENDANTS]
    pages: list[dict[str, Any]] = []
    branches = []
    root = reader.info(person)
    for direction in directions:
        side = options.side if direction == ANCESTORS else SIDE_ALL
        try:
            branch = read_branch(reader, person, direction, options.generations, side)
        except TooManyPeople:
            _abort_too_big()
        branches.append(branch)
        heading = HEADINGS[(direction, side)]
        title = f"{heading} {of_person(root)}"
        if options.title:
            title = options.title
            if len(directions) > 1:
                title = f"{title} : {heading.lower()}"
        pages += layout_branch(branch, options.settings, title, len(pages) + 1)
        if len(pages) > MAX_PAGES:
            _abort_too_big()
    numbers = options.settings.numbers and ANCESTORS in directions
    finish(
        pages, options.settings, _legend(pages, numbers), f"Racines, le {_today()}"
    )
    title = options.title or pages[0]["title"]
    if len(directions) > 1 and not options.title:
        title = f"Ancêtres et descendants {of_person(root)}"
    used = {
        item["image"] for page in pages for item in page["items"] if item["t"] == "image"
    }
    return Document(
        pages=pages,
        size=options.settings.page_size,
        title=title,
        file_name=file_name(title),
        images={key: photos.images[key] for key in sorted(used)} if photos else {},
        summary={
            "pages": len(pages),
            "people": len(set().union(*(branch.keys for branch in branches))),
            "generations": {b.direction: b.generations for b in branches},
            "living_masked": len(set().union(*(b.living_masked for b in branches))),
            "private_masked": len(set().union(*(b.private_masked for b in branches))),
            "shortened": sum(page["shortened"] for page in pages),
            "more": any(branch.more for branch in branches),
        },
    )


def _abort_too_big() -> None:
    abort_with_message(
        422,
        f"Cette branche ferait plus de {MAX_PAGES} pages. Choisissez moins de "
        "générations à imprimer, ou partez d'une personne plus proche.",
        error_type="too_many_pages",
    )


def file_name(title: str) -> str:
    """Un nom de fichier sans accent ni signe interdit par Windows."""
    name = re.sub(r"[^A-Za-z0-9]+", "-", unidecode(printable(title))).strip("-")
    return f"{name[:80].strip('-') or 'Arbre'}.pdf"


@racines_bp.route("/print/preview", methods=["GET"])
@racines_bp.doc(operationId="get_racines_print_preview")
@require([])
def print_preview():
    """Return the pages of a branch exactly as they will be printed."""
    options = read_options()
    document = build(options)
    settings = options.settings
    return jsonify(
        {
            "title": document.title,
            "file_name": document.file_name,
            "width": document.size[0],
            "height": document.size[1],
            "pages": document.pages,
            "images": {
                key: "data:image/jpeg;base64," + base64.b64encode(data).decode()
                for key, data in document.images.items()
            },
            "summary": document.summary,
            "per_page": settings.per_page,
            "max_per_page": max_per_page(settings.paper, settings.orientation),
        }
    )


@racines_bp.route("/print/pdf", methods=["GET"])
@racines_bp.doc(operationId="get_racines_print_pdf")
@require([])
def print_pdf():
    """Return the branch as a PDF file."""
    document = build(read_options())
    data = render_pdf(document.pages, document.size, document.title, document.images)
    return send_file(
        BytesIO(data),
        mimetype="application/pdf",
        as_attachment=True,
        download_name=document.file_name,
    )
