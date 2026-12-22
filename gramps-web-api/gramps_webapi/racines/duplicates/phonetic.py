"""Phonétique française des noms de famille et des prénoms.

Soundex (anglais) rapproche mal les noms français : il ne sait pas que
« Dupont » et « Dupond » se prononcent pareil, ni que le « b » de « Lefebvre »
est muet. Cette clé s'inspire de **Soundex2** (version française de Soundex
publiée par Frédéric Brouard, 1999) et de **Phonex**, avec quelques règles
ajoutées pour les variantes rencontrées dans les registres paroissiaux.

Étapes, appliquées dans l'ordre au nom en majuscules :

1. Tout ce qui n'est pas une lettre est supprimé (tirets, apostrophes,
   espaces : « Le Fèvre » = « Lefèvre »).
2. Finales : ``É``, ``ÉE``, ``ER``, ``EZ``, ``ET`` se prononcent « é » et
   comptent comme une voyelle finale (« Boulanger » = « Boulangé »,
   « Dupret » = « Dupré ») ; ``E`` et ``ES`` muets sont retirés.
3. Accents et cédilles retirés (È → E, Ç → S, Œ → OE).
4. Groupes de lettres ramenés à un son :
   ``PH`` → F, ``QU``/``Q``/``CK``/``CC`` → K, ``GUE``/``GUI`` → KE/KI,
   ``GE``/``GI``/``GY`` → J (« Bourgeois » = « Bourjois »), ``C`` devant E/I/Y → S,
   ``SC`` devant E/I → S, ``CH`` et ``SCH`` → X (son « ch »), ``C`` et ``G``
   restants → K, ``GN`` → N, ``W`` → V, ``Z`` → S, ``Y`` → I.
5. ``H`` muet supprimé (sauf dans ``CH``, déjà traité).
6. ``V`` et ``B`` rapprochés (même classe B) : « Lefèvre », « Lefebvre » et
   « Lefébure » sont la même famille dans les actes anciens.
7. Toutes les voyelles deviennent ``A`` ; les lettres doublées sont réduites
   (« Matthieu » = « Mathieu »).
8. Consonnes finales muettes retirées, autant de fois que nécessaire :
   ``T``, ``D``, ``S``, ``X`` (« Dupont » = « Dupond », « Devaux » = « Devau »).
9. Les ``A`` sont retirés sauf en première position ; un nom qui se termine
   par un son de voyelle garde un ``A`` final (« Martineau » ≠ « Martin »,
   « Rousseau » = « Roussot »). Les lettres doublées sont à nouveau réduites.

La clé n'est pas tronquée à 4 caractères (contrairement à Soundex2) pour
limiter les rapprochements abusifs entre noms longs.
"""

from __future__ import annotations

import re
import unicodedata
from functools import lru_cache

_RULES: list[tuple[re.Pattern, str]] = [
    (re.compile(pattern), replacement)
    for pattern, replacement in [
        (r"PH", "F"),
        (r"SCH", "X"),
        (r"CH", "X"),
        (r"SC(?=[EIY])", "S"),
        (r"QU", "K"),
        (r"Q", "K"),
        (r"CK", "K"),
        (r"CC(?=[EIY])", "KS"),
        (r"CC", "K"),
        (r"GU(?=[EIY])", "K"),
        (r"G(?=[EIY])", "J"),
        (r"GN", "N"),
        (r"C(?=[EIY])", "S"),
        (r"C", "K"),
        (r"G", "K"),
        (r"W", "V"),
        (r"Z", "S"),
        (r"Y", "I"),
        (r"H", ""),
        (r"V", "B"),
    ]
]

# "1" marque le son « é » final ; ce n'est pas une lettre, aucune règle ne le
# touche
_FINAL_E_SOUND = re.compile(r"(?<=..)(ÉE|É|ER|EZ|ET)$")
_MUTE_FINAL_E = re.compile(r"(?<=..)ES?$")
_DOUBLES = re.compile(r"(.)\1+")
_VOWEL = re.compile("[AEIOUY]")
_SILENT_END = re.compile(r"[TDSX]+$")


def strip_accents(text: str) -> str:
    """Return ``text`` in upper case, without accents, ligatures expanded."""
    text = text.upper().replace("Œ", "OE").replace("Æ", "AE").replace("ß", "SS")
    text = text.replace("Ç", "S")
    decomposed = unicodedata.normalize("NFKD", text)
    return "".join(c for c in decomposed if not unicodedata.combining(c))


@lru_cache(maxsize=100_000)
def phonetic_fr(name: str) -> str:
    """Return the French phonetic key of a name ('' for an empty name)."""
    text = "".join(c for c in (name or "").upper() if c.isalpha())
    text = _FINAL_E_SOUND.sub("1", text)
    text = _MUTE_FINAL_E.sub("", text)
    text = "".join(c for c in strip_accents(text) if "A" <= c <= "Z" or c == "1")
    if not text:
        return ""
    for pattern, replacement in _RULES:
        text = pattern.sub(replacement, text)
    text = _VOWEL.sub("A", text)
    text = _DOUBLES.sub(r"\1", text)
    # « Dutot » → « DAT » mais un nom réduit à rien garde sa consonne
    text = _SILENT_END.sub("", text) or text
    ends_with_vowel = text.endswith(("A", "1")) and len(text) > 1
    text = text.replace("1", "A")
    text = text[0] + text[1:].replace("A", "")
    if ends_with_vowel:
        text += "A"
    return _DOUBLES.sub(r"\1", text)


def normalize(name: str) -> str:
    """Return the name for exact comparison: no accents, case or punctuation.

    Digits are kept: « Son_2 » and « Twin-Boy_1 » (numbered children of old
    PAF files) must not become « SON » and « TWIN BOY ».
    """
    return " ".join(
        re.sub(r"[^A-Z0-9 ]", " ", strip_accents(name or "").replace("-", " ")).split()
    )


def sounds_alike(name1: str, name2: str) -> bool:
    """Return whether two non-empty names have the same French phonetic key."""
    key1 = phonetic_fr(name1)
    return bool(key1) and key1 == phonetic_fr(name2)
