"""L'annuaire des lieux embarqué : communes, anciennes communes, villages.

Le fichier ``communes.tsv.gz`` est fabriqué par ``tools/lieux/fabriquer.py``
(GeoNames et Code officiel géographique de l'INSEE). Il est lu à la première
demande, puis gardé en mémoire : aucune requête ne part sur Internet.
"""

from __future__ import annotations

import gzip
import math
import re
import threading
import unicodedata
from collections import defaultdict
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from sys import intern
from typing import Iterable

DATA_FILE = Path(__file__).with_name("communes.tsv.gz")

COMMUNE, FORMER, VILLAGE, WORLD = "C", "A", "V", "W"

# « Boubers » pour « Boubers-sur-Canche »
_SHORT = re.compile(
    r"^(.{4,}?)[ -](?:l[eè][sz]|sur|sous|en|aux?|devant|près|sub|am|bei|bij|op)[ -]",
    re.I,
)
_LINK_WORDS = {"les", "lez"}
_ABBREVIATIONS = {"st": "saint", "ste": "sainte", "s": "sur", "sts": "saints"}


def plain(text: str) -> str:
    """Minuscules sans accent ; le reste (espaces, tirets) ne bouge pas."""
    text = text.replace("œ", "oe").replace("Œ", "oe").replace("ß", "ss")
    text = unicodedata.normalize("NFKD", text.casefold())
    return "".join(c for c in text if not unicodedata.combining(c))


@lru_cache(maxsize=50_000)
def key(name: str) -> str:
    """Forme d'un nom pour le comparer : « St-Omer » et « Saint Omer », pareil."""
    words = re.findall(r"[a-z0-9]+", plain(name).replace("s/", "sur "))
    return "".join(
        _ABBREVIATIONS.get(word, word)
        for i, word in enumerate(words)
        if not (i and word in _LINK_WORDS)
    )


_SOUNDS = [("ph", "f"), ("ck", "k"), ("qu", "k"), ("ae", "e"), ("y", "i"), ("z", "s")]


@lru_cache(maxsize=50_000)
def sound(text: str) -> str:
    """Forme d'une clé sans les hésitations d'orthographe : ck/k, gh/g, ae/e…"""
    for old, new in _SOUNDS:
        text = text.replace(old, new)
    return re.sub(r"(.)\1+", r"\1", text.replace("h", ""))


@lru_cache(maxsize=200_000)
def _sounds_of(name: str) -> tuple[str, frozenset[str]]:
    text = sound(key(name))
    return text, frozenset(text)


CELL = 0.2  # degrés : côté des cases où les endroits sont rangés


def _cell(lat: float, lon: float) -> tuple[int, int]:
    return math.floor(lat / CELL), math.floor(lon / CELL)


def edit_distance(a: str, b: str, limit: int) -> int:
    """Nombre de lettres à changer (deux voisines échangées : une), ou limit + 1."""
    if abs(len(a) - len(b)) > limit:
        return limit + 1
    before, row = [], list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        older, before, row = before, row, [i]
        for j, y in enumerate(b, 1):
            cost = min(before[j] + 1, row[-1] + 1, before[j - 1] + (x != y))
            if i > 1 and j > 1 and x == b[j - 2] and a[i - 2] == y:
                cost = min(cost, older[j - 2] + 1)
            row.append(cost)
        if min(row) > limit:
            return limit + 1
    return min(row[-1], limit + 1)


def distance_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    """Distance à vol d'oiseau entre deux points (latitude, longitude)."""
    lat1, lon1, lat2, lon2 = map(math.radians, (*a, *b))
    half = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    )
    return 12742 * math.asin(min(1.0, math.sqrt(half)))


@dataclass(frozen=True, slots=True)
class Spot:
    """Un endroit de l'annuaire."""

    kind: str
    country: str
    region: str
    name: str
    lat: float
    lon: float
    population: int
    postal: str
    others: str
    parent: str

    @property
    def point(self) -> tuple[float, float]:
        return self.lat, self.lon

    def names(self) -> list[str]:
        """Le nom et les autres noms."""
        return [self.name, *(self.others.split("|") if self.others else ())]


class Directory:
    """L'annuaire, avec ses index."""

    def __init__(self, path: Path = DATA_FILE):
        self.spots: list[Spot] = []
        self.countries: dict[str, str] = {}
        self.country_names: dict[str, list[str]] = {}
        with gzip.open(path, "rt", encoding="utf-8") as lines:
            for line in lines:
                f = line.rstrip("\n").split("\t")
                if f[0] == "#pays":
                    names = f[2].split("|")
                    self.countries[f[1]] = names[0]
                    self.country_names[f[1]] = names
                    continue
                self.spots.append(
                    Spot(
                        intern(f[0]),
                        intern(f[1]),
                        intern(f[2]),
                        f[3],
                        float(f[4]),
                        float(f[5]),
                        int(f[6]),
                        f[7],
                        f[8],
                        f[9],
                    )
                )
        self._exact: dict[str, list[Spot]] = defaultdict(list)
        self._short: dict[str, list[Spot]] = defaultdict(list)
        self._grid: dict[tuple[int, int], list[Spot]] = defaultdict(list)
        for spot in self.spots:
            for k in {key(n) for n in spot.names()}:
                self._exact[k].append(spot)
            if spot.kind in (COMMUNE, FORMER):
                match = _SHORT.match(spot.name)
                if match:
                    self._short[key(match.group(1))].append(spot)
            self._grid[_cell(spot.lat, spot.lon)].append(spot)
        self._region_codes = _region_codes(self)

    def exact(self, name: str) -> list[Spot]:
        """Les endroits qui portent ce nom, aux accents et tirets près."""
        return self._exact.get(key(name), [])

    def short(self, name: str) -> list[Spot]:
        """Les communes dont le nom commence ainsi, avant « lès », « sur »…"""
        return self._short.get(key(name), [])

    def close_spelling(
        self, name: str, near: Iterable[tuple[float, float]], radius: float
    ) -> list[tuple[int, Spot]]:
        """(lettres de différence, endroit) parmi les environs de ``near``."""
        wanted = sound(key(name))
        if len(wanted) < 4:
            return []
        limit = 2 if len(wanted) >= 9 else 1
        letters = set(wanted)
        found: dict[int, tuple[int, Spot]] = {}
        for spot in self._around(near, radius):
            best = limit + 1
            for other in spot.names():
                candidate, its_letters = _sounds_of(other)
                if (
                    abs(len(candidate) - len(wanted)) < best
                    and len(letters ^ its_letters) <= 2 * limit
                ):
                    best = min(best, edit_distance(wanted, candidate, limit))
            if best <= limit:
                found[id(spot)] = (best, spot)
        return sorted(found.values(), key=lambda f: (f[0], f[1].kind, f[1].name))

    def _around(
        self, near: Iterable[tuple[float, float]], radius: float
    ) -> Iterable[Spot]:
        """Les endroits à moins de ``radius`` km environ d'un de ces points."""
        high = radius / 111
        cells = set()
        for i, j in {_cell(lat, lon) for lat, lon in near}:
            lat = (i + 0.5) * CELL
            wide = high / max(0.2, math.cos(math.radians(lat)))
            for di in range(-round(high / CELL), round(high / CELL) + 1):
                for dj in range(-round(wide / CELL), round(wide / CELL) + 1):
                    cells.add((i + di, j + dj))
        for cell in cells:
            yield from self._grid.get(cell, ())

    def region_hint(self, text: str) -> tuple[str, str] | None:
        """(pays, région) quand un texte désigne un pays ou un département."""
        return self._region_codes.get(key(text))

    def label(self, spot: Spot) -> str:
        """« Petite-Synthe, à Dunkerque (Nord) »."""
        text = spot.name
        if spot.parent and key(spot.parent) != key(spot.name):
            text += f", à {spot.parent}"
        where = [] if spot.region == spot.name else [spot.region]
        if spot.country != "FR":
            where.append(self.countries.get(spot.country, spot.country))
        where = [w for w in where if w]
        return f"{text} ({', '.join(where)})" if where else text

    def search(self, text: str, limit: int = 12) -> list[Spot]:
        """Recherche au clavier : le nom exact, puis les noms qui commencent ainsi."""
        name, *hints = [p.strip() for p in re.split(r"[,(]", text.replace(")", ""))]
        wanted = key(name)
        if len(wanted) < 2:
            return []
        regions = {h for h in map(self.region_hint, hints) if h}
        found = [
            (k != wanted, spot)
            for k, spots in self._exact.items()
            if k.startswith(wanted)
            for spot in spots
            if not regions or any(matches(spot, r) for r in regions)
        ]
        found.sort(
            key=lambda f: (f[0], f[1].kind == VILLAGE, -f[1].population, f[1].name)
        )
        result: list[Spot] = []
        for _, spot in found:
            if spot not in result:
                result.append(spot)
            if len(result) >= limit:
                break
        return result


def matches(spot: Spot, hint: tuple[str, str]) -> bool:
    """Vrai si l'endroit est dans ce pays et, si elle est donnée, cette région."""
    return spot.country == hint[0] and hint[1] in ("", spot.region)


# noms courants qui ne sont pas ceux de l'annuaire
_COUNTRY_NAMES = {
    "BE": ["Pays-Bas autrichiens"],
    "DE": ["Prusse"],
    "GB": [
        "Angleterre",
        "England",
        "Écosse",
        "Scotland",
        "Pays de Galles",
        "Wales",
        "Grande-Bretagne",
        "Great Britain",
        "UK",
    ],
    "NL": ["Hollande", "Holland"],
    "US": ["USA", "États-Unis d'Amérique"],
}
_REGION_NAMES = {
    ("BE", "Flandre Occidentale"): [
        "Flandres Occidentales",
        "West-Vlaanderen",
        "Flandre de l'Ouest",
    ],
    ("BE", "Flandre Orientale"): [
        "Flandres Orientales",
        "Oost-Vlaanderen",
        "Flandre de l'Est",
    ],
    ("BE", "Hainaut"): ["Henegouwen"],
    ("FR", "Côtes-d'Armor"): ["Côtes-du-Nord"],
    ("FR", "Charente-Maritime"): ["Charente-Inférieure"],
    ("FR", "Seine-Maritime"): ["Seine-Inférieure"],
    ("FR", "Loire-Atlantique"): ["Loire-Inférieure"],
    ("FR", "Pyrénées-Atlantiques"): ["Basses-Pyrénées"],
    ("FR", "Alpes-de-Haute-Provence"): ["Basses-Alpes"],
}
# départements d'aujourd'hui, avec leur numéro
DEPARTMENTS = (
    "01 Ain,02 Aisne,03 Allier,04 Alpes-de-Haute-Provence,05 Hautes-Alpes,"
    "06 Alpes-Maritimes,07 Ardèche,08 Ardennes,09 Ariège,10 Aube,11 Aude,12 Aveyron,"
    "13 Bouches-du-Rhône,14 Calvados,15 Cantal,16 Charente,17 Charente-Maritime,"
    "18 Cher,19 Corrèze,2A Corse-du-Sud,2B Haute-Corse,21 Côte-d'Or,"
    "22 Côtes-d'Armor,23 Creuse,24 Dordogne,25 Doubs,26 Drôme,27 Eure,"
    "28 Eure-et-Loir,29 Finistère,30 Gard,31 Haute-Garonne,32 Gers,33 Gironde,"
    "34 Hérault,35 Ille-et-Vilaine,36 Indre,37 Indre-et-Loire,38 Isère,39 Jura,"
    "40 Landes,41 Loir-et-Cher,42 Loire,43 Haute-Loire,44 Loire-Atlantique,"
    "45 Loiret,46 Lot,47 Lot-et-Garonne,48 Lozère,49 Maine-et-Loire,50 Manche,"
    "51 Marne,52 Haute-Marne,53 Mayenne,54 Meurthe-et-Moselle,55 Meuse,56 Morbihan,"
    "57 Moselle,58 Nièvre,59 Nord,60 Oise,61 Orne,62 Pas-de-Calais,63 Puy-de-Dôme,"
    "64 Pyrénées-Atlantiques,65 Hautes-Pyrénées,66 Pyrénées-Orientales,67 Bas-Rhin,"
    "68 Haut-Rhin,69 Rhône,70 Haute-Saône,71 Saône-et-Loire,72 Sarthe,73 Savoie,"
    "74 Haute-Savoie,75 Paris,76 Seine-Maritime,77 Seine-et-Marne,78 Yvelines,"
    "79 Deux-Sèvres,80 Somme,81 Tarn,82 Tarn-et-Garonne,83 Var,84 Vaucluse,"
    "85 Vendée,86 Vienne,87 Haute-Vienne,88 Vosges,89 Yonne,"
    "90 Territoire de Belfort,91 Essonne,92 Hauts-de-Seine,93 Seine-Saint-Denis,"
    "94 Val-de-Marne,95 Val-d'Oise"
)


def _region_codes(directory: Directory) -> dict[str, tuple[str, str]]:
    hints: dict[str, tuple[str, str]] = {}
    for code, names in directory.country_names.items():
        for name in names:
            hints[key(name)] = (code, "")
    for code, names in _COUNTRY_NAMES.items():
        for name in names:
            hints[key(name)] = (code, "")
    for spot in directory.spots:
        if spot.region and spot.country != "FR":
            hints.setdefault(key(spot.region), (spot.country, spot.region))
    for entry in DEPARTMENTS.split(","):
        code, name = entry.split(" ", 1)
        hints[key(name)] = hints[code.lower()] = ("FR", name)
    hints["20"] = ("FR", "Haute-Corse")
    for hint, names in _REGION_NAMES.items():
        for name in names:
            hints[key(name)] = hint
    return hints


_lock = threading.Lock()
_directory: Directory | None = None


def directory() -> Directory:
    """L'annuaire, lu une seule fois."""
    global _directory  # pylint: disable=global-statement
    with _lock:
        if _directory is None:
            _directory = Directory()
        return _directory
