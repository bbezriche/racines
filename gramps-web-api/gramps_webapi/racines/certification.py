"""Certification : « nous sommes sûrs à 100 % de ce que dit cette fiche ».

La certification est un attribut « Certifié » de la personne, et rien d'autre :
elle suit donc la fiche partout (sauvegarde, restauration, export GEDCOM,
réunion d'arbres, fusion de doublons, historique). Sa valeur est la date du
jour, puis une empreinte courte de ce qui a été certifié, une rubrique
après l'autre (``SECTIONS``) :

    2027-01-01 [v1 3fa2b1 90c1de e3b0c4 45707a 016b09 e3b0c4]

Comparer l'empreinte à la fiche d'aujourd'hui dit ce qui a changé depuis, sans
rien garder d'autre. Elle ne contient que ce qui se lit de la même façon après
un aller-retour par un fichier GEDCOM. Voir ``docs/adr/0020-certification.md``.

- ``GET /api/racines/certifications`` : toutes les personnes certifiées ;
- ``PUT`` et ``DELETE /api/racines/people/<handle>/certification`` ;
- ``GET /api/racines/certifications/review`` : les fiches à revérifier, et
  celles que l'utilisatrice avait marquées « OK » dans son ancien logiciel ;
- ``POST /api/racines/certifications`` : certifier plusieurs fiches d'un coup.
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass
from datetime import date as calendar_date
from typing import Any, Iterator

from flask import jsonify, request
from flask_jwt_extended import get_jwt_identity
from gramps.gen.db import DbTxn
from gramps.gen.db.base import DbReadBase
from gramps.gen.errors import HandleError
from gramps.gen.lib import (
    Attribute,
    AttributeType,
    Date,
    Event,
    EventRoleType,
    EventType,
    Person,
)
from gramps.gen.utils.db import get_birth_or_fallback, get_death_or_fallback

from ..api.resources.util import transaction_to_json
from ..api.tasks import run_task, update_search_indices_from_transaction
from ..api.util import abort_with_message, get_db_handle, get_tree_from_jwt_or_fail
from ..auth.const import PERM_EDIT_OBJ, PERM_VIEW_PRIVATE
from . import racines_bp
from .common import require
from .duplicates.engine import bare_surname, is_marked_ok
from .duplicates.phonetic import normalize
from .printing.data import short_place
from .reunion.union import display_name

ATTRIBUTE = "Certifié"
VERSION = "v1"
# les rubriques, dans l'ordre où l'interface les cite
SECTIONS = ("nom", "naissance", "deces", "parents", "unions", "evenements")

_VALUE = re.compile(r"^(\d{4}-\d\d-\d\d)(?: \[(\w+)((?: [0-9a-f]+)*)\])?$")


@dataclass(frozen=True)
class Certification:
    """Ce que dit l'attribut : la date, et l'empreinte de chaque rubrique."""

    date: str = ""
    prints: tuple[str, ...] = ()

    def __str__(self) -> str:
        return f"{self.date} [{' '.join((VERSION, *self.prints))}]"


def parse(value: str) -> Certification:
    """Lit un attribut. Ce que Racines n'a pas écrit vaut certification, sans
    date ni suivi : « Certifié : oui », ajouté à la main ou par un autre
    logiciel."""
    found = _VALUE.match(value.strip())
    if not found:
        return Certification()
    day, version, prints = found.groups()
    prints = tuple((prints or "").split())
    if version != VERSION or len(prints) != len(SECTIONS):
        return Certification(day)
    return Certification(day, prints)


def _is_certification(attribute: Attribute) -> bool:
    kind = attribute.get_type()
    return int(kind) == AttributeType.CUSTOM and str(kind) == ATTRIBUTE


def certification_of(person: Person) -> Certification | None:
    """La certification d'une personne, None si elle n'en a pas.

    Deux fiches certifiées puis réunies donnent deux attributs : le plus récent
    compte, et son empreinte dit si la réunion a changé quelque chose.
    """
    found = [
        parse(attribute.get_value())
        for attribute in person.get_attribute_list()
        if _is_certification(attribute)
    ]
    return max(found, key=lambda c: c.date, default=None)


# ---------------------------------------------------------------------------
# L'empreinte
# ---------------------------------------------------------------------------


def _day(ymd: tuple[int, int, int]) -> str:
    return "{}-{}-{}".format(*ymd)


def _date(date: Date) -> str:
    """Une date comparable, dans un seul calendrier."""
    if date.is_empty():
        return ""
    if date.get_modifier() == Date.MOD_TEXTONLY:
        return normalize(date.get_text())
    date = date.to_calendar("gregorian")
    parts = [str(date.get_modifier()), str(date.get_quality()), _day(date.get_ymd())]
    if date.is_compound():
        parts.append(_day(date.get_stop_ymd()))
    return "/".join(parts)


def _name(person: Person) -> str:
    name = person.get_primary_name()
    return "|".join(
        (
            normalize(name.get_first_name()),
            bare_surname(" ".join(s.get_surname() for s in name.get_surname_list())),
            normalize(name.get_suffix()),
        )
    )


def _name_of(db: DbReadBase, handle: str | None) -> str:
    if not handle:
        return ""
    try:
        return _name(db.get_person_from_handle(handle))
    except HandleError:
        return ""


def _events(db: DbReadBase, refs: list, roles: set[int]) -> Iterator[tuple[int, str]]:
    """Le type et le contenu de chaque événement où la personne est le sujet.

    Le lieu est réduit à son nom court : compléter « Blois » en « Blois,
    Loir-et-Cher » ne remet pas en cause les fiches de toute la commune.
    """
    for ref in refs:
        if int(ref.get_role()) not in roles:
            continue
        try:
            event = db.get_event_from_handle(ref.ref)
            handle = event.get_place_handle()
            place = db.get_place_from_handle(handle) if handle else None
        except HandleError:
            continue
        # « 1 DIV Y » veut dire « divorce, sans date » : ce n'est pas un texte
        text = event.get_description().strip()
        text = "" if text == "Y" else text
        where = normalize(short_place(db, event, place)) if place else ""
        facts = (_date(event.get_date_object()), where, normalize(text))
        if int(event.type) == EventType.ADOPT and not any(facts):
            # écrit par l'export GEDCOM pour un lien d'adoption
            continue
        yield int(event.type), "|".join((event.type.xml_str(), *facts))


def _families(db: DbReadBase, handles: list[str]) -> Iterator[Any]:
    for handle in handles:
        try:
            yield db.get_family_from_handle(handle)
        except HandleError:
            continue


def contents(db: DbReadBase, person: Person) -> dict[str, list[str]]:
    """Ce que la fiche affirme, rubrique par rubrique."""
    found: dict[str, list[str]] = {section: [] for section in SECTIONS}
    found["nom"] = [f"{_name(person)}|{person.get_gender()}"]
    for kind, text in _events(
        db, person.get_event_ref_list(), {int(EventRoleType.PRIMARY)}
    ):
        section = {EventType.BIRTH: "naissance", EventType.DEATH: "deces"}.get(
            kind, "evenements"
        )
        found[section].append(text)
    # une profession est un attribut ou un événement, selon le logiciel
    for attribute in person.get_attribute_list():
        if int(attribute.get_type()) == AttributeType.OCCUPATION:
            found["evenements"].append(
                f"Occupation|||{normalize(attribute.get_value())}"
            )
    for family in _families(db, person.get_parent_family_handle_list()):
        found["parents"] += [
            f"{side}|{name}"
            for side, name in (
                ("pere", _name_of(db, family.get_father_handle())),
                ("mere", _name_of(db, family.get_mother_handle())),
            )
            if name.strip("|")
        ]
    for family in _families(db, person.get_family_handle_list()):
        partners = {family.get_father_handle(), family.get_mother_handle()}
        partners.discard(person.handle)
        names = [_name_of(db, handle) for handle in partners if handle]
        events = [
            text
            for _kind, text in _events(
                db,
                family.get_event_ref_list(),
                {int(EventRoleType.FAMILY), int(EventRoleType.PRIMARY)},
            )
        ]
        found["unions"] += ["|".join(sorted(names)), *events]
    return {
        section: sorted({text for text in texts if text.strip("|")})
        for section, texts in found.items()
    }


def _print(texts: list[str]) -> str:
    data = "\n".join(texts).encode()
    return hashlib.sha256(data).hexdigest()[:6]


def certify(db: DbReadBase, person: Person, day: str) -> Certification:
    """La certification de la fiche telle qu'elle est."""
    found = contents(db, person)
    return Certification(day, tuple(_print(found[section]) for section in SECTIONS))


def changes(
    db: DbReadBase, person: Person, certification: Certification
) -> list[str]:
    """Les rubriques qui ne sont plus celles que l'on a certifiées."""
    if not certification.prints:
        return []
    now = contents(db, person)
    return [
        section
        for section, value in zip(SECTIONS, certification.prints)
        if _print(now[section]) != value
    ]


def is_certified(db: DbReadBase, person: Person) -> bool:
    """Vrai si la personne porte le badge et que rien n'a changé depuis."""
    certification = certification_of(person)
    return certification is not None and not changes(db, person, certification)


def set_certification(person: Person, certification: Certification | None) -> None:
    """Pose, remplace ou retire l'attribut."""
    attributes = [a for a in person.get_attribute_list() if not _is_certification(a)]
    if certification is not None:
        attribute = Attribute()
        attribute.set_type((AttributeType.CUSTOM, ATTRIBUTE))
        attribute.set_value(str(certification))
        attributes.append(attribute)
    person.set_attribute_list(attributes)


# ---------------------------------------------------------------------------
# Les routes
# ---------------------------------------------------------------------------


def _as_json(
    db: DbReadBase, person: Person, certification: Certification
) -> dict[str, Any]:
    return {
        "date": certification.date or None,
        "changed": changes(db, person, certification),
    }


@racines_bp.route("/certifications", methods=["GET"])
@racines_bp.doc(operationId="get_racines_certifications")
@require([PERM_VIEW_PRIVATE])
def get_certifications():
    """Return the certified people, and what changed since for each.

    Reserved for those who see everything: a hidden event would otherwise look
    like a change.
    """
    db = get_db_handle()
    people = {}
    for person in db.iter_people():
        certification = certification_of(person)
        if certification is not None:
            people[person.handle] = _as_json(db, person, certification)
    return jsonify({"people": people})


def _save(db: Any, people: list[Person], certified: bool) -> list[Certification | None]:
    """Certifie ou non plusieurs personnes, en une seule modification."""
    day = calendar_date.today().isoformat()
    saved = [certify(db, person, day) if certified else None for person in people]
    with DbTxn("Racines : certification", db) as trans:
        for person, certification in zip(people, saved):
            set_certification(person, certification)
            db.commit_person(person, trans)
        trans_dict = transaction_to_json(trans)
    run_task(
        update_search_indices_from_transaction,
        trans_dict=trans_dict,
        tree=get_tree_from_jwt_or_fail(),
        user_id=get_jwt_identity(),
    )
    return saved


def _save_one(handle: str, certified: bool) -> dict[str, Any] | None:
    db = get_db_handle(readonly=False)
    try:
        person = db.get_person_from_handle(handle)
    except HandleError:
        abort_with_message(404, "Cette personne n'est plus dans l'arbre.")
    (certification,) = _save(db, [person], certified)
    return _as_json(db, person, certification) if certification else None


@racines_bp.route("/people/<string:handle>/certification", methods=["PUT"])
@racines_bp.doc(operationId="put_racines_certification")
@require([PERM_VIEW_PRIVATE, PERM_EDIT_OBJ])
def put_certification(handle: str):
    """Certify a person as they are today, for the first time or again."""
    return jsonify({"certification": _save_one(handle, True)})


@racines_bp.route("/people/<string:handle>/certification", methods=["DELETE"])
@racines_bp.doc(operationId="delete_racines_certification")
@require([PERM_VIEW_PRIVATE, PERM_EDIT_OBJ])
def delete_certification(handle: str):
    """Take the certification of a person away."""
    return jsonify({"certification": _save_one(handle, False)})


def _year(event: Event | None) -> dict[str, int]:
    year = event.get_date_object().get_year() if event else 0
    return {"year": year} if year else {}


_SEXES = {Person.FEMALE: "F", Person.MALE: "M", Person.OTHER: "X"}


def _identity(db: DbReadBase, person: Person) -> dict[str, Any]:
    """De quoi reconnaître une personne dans une liste."""
    return {
        "handle": person.handle,
        "gramps_id": person.gramps_id,
        "name": display_name(person),
        "sex": _SEXES.get(person.get_gender(), "U"),
        "birth": _year(get_birth_or_fallback(db, person)),
        "death": _year(get_death_or_fallback(db, person)),
    }


def _order(person: Person) -> tuple[str, str, str]:
    name = person.get_primary_name()
    return (
        bare_surname(name.get_surname()),
        normalize(name.get_first_name()),
        person.gramps_id,
    )


@racines_bp.route("/certifications/review", methods=["GET"])
@racines_bp.doc(operationId="get_racines_certifications_review")
@require([PERM_VIEW_PRIVATE])
def get_certifications_review():
    """Return the people to check again, and those marked « OK » in ELIE.

    ``marked_ok`` leaves out those who already have a certification.
    """
    db = get_db_handle()
    certified = 0
    to_check, marked = [], []
    # par nom de famille, comme dans la liste des personnes
    for person in sorted(db.iter_people(), key=_order):
        certification = certification_of(person)
        if certification is None:
            if is_marked_ok(person.get_primary_name()):
                marked.append(_identity(db, person))
        elif changed := changes(db, person, certification):
            to_check.append({**_identity(db, person), "changed": changed})
        else:
            certified += 1
    return jsonify({"certified": certified, "to_check": to_check, "marked_ok": marked})


@racines_bp.route("/certifications", methods=["POST"])
@racines_bp.doc(operationId="post_racines_certifications")
@require([PERM_VIEW_PRIVATE, PERM_EDIT_OBJ])
def post_certifications():
    """Certify several people at once, or take their certification away."""
    body = request.get_json(silent=True)
    body = body if isinstance(body, dict) else {}
    handles, certified = body.get("handles"), body.get("certified", True)
    if (
        not isinstance(handles, list)
        or not handles
        or not all(isinstance(handle, str) for handle in handles)
        or not isinstance(certified, bool)
    ):
        abort_with_message(422, "Dites quelles fiches certifier.")
    db = get_db_handle(readonly=False)
    # une personne supprimée entre-temps n'empêche pas de certifier les autres
    people = [
        db.get_person_from_handle(handle)
        for handle in dict.fromkeys(handles)
        if db.has_person_handle(handle)
    ]
    if people:
        _save(db, people, certified)
    return jsonify({"count": len(people)})
