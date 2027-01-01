"""De quel arbre vient chaque personne d'un arbre réuni (voir l'ADR 0019).

L'écran « Tout l'arbre » s'en sert pour ne mettre en valeur que les personnes
d'un des arbres de départ. Tout est noté au moment de la réunion, dans
``origines.json``, à côté du bilan : les fiches, elles, ne portent aucune marque.

Le fichier contient, pour chaque arbre de départ, les identifiants de ses
personnes dans l'arbre réuni. Une personne commune figure dans plusieurs
listes. Réunir un arbre déjà réuni ne cache pas ses origines : les trois
arbres de départ restent distincts.

Ce que le fichier ne dit pas se déduit à la lecture :

- une personne ajoutée après la réunion suit ses proches ;
- deux fiches fusionnées ensuite (doublons) réunissent leurs origines ;
- un arbre réuni par une version de Racines qui ne notait rien est comparé à
  ses deux arbres de départ, une seule fois.
"""

from __future__ import annotations

import logging
import os
import threading
from datetime import datetime
from typing import Any, Iterable

from ..common import get_tree_data_dir, read_json, write_json_atomic
from ..duplicates.phonetic import normalize
from ..trees import store

_LOG = logging.getLogger(__name__)

ORIGINS_FILE = "origines.json"
# part des personnes d'un arbre qu'on doit retrouver pour le reconnaître
ENOUGH = 0.5

_lock = threading.Lock()

Source = dict[str, Any]  # {"id": arbre, "name": nom, "people": [identifiants]}


def origins_path(tree: str) -> str:
    """Le fichier des origines d'un arbre, présent ou non."""
    return os.path.join(get_tree_data_dir(tree), ORIGINS_FILE)


def clean(data: Any) -> dict[str, Any] | None:
    """Un contenu utilisable, ou None (fichier absent, abîmé ou étranger)."""
    if not isinstance(data, dict) or not isinstance(data.get("trees"), list):
        return None
    trees = [
        {
            "id": source.get("id"),
            "name": source["name"],
            "people": [h for h in source["people"] if isinstance(h, str)],
        }
        for source in data["trees"]
        if isinstance(source, dict)
        and isinstance(source.get("name"), str)
        and isinstance(source.get("people"), list)
    ]
    if len(trees) < 2:
        return None
    merged = data.get("merged")
    merged = merged if isinstance(merged, dict) else {}
    return {
        "trees": trees,
        "merged": {k: v for k, v in merged.items() if isinstance(v, str)},
    }


def load(tree: str) -> dict[str, Any] | None:
    """Les origines notées pour un arbre, None s'il n'y en a pas."""
    return clean(read_json(origins_path(tree), None))


def save(tree: str, sources: list[Source]) -> None:
    """Note les arbres de départ d'un arbre réuni."""
    write_json_atomic(origins_path(tree), {"trees": sources, "merged": {}})


# ---------------------------------------------------------------------------
# Au moment de la réunion
# ---------------------------------------------------------------------------


def sources_of(tree: str, db: Any) -> list[Source]:
    """Les arbres dont vient ``tree`` : lui-même, sauf s'il vient d'une réunion."""
    known = resolve(tree, db)
    if known is None:
        people = list(db.get_person_handles())
        return [{"id": tree, "name": store.tree_name(tree), "people": people}]
    return [
        {
            **source,
            "people": [h for h, places in known["people"].items() if i in places],
        }
        for i, source in enumerate(known["trees"])
    ]


def combine(
    first: list[Source],
    second: list[Source],
    handles: dict[str, str],
    present: Iterable[str],
) -> list[Source]:
    """Les origines de la réunion.

    ``handles`` traduit les identifiants du second arbre, ``present`` sont les
    personnes de l'arbre réuni (une fiche « ? ? » remplacée n'y est plus).
    """
    present = set(present)
    found: list[Source] = []
    moved = [
        {**source, "people": [handles.get(h, h) for h in source["people"]]}
        for source in second
    ]
    for source in first + moved:
        # le même arbre de départ des deux côtés : une seule ligne
        same = next((s for s in found if s["id"] and s["id"] == source["id"]), None)
        if same is None:
            same = {"id": source["id"], "name": source["name"], "people": []}
            found.append(same)
        same["people"] = list(
            dict.fromkeys(same["people"] + [h for h in source["people"] if h in present])
        )
    return found


# ---------------------------------------------------------------------------
# Ensuite
# ---------------------------------------------------------------------------


def note_merge(tree: str, removed: str, kept: str) -> None:
    """Deux fiches de l'arbre n'en font plus qu'une.

    Les listes ne changent pas : si la fusion est annulée, la fiche disparue
    revient et retrouve ses origines.
    """
    with _lock:
        known = load(tree)
        if known is None or removed == kept:
            return
        known["merged"].pop(kept, None)  # revenue entre-temps
        known["merged"][removed] = kept
        write_json_atomic(origins_path(tree), known)


def _follow(merged: dict[str, str], handle: str, present: set[str]) -> str | None:
    """La fiche qui a pris la place d'une fiche disparue."""
    seen = set()
    while handle not in present:
        if handle in seen or handle not in merged:
            return None
        seen.add(handle)
        handle = merged[handle]
    return handle


def _spread(
    known: dict[str, set[int]], people: Iterable[str], families: Iterable[Any]
) -> None:
    """Une personne ajoutée après la réunion vient d'où viennent ses proches."""
    missing = {h for h in people if h not in known}
    if not missing:
        return
    relatives: dict[str, set[str]] = {h: set() for h in missing}
    for family in families:
        members = {family.get_father_handle(), family.get_mother_handle()}
        members |= {ref.ref for ref in family.get_child_ref_list()}
        for handle in members & missing:
            relatives[handle] |= members - {handle, None}
    while missing:
        # de proche en proche, sans dépendre de l'ordre des fiches
        found = {}
        for handle in missing:
            places = [known[r] for r in relatives[handle] if r in known]
            if places:
                found[handle] = set.intersection(*places) or set.union(*places)
        if not found:
            return  # sans lien avec personne : d'aucun arbre en particulier
        known.update(found)
        missing -= found.keys()


def resolve(tree: str, db: Any) -> dict[str, Any] | None:
    """Les arbres de départ et, pour chaque personne, leurs numéros.

    ``{"trees": [{"id", "name"}], "people": {identifiant: {0, 1}}}``, ou None
    si l'arbre ne vient pas d'une réunion. Une personne que rien ne relie aux
    autres, ajoutée après coup, n'est pas dans ``people``.
    """
    data = load(tree) or rebuild(tree)
    if data is None:
        return None
    present = set(db.get_person_handles())
    people: dict[str, set[int]] = {}
    for i, source in enumerate(data["trees"]):
        for handle in source["people"]:
            kept = _follow(data["merged"], handle, present)
            if kept:
                people.setdefault(kept, set()).add(i)
    _spread(people, present, db.iter_families())
    return {
        "trees": [
            {
                "id": source["id"],
                # un arbre renommé depuis garde son nom d'aujourd'hui
                "name": store.tree_name(source["id"])
                if store.exists(source["id"])
                else source["name"],
            }
            for source in data["trees"]
        ],
        "people": people,
    }


# ---------------------------------------------------------------------------
# Arbres réunis avant que Racines ne note les origines
# ---------------------------------------------------------------------------


def _cards(tree: str) -> dict[str, tuple[int, str]]:
    """Date de modification et nom de chaque personne, sans ouvrir l'arbre."""
    rows = store._query(  # pylint: disable=protected-access
        tree, "SELECT handle, change, given_name, surname FROM person"
    )
    return {
        handle: (change or 0, normalize(f"{given or ''} {surname or ''}"))
        for handle, change, given, surname in rows
    }


def _timestamp(value: Any) -> int | None:
    try:
        return int(datetime.fromisoformat(value).timestamp())
    except (TypeError, ValueError):
        return None


def rebuild(tree: str) -> dict[str, Any] | None:
    """Retrouve les origines d'un arbre réuni par une version plus ancienne.

    L'arbre réuni garde les identifiants du premier arbre, et ceux du second
    pour les personnes qui n'étaient que là. Les personnes communes sont les
    fiches du premier arbre que la réunion a réécrites : leur date de
    modification est celle de la réunion. Une personne commune modifiée
    depuis se retrouve par son nom. Sans les deux arbres de départ, rien ne
    permet de savoir : None.
    """
    from .routes import REPORT_FILE  # import tardif : évite un cycle

    if not store.exists(tree):
        return None
    info = store.read_info(tree)
    names = info.get("merged_from")
    if not isinstance(names, list) or len(names) != 2:
        return None
    report = read_json(os.path.join(get_tree_data_dir(tree), REPORT_FILE), {})
    report = report if isinstance(report, dict) else {}
    started, ended = _timestamp(info.get("created_at")), _timestamp(report.get("created_at"))
    if started is None or ended is None:
        return None
    union = _cards(tree)
    others = {other: _cards(other) for other in store.list_ids() if other != tree}

    def size(side: str) -> Any:
        described = report.get(side)
        return described.get("people") if isinstance(described, dict) else None

    def find(name: str, side: str, taken: str | None) -> str | None:
        """L'arbre qui porte ce nom ; renommé depuis, celui qui lui ressemble."""
        rest = {other: cards for other, cards in others.items() if other != taken}
        named = [other for other in rest if store.tree_name(other) == name]
        alike = [other for other, cards in rest.items() if len(cards) == size(side)]
        for other in named + alike:
            cards = rest[other]
            shared = len(cards.keys() & union.keys())
            # presque tout le second arbre peut être déjà dans le premier
            needed = ENOUGH * len(cards) if side == "first" else 1
            everybody = side == "second" and report.get("people_merged") == len(cards)
            if cards and (shared >= needed or (everybody and other in named)):
                return other
        return None

    first = find(names[0], "first", None)
    second = find(names[1], "second", first) if first else None
    if first is None or second is None:
        return None
    mine, other = others[first], others[second]
    # les fiches du second arbre qui n'ont pas gardé leur identifiant
    gone = {h for h in other if h not in union or h in mine}
    gone_names = {other[h][1] for h in gone} - {""}
    common = {
        h
        for h in mine.keys() & union.keys()
        if union[h][0] != mine[h][0]
        and (
            started <= union[h][0] <= ended
            or (union[h][0] > ended and union[h][1] in gone_names)
        )
    }
    sources = [
        {"id": first, "name": names[0], "people": [h for h in mine if h in union]},
        {
            "id": second,
            "name": names[1],
            "people": [h for h in other if h in union and h not in gone] + sorted(common),
        },
    ]
    _LOG.info("Origines retrouvées pour l'arbre réuni %s", tree)
    with _lock:
        save(tree, sources)
    return {"trees": sources, "merged": {}}


__all__ = ["combine", "load", "note_merge", "rebuild", "resolve", "save", "sources_of"]
