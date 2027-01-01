"""Supprimer une personne, en disant d'abord ce que cela entraîne.

- ``GET /api/racines/people/<handle>/deletion`` : les conséquences ;
- ``DELETE /api/racines/people/<handle>`` : sauvegarde l'arbre, puis supprime la
  fiche et les événements qui n'appartenaient qu'à elle, en une seule
  opération. La réponse est la transaction : l'interface sait l'annuler
  (« Annuler », ``POST /api/transactions/?undo=1``).

Voir ``docs/adr/0023-bulles-au-clic-droit.md``.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Iterable, Iterator

from flask import current_app, jsonify
from flask_jwt_extended import get_jwt_identity
from gramps.gen.db import DbTxn
from gramps.gen.db.base import DbReadBase
from gramps.gen.errors import HandleError
from gramps.gen.lib import Person
from webargs import fields
from webargs.flaskparser import use_args

from ..api.resources.delete import (
    delete_object_in_transaction,
    remove_deleted_from_search_indices,
)
from ..api.resources.util import transaction_to_json
from ..api.tasks import run_task, update_search_indices_from_transaction
from ..api.util import (
    abort_with_message,
    get_db_handle,
    get_tree_from_jwt_or_fail,
    update_usage_people,
)
from ..auth.const import PERM_DEL_OBJ, PERM_EDIT_OBJ, PERM_VIEW_PRIVATE
from . import racines_bp
from .backup import MSG_FAILED, backup_now, service
from .common import known_name, require

GONE = "Cette personne n'est plus dans l'arbre."
UNKNOWN = "Nom inconnu"


def _person(db: DbReadBase, handle: str) -> Person:
    try:
        return db.get_person_from_handle(handle)
    except HandleError:
        abort_with_message(404, GONE)
        raise


def _name(person: Person) -> str:
    name = person.get_primary_name()
    parts = (known_name(name.get_surname()).upper(), known_name(name.get_first_name()))
    return " ".join(part for part in parts if part) or UNKNOWN


def _names(db: DbReadBase, handles: Iterable[str]) -> list[str]:
    found = []
    for handle in dict.fromkeys(handles):
        try:
            found.append(_name(db.get_person_from_handle(handle)))
        except HandleError:
            continue
    return found


def _families(db: DbReadBase, handles: Iterable[str]) -> Iterator[Any]:
    for handle in handles:
        try:
            yield db.get_family_from_handle(handle)
        except HandleError:
            continue


def _relatives(db: DbReadBase, person: Person) -> dict[str, list[str]]:
    """Les proches directs : ceux dont la fiche perd un lien."""
    found: dict[str, list[str]] = {"parents": [], "partners": [], "children": []}
    for family in _families(db, person.get_parent_family_handle_list()):
        found["parents"] += [family.get_father_handle(), family.get_mother_handle()]
    for family in _families(db, person.get_family_handle_list()):
        found["partners"] += [family.get_father_handle(), family.get_mother_handle()]
        found["children"] += [ref.ref for ref in family.get_child_ref_list()]
    return {
        kind: [h for h in dict.fromkeys(handles) if h and h != person.handle]
        for kind, handles in found.items()
    }


def _own_events(db: DbReadBase, person: Person) -> list[str]:
    """Les événements que cette personne est seule à vivre."""
    handles = dict.fromkeys(ref.ref for ref in person.get_event_ref_list())
    return [
        handle
        for handle in handles
        if all(
            (kind, owner) == ("Person", person.handle)
            for kind, owner in db.find_backlink_handles(handle)
        )
    ]


def cut_off(db: DbReadBase, person: Person, home: str = "") -> int:
    """Combien de personnes ne seront plus reliées au reste de l'arbre.

    Le reste est le morceau où se trouve la personne de départ, sinon le plus
    grand.
    """
    members: dict[str, list[str]] = {}
    families: dict[str, list[str]] = defaultdict(list)
    for family in db.iter_families():
        handles = [family.get_father_handle(), family.get_mother_handle()]
        handles += [ref.ref for ref in family.get_child_ref_list()]
        members[family.handle] = [h for h in handles if h and h != person.handle]
        for handle in members[family.handle]:
            families[handle].append(family.handle)
    seen: set[str] = set()
    pieces = []
    relatives = [h for group in _relatives(db, person).values() for h in group]
    siblings = [
        h
        for family in person.get_parent_family_handle_list()
        for h in members.get(family, [])
    ]
    for start in relatives + siblings:
        if start in seen:
            continue
        seen.add(start)
        piece, queue = {start}, [start]
        while queue:
            for family in families[queue.pop()]:
                # chaque famille n'est parcourue qu'une fois
                for other in members.pop(family, []):
                    if other not in seen:
                        seen.add(other)
                        piece.add(other)
                        queue.append(other)
        pieces.append(piece)
    if len(pieces) < 2:
        return 0
    main = next((p for p in pieces if home in p), None) or max(pieces, key=len)
    return sum(len(piece) for piece in pieces if piece is not main)


@racines_bp.route("/people/<string:handle>/deletion", methods=["GET"])
@racines_bp.doc(operationId="get_racines_deletion")
@require([PERM_VIEW_PRIVATE])
@use_args({"home": fields.Str(load_default="")}, location="query")
def get_deletion(args: dict, handle: str):
    """Return what deleting a person entails. ``home``: Gramps ID of the
    person the tree starts from."""
    db = get_db_handle()
    person = _person(db, handle)
    relatives = _relatives(db, person)
    home = db.get_person_from_gramps_id(args["home"]) if args["home"] else None
    # celle que l'on montre ensuite : la plus proche de la fiche supprimée
    near = [*relatives["partners"], *relatives["children"], *relatives["parents"]]
    try:
        after = db.get_person_from_handle(near[0]) if near else None
    except HandleError:
        after = None
    return jsonify(
        {
            "name": _name(person),
            "gramps_id": person.gramps_id,
            **{kind: _names(db, handles) for kind, handles in relatives.items()},
            "events": len(_own_events(db, person)),
            "media": len({ref.ref for ref in person.get_media_list()}),
            "notes": len(set(person.get_note_list())),
            "cut_off": cut_off(db, person, home.handle if home else ""),
            "is_home": bool(home and home.handle == person.handle),
            "next": after
            and {"gramps_id": after.gramps_id, "name": _name(after)},
        }
    )


@racines_bp.route("/people/<string:handle>", methods=["DELETE"])
@racines_bp.doc(operationId="delete_racines_person")
@require([PERM_VIEW_PRIVATE, PERM_EDIT_OBJ, PERM_DEL_OBJ])
def delete_person(handle: str):
    """Back up the tree, then delete a person and the events of their own."""
    db = get_db_handle(readonly=False)
    person = _person(db, handle)
    name = _name(person)
    tree, user_id = get_tree_from_jwt_or_fail(), get_jwt_identity()
    try:
        backup_now(tree, user_id, reason=service.BEFORE_DELETION)
    except Exception:  # pylint: disable=broad-except
        current_app.logger.exception("Racines backup before a deletion failed")
        abort_with_message(500, MSG_FAILED)
    with DbTxn(f"Racines : suppression de {name}", db) as trans:
        events = _own_events(db, person)
        delete_object_in_transaction(db, handle, "Person", trans)
        for event in events:
            delete_object_in_transaction(db, event, "Event", trans)
        changes = transaction_to_json(trans)
    update_usage_people()
    changed = remove_deleted_from_search_indices(tree, changes)
    if changed:
        run_task(
            update_search_indices_from_transaction,
            trans_dict=changed,
            tree=tree,
            user_id=user_id,
        )
    return jsonify({"name": name, "transaction": changes})
