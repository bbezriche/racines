"""Impression d'une branche : lecture de l'arbre et protection des vivants.

Produit un arbre de ``Node`` (une personne et ses branches) où chaque
personne ne porte plus que des textes prêts à imprimer. Tout ce qui est
masqué l'est ici, avant la mise en page : la suite (aperçu, PDF, titres,
renvois) ne peut pas laisser sortir ce qu'elle n'a jamais reçu.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
from typing import Any, Callable

from gramps.gen.display.place import displayer as place_displayer
from gramps.gen.errors import HandleError
from gramps.gen.lib import Date, Person
from gramps.gen.utils.alive import probably_alive
from gramps.gen.utils.db import (
    get_birth_or_fallback,
    get_death_or_fallback,
    get_marriage_or_fallback,
)

from ..bulles_couleurs import color_of
from ..common import known_name

# Personnes vivantes : masquées (« Personne vivante »), nom seul, ou en entier
LIVING_HIDE = "masquer"
LIVING_NAME = "nom"
LIVING_SHOW = "tout"
LIVING_MODES = (LIVING_HIDE, LIVING_NAME, LIVING_SHOW)

ANCESTORS = "ancetres"
DESCENDANTS = "descendants"

SIDE_ALL = "tous"
SIDE_FATHER = "pere"
SIDE_MOTHER = "mere"
SIDES = (SIDE_ALL, SIDE_FATHER, SIDE_MOTHER)

LABEL_LIVING = "Personne vivante"
LABEL_UNKNOWN = "Nom inconnu"
LABEL_PRIVATE = "Personne non communiquée"

# espace insécable : « ° 1752 » ne se coupe pas en fin de ligne
NBSP = "\u00a0"

# Au-delà, l'arbre n'est plus imprimable : on s'arrête avec un message clair
MAX_NODES = 20000


class TooManyPeople(Exception):
    """La branche demandée dépasse ``MAX_NODES`` personnes."""


@dataclass
class Fact:
    """Un événement : symbole, date complète, date courte (année), lieu."""

    symbol: str
    date: str = ""
    year: str = ""
    place: str = ""

    def __bool__(self) -> bool:
        return bool(self.date or self.place)


@dataclass
class Union:
    """Une union, vue depuis la personne : conjoint et mariage."""

    spouse: str = ""
    spouse_key: str = ""
    spouse_years: str = ""
    marriage: Fact | None = None
    number: int = 0  # 0 : la seule union de la personne


@dataclass
class Info:
    """Ce qui s'imprime d'une personne, déjà protégé."""

    name: str
    sex: str = "U"  # M, F, U, ou « X » : personne masquée, sans couleur
    birth: Fact | None = None
    death: Fact | None = None
    masked: bool = False
    photo: str = ""  # clé de l'image, voir ``photos``
    color: str = ""  # couleur donnée à la bulle, voir ``bulles_couleurs``


@dataclass
class Node:
    """Une personne à sa place dans la branche."""

    key: str
    info: Info
    generation: int
    sosa: int = 0
    unions: list[Union] = field(default_factory=list)
    marriage: Fact | None = None  # ascendance : mariage de ce couple
    union_number: int = 0  # descendance : de quelle union vient l'enfant
    branches: list["Node"] = field(default_factory=list)
    duplicate_of: "Node | None" = None


@dataclass
class Branch:
    """Le résultat de la lecture, avec de quoi informer l'utilisatrice."""

    root: Node
    direction: str
    generations: int = 0
    keys: set[str] = field(default_factory=set)  # personnes imprimées
    living_masked: set[str] = field(default_factory=set)
    private_masked: set[str] = field(default_factory=set)
    more: bool = False  # des personnes existent au-delà de la limite


class Reader:
    """Lit les personnes d'une base et applique la protection demandée."""

    def __init__(
        self,
        db,
        locale,
        living: str = LIVING_HIDE,
        include_private: bool = False,
        photo_key: Callable[[Any], str] | None = None,
        color: Callable[[Person], str] = color_of,
    ):
        self.db = db
        self.date_displayer = locale.date_displayer
        self.living = living
        self.include_private = include_private
        self.photo_key = photo_key
        self.color = color
        self._alive: dict[str, bool] = {}
        self._infos: dict[str, Info] = {}
        self.masked_living: set[str] = set()
        self.masked_private: set[str] = set()

    # --- lecture tolérante ---------------------------------------------------
    def person(self, handle: str | None) -> Person | None:
        """La personne, ou None si la référence est cassée ou filtrée."""
        if not handle:
            return None
        try:
            return self.db.get_person_from_handle(handle)
        except HandleError:
            return None

    def family(self, handle: str | None):
        """La famille, ou None ; une famille privée ne s'imprime pas."""
        if not handle:
            return None
        try:
            family = self.db.get_family_from_handle(handle)
        except HandleError:
            return None
        if family is None or self.is_hidden_private(family):
            return None
        return family

    # --- protection ----------------------------------------------------------
    def is_alive(self, person: Person) -> bool:
        """Même règle que l'export GEDCOM protégé (``LivingProxyDb``)."""
        if person.handle not in self._alive:
            self._alive[person.handle] = bool(probably_alive(person, self.db))
        return self._alive[person.handle]

    def is_hidden_private(self, obj) -> bool:
        """Vrai si l'objet est marqué privé et qu'on ne les imprime pas."""
        return bool(obj.get_privacy()) and not self.include_private

    def is_restricted(self, person: Person | None) -> bool:
        """Vrai si dates et lieux de la personne ne doivent pas sortir."""
        if person is None:
            return False
        return self.is_hidden_private(person) or (
            self.living != LIVING_SHOW and self.is_alive(person)
        )

    # --- textes --------------------------------------------------------------
    def info(self, person: Person) -> Info:
        """Ce qui s'imprime de la personne."""
        if person.handle not in self._infos:
            self._infos[person.handle] = self._read_info(person)
        return self._infos[person.handle]

    def _read_info(self, person: Person) -> Info:
        if self.is_hidden_private(person):
            self.masked_private.add(person.handle)
            return Info(LABEL_PRIVATE, "X", masked=True)
        name = self.name(person)
        if self.living != LIVING_SHOW and self.is_alive(person):
            self.masked_living.add(person.handle)
            if self.living == LIVING_HIDE:
                return Info(LABEL_LIVING, "X", masked=True)
            return Info(
                name, self.sex(person), masked=True, color=self.color(person)
            )
        return Info(
            name,
            self.sex(person),
            birth=self.fact(get_birth_or_fallback(self.db, person), "°"),
            death=self.fact(get_death_or_fallback(self.db, person), "†"),
            photo=self.photo_key(person) if self.photo_key else "",
            color=self.color(person),
        )

    @staticmethod
    def sex(person: Person) -> str:
        """M, F ou U."""
        return {Person.MALE: "M", Person.FEMALE: "F"}.get(person.get_gender(), "U")

    def name(self, person: Person) -> str:
        """« LEFÈVRE Pierre », comme dans toute l'application."""
        name = person.get_primary_name()
        if self.is_hidden_private(name):
            return LABEL_PRIVATE
        parts = (
            known_name(name.get_surname()).upper(),
            known_name(name.get_first_name()),
            name.get_suffix().strip(),
        )
        return " ".join(part for part in parts if part) or LABEL_UNKNOWN

    def fact(self, event, symbol: str) -> Fact | None:
        """Date et lieu d'un événement ; None s'il n'y a rien à imprimer."""
        if event is None or self.is_hidden_private(event):
            return None
        date = event.get_date_object()
        text = year = ""
        if date is not None and not date.is_empty():
            text = self.date_displayer.display(date).strip()
            year = short_date(date) or text
        # baptême à défaut de naissance, inhumation à défaut de décès
        if symbol == "°" and not event.get_type().is_birth():
            symbol = "bapt."
        elif symbol == "†" and not event.get_type().is_death():
            symbol = "inh."
        fact = Fact(symbol, text, year, self.place(event))
        return fact or None

    def place(self, event) -> str:
        """Le nom court du lieu (« Lyon », pas toute l'adresse)."""
        handle = event.get_place_handle()
        if not handle:
            return ""
        try:
            place = self.db.get_place_from_handle(handle)
        except HandleError:
            return ""
        if place is None or self.is_hidden_private(place):
            return ""
        return short_place(self.db, event, place)

    def marriage(self, family) -> Fact | None:
        """Le mariage du couple, sauf si l'un des deux est protégé."""
        for handle in (family.get_father_handle(), family.get_mother_handle()):
            if self.is_restricted(self.person(handle)):
                return None
        return self.fact(get_marriage_or_fallback(self.db, family), "x")

    def unions(self, person: Person) -> list[tuple[Union, Any]]:
        """Les unions de la personne avec leur famille, dans l'ordre."""
        found = []
        for handle in person.get_family_handle_list():
            family = self.family(handle)
            if family is None:
                continue
            spouse_handle = family.get_father_handle()
            if spouse_handle == person.handle:
                spouse_handle = family.get_mother_handle()
            spouse = self.person(spouse_handle)
            union = Union(marriage=self.marriage(family))
            if spouse is not None:
                info = self.info(spouse)
                union.spouse = info.name
                union.spouse_key = spouse.handle
                union.spouse_years = years(info)
            found.append((union, family))
        if len(found) > 1:
            for number, (union, _) in enumerate(found, 1):
                union.number = number
        return found


def short_place(db, event, place) -> str:
    """Le nom court du lieu d'un événement, sans sa hiérarchie."""
    name = place.get_name().get_value() or place.get_title()
    name = name or place_displayer.display_event(db, event)
    return next((part.strip() for part in name.split(",") if part.strip()), "")


def short_date(date: Date) -> str:
    """L'année seule, avec ce qui la rend incertaine : « v. 1650 »."""
    if date.get_modifier() == Date.MOD_TEXTONLY:
        return ""
    year = date.to_calendar("gregorian").get_year() if date.is_valid() else 0
    if not year:
        return ""
    modifier = date.get_modifier()
    prefix = {Date.MOD_BEFORE: "av. ", Date.MOD_AFTER: "ap. ", Date.MOD_ABOUT: "v. "}
    if modifier in (Date.MOD_RANGE, Date.MOD_SPAN):
        stop = date.to_calendar("gregorian").get_stop_year()
        return f"{year}/{stop}" if stop and stop != year else str(year)
    if modifier not in prefix and date.get_quality() == Date.QUAL_ESTIMATED:
        return f"v. {year}"
    return prefix.get(modifier, "") + str(year)


def years(info: Info) -> str:
    """« 1752 – 1820 », « ° 1752 », « † 1820 » ou rien."""
    birth = info.birth.year if info.birth else ""
    death = info.death.year if info.death else ""
    if birth and death:
        return f"{birth}{NBSP}–{NBSP}{death}"
    if birth:
        return f"{info.birth.symbol}{NBSP}{birth}"
    if death:
        return f"{info.death.symbol}{NBSP}{death}"
    return ""


def read_branch(
    reader: Reader,
    person: Person,
    direction: str,
    max_generations: int = 0,
    side: str = SIDE_ALL,
) -> Branch:
    """Lit la branche d'une personne, génération par génération.

    ``max_generations`` : 0 pour toutes. Une personne qui revient (mariage
    entre cousins) n'est développée qu'une fois, là où elle est la plus proche
    du départ ; ailleurs, sa case renvoie à cette page.
    """
    root = Node(person.handle, reader.info(person), 1, sosa=1)
    branch = Branch(root, direction)
    expanded: dict[str, Node] = {}
    seen: set[str] = set()
    queue = deque([root])
    count = 0
    while queue:
        node = queue.popleft()
        count += 1
        if count > MAX_NODES:
            raise TooManyPeople()
        seen.add(node.key)
        branch.generations = max(branch.generations, node.generation)
        current = reader.person(node.key)
        if direction == DESCENDANTS:
            unions = reader.unions(current)
            node.unions = [union for union, _ in unions]
            seen.update(u.spouse_key for u in node.unions if u.spouse_key)
            children = _children(reader, node, unions)
        else:
            children = _parents(reader, node, current)
            if node is root and side != SIDE_ALL:
                children = [
                    child
                    for child in children
                    if child.sosa == (2 if side == SIDE_FATHER else 3)
                ]
        if not children:
            continue
        if node.key in expanded:
            node.duplicate_of = expanded[node.key]
            continue
        expanded[node.key] = node
        if max_generations and node.generation >= max_generations:
            branch.more = True
            continue
        node.branches = children
        queue.extend(children)
    _drop_useless_references(root)
    branch.keys = seen
    # seulement ce qui s'imprime : le lecteur a pu voir une génération de plus
    branch.living_masked = reader.masked_living & seen
    branch.private_masked = reader.masked_private & seen
    return branch


def _drop_useless_references(root: Node) -> None:
    """Pas de renvoi vers une personne qui n'est pas développée non plus."""
    stack = [root]
    while stack:
        node = stack.pop()
        if node.duplicate_of is not None and not node.duplicate_of.branches:
            node.duplicate_of = None
        stack.extend(node.branches)


def _parents(reader: Reader, node: Node, person: Person) -> list[Node]:
    family = reader.family(person.get_main_parents_family_handle())
    if family is None:
        return []
    for ref in family.get_child_ref_list():
        if ref.ref == person.handle and reader.is_hidden_private(ref):
            return []
    marriage = reader.marriage(family)
    parents = []
    for handle, sosa in (
        (family.get_father_handle(), 2 * node.sosa),
        (family.get_mother_handle(), 2 * node.sosa + 1),
    ):
        parent = reader.person(handle)
        if parent is None:
            continue
        parents.append(
            Node(parent.handle, reader.info(parent), node.generation + 1, sosa=sosa)
        )
    if parents:
        # le mariage s'écrit une fois, dans la première case du couple
        parents[0].marriage = marriage
    return parents


def _children(reader: Reader, node: Node, unions) -> list[Node]:
    children = []
    for union, family in unions:
        for ref in family.get_child_ref_list():
            if reader.is_hidden_private(ref):
                continue
            child = reader.person(ref.ref)
            if child is None:
                continue
            children.append(
                Node(
                    child.handle,
                    reader.info(child),
                    node.generation + 1,
                    union_number=union.number,
                )
            )
    return children
