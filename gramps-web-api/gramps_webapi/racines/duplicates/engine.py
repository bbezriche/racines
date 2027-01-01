"""Recherche des personnes en double.

Inspiré de l'outil Gramps « Rechercher les doublons possibles »
(``gramps/plugins/tool/finddupes.py``, qui dépend de GTK) : mêmes critères
(nom, dates et lieux de naissance et de décès, parents, conjoints, une personne
n'est jamais le doublon de son ancêtre) mais :

- les noms sont comparés avec une phonétique française (``phonetic.py``) au
  lieu de Soundex ;
- les dates ont une tolérance (un an d'écart pour une date précise, cinq ans
  pour une date « vers », « estimée » ou « calculée ») ;
- un lieu différent pénalise le score au lieu d'écarter la paire (les noms de
  lieux sont souvent écrits de plusieurs façons) ;
- le score est ramené entre 0 et 1 et chaque paire a ses raisons en français ;
- toutes les données utiles sont lues une seule fois, puis les personnes sont
  regroupées par clé phonétique du nom de famille (« blocage ») : seules les
  personnes d'un même groupe sont comparées.

Calcul du score : chaque critère connu des deux côtés apporte
``poids × valeur`` (valeur entre -0,5 et 1). Le total est divisé par la somme
des poids des critères connus, avec un minimum de ``MIN_EVIDENCE`` : deux
personnes qui n'ont en commun que leur nom n'atteignent donc pas 0,7.
"""

from __future__ import annotations

import re

from dataclasses import dataclass, field
from difflib import SequenceMatcher
from functools import cached_property, lru_cache
from typing import Iterable

from gramps.gen.db.base import DbReadBase
from gramps.gen.display.place import displayer as place_displayer
from gramps.gen.errors import HandleError
from gramps.gen.lib import Date, Name, Person

from .phonetic import normalize, phonetic_fr

WEIGHT_NAME = 2.0
WEIGHT_DATE = 1.0
WEIGHT_PLACE = 0.5
WEIGHT_PARENT = 0.5
WEIGHT_SPOUSE = 1.0
MIN_EVIDENCE = 4.0

# tolérances en années
TOLERANCE_EXACT = 1
TOLERANCE_APPROX = 5
OPEN_RANGE = 50  # « avant 1750 » = entre 1700 et 1750
MAX_ANCESTOR_DEPTH = 30
LONG_WORD = 7  # lettres : en dessous, une seule change le lieu (« Lens », « Sens »)
ALMOST_SAME = 0.88

PLACE_STOPWORDS = {
    "SAINT",
    "SAINTE",
    "ST",
    "STE",
    "LE",
    "LA",
    "LES",
    "DE",
    "DU",
    "DES",
    "SUR",
    "SOUS",
    "EN",
    "ET",
    "L",
    "D",
    "FRANCE",
}


class Veto(Exception):
    """The two people cannot be the same person."""


@dataclass
class DateInfo:
    """What the comparison needs from a Gramps date."""

    year: int
    month: int
    day: int
    low: int  # plus petite année possible
    high: int  # plus grande année possible
    approx: bool

    @property
    def precise(self) -> bool:
        """Whether the date is one known day, month or year."""
        return not self.approx and self.low == self.high


@dataclass
class NameInfo:
    """A person's primary name, prepared for comparison."""

    surname: str
    surname_norm: str
    surname_key: str
    first: str
    first_norm: str
    first_tokens: tuple[str, ...]
    suffix: str
    # « GALYS OU GALIS » : chaque écriture du nom et sa clé phonétique
    spellings: tuple[tuple[str, str], ...] = ()

    @property
    def unknown(self) -> bool:
        """Neither a surname nor a given name (« ? ? »)."""
        return not self.surname_norm and not self.first_norm

    @cached_property
    def norms(self) -> frozenset[str]:
        """Every known spelling of the surname."""
        return frozenset(norm for norm, _ in self.spellings if norm)

    @cached_property
    def sounds(self) -> frozenset[str]:
        """The phonetic keys, without the empty one."""
        return frozenset(key for key in self.keys if key)

    @cached_property
    def keys(self) -> tuple[str, ...]:
        """The phonetic keys of the surname, each one once."""
        return tuple(dict.fromkeys(key for _, key in self.spellings)) or (
            self.surname_key,
        )


@dataclass
class PersonRecord:
    """Everything the comparison needs about one person."""

    handle: str
    gramps_id: str
    gender: int
    name: NameInfo
    birth: DateInfo | None = None
    birth_place: str | None = None
    death: DateInfo | None = None
    death_place: str | None = None
    father: str | None = None
    mother: str | None = None
    spouses: list[str] = field(default_factory=list)
    # d'autres couples de parents saisis sur la même fiche
    other_parents: list[tuple[str | None, str | None]] = field(default_factory=list)

    @property
    def display_name(self) -> str:
        """Return « Prénom NOM »."""
        return " ".join(part for part in (self.name.first, self.name.surname) if part)


# ---------------------------------------------------------------------------
# Lecture de la base
# ---------------------------------------------------------------------------


def date_info(date: Date | None) -> DateInfo | None:
    """Return the comparable form of a Gramps date, None if it is unusable."""
    if date is None or date.is_empty():
        return None
    modifier = date.get_modifier()
    if modifier == Date.MOD_TEXTONLY:
        return None
    year = date.get_year()
    if not year:
        return None
    if date.get_calendar() not in _LIKE_GREGORIAN:
        # « 15 floréal an VIII » = « 5 mai 1800 »
        month_known, day_known = date.get_month(), date.get_day()
        date = date.to_calendar("gregorian")
        year = date.get_year()
        if not day_known:
            # un mois ou une année d'un autre calendrier est à cheval sur deux
            span = 0 if month_known else 1
            return DateInfo(year, 0, 0, year, year + span, approx=not month_known)
    approx = modifier == Date.MOD_ABOUT or date.get_quality() in (
        Date.QUAL_ESTIMATED,
        Date.QUAL_CALCULATED,
    )
    low = high = year
    if date.is_compound():
        stop = date.get_stop_year() or year
        low, high = min(year, stop), max(year, stop)
    elif modifier in (Date.MOD_BEFORE, Date.MOD_TO):
        low = year - OPEN_RANGE
    elif modifier in (Date.MOD_AFTER, Date.MOD_FROM):
        high = year + OPEN_RANGE
    return DateInfo(
        year=year,
        month=date.get_month(),
        day=date.get_day(),
        low=low,
        high=high,
        approx=approx,
    )


# Un jour écrit dans ces calendriers se compare tel quel
_LIKE_GREGORIAN = (Date.CAL_GREGORIAN, Date.CAL_JULIAN, Date.CAL_SWEDISH)

# Particules qui ouvrent un titre territorial dans les prénoms (« Philip
# of_Yugoslavia », « Louis de France ») : ce qui suit n'est pas un prénom.
PARTICLES = frozenset(
    {"OF", "DE", "DU", "DES", "D", "VON", "VAN", "ZU", "DI", "DA", "DEL", "THE", "LA", "LE"}
)
# Numéro d'ordre : chiffres (« Son_2 ») ou chiffres romains d'au moins deux
# lettres (« Louis XIV » ; « I » ou « V » seuls peuvent être des initiales).
ORDINAL_RE = re.compile(r"^(?:\d+|[IVXLC]{2,})$")


def given_tokens(first_norm: str) -> tuple[str, ...]:
    """Prénoms comparables : on s'arrête à la première particule (sauf en
    tête, « De » peut être un prénom ailleurs qu'en France)."""
    tokens = []
    for index, token in enumerate(first_norm.split()):
        if index and token in PARTICLES:
            break
        if index and token == "OU":  # « Jeanne, Ou, Joanna »
            continue
        tokens.append(token)
    return tuple(tokens)


def bare_surname(surname: str) -> str:
    """Normalized surname without the « OK » some people add once checked."""
    words = normalize(surname).split()
    while len(words) > 1 and words[-1] == "OK":
        words.pop()
    return " ".join(words)


def is_marked_ok(name: Name) -> bool:
    """Whether the surname ends with the « OK » of a checked fiche."""
    written = normalize(" ".join(s.get_surname() for s in name.get_surname_list()))
    return bool(written) and written != bare_surname(written)


def surname_spellings(surname_norm: str) -> tuple[tuple[str, str], ...]:
    """« GALYS OU GALIS » → both spellings, with their phonetic keys."""
    parts = [part.strip() for part in f" {surname_norm} ".split(" OU ")]
    if len(parts) < 2 or not all(parts):
        parts = [surname_norm]
    return tuple((part, phonetic_fr(part)) for part in parts)


def name_info(name) -> NameInfo:
    """Prepare a Gramps ``Name`` for comparison."""
    surname = " ".join(
        s.get_surname() for s in name.get_surname_list() if s.get_surname()
    )
    first = name.get_first_name() or ""
    first_norm = normalize(first)
    surname_norm = bare_surname(surname)
    spellings = surname_spellings(surname_norm)
    return NameInfo(
        surname=surname,
        surname_norm=surname_norm,
        surname_key=spellings[0][1],
        spellings=spellings,
        first=first,
        first_norm=first_norm,
        first_tokens=given_tokens(first_norm),
        suffix=normalize(name.get_suffix() or ""),
    )


def _event_info(db: DbReadBase, ref) -> tuple[DateInfo | None, str | None]:
    if ref is None:
        return None, None
    try:
        event = db.get_event_from_handle(ref.ref)
    except HandleError:
        return None, None
    return date_info(event.get_date_object()), event.get_place_handle() or None


def load_records(db: DbReadBase) -> dict[str, PersonRecord]:
    """Read once every person with what the comparison needs, by handle."""
    families = {}
    for family in db.iter_families():
        families[family.handle] = (
            family.get_father_handle() or None,
            family.get_mother_handle() or None,
        )
    records: dict[str, PersonRecord] = {}
    for person in db.iter_people():
        birth, birth_place = _event_info(db, person.get_birth_ref())
        death, death_place = _event_info(db, person.get_death_ref())
        father = mother = None
        main_family = person.get_main_parents_family_handle()
        if main_family and main_family in families:
            father, mother = families[main_family]
        other_parents = [
            families[handle]
            for handle in person.get_parent_family_handle_list()
            if handle != main_family and handle in families
        ]
        spouses = []
        for family_handle in person.get_family_handle_list():
            for partner in families.get(family_handle, (None, None)):
                if partner and partner != person.handle:
                    spouses.append(partner)
        records[person.handle] = PersonRecord(
            handle=person.handle,
            gramps_id=person.gramps_id,
            gender=person.get_gender(),
            name=name_info(person.get_primary_name()),
            birth=birth,
            birth_place=birth_place,
            death=death,
            death_place=death_place,
            father=father,
            mother=mother,
            spouses=spouses,
            other_parents=other_parents,
        )
    return records


# ---------------------------------------------------------------------------
# Comparaisons élémentaires
# ---------------------------------------------------------------------------


def _is_initial(token: str) -> bool:
    return len(token) == 1


@lru_cache(maxsize=262144)
def first_names_value(tokens1: tuple[str, ...], tokens2: tuple[str, ...]) -> float:
    """Compare given names (normalized tokens); -1 if incompatible.

    As in Gramps: an identical name gives 1, otherwise each shared name adds
    0.5, each name that sounds the same or matches an initial adds 0.25.
    « Jean » and « Jean Baptiste » are compatible, « Jean » and « Pierre » are not.
    """
    if not tokens1 or not tokens2:
        return 0.0
    # un numéro d'ordre distingue deux personnes : Louis XIV et Louis XV,
    # « Son » et « Son_2 », les jumeaux « Twin-Boy_1 » et « Twin-Boy_2 »
    ordinals1 = {t for t in tokens1 if ORDINAL_RE.match(t)}
    ordinals2 = {t for t in tokens2 if ORDINAL_RE.match(t)}
    if ordinals1 != ordinals2:
        return -1.0
    tokens1 = tuple(t for t in tokens1 if t not in ordinals1)
    tokens2 = tuple(t for t in tokens2 if t not in ordinals2)
    if not tokens1 or not tokens2:
        return 1.0 if tokens1 == tokens2 else 0.0
    if tokens1 == tokens2:
        return 1.0
    value = 0.0
    for t1 in tokens1:
        for t2 in tokens2:
            if t1 == t2:
                value += 0.5
            elif (_is_initial(t1) or _is_initial(t2)) and t1[0] == t2[0]:
                value += 0.25
            elif t1[0] == t2[0] and phonetic_fr(t1) == phonetic_fr(t2):
                value += 0.25
    # des prénoms seulement en partie communs ne valent jamais « même prénom »
    return min(value, 0.9) if value else -1.0


@lru_cache(maxsize=65536)
def almost_same(word1: str, word2: str) -> bool:
    """Long words one letter apart (« VERMONDOIS » / « VERMONDAIS »)."""
    return (
        min(len(word1), len(word2)) >= LONG_WORD
        and abs(len(word1) - len(word2)) <= 2
        and SequenceMatcher(None, word1, word2).ratio() >= ALMOST_SAME
    )


def name_value(n1: NameInfo, n2: NameInfo) -> tuple[float, list[str]]:
    """Compare two names: value in [0, 1] with reasons, or raise Veto."""
    reasons = []
    if not n1.norms.isdisjoint(n2.norms):
        surname = 1.0
        reasons.append("même nom de famille")
    elif not n1.sounds.isdisjoint(n2.sounds):
        surname = 0.8
        reasons.append(
            f"noms qui se prononcent pareil ({n1.surname} / {n2.surname})"
        )
    elif any(almost_same(a, b) for a in n1.norms for b in n2.norms):
        surname = 0.7
        reasons.append(f"noms presque pareils ({n1.surname} / {n2.surname})")
    elif not n1.surname_norm and not n2.surname_norm:
        surname = 0.0
    else:
        raise Veto
    if n1.suffix and n2.suffix and n1.suffix != n2.suffix:
        raise Veto
    first = first_names_value(n1.first_tokens, n2.first_tokens)
    if first < 0:
        raise Veto
    if first == 1.0:
        reasons.append("même prénom")
    elif first > 0:
        reasons.append(f"prénoms proches ({n1.first} / {n2.first})")
    return (surname + first) / 2, reasons


def date_value(d1: DateInfo, d2: DateInfo) -> tuple[float, str]:
    """Compare two dates: (value, kind of match) or raise Veto."""
    if d1.precise and d2.precise:
        if d1.year == d2.year:
            if d1.month and d1.month == d2.month and d1.day and d1.day == d2.day:
                return 1.0, "même date"
            if not d1.month or not d2.month or d1.month == d2.month:
                return 0.75, "même année"
            return 0.5, "même année"
        gap = abs(d1.year - d2.year)
        if gap <= TOLERANCE_EXACT:
            return 0.4, f"dates proches ({gap} an d'écart)"
        raise Veto
    tol1 = TOLERANCE_APPROX if d1.approx else TOLERANCE_EXACT
    tol2 = TOLERANCE_APPROX if d2.approx else TOLERANCE_EXACT
    if d1.low - tol1 <= d2.high + tol2 and d2.low - tol2 <= d1.high + tol1:
        return 0.5, "dates compatibles"
    raise Veto


class PlaceNames:
    """Place titles and their significant words, read on demand and cached."""

    def __init__(self, db: DbReadBase):
        """Initialize given the database."""
        self.db = db
        self._cache: dict[str, tuple[str, frozenset[str]]] = {}

    def get(self, handle: str) -> tuple[str, frozenset[str]]:
        """Return the normalized title of a place and its significant words."""
        if handle not in self._cache:
            try:
                place = self.db.get_place_from_handle(handle)
                title = place_displayer.display(self.db, place)
            except HandleError:
                title = ""
            norm = normalize(title)
            words = frozenset(
                w for w in norm.split() if len(w) > 1 and w not in PLACE_STOPWORDS
            )
            self._cache[handle] = (norm, words)
        return self._cache[handle]


def date_reason(kind: str, label: str) -> str:
    """« même année de naissance », « dates de naissance proches (1 an d'écart) »."""
    if kind.startswith("dates "):
        return kind.replace("dates ", f"dates de {label} ", 1)
    return f"{kind} de {label}"


def place_value(places: PlaceNames, h1: str, h2: str) -> tuple[float, str]:
    """Compare two places: 1 same, 0.5 close, -0.5 different."""
    # « Villebrumier » et « Villebrumiez » : le même lieu, à une lettre près
    if h1 == h2:
        return 1.0, "même lieu"
    norm1, words1 = places.get(h1)
    norm2, words2 = places.get(h2)
    if not norm1 or not norm2:
        return 0.0, ""
    if norm1 == norm2:
        return 1.0, "même lieu"
    if words1 & words2:
        return 0.5, "lieux proches"
    if any(almost_same(w1, w2) for w1 in words1 for w2 in words2):
        return 0.5, "lieux proches"
    return -0.5, "lieux différents"


# ---------------------------------------------------------------------------
# Comparaison de deux personnes
# ---------------------------------------------------------------------------

_EVENT_LABELS = {"birth": "naissance", "death": "décès"}


class Comparator:
    """Compare people, given all the records and the database for places."""

    def __init__(self, records: dict[str, PersonRecord], places: PlaceNames):
        """Initialize given the records by handle and the place reader."""
        self.records = records
        self.places = places

    def _name_of(self, handle: str | None) -> NameInfo | None:
        record = self.records.get(handle) if handle else None
        return record.name if record else None

    def _is_ancestor(self, ancestor: str, person: str) -> bool:
        seen = set()
        current = [person]
        for _ in range(MAX_ANCESTOR_DEPTH):
            parents = []
            for handle in current:
                record = self.records.get(handle)
                if record is None:
                    continue
                for parent in (record.father, record.mother):
                    if parent and parent not in seen:
                        if parent == ancestor:
                            return True
                        seen.add(parent)
                        parents.append(parent)
            if not parents:
                return False
            current = parents
        return False

    def compare(self, p1: PersonRecord, p2: PersonRecord) -> tuple[float, list[str]]:
        """Return the score in [0, 1] and the reasons in French, or raise Veto."""
        if (
            p1.gender != p2.gender
            and Person.UNKNOWN not in (p1.gender, p2.gender)
        ):
            raise Veto
        if p2.handle in p1.spouses:
            raise Veto
        value, reasons = name_value(p1.name, p2.name)
        if (
            p1.father
            and p1.father == p2.father
            and p1.mother
            and p1.mother == p2.mother
        ):
            # frères et sœurs : mêmes parents mais prénoms différents, ce sont
            # deux enfants (« Anna Petrovna » et « Elizabeth Petrovna »). Un
            # enfant saisi deux fois garde un prénom contenu dans l'autre
            # (« Jean » et « Jean Baptiste »).
            t1, t2 = set(p1.name.first_tokens), set(p2.name.first_tokens)
            if not (t1 <= t2 or t2 <= t1):
                raise Veto
        evidence = WEIGHT_NAME * value
        weight = WEIGHT_NAME
        for event in ("birth", "death"):
            d1, d2 = getattr(p1, event), getattr(p2, event)
            label = _EVENT_LABELS[event]
            if d1 and d2:
                value, kind = date_value(d1, d2)
                evidence += WEIGHT_DATE * value
                weight += WEIGHT_DATE
                reasons.append(date_reason(kind, label))
            pl1, pl2 = getattr(p1, f"{event}_place"), getattr(p2, f"{event}_place")
            if pl1 and pl2:
                value, kind = place_value(self.places, pl1, pl2)
                if kind:
                    evidence += WEIGHT_PLACE * value
                    weight += WEIGHT_PLACE
                    reasons.append(f"{kind} de {label}")
        for parent, same, alike in (
            ("father", "même père", "pères qui portent le même nom"),
            ("mother", "même mère", "mères qui portent le même nom"),
        ):
            h1, h2 = getattr(p1, parent), getattr(p2, parent)
            if not (h1 and h2):
                continue
            weight += WEIGHT_PARENT
            if h1 == h2:
                evidence += WEIGHT_PARENT
                reasons.append(same)
                continue
            n1, n2 = self._name_of(h1), self._name_of(h2)
            if n1 is None or n2 is None or n1.unknown or n2.unknown:
                weight -= WEIGHT_PARENT  # « ? ? » ne dit rien
                continue
            value, _ = name_value(n1, n2)  # Veto si les noms diffèrent
            evidence += WEIGHT_PARENT * 0.8 * value
            reasons.append(alike)
        if p1.spouses and p2.spouses:
            weight += WEIGHT_SPOUSE
            best, reason = 0.0, ""
            for s1 in p1.spouses:
                for s2 in p2.spouses:
                    if s1 == s2:
                        best, reason = 1.0, "même conjoint"
                        break
                    n1, n2 = self._name_of(s1), self._name_of(s2)
                    if n1 is None or n2 is None:
                        continue
                    try:
                        value, _ = name_value(n1, n2)
                    except Veto:
                        continue
                    if 0.8 * value > best:
                        best, reason = 0.8 * value, "conjoints qui portent le même nom"
                if best == 1.0:
                    break
            evidence += WEIGHT_SPOUSE * best
            if reason:
                reasons.append(reason)
        score = max(0.0, min(1.0, evidence / max(weight, MIN_EVIDENCE)))
        return score, reasons

    def is_related_line(self, p1: PersonRecord, p2: PersonRecord) -> bool:
        """Return whether one is the ancestor of the other."""
        return self._is_ancestor(p1.handle, p2.handle) or self._is_ancestor(
            p2.handle, p1.handle
        )


# ---------------------------------------------------------------------------
# Recherche
# ---------------------------------------------------------------------------


def _blocks(records: Iterable[PersonRecord]) -> dict[str, list[PersonRecord]]:
    blocks: dict[str, list[PersonRecord]] = {}
    for record in records:
        if not record.name.surname_key and not record.name.first_tokens:
            continue  # personne sans nom : rien à comparer
        for key in record.name.keys:
            blocks.setdefault(key, []).append(record)
    return blocks


def _first_keys(record: PersonRecord) -> set[str]:
    return {token[0] for token in record.name.first_tokens}


def find_duplicates(
    records: dict[str, PersonRecord],
    places: PlaceNames,
    threshold: float = 0.7,
    ignored: set[tuple[str, str]] | None = None,
) -> list[dict]:
    """Return the pairs of possible duplicates, best score first."""
    ignored = ignored or set()
    comparator = Comparator(records, places)
    pairs = []
    compared: set[tuple[str, str]] = set()  # deux écritures communes
    for block in _blocks(records.values()).values():
        if len(block) < 2:
            continue
        initials = [_first_keys(record) for record in block]
        for i, p1 in enumerate(block):
            for j in range(i + 1, len(block)):
                p2 = block[j]
                # un prénom commun commence forcément par la même lettre
                if initials[i] and initials[j] and not initials[i] & initials[j]:
                    continue
                key = pair_key(p1.handle, p2.handle)
                if key in ignored or key in compared:
                    continue
                if len(p1.name.keys) > 1 and len(p2.name.keys) > 1:
                    compared.add(key)
                try:
                    score, reasons = comparator.compare(p1, p2)
                except Veto:
                    continue
                if score < threshold or comparator.is_related_line(p1, p2):
                    continue
                pairs.append(
                    {
                        "handle1": key[0],
                        "handle2": key[1],
                        "score": round(score, 2),
                        "reasons_fr": reasons,
                        "names": [
                            records[key[0]].display_name,
                            records[key[1]].display_name,
                        ],
                        "gramps_ids": [
                            records[key[0]].gramps_id,
                            records[key[1]].gramps_id,
                        ],
                    }
                )
    pairs.sort(key=lambda pair: (-pair["score"], pair["handle1"], pair["handle2"]))
    return pairs


def pair_key(handle1: str, handle2: str) -> tuple[str, str]:
    """Return the two handles in a fixed order."""
    return (handle1, handle2) if handle1 <= handle2 else (handle2, handle1)
