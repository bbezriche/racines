#!/usr/bin/env python3
"""Fabrique la police « Racines Impression » (aperçu et PDF, ADR 0010).

    pip install fonttools brotli
    python3 tools/police-impression.py

Fige Inter (police variable de l'interface) en deux graisses, 400 et 600, à la
taille optique 14, et ne garde que les écritures utiles à un arbre : latin
étendu, grec, cyrillique, vietnamien. Le crénage est retiré : fpdf2 et le
navigateur calculent alors la même largeur de texte, et l'aperçu coupe les
lignes au même endroit que le PDF.

Écrit les .ttf pour le PDF (API) et les mêmes .woff2 pour l'aperçu (web). À
relancer seulement si Inter change ; les fichiers obtenus sont dans le dépôt.
Inter est sous licence OFL : le texte est à côté des .ttf, et le nom de famille
change comme la licence le demande pour une version modifiée.
"""

from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "gramps-web/fonts/Inter-roman.var.woff2"
PDF_FONTS = ROOT / "gramps-web-api/gramps_webapi/racines/printing/fonts"
WEB_FONTS = ROOT / "gramps-web/fonts"
FAMILY = "Racines Impression"
WEIGHTS = {"Regular": 400, "SemiBold": 600}

# Bornes comprises
RANGES = (
    (0x20, 0x7E),  # latin de base
    (0xA0, 0x24F),  # latin étendu
    (0x2B0, 0x2FF),  # signes diacritiques
    (0x370, 0x52F),  # grec, cyrillique
    (0x1E00, 0x1FFF),  # latin étendu additionnel, grec étendu
    (0x2010, 0x202F),  # tirets, guillemets, † et espaces fines
)
EXTRA = (0x2032, 0x2033, 0x2039, 0x203A, 0x20AC, 0x2116, 0x2122, 0x2190, 0x2192)
# Signes que la mise en page emploie : leur absence donnerait des cases vides
REQUIRED = "°†×→…–·’«» éÉœŒ"


def build(style: str, weight: int) -> None:
    font = instantiateVariableFont(TTFont(SOURCE), {"wght": weight, "opsz": 14})

    options = subset.Options()
    options.layout_features = []
    options.name_IDs = ["*"]
    options.notdef_outline = True
    options.hinting = False
    subsetter = subset.Subsetter(options)
    codes = {c for first, last in RANGES for c in range(first, last + 1)}
    subsetter.populate(unicodes=codes | set(EXTRA))
    subsetter.subset(font)

    names = {
        1: FAMILY,
        4: f"{FAMILY} {style}",
        6: f"RacinesImpression-{style}",
        16: FAMILY,
    }
    for record in list(font["name"].names):
        if record.nameID in names:
            font["name"].setName(
                names[record.nameID],
                record.nameID,
                record.platformID,
                record.platEncID,
                record.langID,
            )

    missing = [c for c in REQUIRED if ord(c) not in font.getBestCmap()]
    if missing:
        raise SystemExit(f"Signes absents de la police : {missing}")

    font.flavor = None
    font.save(PDF_FONTS / f"RacinesImpression-{style}.ttf")
    font.flavor = "woff2"
    font.save(WEB_FONTS / f"RacinesImpression-{style}.woff2")
    print(f"{style} : {len(font.getGlyphOrder())} signes")


if __name__ == "__main__":
    for style, weight in WEIGHTS.items():
        build(style, weight)
