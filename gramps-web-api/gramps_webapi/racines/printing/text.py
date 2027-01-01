"""Impression : mesure et découpe du texte avec la police du document.

L'aperçu (navigateur) et le PDF utilisent la même police, « Racines
Impression » (Inter, licence OFL) ; on la mesure ici une seule fois pour que
les deux tombent exactement au même endroit.
"""

from __future__ import annotations

import os
import re
from functools import lru_cache

from unidecode import unidecode

FONT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fonts")
FONT_FILES = {
    False: os.path.join(FONT_DIR, "RacinesImpression-Regular.ttf"),
    True: os.path.join(FONT_DIR, "RacinesImpression-SemiBold.ttf"),
}
MM_PER_POINT = 25.4 / 72
ELLIPSIS = "…"


@lru_cache(maxsize=2)
def _metrics(bold: bool) -> tuple[dict[int, int], int]:
    # chargé à l'usage : inutile au démarrage (ADR 0014)
    from fontTools.ttLib import TTFont

    with TTFont(FONT_FILES[bold]) as font:
        widths = font["hmtx"].metrics
        cmap = font.getBestCmap()
        return (
            {code: widths[glyph][0] for code, glyph in cmap.items()},
            font["head"].unitsPerEm,
        )


def printable(text: str) -> str:
    """Le texte sans caractère absent de la police (translittéré sinon)."""
    known = _metrics(False)[0]
    out = []
    for char in re.sub(r"[ \t\r\n]+", " ", str(text)).strip():
        out.append(char if ord(char) in known else unidecode(char).strip())
    return "".join(out)


def width(text: str, size: float, bold: bool = False) -> float:
    """Largeur du texte en millimètres, pour un corps en points."""
    advances, units = _metrics(bold)
    total = sum(advances.get(ord(char), units // 2) for char in text)
    return total / units * size * MM_PER_POINT


def shorten(text: str, size: float, limit: float, bold: bool = False) -> str:
    """Coupe le texte avec « … » s'il dépasse ``limit`` millimètres."""
    if width(text, size, bold) <= limit:
        return text
    while text and width(text.rstrip(" ,") + ELLIPSIS, size, bold) > limit:
        text = text[:-1]
    return text.rstrip(" ,") + ELLIPSIS


def wrap(
    text: str, size: float, limit: float, lines: int, bold: bool = False
) -> list[str]:
    """Découpe aux espaces en ``lines`` lignes au plus."""
    words = text.split(" ")
    out: list[str] = []
    while words and len(out) < lines - 1:
        line = words.pop(0)
        while words and width(f"{line} {words[0]}", size, bold) <= limit:
            line = f"{line} {words.pop(0)}"
        out.append(shorten(line, size, limit, bold))
    if words:
        out.append(shorten(" ".join(words), size, limit, bold))
    return out
