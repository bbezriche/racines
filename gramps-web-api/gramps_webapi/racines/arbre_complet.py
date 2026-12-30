"""Arbre complet : toutes les personnes et tous leurs liens, en une requête.

``GET /api/racines/full-tree`` alimente l'écran « Afficher tout ». La liste
des personnes de Gramps Web renverrait plusieurs mégaoctets pour un gros arbre
(événements, notes, attributs…) ; ici, chaque personne n'a que ce qui
s'affiche sur sa carte, et chaque famille que les identifiants de ses membres.
Les droits sont ceux de Gramps Web : une personne privée n'apparaît, ni
elle ni ses liens, que pour un compte qui peut voir les fiches privées.
"""

from __future__ import annotations

from typing import Any, Callable

from flask import jsonify
from gramps.gen.const import GRAMPS_LOCALE as glocale
from gramps.gen.db.base import DbReadBase
from gramps.gen.errors import HandleError
from gramps.gen.lib import ChildRef, ChildRefType, Person
from gramps.gen.utils.db import get_birth_or_fallback, get_death_or_fallback
from webargs import fields
from webargs.flaskparser import use_args

from ..api.resources.util import get_sex_profile
from ..api.util import get_db_handle, get_locale_for_language
from . import racines_bp
from .common import require


def _event_date(
    db: DbReadBase, person: Person, get_event: Callable, locale: Any
) -> dict[str, Any] | None:
    """Return the text and the year of an event's date, or None without one."""
    try:
        event = get_event(db, person)
    except HandleError:
        # a broken reference must not hide the whole tree
        return None
    if event is None or event.date.is_empty():
        return None
    result: dict[str, Any] = {"date": locale.date_displayer.display(event.date)}
    year = event.date.get_year()
    if year:
        result["year"] = year
    return result


def _person(db: DbReadBase, person: Person, locale: Any) -> dict[str, Any]:
    name = person.primary_name
    result: dict[str, Any] = {
        "handle": person.handle,
        "gramps_id": person.gramps_id,
        "sex": get_sex_profile(person),
        "name_given": name.get_first_name(),
        "name_surname": name.get_surname(),
    }
    if name.get_suffix():
        result["name_suffix"] = name.get_suffix()
    birth = _event_date(db, person, get_birth_or_fallback, locale)
    death = _event_date(db, person, get_death_or_fallback, locale)
    if birth:
        result["birth"] = birth
    if death:
        result["death"] = death
    if person.media_list:
        media = person.media_list[0]
        result["media"] = {"ref": media.ref}
        if media.rect:
            result["media"]["rect"] = list(media.rect)
    return result


def _is_birth(ref: ChildRef) -> bool:
    """Whether a child is the child by birth of at least one of the parents."""
    return ChildRefType.BIRTH in (int(ref.frel), int(ref.mrel))


def full_tree(db: DbReadBase, locale: Any = glocale) -> dict[str, Any]:
    """Return all the people and all the families of a tree."""
    people = [_person(db, person, locale) for person in db.iter_people()]
    known = {person["handle"] for person in people}
    families = []
    for family in db.iter_families():
        children = []
        for ref in family.child_ref_list:
            if ref.ref not in known:
                continue
            child: dict[str, Any] = {"handle": ref.ref}
            if not _is_birth(ref):
                child["birth"] = False
            children.append(child)
        partners = [
            handle if handle in known else None
            for handle in (family.father_handle, family.mother_handle)
        ]
        # a family of one person says nothing about the links between people
        if sum(p is not None for p in partners) + len(children) < 2:
            continue
        families.append(
            {
                "handle": family.handle,
                "father": partners[0],
                "mother": partners[1],
                "children": children,
            }
        )
    return {"people": people, "families": families}


@racines_bp.route("/full-tree", methods=["GET"])
@racines_bp.doc(operationId="get_racines_full_tree")
@require([])
@use_args({"locale": fields.Str(load_default="fr")}, location="query")
def get_full_tree(args: dict):
    """Return all the people and families, for the « Afficher tout » screen."""
    locale = get_locale_for_language(args["locale"], default=True)
    return jsonify(full_tree(get_db_handle(), locale))
