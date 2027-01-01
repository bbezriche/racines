"""Trouver où se trouve chaque lieu de l'arbre (voir l'ADR 0022).

Le nom seul ne suffit pas : il y a un Bailleul dans le Nord, un dans l'Orne et
un dans la Somme. Ce module lit le nom (``read_name``), cherche les endroits
possibles dans l'annuaire, puis choisit d'après la famille : un enfant baptisé
à « Bailleul » dont les parents se sont mariés à Hazebrouck est du Nord.

Il ne place un lieu que s'il en est sûr. Sinon, il garde les possibilités et
laisse choisir l'utilisatrice. Rien ici ne lit ni n'écrit la base : voir
``service.py``.
"""

from __future__ import annotations

import math
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import Iterable

from .annuaire import (
    COMMUNE,
    FORMER,
    VILLAGE,
    WORLD,
    Directory,
    Spot,
    distance_km,
    key,
    matches,
    plain,
)

# états d'un lieu
PLACED = "placed"  # position trouvée
ASK = "ask"  # plusieurs possibilités, ou un doute
UNKNOWN = "unknown"  # aucun endroit de ce nom
AREA = "area"  # pays ou département : pas de point sur la carte

# comment la position a été trouvée
BY_NAME = "name"
BY_FAMILY = "family"  # homonymes départagés par les lieux de la famille
BY_SPELLING = "spelling"  # orthographe proche
BY_PARENT = "parent"  # une rue, une ferme : la commune qui la contient

MAX_OPTIONS = 6
FAMILY_KM = 20.0  # distance à laquelle un lieu de la famille compte trois fois moins
REGION_KM = 40.0
SPELLING_KM = 40.0
FAMOUS = 50_000  # habitants : une ville que l'on nomme sans préciser
SAME_KM = 3.0  # deux endroits si proches ne sont pas deux réponses

KIND_WEIGHT = {COMMUNE: 1.0, FORMER: 0.8, VILLAGE: 0.25, WORLD: 0.6}
OTHER_NAME_WEIGHT = 0.25  # « Bailleul » pour « Bailleul-lès-Pernes »

AREA_TYPES = {
    "Country", "State", "County", "Province", "Region", "Department", "District",
}  # fmt: skip
# lieux plus petits qu'une commune : à défaut, ils vont avec elle
DETAIL_TYPES = {
    "Street", "Building", "Number", "Farm", "Neighborhood", "Parish", "Locality",
    "Hamlet", "Borough",
}  # fmt: skip

_PREFIX = re.compile(
    r"^(?:(?:la )?(?:commune|ville|paroisse|village|hameau|mairie|bourg) d(?:e |u |es |['’])"
    r"|(?:[àa]|vers|pr[eè]s de|chez|env(?:irons)?\.? de) )",
    re.I,
)
_SUFFIX = re.compile(
    r"\s+(?:paroisse|hameau|cedex|[ée]glise|lieu[- ]dit)\b.*$"
    r"|\s*[-–]?\s*\b(?:[0-9]{1,2}|[ivx]{1,5})(?:er|e|[èe]me)\b(?:\s+arr\w*\.?)?\s*$",
    re.I,
)
_NEAR = re.compile(
    r"^(.{3,}?)\s+(?:bij|pr[eè]s(?: de)?|[àa] c[oô]t[eé] de|bei)\s+(.{3,})$", re.I
)
_OR = re.compile(r"\s+ou\s+|\s*/\s*|\s+or\s+", re.I)
_POSTAL = re.compile(r"\b(?:[FBL]-)?(\d{5}|(?<=B-)\d{4})\b")


@dataclass
class Reading:
    """Ce que dit un nom de lieu."""

    names: list[str] = field(default_factory=list)  # « Bierne ou Bergues » : deux
    near: str = ""
    postal: str = ""
    hints: list[tuple[str, str]] = field(default_factory=list)
    others: list[str] = field(default_factory=list)  # « Ferme du Bois, Lille »


@dataclass
class PlaceIn:
    """Un lieu de l'arbre, tel que l'engin le voit."""

    handle: str
    name: str
    around: list[str] = field(default_factory=list)  # lieux qui le contiennent
    parents: list[str] = field(default_factory=list)  # leurs identifiants
    kind: str = ""
    code: str = ""
    point: tuple[float, float] | None = None  # déjà sur la carte


@dataclass
class Found:
    """Ce que le moteur a trouvé pour un lieu."""

    status: str
    how: str = ""
    spot: Spot | None = None
    options: list[Spot] = field(default_factory=list)


def read_name(directory: Directory, place: PlaceIn) -> Reading:
    """Sépare le nom de la commune, le code postal, le département, le pays…"""
    reading = Reading()
    texts = [place.name, *place.around]

    def hint(text: str) -> bool:
        found = directory.region_hint(text)
        if found and found not in reading.hints:
            reading.hints.append(found)
        return bool(found)

    parts: list[str] = []
    for index, text in enumerate(texts):
        text = re.sub(r"[?*!]+", " ", text or "")
        for inside in re.findall(r"\(([^)]*)\)", text):
            if not hint(inside.strip()):
                postal = _POSTAL.search(inside)
                reading.postal = reading.postal or (postal.group(1) if postal else "")
        text = re.sub(r"\([^)]*\)?", " ", text)
        pieces = [p.strip(" .;:-–") for p in text.split(",")]
        for position, piece in enumerate(pieces):
            postal = _POSTAL.search(piece)
            if postal:
                reading.postal = reading.postal or postal.group(1)
                piece = (piece[: postal.start()] + piece[postal.end() :]).strip(" -")
            if not any(c.isalpha() for c in piece):
                if re.fullmatch(r"\d{2}", piece):
                    hint(piece)
                continue
            first = index == 0 and not parts
            # « Paris », « Luxembourg » : une ville avant d'être une région
            if (index or position) and not first and hint(piece):
                continue
            parts.append(piece)
    code = (place.code or "").strip()
    if re.fullmatch(r"\d{5}", code):
        reading.postal = reading.postal or code
    elif code:
        hint(code)
    if reading.postal and len(reading.postal) == 5 and not reading.hints:
        hint(reading.postal[:2])
    if not parts:
        return reading
    name = parts[0]
    for pattern in (_PREFIX, _SUFFIX):
        name = pattern.sub("", name).strip() or name
    near = _NEAR.match(name)
    if near:
        name, reading.near = near.group(1), near.group(2)
    reading.names = [n.strip() for n in _OR.split(name) if key(n)]
    reading.others = parts[1:]
    return reading


class Family:
    """Les lieux que les familles ont en commun, et ceux déjà placés."""

    def __init__(self, groups: Iterable[Counter]):
        self._links: dict[str, Counter] = defaultdict(Counter)
        self.weight: Counter = Counter()
        for group in groups:
            self.weight.update(group)
            for a in group:
                for b in group:
                    if a != b:
                        self._links[a][b] += 1
        self.points: dict[str, tuple[float, float]] = {}
        # beaucoup de lieux sont au même endroit : on les compte ensemble
        self._totals: Counter = Counter()

    def put(self, handle: str, point: tuple[float, float]) -> None:
        """Note la position d'un lieu : il aidera à placer les autres."""
        self.points[handle] = point
        self._totals[point] += self.weight[handle] or 1

    def support(self, handle: str, point: tuple[float, float]) -> float:
        """Combien de lieux de la même famille sont près de ce point."""
        return sum(
            count * math.exp(-distance_km(point, self.points[other]) / FAMILY_KM)
            for other, count in self._links[handle].items()
            if other in self.points
        )

    def share(self, point: tuple[float, float]) -> float:
        """Part des événements placés de l'arbre qui ont eu lieu dans la région."""
        near = sum(
            weight
            for other, weight in self._totals.items()
            # un degré de latitude fait 111 km : écarte vite les lieux éloignés
            if abs(other[0] - point[0]) < 0.5 and distance_km(point, other) <= REGION_KM
        )
        return near / sum(self._totals.values()) if near else 0.0

    def around(self, handle: str) -> list[tuple[float, float]]:
        """Où chercher une orthographe proche : près de la famille."""
        linked = [self.points[h] for h in self._links[handle] if h in self.points]
        return linked or [
            self.points[h] for h, _ in self.weight.most_common(40) if h in self.points
        ]


class Locator:
    """Cherche tous les lieux d'un arbre ensemble : ils s'éclairent entre eux."""

    def __init__(
        self, directory: Directory, places: Iterable[PlaceIn], groups: Iterable[Counter]
    ):
        self.directory = directory
        self.places = {p.handle: p for p in places}
        self.family = Family(groups)
        self.found: dict[str, Found] = {}
        self._readings: dict[str, Reading] = {}
        self._known: dict[tuple[str, str], tuple[list[Spot], bool]] = {}
        self._spelled: dict[tuple[str, str], list[tuple[int, Spot]]] = {}

    def run(self) -> dict[str, Found]:
        """Le résultat pour chaque lieu qui n'a pas encore de position."""
        waiting = []
        for handle, place in self.places.items():
            if place.point:
                self.family.put(handle, place.point)
                continue
            reading = self._readings[handle] = read_name(self.directory, place)
            if place.kind in AREA_TYPES or self._is_area(reading, place):
                self.found[handle] = Found(AREA)
            elif place.kind in DETAIL_TYPES and any(
                p in self.places and self.places[p].kind not in AREA_TYPES
                for p in place.parents
            ):
                continue  # après sa commune
            elif not reading.names:
                self.found[handle] = Found(UNKNOWN)
            else:
                waiting.append(handle)
        # d'abord ce qui est sûr, puis ce que la famille départage, puis les
        # orthographes proches ; chaque lieu placé aide les suivants
        stages = (
            self._certain, self._by_family, self._by_default, self._by_parts,
            self._by_spelling,
        )  # fmt: skip
        for stage in stages:
            while True:
                solved = {h: f for h in waiting if (f := stage(h))}
                for handle, found in solved.items():
                    self._keep(handle, found)
                waiting = [h for h in waiting if h not in solved]
                if not solved:
                    break
        for handle in waiting:
            self._keep(handle, self._question(handle))
        for handle in self.places:
            if handle in self._readings and handle not in self.found:
                self._keep(handle, self._inside(handle))
        return self.found

    def _keep(self, handle: str, found: Found) -> None:
        self.found[handle] = found
        if found.status == PLACED and found.spot:
            self.family.put(handle, found.spot.point)

    def _is_area(self, reading: Reading, place: PlaceIn) -> bool:
        if not reading.names:
            return False
        if len(reading.names) > 1 or reading.others:
            return False
        name = reading.names[0]
        return bool(self.directory.region_hint(name)) and not any(
            s.kind != VILLAGE for s in self.directory.exact(name)
        )

    # --- les possibilités -------------------------------------------------

    def _fits(self, reading: Reading, spot: Spot) -> bool:
        """Vrai si rien de ce qui est écrit ne contredit cet endroit."""
        by_country: dict[str, list[tuple[str, str]]] = defaultdict(list)
        for hint in reading.hints:
            by_country[hint[0]].append(hint)
        if by_country:
            precise = [h for h in by_country.get(spot.country, []) if h[1]]
            if spot.country not in by_country:
                return False
            if precise and not any(matches(spot, h) for h in precise):
                return False
        if reading.postal and spot.postal:
            return reading.postal in spot.postal.split(",")
        return True

    def _candidates(self, handle: str, name: str) -> tuple[list[Spot], bool]:
        """Les endroits de ce nom, et si le reste de ce qui est écrit concorde."""
        if (handle, name) not in self._known:
            self._known[handle, name] = self._search(self._readings[handle], name)
        return self._known[handle, name]

    def _search(self, reading: Reading, name: str) -> tuple[list[Spot], bool]:
        spots = self.directory.exact(name)
        whole = bool(spots)
        spots = spots or self.directory.short(name)
        countries = {h[0] for h in reading.hints}
        if countries:
            # « Grünau, Autriche » n'est pas le Grünau d'Allemagne
            spots = [s for s in spots if s.country in countries]
        fitting = [s for s in spots if self._fits(reading, s)]
        if fitting and reading.near:
            marks = self.directory.exact(reading.near)
            close = [
                s for s in fitting
                if any(distance_km(s.point, m.point) < 20 for m in marks)
            ]  # fmt: skip
            return _distinct(close or fitting), whole and bool(close)
        return _distinct(fitting or spots), whole and bool(fitting)

    def _score(self, handle: str, spot: Spot) -> float:
        support = self.family.support(handle, spot.point)
        names = self._readings[handle].names
        own = any(_own_name(name, spot) for name in names)
        return (
            KIND_WEIGHT[spot.kind]
            * (1.0 if own else OTHER_NAME_WEIGHT)
            * (support + self.family.share(spot.point) + 0.02)
        )

    # --- les étapes -------------------------------------------------------

    def _backed(self, handle: str, spot: Spot, support: float, share: float) -> bool:
        """Vrai si la famille, ou l'arbre, a d'autres lieux près de celui-ci."""
        return (
            self.family.support(handle, spot.point) >= support
            or self.family.share(spot.point) >= share
        )

    def _single(self, handle: str) -> str:
        """Le nom à chercher, s'il n'y en a qu'un (« A ou B » est un doute)."""
        names = self._readings[handle].names
        return names[0] if len(names) == 1 else ""

    def _certain(self, handle: str, name: str = "") -> Found | None:
        """Une seule commune de ce nom, ou une seule qui va avec ce qui est écrit."""
        reading = self._readings[handle]
        name = name or self._single(handle)
        spots, agree = self._candidates(handle, name) if name else ([], False)
        if not agree or len(spots) != 1:
            return None
        spot = spots[0]
        sure = bool(reading.hints or reading.postal or reading.near) or (
            # un ancien nom ou un nom étranger demande l'appui de la famille
            _own_name(name, spot)
            and (spot.kind in (COMMUNE, FORMER) or spot.population >= FAMOUS)
        )
        return Found(PLACED, BY_NAME, spot) if sure else None

    def _by_family(self, handle: str, name: str = "") -> Found | None:
        """Plusieurs endroits de ce nom : celui où la famille a vécu."""
        name = name or self._single(handle)
        spots, agree = self._candidates(handle, name) if name else ([], False)
        if not agree:
            return None
        ranked = self._ranked(handle, spots)
        best, score = ranked[0]
        if len(ranked) > 1 and score < 4 * ranked[1][1]:
            return None
        if best.kind == VILLAGE and any(s.kind != VILLAGE for s in spots):
            # un hameau ne prend jamais seul la place d'une commune
            return None
        if not self._backed(handle, best, 0.5, 0.25):
            return None
        return Found(PLACED, BY_FAMILY if len(spots) > 1 else BY_NAME, best)

    def _by_default(self, handle: str, name: str = "") -> Found | None:
        """La seule commune de ce nom, ou une grande ville, face à des hameaux.

        Seulement si aucun homonyme n'est du pays de la famille : « Cassel » est
        d'abord celui du Nord dans un arbre de Flandre, même si la ville
        allemande est cent fois plus grande.
        """
        name = name or self._single(handle)
        spots, agree = self._candidates(handle, name) if name else ([], False)
        if not agree:
            return None
        big = max(spots, key=lambda s: s.population)
        if big.population < FAMOUS or any(
            s.population * 50 > big.population for s in spots if s is not big
        ):
            towns = [
                s for s in spots if s.kind in (COMMUNE, FORMER) and _own_name(name, s)
            ]
            if len(towns) != 1 or any(
                s.kind == WORLD and s.population > towns[0].population for s in spots
            ):
                return None
            big = towns[0]
        if any(self._backed(handle, s, 0.3, 0.05) for s in spots if s is not big):
            return None
        return Found(PLACED, BY_NAME, big)

    def _by_parts(self, handle: str) -> Found | None:
        """« Ferme du Bois, Lille » : le premier nom n'est pas une commune."""
        reading = self._readings[handle]
        for name in reading.others:
            for stage in (self._certain, self._by_family, self._by_default):
                found = stage(handle, name)
                if not found or not found.spot:
                    continue
                if not reading.hints and not self._backed(
                    handle, found.spot, 0.5, 0.25
                ):
                    continue
                inside = self._near(reading.names, found.spot.point)
                return Found(
                    PLACED, BY_NAME if inside else BY_PARENT, inside or found.spot
                )
        return None

    def _near(self, names: list[str], point: tuple[float, float]) -> Spot | None:
        """L'endroit de ce nom tout près d'un point : un hameau dans sa commune."""
        close = [
            (distance_km(s.point, point), s.name, s)
            for name in names
            for s in self.directory.exact(name)
        ]
        best = min(close, key=lambda c: c[:2], default=None)
        return best[2] if best and best[0] < 10 else None

    def _by_spelling(self, handle: str) -> Found | None:
        """Aucun endroit de ce nom : une seule commune voisine s'écrit presque ainsi."""
        name = self._single(handle)
        if not name or self.directory.exact(name):
            return None
        # hors de France et des pays voisins, la liste n'a que les villes :
        # la ressemblance y serait trompeuse
        allowed = 2 if len(key(name)) >= 12 else 1
        close = [
            (d, s)
            for d, s in self._close(handle, name)
            if s.kind != WORLD and d <= allowed
        ]
        if not close:
            return None
        nearest = [s for d, s in close if d == close[0][0]]
        towns = _distinct([s for s in nearest if s.kind != VILLAGE] or nearest)
        ranked = self._ranked(handle, towns)
        best, score = ranked[0]
        if len(ranked) > 1 and score < 4 * ranked[1][1]:
            return None
        if not self._backed(handle, best, 0.5, 0.25):
            return None
        return Found(PLACED, BY_SPELLING, best)

    def _close(self, handle: str, name: str) -> list[tuple[int, Spot]]:
        if (handle, name) not in self._spelled:
            self._spelled[handle, name] = [
                (d, s)
                for d, s in self.directory.close_spelling(
                    name, self.family.around(handle), SPELLING_KM
                )
                if self._fits(self._readings[handle], s)
            ]
        return self._spelled[handle, name]

    def _question(self, handle: str) -> Found:
        """Ce qu'on peut proposer quand on n'est pas sûr."""
        reading = self._readings[handle]

        def proposals(name: str) -> list[Spot]:
            spots = self._candidates(handle, name)[0]
            if not spots:
                spots = _distinct(s for _, s in self._close(handle, name))
            return [s for s, _ in self._ranked(handle, spots)]

        if len(reading.names) > 1:
            # « Holque ou Watten » : la meilleure réponse de chaque nom
            options = [found[0] for n in reading.names if (found := proposals(n))]
        else:
            options = []
            for name in reading.names + reading.others:
                options = proposals(name)
                if options:
                    break
        options = _distinct(options, keep_order=True)[:MAX_OPTIONS]
        return Found(ASK, options=options) if options else Found(UNKNOWN)

    def _inside(self, handle: str) -> Found:
        """Un hameau connu de sa commune, ou à défaut la commune elle-même."""
        place, reading = self.places[handle], self._readings[handle]
        parent = next((p for p in place.parents if p in self.places), "")
        point = self.family.points.get(parent)
        if point is None:
            if parent and self.found.get(parent, Found(UNKNOWN)).status == ASK:
                return Found(ASK, options=self.found[parent].options)
            return self._question(handle) if reading.names else Found(UNKNOWN)
        inside = self._near(reading.names, point)
        if inside:
            return Found(PLACED, BY_NAME, inside)
        known = self.found.get(parent)
        spot = known.spot if known and known.spot else None
        return Found(
            PLACED,
            BY_PARENT,
            spot or Spot("", "", "", self.places[parent].name, *point, 0, "", "", ""),
        )

    def _ranked(self, handle: str, spots: list[Spot]) -> list[tuple[Spot, float]]:
        scored = [(s, self._score(handle, s)) for s in spots]
        return sorted(scored, key=lambda x: (-x[1], -x[0].population, x[0].name))


def _own_name(name: str, spot: Spot) -> bool:
    """Vrai si c'est le nom même de l'endroit, pas un de ses autres noms."""
    return key(name) == key(spot.name)


def _distinct(spots: Iterable[Spot], keep_order: bool = False) -> list[Spot]:
    """Sans les endroits voisins qui portent le même nom (un bourg, sa commune)."""
    result: list[Spot] = []
    if not keep_order:
        spots = sorted(spots, key=lambda s: "CAWV".index(s.kind))
    for spot in spots:
        if not any(
            distance_km(spot.point, other.point) < SAME_KM
            and key(spot.name) == key(other.name)
            for other in result
        ):
            result.append(spot)
    return result


__all__ = [
    "AREA", "ASK", "PLACED", "UNKNOWN", "Found", "Locator", "PlaceIn", "Reading",
    "plain", "read_name",
]  # fmt: skip
