"""Noms français des types que Gramps ne traduit pas.

Gramps range une balise personnalisée d'ELIE (``1 _SIGN YES``) dans un
événement dont le type est le nom de la balise : « _SIGN » s'afficherait tel
quel. On ajoute à la traduction de Gramps un catalogue de secours, consulté
seulement pour les textes que Gramps ne connaît pas : les données ne changent
pas (l'export réécrit ``_SIGN``), seul l'affichage est en français.
"""

from __future__ import annotations

import gettext
from typing import Any

# Balises personnalisées d'ELIE 6.2 (et de logiciels voisins)
CUSTOM_TYPE_NAMES: dict[str, str] = {
    "_SOSA": "Numéro Sosa",
    "_FLAG": "Marqueur",
    "_SIGN": "Sait signer",
    "_CRE": "Fiche créée le",
    "_GED": "Importée le",
    "_UGVN": "Prénom usuel",
    "_UID": "Identifiant unique",
    "_MILT": "Service militaire",
    "_DEG": "Diplôme",
    "_ELEC": "Élection",
    "_MDCL": "Information médicale",
    "_EXCM": "Excommunication",
    "_FUN": "Funérailles",
    "_INTE": "Inhumation",
    "_BRTM": "Circoncision",
    "_WEIG": "Poids",
    "_HEIG": "Taille",
    "_PRMN": "Numéro permanent",
    "_TODO": "À faire",
    "_STAT": "Statut",
    "_PHOTO": "Photo",
    # textes de Gramps restés en anglais dans le catalogue français
    "GEDCOM import": "Import GEDCOM",
}

# Valeurs oui / non écrites par ces balises
YES_NO = {"YES": "Oui", "Y": "Oui", "NO": "Non", "N": "Non"}


class _CustomNames(gettext.NullTranslations):
    """Catalogue de secours : les noms ci-dessus, le reste inchangé."""

    def gettext(self, message: str) -> str:
        return CUSTOM_TYPE_NAMES.get(message, message)

    def pgettext(self, context: str, message: str) -> str:
        return CUSTOM_TYPE_NAMES.get(message, message)


def install_custom_names(locale: Any) -> Any:
    """Ajoute le catalogue de secours à la traduction d'un GrampsLocale.

    Seulement pour le français, et une seule fois par traduction.
    """
    translation = getattr(locale, "translation", None)
    lang = str(getattr(locale, "lang", "") or "")
    if translation is None or not lang.startswith("fr"):
        return locale
    if getattr(translation, "_racines_custom_names", False):
        return locale
    if hasattr(translation, "add_fallback"):
        translation.add_fallback(_CustomNames())
        translation._racines_custom_names = True
    return locale
