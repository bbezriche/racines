"""Arbre complet : toutes les personnes et tous leurs liens, en une requête.

``GET /api/racines/full-tree`` alimente l'écran « Afficher tout ». La liste
des personnes de Gramps Web renverrait plusieurs mégaoctets pour un gros arbre
(événements, notes, attributs…) ; ici, chaque personne n'a que ce qui
s'affiche sur sa carte et au survol, et chaque famille que les identifiants de
ses membres et son mariage. Si l'arbre vient d'une réunion, chaque personne dit
aussi de quel arbre de départ elle vient.
Les droits sont ceux de Gramps Web : une personne privée n'apparaît, ni
elle ni ses liens, que pour un compte qui peut voir les fiches privées.
"""

from __future__ import annotations

from typing import Any, Callable

from flask import jsonify
from gramps.gen.const import GRAMPS_LOCALE as glocale
from gramps.gen.db.base import DbReadBase
from gramps.gen.errors import HandleError
from gramps.gen.lib import (
    AttributeType,
    ChildRef,
    ChildRefType,
    Date,
    Event,
    EventRoleType,
    EventType,
    Person,
)
from gramps.gen.utils.db import (
    get_birth_or_fallback,
    get_death_or_fallback,
    get_marriage_or_fallback,
)
from webargs import fields
from webargs.flaskparser import use_args

from ..api.resources.util import get_sex_profile
from ..api.util import (
    get_db_handle,
    get_locale_for_language,
    get_tree_from_jwt_or_fail,
)
from . import racines_bp
from .common import require
from .printing.data import short_place
from .reunion import origins


def _event(
    db: DbReadBase, event: Event | None, usual: int, locale: Any
) -> dict[str, Any] | None:
    """Return the date, the year and the place of an event, None without any.

    ``type`` is there only when the event stands in for the ``usual`` one, as
    a baptism does for an unknown birth.
    """
    if event is None:
        return None
    result: dict[str, Any] = {}
    if not event.date.is_empty():
        result["date"] = locale.date_displayer.display(event.date)
        year = event.date.get_year()
        if year:
            result["year"] = year
    place = _place(db, event)
    if place:
        result["place"] = place
    if result and int(event.type) != usual:
        result["type"] = event.type.xml_str()
    return result or None


def _place(db: DbReadBase, event: Event) -> str:
    if not event.place:
        return ""
    try:
        place = db.get_place_from_handle(event.place)
    except HandleError:
        return ""
    return short_place(db, event, place) if place else ""


def _find(get_event: Callable, db: DbReadBase, source: Any) -> Event | None:
    try:
        return get_event(db, source)
    except HandleError:
        # a broken reference must not hide the whole tree
        return None


def _age(birth: Event | None, death: Event | None) -> dict[str, Any]:
    """Return the ``age`` at death, with ``about`` when the dates are vague."""
    if birth is None or death is None:
        return {}
    dates = [event.date for event in (birth, death)]
    if not all(date.get_year_valid() for date in dates):
        return {}
    exact = all(
        date.get_modifier() == Date.MOD_NONE
        and date.get_quality() == Date.QUAL_NONE
        and date.is_full()
        for date in dates
    )
    # the same calendar for both, as someone can be born in the Republican one
    born, died = (date.to_calendar("gregorian") for date in dates)
    age = died.get_year() - born.get_year()
    if exact and (died.get_month(), died.get_day()) < (
        born.get_month(),
        born.get_day(),
    ):
        age -= 1
    # a wrong date is not worth a wrong age as well
    if not 0 <= age <= 120:
        return {}
    return {"age": age} if exact else {"age": age, "about": True}


def _occupation(db: DbReadBase, person: Person) -> str:
    """Return the occupations of a person, each once, in their order."""
    found = []
    for ref in person.event_ref_list:
        if int(ref.role) != EventRoleType.PRIMARY:
            continue
        event = _find(lambda db, ref: db.get_event_from_handle(ref.ref), db, ref)
        if event is not None and int(event.type) == EventType.OCCUPATION:
            found.append(event.description)
    for attribute in person.attribute_list:
        if int(attribute.type) == AttributeType.OCCUPATION:
            found.append(attribute.value)
    return ", ".join(dict.fromkeys(text.strip() for text in found if text.strip()))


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
    born = _find(get_birth_or_fallback, db, person)
    died = _find(get_death_or_fallback, db, person)
    birth = _event(db, born, EventType.BIRTH, locale)
    death = _event(db, died, EventType.DEATH, locale)
    if birth:
        result["birth"] = birth
    if death:
        result["death"] = {**death, **_age(born, died)}
    occupation = _occupation(db, person)
    if occupation:
        result["occupation"] = occupation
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
        result = {
            "handle": family.handle,
            "father": partners[0],
            "mother": partners[1],
            "children": children,
        }
        marriage = _event(
            db,
            _find(get_marriage_or_fallback, db, family),
            EventType.MARRIAGE,
            locale,
        )
        if marriage:
            result["marriage"] = marriage
        families.append(result)
    return {"people": people, "families": families}


def add_origins(data: dict[str, Any], tree: str, db: DbReadBase) -> None:
    """Tell which tree each person comes from, if several were joined."""
    known = origins.resolve(tree, db)
    if known is None:
        return
    data["trees"] = [{"name": source["name"]} for source in known["trees"]]
    for person in data["people"]:
        places = known["people"].get(person["handle"])
        if places:
            person["trees"] = sorted(places)


@racines_bp.route("/full-tree", methods=["GET"])
@racines_bp.doc(operationId="get_racines_full_tree")
@require([])
@use_args({"locale": fields.Str(load_default="fr")}, location="query")
def get_full_tree(args: dict):
    """Return all the people and families, for the « Afficher tout » screen."""
    locale = get_locale_for_language(args["locale"], default=True)
    db = get_db_handle()
    data = full_tree(db, locale)
    add_origins(data, get_tree_from_jwt_or_fail(), db)
    return jsonify(data)
