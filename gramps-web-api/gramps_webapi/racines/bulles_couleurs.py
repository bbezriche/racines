"""La couleur et le petit texte d'une bulle, sur la fiche de la personne.

À part de ``bulles.py`` pour servir aussi à l'impression.
"""

from __future__ import annotations

from gramps.gen.lib import Attribute, AttributeType, Person

COLOR_ATTRIBUTE = "Couleur de la bulle"
TEXT_ATTRIBUTE = "Texte de la bulle"
# Les couleurs que l'on choisit à la main, les mêmes que dans l'interface
# (RacinesBubbleColors.js) : {clé: (carte, bord)} sur le papier. Les fiches
# certifiées ont l'une d'elles, l'or au départ.
COLORS: dict[str, tuple[str, str]] = {
    "or": ("#fdf0c4", "#d3a933"),
    "corail": ("#fde3d6", "#dd8a63"),
    "rose": ("#fbdde8", "#d97a9e"),
    "violet": ("#e9e0fa", "#a489d8"),
    "bleu": ("#dbe8fb", "#7ba2dd"),
    "turquoise": ("#d0efee", "#55aeab"),
    "vert": ("#dcf0d3", "#7fb56a"),
    "gris": ("#e1e4e7", "#98a1a8"),
}


def is_named(attribute: Attribute, name: str) -> bool:
    kind = attribute.get_type()
    return int(kind) == AttributeType.CUSTOM and str(kind) == name


def value_of(person: Person, name: str) -> str:
    """La valeur de l'attribut ; la première si une fusion en a laissé deux."""
    for attribute in person.get_attribute_list():
        if is_named(attribute, name) and attribute.get_value().strip():
            return attribute.get_value().strip()
    return ""


def color_of(person: Person) -> str:
    """La clé de la couleur choisie, vide sans couleur connue."""
    key = value_of(person, COLOR_ATTRIBUTE).lower()
    return key if key in COLORS else ""
