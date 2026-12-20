"""Doublons : ``GET /api/racines/duplicates`` et ``POST .../duplicates/ignore``.

La fusion elle-même passe par l'endpoint de fusion existant de Gramps Web.
"""

from __future__ import annotations

import os
import threading

from flask import jsonify, request
from flask_jwt_extended import get_jwt_identity

from ...api.util import (
    abort_with_message,
    close_db,
    get_db_outside_request,
    get_tree_from_jwt_or_fail,
)
from ...auth.const import PERM_EDIT_OBJ, PERM_VIEW_PRIVATE
from .. import racines_bp
from ..common import get_tree_data_dir, read_json, require, write_json_atomic
from .engine import PlaceNames, find_duplicates, load_records, pair_key

IGNORED_FILE = "doublons-ignores.json"
DEFAULT_THRESHOLD = 0.7
DEFAULT_LIMIT = 50
MAX_LIMIT = 1000

_lock = threading.Lock()


def _ignored_path(tree: str) -> str:
    return os.path.join(get_tree_data_dir(tree), IGNORED_FILE)


def load_ignored(tree: str) -> set[tuple[str, str]]:
    """Return the pairs the user said are not duplicates."""
    data = read_json(_ignored_path(tree), {})
    pairs = data.get("pairs", []) if isinstance(data, dict) else []
    return {
        pair_key(pair[0], pair[1])
        for pair in pairs
        if isinstance(pair, list)
        and len(pair) == 2
        and all(isinstance(h, str) and h for h in pair)
    }


def add_ignored(tree: str, handle1: str, handle2: str) -> None:
    """Remember that two people are not duplicates."""
    with _lock:
        pairs = load_ignored(tree)
        pairs.add(pair_key(handle1, handle2))
        write_json_atomic(
            _ignored_path(tree), {"pairs": [list(pair) for pair in sorted(pairs)]}
        )


def _float_arg(name: str, default: float, low: float, high: float) -> float:
    raw = request.args.get(name)
    if raw is None:
        return default
    try:
        value = float(raw)
    except ValueError:
        abort_with_message(422, f"Le paramètre « {name} » doit être un nombre.")
    if not low <= value <= high:
        abort_with_message(
            422, f"Le paramètre « {name} » doit être entre {low:g} et {high:g}."
        )
    return value


@racines_bp.route("/duplicates", methods=["GET"])
@racines_bp.doc(operationId="get_racines_duplicates")
@require([PERM_VIEW_PRIVATE, PERM_EDIT_OBJ])
def get_duplicates():
    """List the pairs of people who may be the same person."""
    threshold = _float_arg("threshold", DEFAULT_THRESHOLD, 0.0, 1.0)
    limit = int(_float_arg("limit", DEFAULT_LIMIT, 1, MAX_LIMIT))
    tree = get_tree_from_jwt_or_fail()
    db = get_db_outside_request(
        tree=tree, view_private=True, readonly=True, user_id=get_jwt_identity()
    )
    try:
        records = load_records(db)
        pairs = find_duplicates(
            records,
            PlaceNames(db),
            threshold=threshold,
            ignored=load_ignored(tree),
        )
    finally:
        close_db(db)
    return jsonify({"pairs": pairs[:limit], "total": len(pairs)})


@racines_bp.route("/duplicates/ignore", methods=["POST"])
@racines_bp.doc(operationId="post_racines_duplicates_ignore")
@require([PERM_VIEW_PRIVATE, PERM_EDIT_OBJ])
def ignore_duplicate():
    """Remember that two people are not the same person."""
    body = request.get_json(silent=True) or {}
    handle1, handle2 = body.get("handle1"), body.get("handle2")
    if not (
        isinstance(handle1, str)
        and isinstance(handle2, str)
        and handle1
        and handle2
        and handle1 != handle2
        and len(handle1) <= 100
        and len(handle2) <= 100
    ):
        abort_with_message(422, "Il faut indiquer deux personnes différentes.")
    add_ignored(get_tree_from_jwt_or_fail(), handle1, handle2)
    first, second = pair_key(handle1, handle2)
    return jsonify({"handle1": first, "handle2": second, "ignored": True}), 201
