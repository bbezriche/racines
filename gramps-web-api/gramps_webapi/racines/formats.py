"""Formats français par défaut : dates lisibles par une généalogiste.

Gramps affiche les dates en ISO (« 1987-08-29 ») tant qu'on ne choisit pas
un autre format. En mode local, Racines choisit sans rien demander le format
« Jour Mois Année » du français (« 29 août 1987 ») et corrige deux défauts
de l'afficheur français de Gramps 6.0 :

- le premier du mois s'écrit « 1er août 1987 » ;
- le calendrier républicain s'affichait « Brumaire 3, 8 (Républicain) » ; il
  s'écrit désormais comme dans les registres : « 3 brumaire an VIII ».

Les qualificatifs (« vers 1650 », « avant 1702 », « entre 1700 et 1710 »,
« estimée 1650 ») restent ceux de Gramps, déjà en bon français.

Les noms, eux, sont mis en forme par l'interface (``RacinesFormats.js``).
"""

from __future__ import annotations

from typing import Any

from flask import Flask
from gramps.gen.config import config
from gramps.gen.datehandler import LANG_TO_DISPLAY
from gramps.gen.datehandler._date_fr import DateDisplayFR
from gramps.gen.lib import Date

# « Jour Mois Année » dans la liste des formats de l'afficheur français
DATE_FORMAT_DAY_MONTH_YEAR = 2

DEFAULTS: dict[str, Any] = {
    # format de date de Gramps imposé en mode local (None : ne rien changer)
    "RACINES_DATE_FORMAT": DATE_FORMAT_DAY_MONTH_YEAR,
}

_ROMAN = (
    (1000, "M"),
    (900, "CM"),
    (500, "D"),
    (400, "CD"),
    (100, "C"),
    (90, "XC"),
    (50, "L"),
    (40, "XL"),
    (10, "X"),
    (9, "IX"),
    (5, "V"),
    (4, "IV"),
    (1, "I"),
)

# mois du calendrier républicain, comme dans les registres
REPUBLICAN_MONTHS = (
    "",
    "vendémiaire",
    "brumaire",
    "frimaire",
    "nivôse",
    "pluviôse",
    "ventôse",
    "germinal",
    "floréal",
    "prairial",
    "messidor",
    "thermidor",
    "fructidor",
    "jour complémentaire",
)


def roman(number: int) -> str:
    """Chiffres romains d'un entier positif (« an VIII »)."""
    if number <= 0:
        return str(number)
    out = []
    for value, letters in _ROMAN:
        while number >= value:
            out.append(letters)
            number -= value
    return "".join(out)


def _day(day: int) -> str:
    return "1er" if day == 1 else str(day)


class DateDisplayRacines(DateDisplayFR):
    """Afficheur de dates français de Racines."""

    def _display_gregorian(self, date_val, **kwargs):
        value = super()._display_gregorian(date_val, **kwargs)
        if (
            self.format == DATE_FORMAT_DAY_MONTH_YEAR
            and date_val[0] == 1
            and date_val[1]
            and value.startswith("1 ")
        ):
            value = "1er " + value[2:]
        return value

    # le julien s'écrit comme le grégorien (Gramps ajoute « (Julien) »)
    _display_julian = _display_gregorian

    def _display_french(self, date_val, **kwargs):
        if self.format == 0:
            return self.display_iso(date_val)
        day, month, year = date_val[0], date_val[1], date_val[2]
        parts = []
        if month == 13:
            # les jours complémentaires (sans-culottides)
            parts.append(
                f"{day}e jour complémentaire" if day else "jours complémentaires"
            )
        else:
            if day and month:
                parts.append(_day(day))
            if month:
                parts.append(REPUBLICAN_MONTHS[month])
        parts.append(f"an {roman(year)}")
        return " ".join(parts)

    def format_extras(self, cal, newyear):
        # « an VIII » suffit à dire que c'est le calendrier républicain
        if cal == Date.CAL_FRENCH:
            cal = Date.CAL_GREGORIAN
        return super().format_extras(cal, newyear)


def register() -> None:
    """Remplace l'afficheur français de Gramps par celui de Racines."""
    for key, displayer in list(LANG_TO_DISPLAY.items()):
        if displayer is DateDisplayFR:
            LANG_TO_DISPLAY[key] = DateDisplayRacines


def init_app(app: Flask) -> None:
    """Formats français : afficheur de Racines, et « 29 août 1987 » en mode
    local, sans réglage de l'utilisatrice."""
    for key, value in DEFAULTS.items():
        app.config.setdefault(key, value)
    register()
    date_format = app.config["RACINES_DATE_FORMAT"]
    if app.config.get("RACINES_LOCAL_MODE") and date_format is not None:
        config.set("preferences.date-format", int(date_format))
