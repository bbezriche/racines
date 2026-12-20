"""Tests de la phonétique française des noms."""

import pytest

from gramps_webapi.racines.duplicates.phonetic import (
    normalize,
    phonetic_fr,
    sounds_alike,
    strip_accents,
)

SAME = [
    ("Dupont", "Dupond"),
    ("Dupont", "Dupon"),
    ("Lefèvre", "Lefebvre"),
    ("Lefèvre", "Lefébure"),
    ("Lefebvre", "Lefebure"),
    ("Lefèvre", "Le Fèvre"),
    ("Mathieu", "Matthieu"),
    ("Bourgeois", "Bourjois"),
    ("Boulanger", "Boulangé"),
    ("Dupré", "Dupret"),
    ("Dupré", "Duprez"),
    ("Devaux", "Devau"),
    ("Devaux", "Deveaux"),
    ("Rousseau", "Roussot"),
    ("Chevalier", "Chevallier"),
    ("Philippe", "Filippe"),
    ("Thomas", "Tomas"),
    ("Durand", "Durant"),
    ("Girard", "Gérard"),
    ("Fabre", "Favre"),
    ("Hébert", "Ébert"),
    ("Cécile", "Sécile"),
    ("Guillaume", "Guilhaume"),
    ("Jacques", "Jacque"),
    ("Marie", "Mary"),
    ("Jean", "Jehan"),
    ("Lévesque", "Levesque"),
    ("Moreau", "MOREAU"),
    ("Kœnig", "Koenig"),
    ("Lemaître", "Lemaitre"),
]

DIFFERENT = [
    ("Martin", "Martineau"),
    ("Moreau", "Morel"),
    ("Bernard", "Bertrand"),
    ("Petit", "Petitjean"),
    ("Robert", "Richard"),
    ("Roux", "Leroux"),
    ("Dupont", "Durand"),
    ("Lefèvre", "Lefort"),
]


@pytest.mark.parametrize("name1,name2", SAME)
def test_same_sound(name1, name2):
    assert phonetic_fr(name1) == phonetic_fr(name2)
    assert sounds_alike(name1, name2)


@pytest.mark.parametrize("name1,name2", DIFFERENT)
def test_different_sound(name1, name2):
    assert phonetic_fr(name1) != phonetic_fr(name2)
    assert not sounds_alike(name1, name2)


def test_known_keys():
    assert phonetic_fr("Dupont") == "DPN"
    assert phonetic_fr("Lefebvre") == "LFBR"
    assert phonetic_fr("Mathieu") == "MTA"
    assert phonetic_fr("Bourgeois") == "BRJA"


def test_empty_and_symbols():
    assert phonetic_fr("") == ""
    assert phonetic_fr(None) == ""
    assert phonetic_fr("- ' ?") == ""
    assert not sounds_alike("", "")
    assert phonetic_fr("A") == "A"
    assert phonetic_fr("Eu") == "A"


def test_silent_end_never_empties_name():
    # un nom fait seulement de consonnes muettes garde quelque chose
    assert phonetic_fr("Ts") != ""


def test_strip_accents_and_normalize():
    assert strip_accents("Œuvre Ça àé") == "OEUVRE SA AE"
    assert strip_accents("Straße") == "STRASSE"
    assert normalize("Jean-Baptiste  d'Arc") == "JEAN BAPTISTE D ARC"
    assert normalize("") == ""
