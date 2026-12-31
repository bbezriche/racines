"""Réunir deux arbres dans un troisième (voir ``docs/adr/0012-reunir-des-arbres.md``).

Le nouvel arbre commence par une copie exacte du premier. Le second est lu en
mémoire, ses renvois sont traduits (personnes communes, familles, lieux,
sources déjà connues), puis tout est écrit en une seule transaction. Les deux
arbres de départ sont seulement lus.

Règles :

- une personne commune garde sa fiche du premier arbre, complétée par celle du
  second ; ce qui ne va pas ensemble (deux dates de naissance) est gardé en
  double sur la fiche et signalé dans le bilan : rien n'est écarté en silence ;
- deux familles sont la même si les deux parents sont les mêmes, ou si elles
  ont un enfant commun et des parents qui ne se contredisent pas ;
- un lieu, une source, un dépôt ou une photo identiques ne sont pas répétés.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Callable, Iterable

from gramps.gen.db import DbTxn
from gramps.gen.lib import (
    Date,
    Event,
    EventType,
    Family,
    Name,
    Person,
    PlaceType,
    StyledText,
    Surname,
)
from gramps.gen.lib.json_utils import data_to_object, object_to_dict
from gramps.gen.utils.id import create_id

from ..common import known_name
from ..duplicates.engine import Veto, almost_same, bare_surname, date_info, date_value
from ..duplicates.phonetic import normalize
from ..gedcom import rawstore
from ..gedcom.exporter import raw_note_type_matches
from .matching import find_loop

# ordre d'écriture : une fiche après celles qu'elle cite, autant que possible
CLASSES = (
    "Tag",
    "Note",
    "Repository",
    "Source",
    "Citation",
    "Media",
    "Place",
    "Event",
    "Person",
    "Family",
)
_PLURALS = {
    "Tag": "tags",
    "Note": "notes",
    "Repository": "repositories",
    "Source": "sources",
    "Citation": "citations",
    "Media": "media",
    "Place": "places",
    "Event": "events",
    "Person": "people",
    "Family": "families",
}
# un seul par personne ou par couple : deux dates qui se complètent sont le
# même événement, deux dates qui se contredisent restent toutes les deux
_ONCE = {
    EventType.BIRTH,
    EventType.DEATH,
    EventType.BURIAL,
    EventType.CREMATION,
    EventType.BAPTISM,
    EventType.CHRISTEN,
    EventType.MARRIAGE,
}
_LABELS = {
    EventType.BIRTH: "naissance",
    EventType.DEATH: "décès",
    EventType.BURIAL: "inhumation",
    EventType.CREMATION: "crémation",
    EventType.BAPTISM: "baptême",
    EventType.CHRISTEN: "baptême",
    EventType.MARRIAGE: "mariage",
}
_HANDLE_LINK = re.compile(r"(gramps://\w+/handle/)([^/\s\"]+)")
_POINTER = re.compile(r"@([^@\s]+)@")


class UnionRefused(ValueError):
    """Choix impossible ; le message est en français simple."""


NAMELESS = "Personne sans nom"


@dataclass
class Difference:
    """Ce que les deux arbres disent différemment d'une même personne."""

    person: str  # identifiant (handle) dans le nouvel arbre
    name: str
    what: str
    first: str
    second: str
    kept: str | None = None  # ce qui a été retenu, None si les deux sont gardés


@dataclass
class UnionResult:
    """Bilan d'une réunion."""

    people_merged: int = 0
    families_merged: int = 0
    places_merged: int = 0
    people_added: int = 0
    families_added: int = 0
    differences: list[Difference] = field(default_factory=list)
    handles: dict[str, str] = field(default_factory=dict)  # second arbre → nouveau
    home_person: str | None = None


def display_name(person: Person) -> str:
    """« Marie DURAND », ou « Personne sans nom »."""
    name = person.get_primary_name()
    parts = [known_name(name.get_first_name()), known_name(name.get_surname()).upper()]
    return " ".join(p for p in parts if p) or NAMELESS


def _name_parts(name: Name) -> tuple[str, str, str]:
    """Prénoms, nom et suffixe comparables, sans la marque « OK »."""
    return (
        normalize(name.get_first_name()),
        bare_surname(" ".join(s.get_surname() for s in name.get_surname_list())),
        normalize(name.get_suffix() or ""),
    )


def _same_name(first: Name, second: Name) -> bool:
    """Même nom, ou l'un complète l'autre (« ? MOREL » et « Luc MOREL »)."""
    pairs = list(zip(_name_parts(first), _name_parts(second)))
    return pairs[2][0] == pairs[2][1] and all(
        a == b or not a or not b for a, b in pairs[:2]
    )


def _checked(name: Name) -> bool:
    """Le nom porte-t-il la marque « OK » d'une fiche vérifiée ?"""
    written = normalize(" ".join(s.get_surname() for s in name.get_surname_list()))
    return bool(written) and written != bare_surname(written)


def _load(db: Any) -> dict[str, dict[str, Any]]:
    """Toutes les fiches d'un arbre, par classe puis identifiant."""
    return {
        cls: {obj.handle: obj for obj in getattr(db, f"iter_{_PLURALS[cls]}")()}
        for cls in CLASSES
    }


# ---------------------------------------------------------------------------
# Traduction des renvois
# ---------------------------------------------------------------------------


def _translate(data: Any, handles: dict[str, str]) -> Any:
    if isinstance(data, str):
        if data in handles:
            return handles[data]
        if "gramps://" in data:
            return _HANDLE_LINK.sub(
                lambda m: m.group(1) + handles.get(m.group(2), m.group(2)), data
            )
        return data
    if isinstance(data, dict):
        return {key: _translate(value, handles) for key, value in data.items()}
    if isinstance(data, (list, tuple)):
        return [_translate(item, handles) for item in data]
    return data


def translated(obj: Any, handles: dict[str, str]) -> Any:
    """Copie d'une fiche dont tous les renvois sont traduits."""
    return data_to_object(_translate(object_to_dict(obj), handles))


def _unique(items: Iterable[Any]) -> list[Any]:
    return list(dict.fromkeys(items))


# ---------------------------------------------------------------------------
# Dates
# ---------------------------------------------------------------------------


def _precision(date: Date) -> tuple[int, int]:
    """Plus grand = plus précis : pas d'incertitude, puis jour, mois, année."""
    info = date_info(date)
    if info is None:
        return (0, 0) if date.is_empty() else (0, 1)
    return (2 if info.precise else 1, 1 + bool(info.month) + bool(info.day))


def same_date(first: Date, second: Date) -> bool:
    """Deux dates écrites à l'identique."""
    return bool(first.is_equal(second)) or (first.is_empty() and second.is_empty())


def dates_agree(first: Date, second: Date) -> bool:
    """Vrai si l'une complète l'autre (« 1850 » et « 3 mars 1850 »)."""
    if first.is_empty() or second.is_empty() or same_date(first, second):
        return True
    d1, d2 = date_info(first), date_info(second)
    if d1 is None or d2 is None:
        return False
    if d1.precise and d2.precise:
        return (
            d1.year == d2.year
            and (not d1.month or not d2.month or d1.month == d2.month)
            and (not d1.day or not d2.day or d1.day == d2.day)
        )
    if d1.precise == d2.precise:
        return False  # deux dates incertaines différentes : on garde les deux
    try:
        date_value(d1, d2)
    except Veto:
        return False
    return True


def _tells_less(first: Date, second: Date) -> bool:
    """Garder une seule des deux dates fait-il perdre quelque chose ?"""
    d1, d2 = date_info(first), date_info(second)
    if d1 is None or d2 is None:
        return False
    return d1.precise != d2.precise and d1.year != d2.year


# ---------------------------------------------------------------------------
# La réunion
# ---------------------------------------------------------------------------


class Union:
    """Prépare la réunion en mémoire, puis l'écrit dans le nouvel arbre.

    ``db`` : le nouvel arbre, copie du premier. ``second`` : le second arbre.
    """

    def __init__(
        self,
        db: Any,
        second: Any,
        pairs: Iterable[tuple[str, str]],
        show_date: Callable[[Date], str] = str,
    ):
        self.db = db
        self.show_date = show_date
        self.first = _load(db)
        self.second = _load(second)
        self.pairs = check_pairs(self.first, self.second, pairs)
        self.handles: dict[str, str] = {}  # second arbre → nouvel arbre
        self.joined: dict[str, set[str]] = {cls: set() for cls in CLASSES}
        self.changed: dict[str, dict[str, Any]] = {cls: {} for cls in CLASSES}
        self.replaced: dict[str, set[str]] = {}  # « ? ? » → familles nommées
        self.dropped: dict[str, set[str]] = {cls: set() for cls in CLASSES}
        self.parents_before = {
            first: list(self.first["Person"][first].get_parent_family_handle_list())
            for first, _second in self.pairs
        }
        self.spellings: set[tuple[str, str]] = set()  # lieux déjà signalés
        self.result = UnionResult()

    # -- préparation --------------------------------------------------------

    def _join(self, cls: str, second: str, first: str) -> None:
        self.handles[second] = first
        self.joined[cls].add(second)

    def _mine(self, cls: str, handle: str) -> Any:
        """La fiche du premier arbre, notée comme modifiée."""
        obj = self.first[cls][handle]
        self.changed[cls][handle] = obj
        return obj

    def _match_tags(self) -> None:
        by_name = {t.get_name(): h for h, t in self.first["Tag"].items()}
        for handle, tag in self.second["Tag"].items():
            if tag.get_name() in by_name:
                self._join("Tag", handle, by_name[tag.get_name()])

    def _match_places(self) -> None:
        """Même nom, même type, même lieu englobant, coordonnées compatibles."""

        def key(place: Any, parent: str | None) -> tuple | None:
            name = place.get_name().get_value() or place.get_title()
            if not name:
                return None
            kind = place.get_type()
            return (
                name.strip().casefold(),
                (place.get_title() or "").strip().casefold(),
                None if kind == PlaceType.UNKNOWN else kind.xml_str(),
                parent,
            )

        def parent_of(place: Any) -> str | None:
            refs = place.get_placeref_list()
            return refs[0].ref if refs else None

        known: dict[tuple, str] = {}
        for handle, place in self.first["Place"].items():
            found = key(place, parent_of(place))
            if found:
                known.setdefault(found, handle)

        done: set[str] = set()

        def visit(handle: str, depth: int = 0) -> None:
            if handle in done or handle not in self.second["Place"] or depth > 50:
                return
            done.add(handle)
            place = self.second["Place"][handle]
            parent = parent_of(place)
            if parent:
                visit(parent, depth + 1)
                if parent not in self.joined["Place"]:
                    return  # le lieu englobant est nouveau : celui-ci aussi
            found = key(place, self.handles.get(parent) if parent else None)
            other = known.get(found) if found else None
            if other is None:
                return
            mine = self.first["Place"][other]
            for get in ("get_latitude", "get_longitude"):
                a, b = getattr(mine, get)(), getattr(place, get)()
                if a and b and a != b:
                    return
            self._join("Place", handle, other)

        for handle in self.second["Place"]:
            visit(handle)

    def _match_simple(self, cls: str, key: Callable[[Any], tuple | None]) -> None:
        known: dict[tuple, str] = {}
        for handle, obj in self.first[cls].items():
            found = key(obj)
            if found:
                known.setdefault(found, handle)
        for handle, obj in self.second[cls].items():
            found = key(obj)
            if found and found in known:
                self._join(cls, handle, known[found])

    def _match_records(self) -> None:
        self._match_simple(
            "Repository",
            lambda r: (r.get_name(), r.get_type().xml_str()) if r.get_name() else None,
        )
        self._match_simple(
            "Source",
            lambda s: (
                s.get_title(),
                s.get_author(),
                s.get_publication_info(),
                s.get_abbreviation(),
            )
            if s.get_title()
            else None,
        )
        # même contenu de fichier, même légende
        self._match_simple(
            "Media",
            lambda m: (m.get_checksum(), m.get_description())
            if m.get_checksum()
            else None,
        )

    def _match_families(self) -> None:
        mine = self.first["Family"]
        by_couple: dict[tuple, list[str]] = {}
        by_child: dict[str, list[str]] = {}
        for handle, family in mine.items():
            couple = (family.get_father_handle(), family.get_mother_handle())
            by_couple.setdefault(couple, []).append(handle)
            for ref in family.get_child_ref_list():
                by_child.setdefault(ref.ref, []).append(handle)

        empty = {h for h, p in self.first["Person"].items() if self._empty("first", p)}
        stand_ins = {
            h
            for h, p in self.second["Person"].items()
            if h not in self.joined["Person"] and self._empty("second", p)
        }

        def agree(a: str | None, b: str | None) -> bool:
            return not a or not b or a == b or a in empty

        for handle, family in self.second["Family"].items():
            # « ? ? » dans un arbre, un vrai nom dans l'autre : on suit le nom
            father, mother = (
                self.handles.get(h) if h and h not in stand_ins else None
                for h in (family.get_father_handle(), family.get_mother_handle())
            )
            children = [
                self.handles[ref.ref]
                for ref in family.get_child_ref_list()
                if ref.ref in self.joined["Person"]
            ]
            candidates = by_couple.get((father, mother), []) if father and mother else []
            if not candidates:
                candidates = [
                    f
                    for f in _unique(f for c in children for f in by_child.get(c, []))
                    if agree(mine[f].get_father_handle(), father)
                    and agree(mine[f].get_mother_handle(), mother)
                ]
            if not candidates:
                continue
            best = max(
                candidates,
                key=lambda f: len(
                    set(children) & {r.ref for r in mine[f].get_child_ref_list()}
                ),
            )
            self._join("Family", handle, best)
            # la famille du premier arbre peut avoir gagné un parent : les
            # suivantes doivent se comparer à elle telle qu'elle sera
            joined = mine[best]
            for parent, named in (("father", father), ("mother", mother)):
                known = getattr(joined, f"get_{parent}_handle")()
                if named and known in empty and known != named:
                    self._mine("Person", known).remove_family_handle(best)
                    known = None
                getattr(joined, f"set_{parent}_handle")(known or named)
                stand_in = getattr(family, f"get_{parent}_handle")()
                if stand_in in stand_ins:
                    if known or named:
                        self.replaced.setdefault(stand_in, set()).add(handle)
                    else:
                        getattr(joined, f"set_{parent}_handle")(self.handles[stand_in])
            couple = (joined.get_father_handle(), joined.get_mother_handle())
            if best not in by_couple.setdefault(couple, []):
                by_couple[couple].append(best)

    def _empty(self, tree: str, person: Person) -> bool:
        """Fiche « ? ? » : ni nom, ni parents, ni rien d'autre à garder."""
        objects = getattr(self, tree)
        if any(_name_parts(person.get_primary_name())):
            return False
        events = [objects["Event"].get(r.ref) for r in person.get_event_ref_list()]
        return not (
            person.get_parent_family_handle_list()
            or person.get_media_list()
            or person.get_citation_list()
            or any(
                not raw_note_type_matches(objects["Note"][h])
                for h in person.get_note_list()
                if h in objects["Note"]
            )
            or any(
                e is not None
                and not str(e.get_type()).startswith("_")
                and (
                    not e.get_date_object().is_empty()
                    or e.get_place_handle()
                    or e.get_description()
                    or e.get_note_list()
                    or e.get_citation_list()
                )
                for e in events
            )
        )

    def _drop_stand_ins(self) -> None:
        """« ? ? » du second arbre, remplacée partout : inutile de l'ajouter."""
        for handle, families in self.replaced.items():
            person = self.second["Person"][handle]
            person.set_family_handle_list(
                [h for h in person.get_family_handle_list() if h not in families]
            )
            if person.get_family_handle_list():
                continue
            self.dropped["Person"].add(handle)
            for ref in person.get_event_ref_list():
                self.dropped["Event"].add(ref.ref)
                event = self.second["Event"].get(ref.ref)
                self.dropped["Note"].update(event.get_note_list() if event else [])
            self.dropped["Note"].update(person.get_note_list())

    def _name_the_rest(self, classes: Iterable[str] = CLASSES) -> None:
        """Un identifiant neuf pour une fiche du second arbre déjà pris ici."""
        taken = {h for objects in self.first.values() for h in objects}
        for cls in classes:
            for handle in self.second[cls]:
                if handle not in self.handles:
                    self.handles[handle] = create_id() if handle in taken else handle

    def _number_the_rest(self) -> dict[str, str]:
        """Numéros (I0001, F0002…) : gardés s'ils sont libres, sinon les suivants.

        Renvoie la traduction des numéros du second arbre, pour les lignes
        GEDCOM d'origine qui les citent.
        """
        numbers: dict[str, str] = {}
        for cls in CLASSES:
            if cls == "Tag":
                continue
            taken = {o.gramps_id for o in self.first[cls].values()}
            clash = []
            for handle, obj in self.second[cls].items():
                old = obj.gramps_id
                if handle in self.joined[cls]:
                    numbers.setdefault(
                        old, self.first[cls][self.handles[handle]].gramps_id
                    )
                elif old and old not in taken:
                    taken.add(old)
                    numbers.setdefault(old, old)
                else:
                    clash.append(obj)
            following = getattr(self.db, f"find_next_{cls.lower()}_gramps_id")
            for obj in clash:
                new = following()
                while new in taken:
                    new = following()
                taken.add(new)
                if obj.gramps_id:
                    numbers.setdefault(obj.gramps_id, new)
                obj.set_gramps_id(new)
        return numbers

    def _renumber_raw_notes(self, numbers: dict[str, str]) -> None:
        """Lignes GEDCOM d'origine : leurs renvois suivent les nouveaux numéros."""

        def fix(text: str) -> str:
            return _POINTER.sub(
                lambda m: f"@{numbers.get(m.group(1), m.group(1))}@", text
            )

        for note in self.second["Note"].values():
            if not raw_note_type_matches(note):
                continue
            entry = rawstore.parse_note_text(note.get())
            if entry is None:
                continue
            if entry.export_id:
                entry.export_id = numbers.get(entry.export_id, entry.export_id)
            for block in entry.blocks:
                block.anchor = [(tag, fix(value), i) for tag, value, i in block.anchor]
                block.lines = [fix(line) for line in block.lines]
                if block.replaces is not None:
                    block.replaces = fix(block.replaces)
            note.set_styledtext(StyledText(rawstore.note_text(entry)))

    # -- réunion des fiches ---------------------------------------------------

    def _same_details(self, mine: Any, other: Any) -> None:
        """Notes et citations identiques sur les deux fiches : une seule."""
        for cls, get in (("Note", "get_note_list"), ("Citation", "get_citation_list")):
            if not hasattr(mine, get):
                continue
            known = {
                self._content(cls, self.first[cls][h]): h
                for h in getattr(mine, get)()
                if h in self.first[cls]
            }
            for handle in getattr(other, get)():
                obj = self.second[cls].get(handle)
                if obj is None or handle in self.joined[cls]:
                    continue
                found = known.get(self._content(cls, self._soon(obj)))
                if found:
                    self._join(cls, handle, found)

    @staticmethod
    def _content(cls: str, obj: Any) -> str:
        data = object_to_dict(obj)
        for key in ("handle", "gramps_id", "change"):
            data.pop(key, None)
        return f"{cls}{data!r}"

    def _soon(self, obj: Any) -> Any:
        return translated(obj, self.handles)

    def _events(self, mine: Any, other: Any, owner: Callable[[], tuple[str, str]]) -> None:
        """Événements communs à deux fiches réunies (personne ou famille)."""
        used: set[str] = set()
        for ref in other.get_event_ref_list():
            event = self.second["Event"].get(ref.ref)
            if event is None or ref.ref in self.joined["Event"]:
                continue
            kind = event.get_type()
            clash = None
            for my_ref in mine.get_event_ref_list():
                candidate = self.first["Event"].get(my_ref.ref)
                if (
                    candidate is None
                    or my_ref.ref in used
                    or candidate.get_type() != kind
                    or my_ref.get_role() != ref.get_role()
                ):
                    continue
                if self._same_event(candidate, event):
                    used.add(my_ref.ref)
                    self._join("Event", ref.ref, my_ref.ref)
                    self._same_details(candidate, event)
                    self._complete_event(my_ref.ref, event, owner)
                    break
                clash = clash or candidate
            else:
                if clash is not None and int(kind) in _ONCE:
                    handle, name = owner()
                    self.result.differences.append(
                        Difference(
                            handle,
                            name,
                            _LABELS[int(kind)],
                            self._event_text(clash, self.first),
                            self._event_text(event, self.second),
                        )
                    )

    def _same_event(self, mine: Event, other: Event) -> bool:
        other_place = other.get_place_handle()
        place = self.handles.get(other_place, other_place)
        my_place = mine.get_place_handle()
        descriptions = (mine.get_description(), other.get_description())
        if int(mine.get_type()) in _ONCE:
            return (
                dates_agree(mine.get_date_object(), other.get_date_object())
                and (
                    not place
                    or not my_place
                    or place == my_place
                    or self._same_town(my_place, other_place)
                )
                and (not all(descriptions) or descriptions[0] == descriptions[1])
            )
        return (
            same_date(mine.get_date_object(), other.get_date_object())
            and (place or "") == (my_place or "")
            and descriptions[0] == descriptions[1]
        )

    @staticmethod
    def _place_parts(place: Any) -> list[str]:
        """ELIE écrit « Blois, , , , , » quand il ne connaît que la commune."""
        if place is None:
            return []
        title = place.get_title() or place.get_name().get_value()
        return [part.strip() for part in title.split(",") if part.strip()]

    def _same_town(self, mine: str, other: str) -> bool:
        """« Villebrumier » et « Villebrumiez », « Blois » et
        « Blois, Loir-et-Cher » : la même commune, écrite autrement."""
        first = self._place_parts(self.first["Place"].get(mine))
        second = self._place_parts(self.second["Place"].get(other))
        if not first or not second:
            return False
        a, b = normalize(first[0]), normalize(second[0])
        rest = [{normalize(p) for p in parts[1:]} for parts in (first, second)]
        return (a == b or almost_same(a, b)) and (rest[0] <= rest[1] or rest[1] <= rest[0])

    def _report_spelling(
        self, mine: Event, other: Event, owner: Callable[[], tuple[str, str]]
    ) -> None:
        """Le lieu écrit autrement dans le second arbre : dit une fois."""
        handles = (mine.get_place_handle(), other.get_place_handle())
        if not all(handles) or self.handles.get(handles[1]) == handles[0]:
            return
        texts = [
            ", ".join(self._place_parts(objects["Place"].get(handle)))
            for objects, handle in zip((self.first, self.second), handles)
        ]
        if texts[0] == texts[1] or tuple(texts) in self.spellings:
            return
        self.spellings.add((texts[0], texts[1]))
        person, name = owner()
        self.result.differences.append(
            Difference(person, name, "lieu", texts[0], texts[1], kept=texts[0])
        )

    def _complete_event(
        self, handle: str, other: Event, owner: Callable[[], tuple[str, str]]
    ) -> None:
        mine = self._mine("Event", handle)
        self._report_spelling(mine, other, owner)
        date, more = mine.get_date_object(), other.get_date_object()
        better = _precision(more) > _precision(date)
        if _tells_less(date, more):
            # « vers 1850 » laisse la place à « 3 mars 1851 » : on le dit
            person, name = owner()
            self.result.differences.append(
                Difference(
                    person,
                    name,
                    _LABELS.get(int(mine.get_type()), "événement"),
                    self.show_date(date),
                    self.show_date(more),
                    kept=self.show_date(more if better else date),
                )
            )
        if better:
            mine.set_date_object(Date(more))
        if not mine.get_place_handle() and other.get_place_handle():
            place = other.get_place_handle()
            mine.set_place_handle(self.handles.get(place, place))
        if not mine.get_description():
            mine.set_description(other.get_description())

    def _event_text(self, event: Event, objects: dict[str, dict[str, Any]]) -> str:
        date = self.show_date(event.get_date_object())
        place = objects["Place"].get(event.get_place_handle())
        title = ", ".join(self._place_parts(place))
        return ", ".join(t for t in (date, title) if t) or "sans date ni lieu"

    def _merge_people(self) -> None:
        for first, second in self.pairs:
            mine, other = self.first["Person"][first], self.second["Person"][second]
            name = display_name(mine)
            self._same_details(mine, other)
            self._events(mine, other, lambda f=first, n=name: (f, n))
            if not _same_name(mine.get_primary_name(), other.get_primary_name()):
                self.result.differences.append(
                    Difference(first, name, "nom", name, display_name(other))
                )

    def _merge_families(self) -> None:
        for second in self.second["Family"]:
            if second not in self.joined["Family"]:
                continue
            first = self.handles[second]
            mine, other = self.first["Family"][first], self.second["Family"][second]
            self._same_details(mine, other)
            self._events(mine, other, lambda m=mine: self._couple(m))

    def _couple(self, family: Family) -> tuple[str, str]:
        names, handle = [], ""
        origin = {self.handles[h]: p for h, p in self.second["Person"].items()}
        for parent in (family.get_father_handle(), family.get_mother_handle()):
            person = self.first["Person"].get(parent) or origin.get(parent)
            if person is not None:
                handle = handle or parent
                names.append(display_name(person))
        return handle, " et ".join(names)

    # -- écriture -------------------------------------------------------------

    def prepare(self) -> None:
        """Décide de tout, sans rien écrire."""
        for first, second in self.pairs:
            self._join("Person", second, first)
        self._name_the_rest(("Person",))
        self._match_tags()
        self._match_records()
        self._match_places()
        self._match_families()
        self._drop_stand_ins()
        self._name_the_rest()
        self._renumber_raw_notes(self._number_the_rest())
        # événements, notes et citations : seulement entre fiches réunies
        self._merge_people()
        self._merge_families()

    def write(self, media_path: Callable[[Any], str | None] = lambda _m: None) -> UnionResult:
        """Écrit la réunion dans le nouvel arbre (à entourer de ``atomic``).

        ``media_path`` copie le fichier d'un média du second arbre et renvoie
        son chemin dans le nouveau, ou None pour garder le chemin.
        """
        db = self.db
        with DbTxn("Racines : réunion de deux arbres", db, batch=True) as trans:
            for cls in CLASSES:
                commit = getattr(db, f"commit_{cls.lower()}")
                for handle, original in self.second[cls].items():
                    if handle in self.dropped[cls]:
                        continue
                    obj = translated(original, self.handles)
                    if handle in self.joined[cls]:
                        self._absorb(cls, self.handles[handle], obj)
                        continue
                    if cls == "Media":
                        obj.set_path(media_path(original) or obj.get_path())
                    if cls == "Person":
                        self._tidy(obj)
                    # la date de dernière modification reste celle d'origine
                    commit(obj, trans, obj.get_change_time())
                for obj in self.changed[cls].values():
                    commit(obj, trans)
        result = self.result
        result.handles = self.handles
        result.people_merged = len(self.joined["Person"])
        result.families_merged = len(self.joined["Family"])
        result.places_merged = len(self.joined["Place"])
        result.people_added = (
            len(self.second["Person"])
            - result.people_merged
            - len(self.dropped["Person"])
        )
        result.families_added = len(self.second["Family"]) - result.families_merged
        self._report_parents()
        result.home_person = self._home_person()
        return result

    def _absorb(self, cls: str, handle: str, other: Any) -> None:
        """Complète la fiche du premier arbre par celle du second."""
        if cls == "Tag":
            return
        mine = self._mine(cls, handle)
        if cls == "Note" or cls == "Citation":
            return  # contenus identiques
        # sans numéro, Gramps n'ajoute pas l'attribut « Merged Gramps ID »
        other.set_gramps_id(None)
        if cls == "Person":
            if mine.get_gender() == Person.UNKNOWN:
                mine.set_gender(other.get_gender())
            self._same_spelling(mine, other)
            mine.merge(other)
            self._tidy(mine)
            return
        if cls == "Place":
            for axis in ("latitude", "longitude"):
                if not getattr(mine, f"get_{axis}")():
                    getattr(mine, f"set_{axis}")(getattr(other, f"get_{axis}")())
        mine.merge(other)

    @staticmethod
    def _same_spelling(mine: Person, other: Person) -> None:
        """« DURAND » et « Durand » : un seul nom, avec ses accents."""
        name, more = mine.get_primary_name(), other.get_primary_name()

        def accents(n: Any) -> int:
            return sum(ord(c) > 127 for c in n.get_first_name() + n.get_surname())

        if not _same_name(name, more):
            return
        if not _name_parts(name)[0]:
            name.set_first_name(more.get_first_name())
        if not _name_parts(name)[1]:
            name.set_surname_list([Surname(s) for s in more.get_surname_list()])
        checked = any(_checked(n) for n in (name, more))
        pairs = list(zip(name.get_surname_list(), more.get_surname_list()))
        if (
            _name_parts(name) == _name_parts(more)
            and accents(more) > accents(name)
            and len(name.get_surname_list()) == len(more.get_surname_list())
        ):
            name.set_first_name(more.get_first_name())
            for surname, better in pairs:
                surname.set_surname(better.get_surname())
        if checked and not _checked(name) and name.get_surname_list():
            # « MOREL OK » : elle a vérifié cette fiche, la marque reste
            last = name.get_surname_list()[-1]
            last.set_surname(f"{last.get_surname()} OK")
        for part in ("suffix", "title", "call_name", "nick_name"):
            if not getattr(name, f"get_{part}")():
                getattr(name, f"set_{part}")(getattr(more, f"get_{part}")())
        for note in more.get_note_list():
            name.add_note(note)
        for citation in more.get_citation_list():
            name.add_citation(citation)
        name.set_privacy(name.get_privacy() or more.get_privacy())
        # même nom des deux côtés : Gramps n'ajoute pas un « autre nom »
        other.set_primary_name(Name(name))

    @staticmethod
    def _tidy(person: Person) -> None:
        """Deux familles réunies ne figurent qu'une fois sur la fiche."""
        person.set_family_handle_list(_unique(person.get_family_handle_list()))
        person.set_parent_family_handle_list(
            _unique(person.get_parent_family_handle_list())
        )

    # -- bilan ----------------------------------------------------------------

    def _report_parents(self) -> None:
        """Personnes communes qui se retrouvent avec deux couples de parents."""
        for first, _second in self.pairs:
            person = self.db.get_person_from_handle(first)
            families = person.get_parent_family_handle_list()
            known = self.parents_before[first]
            added = [h for h in families if h not in known]
            if not known or not added:
                continue  # déjà deux couples avant : ce n'est pas la réunion
            couples = []
            for handle in (known[0], added[0]):
                family = self.db.get_family_from_handle(handle)
                names = [
                    display_name(self.db.get_person_from_handle(h))
                    for h in (family.get_father_handle(), family.get_mother_handle())
                    if h
                ]
                couples.append(" et ".join(names) or "parents inconnus")
            self.result.differences.append(
                Difference(first, display_name(person), "parents", couples[0], couples[1])
            )

    def _home_person(self) -> str | None:
        """La personne d'où l'on voit les deux arbres à la fois.

        Parmi les personnes communes, celle qui a le plus d'ancêtres ; à
        égalité (un frère et une sœur), la personne de départ du premier
        arbre, sinon la première inscrite.
        """
        parents = self._parents()

        def ancestors(start: str) -> int:
            seen: set[str] = set()
            todo = list(parents.get(start, []))
            while todo:
                handle = todo.pop()
                if handle not in seen:
                    seen.add(handle)
                    todo.extend(parents.get(handle, []))
            return len(seen)

        if not self.pairs:
            return self.db.get_default_handle()
        start = self.db.get_default_handle()

        def rank(handle: str) -> tuple[int, bool, str]:
            person = self.db.get_person_from_handle(handle)
            return -ancestors(handle), handle != start, person.gramps_id

        return min((first for first, _s in self.pairs), key=rank)

    def _parents(self) -> dict[str, list[str]]:
        found: dict[str, list[str]] = {}
        for family in self.db.iter_families():
            couple = [
                h for h in (family.get_father_handle(), family.get_mother_handle()) if h
            ]
            for ref in family.get_child_ref_list():
                found.setdefault(ref.ref, []).extend(couple)
        return found


# ---------------------------------------------------------------------------
# Vérification des choix
# ---------------------------------------------------------------------------


def check_pairs(
    first: dict[str, dict[str, Any]],
    second: dict[str, dict[str, Any]],
    pairs: Iterable[tuple[str, str]],
) -> list[tuple[str, str]]:
    """Refuse les choix impossibles avant d'écrire quoi que ce soit."""
    checked = _unique((a, b) for a, b in pairs)
    seen: set[str] = set()
    for a, b in checked:
        mine, other = first["Person"].get(a), second["Person"].get(b)
        if mine is None or other is None:
            raise UnionRefused(
                "Une des personnes choisies n'existe plus. Recommencez la recherche "
                "des personnes communes."
            )
        for key, person in ((f"1:{a}", mine), (f"2:{b}", other)):
            if key in seen:
                raise UnionRefused(
                    f"{display_name(person)} ne peut être réuni(e) qu'avec une seule "
                    "personne de l'autre arbre."
                )
            seen.add(key)
        genders = {mine.get_gender(), other.get_gender()}
        if genders == {Person.MALE, Person.FEMALE}:
            raise UnionRefused(
                f"{display_name(mine)} et {display_name(other)} ne sont pas du même "
                "sexe : ce ne peut pas être la même personne."
            )
    parents: dict[str, list[str]] = {}
    for prefix, objects in (("1:", first), ("2:", second)):
        for family in objects["Family"].values():
            couple = [
                prefix + h
                for h in (family.get_father_handle(), family.get_mother_handle())
                if h
            ]
            for ref in family.get_child_ref_list():
                parents.setdefault(prefix + ref.ref, []).extend(couple)
    loop = find_loop(parents, {f"2:{b}": f"1:{a}" for a, b in checked})
    if loop and not _already_looping(parents):
        names = []
        for handle in loop:
            objects = first if handle.startswith("1:") else second
            person = objects["Person"].get(handle[2:])
            if person is not None:
                names.append(display_name(person))
        raise UnionRefused(
            "Ces choix ne vont pas ensemble : une personne deviendrait son propre "
            f"ancêtre ({', '.join(_unique(names)[:4])}). Vérifiez ces personnes."
        )
    return checked


def _already_looping(parents: dict[str, list[str]]) -> bool:
    """La boucle était déjà dans un des deux arbres : ce n'est pas la réunion."""
    return bool(find_loop(parents, {}))


__all__ = ["Difference", "Union", "UnionRefused", "UnionResult"]
