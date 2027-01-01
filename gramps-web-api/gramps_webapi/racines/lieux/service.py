"""Poser les lieux de l'arbre sur la carte, et se souvenir de ce qui a été fait.

Seuls la latitude et la longitude d'un lieu changent, et seulement s'il n'en
avait pas : le nom écrit par l'utilisatrice reste tel quel, une position
qu'elle a choisie n'est jamais remplacée.

``lieux.json``, à côté des autres données Racines de l'arbre, retient pour
chaque lieu placé automatiquement son nom et la position donnée. Il sert à
montrer ce que Racines a fait, à l'annuler, et à recommencer quand le nom a
été corrigé. Sans ce fichier, tout marche encore : les positions en place sont
alors prises pour celles de l'utilisatrice.
"""

from __future__ import annotations

import hashlib
import json
import os
import threading
from collections import Counter
from contextlib import contextmanager, nullcontext
from typing import Any, Iterable, Iterator

from gramps.gen.db import DbTxn
from gramps.gen.lib import Place

from ...api.resources.util import get_place_coordinates
from ...api.util import close_db, get_db_outside_request
from ...api.write_lock import writing
from ..common import get_tree_data_dir, known_name, read_json, write_json_atomic
from .annuaire import DATA_FILE, Directory, Spot, directory, distance_km, key
from .moteur import AREA, ASK, PLACED, UNKNOWN, Found, Locator, PlaceIn

STATE_FILE = "lieux.json"
CHOSEN = "chosen"
TXN_LOCATE = "Placer les lieux sur la carte"
TXN_ONE = "Changer la position d'un lieu"
MAX_PEOPLE = 3

_lock = threading.RLock()


class State:
    """Ce que Racines a fait des lieux d'un arbre."""

    def __init__(self, tree: str):
        self._path = os.path.join(get_tree_data_dir(tree), STATE_FILE)
        data = read_json(self._path, {})
        data = data if isinstance(data, dict) else {}
        placed, left = data.get("placed"), data.get("left")
        # {identifiant: {"name", "lat", "long", "label", "how"}}
        self.placed: dict[str, dict] = (
            {h: r for h, r in placed.items() if isinstance(r, dict)}
            if isinstance(placed, dict)
            else {}
        )
        # {identifiant: nom} des lieux à laisser sans position
        self.left: dict[str, str] = left if isinstance(left, dict) else {}
        # dernier passage : rien à refaire tant que l'arbre n'a pas changé
        seen = data.get("seen")
        self.seen: dict[str, Any] = seen if isinstance(seen, dict) else {}

    def save(self) -> None:
        """Écrit le fichier d'un coup."""
        write_json_atomic(
            self._path, {"placed": self.placed, "left": self.left, "seen": self.seen}
        )


def _name(place: Place) -> str:
    return place.get_name().get_value() or place.get_title() or ""


def _coordinates(spot_or_point: Any) -> tuple[str, str]:
    lat, lon = spot_or_point
    return f"{lat:.4f}", f"{lon:.4f}"


class Tree:
    """Les lieux d'un arbre et les familles qui les relient."""

    def __init__(self, db: Any, state: State):
        self.db = db
        self.state = state
        self.places: dict[str, Place] = {p.handle: p for p in db.iter_places()}
        self.people: dict[str, list[str]] = {}
        self.events: Counter = Counter()

    def ours(self, place: Place) -> bool:
        """Vrai si la position du lieu est celle que Racines a donnée."""
        record = self.state.placed.get(place.handle)
        return bool(
            record
            and (place.get_latitude(), place.get_longitude())
            == (record.get("lat"), record.get("long"))
        )

    def renamed(self, place: Place) -> bool:
        """Vrai si le nom a été corrigé depuis que Racines a placé le lieu."""
        record = self.state.placed.get(place.handle)
        return bool(
            self.ours(place)
            and record
            and record.get("how") != CHOSEN
            and record.get("name") != _name(place)
        )

    def kept_off(self, place: Place) -> bool:
        """Vrai si l'utilisatrice ne veut pas de position pour ce lieu."""
        if self.state.left.get(place.handle) == _name(place):
            return True
        record = self.state.placed.get(place.handle)
        # position retirée à la main dans la fiche du lieu
        return bool(
            record
            and not place.get_latitude()
            and not place.get_longitude()
            and record.get("name") == _name(place)
        )

    def mark(self) -> str:
        """Empreinte de ce dont dépend la recherche : lieux, événements, liens."""
        text = json.dumps(
            [
                DATA_FILE.stat().st_size,
                sorted(
                    (h, _name(p), p.get_latitude(), p.get_longitude(), p.get_code())
                    for h, p in self.places.items()
                ),
                sorted(self.state.left.items()),
                self.db.get_number_of_events(),
                self.db.get_number_of_families(),
            ]
        )
        return hashlib.sha256(text.encode()).hexdigest()

    def _inputs(self) -> Iterable[PlaceIn]:
        for handle, place in self.places.items():
            lat, lon = get_place_coordinates(place)
            point = None if lat is None or lon is None else (lat, lon)
            if point and self.renamed(place):
                point = None
            around, parents, seen = [], [], {handle}
            refs = place.get_placeref_list()
            while refs and refs[0].ref in self.places and refs[0].ref not in seen:
                seen.add(refs[0].ref)
                parent = self.places[refs[0].ref]
                parents.append(parent.handle)
                around.append(_name(parent))
                refs = parent.get_placeref_list()
            yield PlaceIn(
                handle, _name(place), around, parents,
                place.get_type().xml_str(), place.get_code() or "", point,
            )  # fmt: skip

    def _groups(self) -> list[Counter]:
        """Les lieux de chaque personne et de chaque famille."""
        place_of = {e.handle: e.get_place_handle() for e in self.db.iter_events()}
        self.events = Counter(p for p in place_of.values() if p)
        per_person: dict[str, Counter] = {}
        names: dict[str, set[str]] = {}

        def note(place: str, name: str) -> None:
            if name:
                names.setdefault(place, set()).add(name)

        for person in self.db.iter_people():
            own = Counter(
                p for r in person.get_event_ref_list() if (p := place_of.get(r.ref))
            )
            if own:
                per_person[person.handle] = own
                primary = person.get_primary_name()
                name = " ".join(
                    filter(
                        None,
                        (known_name(primary.get_first_name()),
                         known_name(primary.get_surname())),
                    )
                )  # fmt: skip
                for place in own:
                    note(place, name)
        groups, used = [], set()
        for family in self.db.iter_families():
            group = Counter(
                p for r in family.get_event_ref_list() if (p := place_of.get(r.ref))
            )
            surnames = []
            for handle in (family.get_father_handle(), family.get_mother_handle()):
                if handle and (person := self.db.get_person_from_handle(handle)):
                    surnames.append(known_name(person.get_primary_name().get_surname()))
            couple = " et ".join(filter(None, surnames))
            for place in group:
                note(place, couple and f"couple {couple}")
            members = [family.get_father_handle(), family.get_mother_handle()]
            members += [ref.ref for ref in family.get_child_ref_list()]
            for handle in members:
                if handle in per_person:
                    used.add(handle)
                    group.update(per_person[handle])
            if group:
                groups.append(group)
        groups += [g for h, g in per_person.items() if h not in used]
        self.people = {p: sorted(n) for p, n in names.items()}
        return groups

    def locate(self) -> dict[str, Found]:
        """Cherche les lieux qui n'ont pas de position."""
        return Locator(directory(), self._inputs(), self._groups()).run()


@contextmanager
def opened(tree: str, user_id: str, readonly: bool) -> Iterator[Any]:
    """L'arbre ouvert, une seule demande sur les lieux à la fois.

    Une base ouverte en écriture écrit aussi en se fermant : deux à la fois se
    bloqueraient l'une l'autre (« database is locked »).
    """
    with nullcontext() if readonly else writing(tree), _lock:
        db = get_db_outside_request(
            tree=tree, view_private=True, readonly=readonly, user_id=user_id
        )
        try:
            yield db
        finally:
            close_db(db)


def _plan(work: Tree) -> tuple[list[tuple[Place, dict | None]], int]:
    """Les positions à donner ou à retirer, et le nombre de lieux à vérifier."""
    changes: list[tuple[Place, dict | None]] = []
    to_check = 0
    names = directory()
    for handle, result in work.locate().items():
        place = work.places[handle]
        if work.kept_off(place):
            continue
        if result.status in (ASK, UNKNOWN) and work.events[handle]:
            to_check += 1
        if result.status == PLACED and result.spot:
            lat, lon = _coordinates(result.spot.point)
            record = {
                "name": _name(place), "lat": lat, "long": lon,
                "label": names.label(result.spot), "how": result.how,
            }  # fmt: skip
            changes.append((place, record))
        elif work.renamed(place):
            # le nouveau nom n'est pas sûr : l'ancienne position est fausse
            changes.append((place, None))
    return changes, to_check


def locate_tree(tree: str, user_id: str) -> dict[str, int]:
    """Place tout ce qui est sûr dans un arbre.

    L'arbre n'est ouvert en écriture que s'il y a quelque chose à écrire.
    """
    with writing(tree), _lock:
        state = State(tree)
        with opened(tree, user_id, readonly=True) as db:
            work = Tree(db, state)
            mark = work.mark()
            if state.seen.get("mark") == mark:
                return {"placed": 0, "to_check": int(state.seen.get("to_check") or 0)}
            changes, to_check = _plan(work)
        if changes:
            with opened(tree, user_id, readonly=False) as db:
                changes = _unchanged(db, changes)
                _write(db, changes, TXN_LOCATE)
                mark = Tree(db, state).mark()
            for place, record in changes:
                if record:
                    state.placed[place.handle] = record
                else:
                    state.placed.pop(place.handle, None)
        state.seen = {"mark": mark, "to_check": to_check}
        state.save()
        return {"placed": sum(1 for _, r in changes if r), "to_check": to_check}


def _unchanged(
    db: Any, changes: list[tuple[Place, dict | None]]
) -> list[tuple[Place, dict | None]]:
    """Les lieux relus, sans ceux modifiés ou supprimés pendant la recherche."""

    def what(place: Place) -> tuple[str, str, str]:
        return _name(place), place.get_latitude(), place.get_longitude()

    return [
        (db.get_place_from_handle(seen.handle), record)
        for seen, record in changes
        if db.has_place_handle(seen.handle)
        and what(db.get_place_from_handle(seen.handle)) == what(seen)
    ]


def _write(db: Any, changes: list[tuple[Place, dict | None]], message: str) -> None:
    with DbTxn(message, db) as trans:
        for place, record in changes:
            place.set_latitude(record["lat"] if record else "")
            place.set_longitude(record["long"] if record else "")
            # la date de modification ne bouge pas : la fiche n'a pas changé
            # de sens, et la liste « modifié récemment » reste utile
            db.commit_place(place, trans, place.get_change_time())


def option(spot: Spot, names: Directory) -> dict[str, Any]:
    """Un endroit proposé, tel que l'écran le montre."""
    return {
        "label": names.label(spot),
        "lat": round(spot.lat, 4),
        "long": round(spot.lon, 4),
    }


def overview(db: Any, tree: str) -> dict[str, Any]:
    """Ce qui est placé, ce qui reste à vérifier : pour l'écran des lieux."""
    with _lock:
        state = State(tree)
        work = Tree(db, state)
        found = work.locate()
    names = directory()
    check, placed, left, areas, own = [], [], [], [], 0
    for handle, place in work.places.items():
        item = {
            "handle": handle,
            "gramps_id": place.gramps_id,
            "name": _name(place).strip(" ,") or place.get_title(),
            "events": work.events[handle],
            "people": work.people.get(handle, [])[:MAX_PEOPLE],
            "people_total": len(work.people.get(handle, [])),
        }
        result = found.get(handle)
        if result is None:
            if work.ours(place):
                record = state.placed[handle]
                point = {
                    "lat": float(record["lat"]), "long": float(record["long"]),
                }  # fmt: skip
                label, how = record["label"], record["how"]
                placed.append({**item, **point, "label": label, "how": how})
            else:
                own += 1
        elif work.kept_off(place):
            left.append(item)
        elif result.status == AREA:
            areas.append(item)
        elif not work.events[handle]:
            continue  # un lieu qui ne sert à rien n'apparaîtrait pas non plus
        elif result.status == PLACED and result.spot:
            check.append({**item, "options": [option(result.spot, names)]})
        else:
            check.append(
                {**item, "options": [option(s, names) for s in result.options]}
            )
    check.sort(key=lambda i: (not i["options"], -i["events"], i["name"].casefold()))
    for items in (placed, left, areas):
        items.sort(key=lambda i: (i["name"].casefold(), i["gramps_id"]))
    return {
        "check": check, "placed": placed, "left": left, "areas": areas, "own": own,
    }  # fmt: skip


def choose(
    db: Any, tree: str, place: Place, point: tuple[float, float], label: str
) -> dict[str, Any]:
    """Pose un lieu à l'endroit choisi par l'utilisatrice."""
    lat, lon = _coordinates(point)
    record = {
        "name": _name(place), "lat": lat, "long": lon, "label": label, "how": CHOSEN,
    }  # fmt: skip
    with _lock:
        state = State(tree)
        _write(db, [(place, record)], TXN_ONE)
        state.placed[place.handle] = record
        state.left.pop(place.handle, None)
        state.seen = {}
        state.save()
    return record


def leave(db: Any, tree: str, place: Place) -> None:
    """Retire un lieu de la carte ; Racines ne le replacera pas."""
    with _lock:
        state = State(tree)
        if place.get_latitude() or place.get_longitude():
            _write(db, [(place, None)], TXN_ONE)
        state.placed.pop(place.handle, None)
        state.left[place.handle] = _name(place)
        state.seen = {}
        state.save()


def propose_again(tree: str, handle: str) -> None:
    """Remet un lieu laissé de côté parmi ceux à vérifier."""
    with _lock:
        state = State(tree)
        state.left.pop(handle, None)
        state.placed.pop(handle, None)
        state.seen = {}
        state.save()


def search(db: Any, text: str) -> list[dict[str, Any]]:
    """Cherche dans l'annuaire ; à nom égal, les plus proches de l'arbre d'abord."""
    names = directory()
    points = []
    for place in db.iter_places():
        lat, lon = get_place_coordinates(place)
        if lat is not None and lon is not None:
            points.append((lat, lon))
    spots = names.search(text, limit=40)
    if points:
        middle = (
            sorted(p[0] for p in points)[len(points) // 2],
            sorted(p[1] for p in points)[len(points) // 2],
        )
        wanted = key(text.split(",")[0].split("(")[0])
        spots.sort(
            key=lambda s: (
                all(key(n) != wanted for n in s.names()),
                s.kind == "V" and distance_km(s.point, middle) > 100,
                distance_km(s.point, middle) > 100 and s.population < 100_000,
                distance_km(s.point, middle),
            )
        )
    return [option(s, names) for s in spots[:12]]
