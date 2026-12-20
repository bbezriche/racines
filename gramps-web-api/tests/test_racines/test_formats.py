"""Tests des formats français de Racines (dates)."""

from unittest.mock import patch

import pytest
from flask import Flask
from gramps.gen.config import config
from gramps.gen.datehandler import LANG_TO_DISPLAY
from gramps.gen.lib import Date
from gramps.gen.utils.grampslocale import GrampsLocale

from gramps_webapi.racines import formats


@pytest.fixture
def display():
    formats.register()
    locale = GrampsLocale(lang="fr_FR.UTF-8")
    displayer = formats.DateDisplayRacines(2, blocale=locale)

    def show(mod, cal, value, qual=Date.QUAL_NONE):
        date = Date()
        date.set(qual, mod, cal, value)
        return displayer.display(date)

    return show


G, R, J = Date.CAL_GREGORIAN, Date.CAL_FRENCH, Date.CAL_JULIAN


@pytest.mark.parametrize(
    "mod,cal,value,qual,expected",
    [
        (Date.MOD_NONE, G, (29, 8, 1987, False), Date.QUAL_NONE, "29 août 1987"),
        (Date.MOD_NONE, G, (1, 8, 1987, False), Date.QUAL_NONE, "1er août 1987"),
        (Date.MOD_NONE, G, (0, 3, 1702, False), Date.QUAL_NONE, "mars 1702"),
        (Date.MOD_ABOUT, G, (0, 0, 1650, False), Date.QUAL_NONE, "vers 1650"),
        (Date.MOD_BEFORE, G, (0, 0, 1702, False), Date.QUAL_NONE, "avant 1702"),
        (
            Date.MOD_RANGE,
            G,
            (0, 0, 1700, False, 0, 0, 1710, False),
            Date.QUAL_NONE,
            "entre 1700 et 1710",
        ),
        (Date.MOD_NONE, R, (3, 2, 8, False), Date.QUAL_NONE, "3 brumaire an VIII"),
        (Date.MOD_NONE, R, (1, 1, 2, False), Date.QUAL_NONE, "1er vendémiaire an II"),
        (Date.MOD_NONE, R, (0, 0, 12, False), Date.QUAL_NONE, "an XII"),
        (Date.MOD_NONE, R, (5, 13, 3, False), Date.QUAL_NONE, "5e jour complémentaire an III"),
        (Date.MOD_BEFORE, R, (3, 2, 8, False), Date.QUAL_NONE, "avant 3 brumaire an VIII"),
        (Date.MOD_NONE, J, (12, 3, 1500, False), Date.QUAL_NONE, "12 mars 1500 (Julien)"),
    ],
)
def test_french_dates(display, mod, cal, value, qual, expected):
    """Régression : « Brumaire 3, 8 (Républicain) » et « 1 août 1987 »."""
    assert display(mod, cal, value, qual) == expected


def test_roman():
    assert [formats.roman(n) for n in (1, 4, 8, 9, 14, 1999)] == [
        "I",
        "IV",
        "VIII",
        "IX",
        "XIV",
        "MCMXCIX",
    ]


def test_init_app_local_mode_sets_day_month_year():
    app = Flask(__name__)
    app.config["RACINES_LOCAL_MODE"] = True
    with patch.object(config, "set") as setter:
        formats.init_app(app)
    setter.assert_called_once_with("preferences.date-format", 2)
    assert LANG_TO_DISPLAY["fr"] is formats.DateDisplayRacines


def test_init_app_server_mode_keeps_gramps_format():
    app = Flask(__name__)
    with patch.object(config, "set") as setter:
        formats.init_app(app)
    setter.assert_not_called()
