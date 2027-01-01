"""Routes des lieux (voir docs/api-racines.md, § Lieux sur la carte)."""

from __future__ import annotations

import math
from contextlib import contextmanager
from typing import Any, Iterator

from flask import current_app, jsonify, request
from flask_jwt_extended import get_jwt_identity
from gramps.gen.errors import HandleError
from gramps.gen.lib import Place

from ...api.util import (
    abort_with_message,
    get_tree_from_jwt_or_fail,
)
from ...auth.const import PERM_EDIT_OBJ, PERM_VIEW_PRIVATE
from .. import racines_bp
from ..common import require
from . import service

MSG_UNKNOWN_PLACE = "Ce lieu n'existe plus dans votre arbre."
MSG_BAD_POINT = "Cette position n'est pas valable."
MAX_LABEL = 200


@contextmanager
def _tree(readonly: bool) -> Iterator[tuple[Any, str]]:
    tree = get_tree_from_jwt_or_fail()
    with service.opened(tree, get_jwt_identity(), readonly) as db:
        yield db, tree


def _place(db: Any, handle: str) -> Place:
    try:
        place = db.get_place_from_handle(handle)
    except HandleError:
        place = None
    if place is None:
        abort_with_message(404, MSG_UNKNOWN_PLACE)
    return place


def _number(value: Any, limit: float) -> float:
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, float))
        or not math.isfinite(value)
        or abs(value) > limit
    ):
        abort_with_message(422, MSG_BAD_POINT)
    return float(value)


def locate_after_change(tree: str, user_id: str) -> None:
    """Après un import, une ouverture ou une réunion : place les lieux.

    Un échec ne doit rien faire perdre : l'arbre est déjà enregistré, et la
    carte réessaiera à sa prochaine ouverture.
    """
    try:
        service.locate_tree(tree, user_id)
    except Exception:  # pylint: disable=broad-except
        current_app.logger.exception("Lieux non placés sur la carte")


@racines_bp.route("/places/locate", methods=["POST"])
@racines_bp.doc(operationId="post_racines_places_locate")
@require([PERM_VIEW_PRIVATE, PERM_EDIT_OBJ])
def locate():
    """Place sur la carte tous les lieux dont la position est sûre."""
    return jsonify(service.locate_tree(get_tree_from_jwt_or_fail(), get_jwt_identity()))


@racines_bp.route("/places/location", methods=["GET"])
@racines_bp.doc(operationId="get_racines_places_location")
@require([PERM_VIEW_PRIVATE, PERM_EDIT_OBJ])
def overview():
    """Les lieux à vérifier, ceux que Racines a placés, ceux laissés de côté."""
    with _tree(readonly=True) as (db, tree):
        return jsonify(service.overview(db, tree))


@racines_bp.route("/places/location/<string:handle>", methods=["PUT"])
@racines_bp.doc(operationId="put_racines_places_location")
@require([PERM_VIEW_PRIVATE, PERM_EDIT_OBJ])
def choose(handle: str):
    """Pose un lieu à un endroit choisi. Corps : ``{"lat", "long", "label"}``."""
    body = request.get_json(silent=True)
    body = body if isinstance(body, dict) else {}
    point = _number(body.get("lat"), 90), _number(body.get("long"), 180)
    label = body.get("label")
    label = label.strip()[:MAX_LABEL] if isinstance(label, str) else ""
    with _tree(readonly=False) as (db, tree):
        record = service.choose(db, tree, _place(db, handle), point, label)
    return jsonify({"handle": handle, "label": record["label"]})


@racines_bp.route("/places/location/<string:handle>", methods=["DELETE"])
@racines_bp.doc(operationId="delete_racines_places_location")
@require([PERM_VIEW_PRIVATE, PERM_EDIT_OBJ])
def leave(handle: str):
    """Retire un lieu de la carte, ou ne plus demander où il est."""
    with _tree(readonly=False) as (db, tree):
        service.leave(db, tree, _place(db, handle))
    return jsonify({"handle": handle, "left": True})


@racines_bp.route("/places/location/<string:handle>/again", methods=["POST"])
@racines_bp.doc(operationId="post_racines_places_location_again")
@require([PERM_VIEW_PRIVATE, PERM_EDIT_OBJ])
def again(handle: str):
    """Redemande où est un lieu laissé de côté."""
    with _tree(readonly=True) as (db, tree):
        _place(db, handle)
        service.propose_again(tree, handle)
    return jsonify({"handle": handle, "left": False})


@racines_bp.route("/places/directory", methods=["GET"])
@racines_bp.doc(operationId="get_racines_places_directory")
@require([PERM_VIEW_PRIVATE, PERM_EDIT_OBJ])
def search():
    """Cherche une commune ou un village dans la liste embarquée (``q``)."""
    text = (request.args.get("q") or "").strip()[:100]
    with _tree(readonly=True) as (db, _):
        return jsonify(service.search(db, text))
