"""Impression : écriture du PDF à partir des feuilles mises en page.

fpdf2 (Python pur, LGPL) plutôt que les rapports de Gramps : ceux-ci passent
par GTK et les polices du poste, et sortent dégradés quand elles manquent. Ici
la police est livrée avec Racines et incluse dans le fichier.
"""

from __future__ import annotations

from datetime import datetime, timezone
from io import BytesIO
from typing import TYPE_CHECKING, Any

from .text import FONT_FILES

if TYPE_CHECKING:
    from fpdf import FPDF

FAMILY = "RacinesImpression"


def _rgb(color: str) -> tuple[int, int, int]:
    return tuple(int(color[i : i + 2], 16) for i in (1, 3, 5))  # type: ignore[return-value]


def render_pdf(
    pages: list[dict[str, Any]],
    size: tuple[float, float],
    title: str,
    images: dict[str, bytes],
) -> bytes:
    """Le PDF des feuilles, texte sélectionnable et renvois cliquables."""
    # chargé à l'usage : inutile au démarrage (ADR 0014)
    from fpdf import FPDF

    pdf = FPDF(unit="mm", format=size)
    pdf.set_auto_page_break(False)
    pdf.set_margins(0, 0, 0)
    pdf.c_margin = 0
    pdf.set_title(title)
    pdf.set_creator("Racines")
    pdf.set_lang("fr-FR")
    pdf.set_creation_date(datetime.now(timezone.utc))
    pdf.add_font(FAMILY, "", FONT_FILES[False])
    pdf.add_font(FAMILY, "B", FONT_FILES[True])
    links = {number: pdf.add_link() for number in range(1, len(pages) + 1)}
    for number, link in links.items():
        pdf.set_link(link, page=number)
    for page in pages:
        pdf.add_page()
        for item in page["items"]:
            _DRAW[item["t"]](pdf, item, images)
            if item.get("page") in links and item["t"] == "rect":
                pdf.link(item["x"], item["y"], item["w"], item["h"], links[item["page"]])
            elif item.get("page") in links:
                height = item["size"] * 0.36
                pdf.link(item["x"], item["y"] - height, item["w"], height, links[item["page"]])
    return bytes(pdf.output())


def _draw_text(pdf: FPDF, item: dict[str, Any], _images) -> None:
    pdf.set_font(FAMILY, "B" if item["bold"] else "", item["size"])
    pdf.set_text_color(*_rgb(item["color"]))
    x = item["x"] - (item["w"] if item["anchor"] == "end" else 0)
    pdf.text(x, item["y"], item["text"])


def _draw_line(pdf: FPDF, item: dict[str, Any], _images) -> None:
    pdf.set_draw_color(*_rgb(item["color"]))
    pdf.set_line_width(item["sw"])
    for (x1, y1), (x2, y2) in zip(item["points"], item["points"][1:]):
        pdf.line(x1, y1, x2, y2)


def _draw_rect(pdf: FPDF, item: dict[str, Any], _images) -> None:
    pdf.set_fill_color(*_rgb(item["fill"]))
    style = "F"
    if item["stroke"]:
        pdf.set_draw_color(*_rgb(item["stroke"]))
        pdf.set_line_width(0.2)
        style = "DF"
    pdf.rect(
        item["x"],
        item["y"],
        item["w"],
        item["h"],
        style=style,
        round_corners=bool(item["r"]),
        corner_radius=item["r"],
    )


def _draw_image(pdf: FPDF, item: dict[str, Any], images: dict[str, bytes]) -> None:
    pdf.image(BytesIO(images[item["image"]]), item["x"], item["y"], item["w"], item["h"])


_DRAW = {
    "text": _draw_text,
    "line": _draw_line,
    "rect": _draw_rect,
    "image": _draw_image,
}
