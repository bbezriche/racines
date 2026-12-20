"""Sauvegarde automatique : routes ``/api/racines/backup/…``.

Réservé aux rôles propriétaire et éditeur (permission « modifier »).
"""

from __future__ import annotations

from typing import Any

from flask import current_app, jsonify, request
from flask_jwt_extended import get_jwt_identity

from ...api.util import (
    abort_with_message,
    close_db,
    get_db_manager,
    get_db_outside_request,
    get_tree_from_jwt_or_fail,
    update_usage_people,
)
from ...auth.const import PERM_DEL_OBJ, PERM_EDIT_OBJ, PERM_VIEW_PRIVATE
from .. import racines_bp
from ..common import require
from . import drives, service

PERMS = [PERM_VIEW_PRIVATE, PERM_EDIT_OBJ]
# raisons acceptées par la route (les autres modules appellent backup_now)
REASONS = ("manuelle", "avant-fusion", "avant-mise-a-jour", "avant-import")
MSG_FAILED = (
    "La sauvegarde n'a pas pu être faite. Réessayez, et si le problème "
    "continue, prévenez la personne qui vous aide."
)


def backup_now(
    tree: str, user_id: str, reason: str | None = None, only_if_due: bool = False
) -> dict[str, Any] | None:
    """Back up a tree now (or only if the daily backup is due).

    For the other Racines features: call with ``reason="avant-import"`` or
    ``reason="avant-fusion"`` before changing the tree. Requires the app context.
    """
    if only_if_due and not service.is_due(tree):
        return None
    db = get_db_outside_request(
        tree=tree, view_private=True, readonly=True, user_id=user_id
    )
    try:
        return service.run_backup(db, tree, get_db_manager(tree).name, reason=reason)
    finally:
        close_db(db)


@racines_bp.route("/backup/settings", methods=["GET"])
@racines_bp.doc(operationId="get_racines_backup_settings")
@require(PERMS)
def get_backup_settings():
    """Return the backup settings."""
    tree = get_tree_from_jwt_or_fail()
    return jsonify(service.get_settings(tree))


@racines_bp.route("/backup/settings", methods=["PUT"])
@racines_bp.doc(operationId="put_racines_backup_settings")
@require(PERMS)
def put_backup_settings():
    """Change the backup settings (only the keys given)."""
    tree = get_tree_from_jwt_or_fail()
    try:
        settings = service.update_settings(tree, request.get_json(silent=True))
    except ValueError as exc:
        abort_with_message(422, str(exc))
    return jsonify(settings)


@racines_bp.route("/backup/run", methods=["POST"])
@racines_bp.doc(operationId="post_racines_backup_run")
@require(PERMS)
def run_backup():
    """Back up the tree now.

    With ``{"only_if_due": true}``, only if the last backup is more than a day
    old and the daily backup is on (for the launcher, at start-up). An
    optional ``reason`` among ``REASONS`` goes in the file name and the
    manifest (e.g. ``"avant-fusion"`` before merging two people).
    """
    body = request.get_json(silent=True) or {}
    only_if_due = body.get("only_if_due") is True
    reason = body.get("reason")
    if reason is not None and reason not in REASONS:
        abort_with_message(422, "Raison de sauvegarde inconnue.")
    tree = get_tree_from_jwt_or_fail()
    try:
        result = backup_now(
            tree, get_jwt_identity(), reason=reason, only_if_due=only_if_due
        )
    except (OSError, service.BackupFileError, RuntimeError):
        current_app.logger.exception("Racines backup failed")
        abort_with_message(500, MSG_FAILED)
    if result is None:
        return jsonify({"skipped": True, "last_backup": service.last_backup(tree)})
    return jsonify(result), 201


@racines_bp.route("/backup/list", methods=["GET"])
@racines_bp.doc(operationId="get_racines_backup_list")
@require(PERMS)
def list_backups():
    """List the backups on the PC and on the external disk, newest first."""
    return jsonify(service.list_backups(get_tree_from_jwt_or_fail()))


@racines_bp.route("/backup/restore", methods=["POST"])
@racines_bp.doc(operationId="post_racines_backup_restore")
@require(PERMS + [PERM_DEL_OBJ])
def restore_backup():
    """Replace the tree with a backup (a safety backup is made first)."""
    body = request.get_json(silent=True) or {}
    location = body.get("location")
    if location not in (None, "local", "external"):
        abort_with_message(422, "Emplacement inconnu.")
    tree = get_tree_from_jwt_or_fail()
    user_id = get_jwt_identity()
    try:
        path = service.find_backup(tree, body.get("file"), location)
    except service.BackupFileError as exc:
        abort_with_message(404, str(exc))
    db = get_db_outside_request(
        tree=tree, view_private=True, readonly=False, user_id=user_id
    )
    try:
        result = service.restore_backup(db, tree, get_db_manager(tree).name, path)
    except service.BackupFileError as exc:
        abort_with_message(422, str(exc))
    finally:
        close_db(db)
    update_usage_people(tree=tree, user_id=user_id)
    _reindex(tree, user_id)
    return jsonify(result)


def _reindex(tree: str, user_id: str) -> None:
    # import tardif : le module des tâches importe beaucoup de choses
    from ...api.tasks import (  # pylint: disable=import-outside-toplevel
        update_search_indices_after_import,
    )

    try:
        update_search_indices_after_import(tree=tree, user_id=user_id)
    except Exception:  # pylint: disable=broad-except
        current_app.logger.exception("Search reindex after restore failed")


@racines_bp.route("/backup/drives", methods=["GET"])
@racines_bp.doc(operationId="get_racines_backup_drives")
@require(PERMS)
def list_drives():
    """List the external disks plugged into the computer."""
    return jsonify(drives.list_drives())
