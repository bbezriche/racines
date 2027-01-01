"""Les bulles de l'arbre : la couleur et le contenu que l'on donne à chacune.

La couleur et le petit texte d'une bulle sont deux attributs de la personne,
« Couleur de la bulle » et « Texte de la bulle » : ils suivent donc la fiche
partout (sauvegarde, export, réunion d'arbres, fusion, historique), comme la
certification. Voir ``docs/adr/0023-bulles-au-clic-droit.md``.

- ``GET /api/racines/bubbles`` : couleurs, petits textes et professions ;
- ``PUT /api/racines/people/<handle>/bubble`` : la couleur ou le petit texte ;
- ``GET`` et ``PUT /api/racines/people/<handle>/essentials`` : ce qu'une bulle
  dit de la personne (nom, naissance, décès), en un seul enregistrement.
"""

from __future__ import annotations

from typing import Any

from flask import jsonify
from flask_jwt_extended import get_jwt_identity
from gramps.gen.db import DbTxn
from gramps.gen.db.base import DbReadBase, DbWriteBase
from gramps.gen.errors import DateError, HandleError
from gramps.gen.lib import (
    Attribute,
    AttributeType,
    Date,
    Event,
    EventRef,
    EventType,
    Person,
    Surname,
)
from gramps.gen.lib.json_utils import object_to_dict
from webargs import fields, validate
from webargs.flaskparser import use_args

from ..api.resources.util import transaction_to_json
from ..api.tasks import run_task, update_search_indices_from_transaction
from ..api.util import abort_with_message, get_db_handle, get_tree_from_jwt_or_fail
from ..auth.const import PERM_ADD_OBJ, PERM_EDIT_OBJ, PERM_VIEW_PRIVATE
from . import racines_bp
from .arbre_complet import _occupation
from .bulles_couleurs import (
    COLOR_ATTRIBUTE,
    COLORS,
    TEXT_ATTRIBUTE,
    color_of,
    is_named,
    value_of,
)
from .common import require

TEXT_MAX = 60

GONE = "Cette personne n'est plus dans l'arbre."
BAD_DATE = "Cette date n'existe pas. Vérifiez le jour, le mois et l'année."


# ---------------------------------------------------------------------------
# La couleur et le petit texte
# ---------------------------------------------------------------------------


def _set_value(person: Person, name: str, value: str) -> None:
    attributes = [a for a in person.get_attribute_list() if not is_named(a, name)]
    if value:
        attribute = Attribute()
        attribute.set_type((AttributeType.CUSTOM, name))
        attribute.set_value(value)
        attributes.append(attribute)
    person.set_attribute_list(attributes)


def _bubble(person: Person) -> dict[str, str]:
    found = {"color": color_of(person), "text": value_of(person, TEXT_ATTRIBUTE)}
    return {key: value for key, value in found.items() if value}


@racines_bp.route("/bubbles", methods=["GET"])
@racines_bp.doc(operationId="get_racines_bubbles")
@require([])
def get_bubbles():
    """Return what the bubbles show besides names and dates, by person."""
    db = get_db_handle()
    people = {}
    for person in db.iter_people():
        found = _bubble(person)
        occupation = _occupation(db, person)
        if occupation:
            found["occupation"] = occupation
        if found:
            people[person.handle] = found
    return jsonify({"people": people})


def _person(db: DbReadBase, handle: str) -> Person:
    try:
        return db.get_person_from_handle(handle)
    except HandleError:
        abort_with_message(404, GONE)
        raise


def _index(trans: DbTxn) -> None:
    """Met la recherche à jour, comme après toute modification."""
    run_task(
        update_search_indices_from_transaction,
        trans_dict=transaction_to_json(trans),
        tree=get_tree_from_jwt_or_fail(),
        user_id=get_jwt_identity(),
    )


@racines_bp.route("/people/<string:handle>/bubble", methods=["PUT"])
@racines_bp.doc(operationId="put_racines_bubble")
@require([PERM_VIEW_PRIVATE, PERM_EDIT_OBJ])
@use_args(
    {
        "color": fields.Str(validate=validate.OneOf(["", *COLORS])),
        "text": fields.Str(validate=validate.Length(max=TEXT_MAX)),
    },
    location="json",
)
def put_bubble(args: dict, handle: str):
    """Set the colour or the short text of a bubble; an empty one removes it."""
    db = get_db_handle(readonly=False)
    person = _person(db, handle)
    if "color" in args:
        _set_value(person, COLOR_ATTRIBUTE, args["color"])
    if "text" in args:
        _set_value(person, TEXT_ATTRIBUTE, " ".join(args["text"].split()))
    with DbTxn("Racines : bulle de l'arbre", db) as trans:
        db.commit_person(person, trans)
        _index(trans)
    return jsonify({"bubble": _bubble(person)})


# ---------------------------------------------------------------------------
# Le nom, la naissance et le décès
# ---------------------------------------------------------------------------


def _event_of(db: DbReadBase, person: Person, which: str) -> Event | None:
    """La naissance ou le décès lui-même, pas le baptême qui le remplace."""
    ref = person.get_birth_ref() if which == "birth" else person.get_death_ref()
    if ref is None:
        return None
    try:
        return db.get_event_from_handle(ref.ref)
    except HandleError:
        return None


def _place_name(db: DbReadBase, handle: str) -> str:
    try:
        place = db.get_place_from_handle(handle)
    except HandleError:
        return ""
    return place.get_name().get_value() or place.get_title()


def _essentials(db: DbReadBase, person: Person) -> dict[str, Any]:
    name = person.get_primary_name()
    found: dict[str, Any] = {
        "given": name.get_first_name(),
        "surname": name.get_surname(),
        "text": value_of(person, TEXT_ATTRIBUTE),
    }
    for which in ("birth", "death"):
        event = _event_of(db, person, which)
        handle = event.get_place_handle() if event else ""
        found[which] = {
            "date": object_to_dict(event.get_date_object() if event else Date()),
            "place": handle or "",
            "place_name": _place_name(db, handle) if handle else "",
        }
    return found


def _read_date(data: dict[str, Any]) -> Date:
    """La date du formulaire, vérifiée par Gramps."""
    date = Date()
    try:
        date.set(
            quality=int(data.get("quality") or 0),
            modifier=int(data.get("modifier") or 0),
            calendar=int(data.get("calendar") or 0),
            value=tuple(data.get("dateval") or Date.EMPTY),
            text=str(data.get("text") or ""),
            newyear=data.get("newyear") or 0,
        )
    except (DateError, ValueError, TypeError, IndexError):
        abort_with_message(422, BAD_DATE)
    return date


def _set_surname(person: Person, text: str) -> None:
    """Change le nom de famille sans perdre la particule déjà notée à part."""
    name = person.get_primary_name()
    surnames = name.get_surname_list()
    surname = surnames[0] if len(surnames) == 1 else Surname()
    prefix = surname.get_prefix()
    if prefix and text.startswith(f"{prefix} "):
        text = text[len(prefix) + 1 :]
    else:
        surname.set_prefix("")
    surname.set_surname(text)
    surname.set_connector("")
    surname.set_primary(True)
    name.set_surname_list([surname])


def _set_event(
    db: DbWriteBase, trans: DbTxn, person: Person, which: str, args: dict[str, Any]
) -> None:
    """Change la naissance ou le décès ; l'ajoute s'il manquait."""
    event = _event_of(db, person, which)
    known = event is not None
    if event is None:
        event = Event()
        event.set_type(EventType.BIRTH if which == "birth" else EventType.DEATH)
    before = object_to_dict(event)
    if "date" in args:
        event.set_date_object(_read_date(args["date"]))
    if "place" in args:
        if args["place"] and not db.has_place_handle(args["place"]):
            abort_with_message(422, "Ce lieu n'est plus dans l'arbre.")
        event.set_place_handle(args["place"])
    if object_to_dict(event) == before:
        return
    if known:
        db.commit_event(event, trans)
        return
    db.add_event(event, trans)
    ref = EventRef()
    ref.ref = event.handle
    if which == "birth":
        person.set_birth_ref(ref)
    else:
        person.set_death_ref(ref)


@racines_bp.route("/people/<string:handle>/essentials", methods=["GET"])
@racines_bp.doc(operationId="get_racines_essentials")
@require([PERM_VIEW_PRIVATE])
def get_essentials(handle: str):
    """Return the name, birth and death of a person, ready to be edited."""
    db = get_db_handle()
    return jsonify(_essentials(db, _person(db, handle)))


_EVENT = fields.Nested({"date": fields.Dict(), "place": fields.Str()})


@racines_bp.route("/people/<string:handle>/essentials", methods=["PUT"])
@racines_bp.doc(operationId="put_racines_essentials")
@require([PERM_VIEW_PRIVATE, PERM_EDIT_OBJ, PERM_ADD_OBJ])
@use_args(
    {
        "given": fields.Str(),
        "surname": fields.Str(),
        "text": fields.Str(validate=validate.Length(max=TEXT_MAX)),
        "birth": _EVENT,
        "death": _EVENT,
    },
    location="json",
)
def put_essentials(args: dict, handle: str):
    """Change only what is given, all at once or not at all."""
    db = get_db_handle(readonly=False)
    person = _person(db, handle)
    before = object_to_dict(person)
    name = person.get_primary_name()
    if "given" in args and args["given"].strip() != name.get_first_name().strip():
        name.set_first_name(args["given"].strip())
    if "surname" in args and args["surname"].strip() != name.get_surname().strip():
        _set_surname(person, args["surname"].strip())
    if "text" in args:
        _set_value(person, TEXT_ATTRIBUTE, " ".join(args["text"].split()))
    with DbTxn("Racines : modification depuis l'arbre", db) as trans:
        for which in ("birth", "death"):
            if which in args:
                _set_event(db, trans, person, which, args[which])
        if object_to_dict(person) != before:
            db.commit_person(person, trans)
        _index(trans)
    return jsonify(_essentials(db, person))
