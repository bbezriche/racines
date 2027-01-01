"""Sauvegarde automatique : routes ``/api/racines/backup/…``.

Réservé aux rôles propriétaire et éditeur (permission « modifier »).
"""

from __future__ import annotations

import os
import threading
from contextlib import contextmanager
from typing import Any, Iterator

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
from ..trees import store as trees
from . import drives, service

PERMS = [PERM_VIEW_PRIVATE, PERM_EDIT_OBJ]
# raisons acceptées par la route (les autres modules appellent backup_now)
REASONS = ("manuelle", "avant-fusion", "avant-mise-a-jour", "avant-import")
MSG_FAILED = (
    "La sauvegarde n'a pas pu être faite. Réessayez, et si le problème "
    "continue, prévenez la personne qui vous aide."
)


def backup_now(
    tree: str,
    user_id: str,
    reason: str | None = None,
    only_if_due: bool = False,
    settings: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """Back up a tree now (or only if the daily backup is due).

    For the other Racines features: call with ``reason="avant-import"`` or
    ``reason="avant-fusion"`` before changing the tree. Requires the app context.

    An « avant-fusion » or « avant-suppression-fiche » backup made less than 15
    minutes ago is reused (``"reused": true``): one backup per session, not one
    per merge or per deleted person.
    """
    if only_if_due and not service.is_due(tree):
        return None
    if reason in service.SESSION_REASONS:
        recent = service.recent_merge_backup(tree, reason=reason)
        if recent:
            return {
                "file": os.path.basename(recent),
                "size": os.path.getsize(recent),
                "created_at": service.get_state(tree)["by_reason"][reason][
                    "created_at"
                ],
                "reason": reason,
                "destinations": [recent],
                "reused": True,
                "warnings": [],
            }
    db = get_db_outside_request(
        tree=tree, view_private=True, readonly=True, user_id=user_id
    )
    try:
        return service.run_backup(
            db, tree, get_db_manager(tree).name, reason=reason, settings=settings
        )
    finally:
        close_db(db)


def backup_every_tree(
    current: str, user_id: str, reason: str | None = None, only_if_due: bool = False
) -> dict[str, Any] | None:
    """Back up the open tree, and every other tree of the computer that changed.

    The open tree follows the same rules as ``backup_now``. Another tree is
    backed up if something changed since its last backup: a tree she has not
    opened for months does not fill the disk. A failure on one tree does not
    prevent the others from being saved; it is reported at the end.
    """
    failure: Exception | None = None
    result: dict[str, Any] | None = None
    others = []
    for tree in [current] + [t for t in trees.list_ids() if t != current]:
        try:
            if tree == current:
                result = backup_now(
                    tree, user_id, reason=reason, only_if_due=only_if_due
                )
            elif service.has_changed(tree):
                done = backup_now(
                    tree, user_id, reason=reason, only_if_due=only_if_due
                )
                if done:
                    others.append({"tree": tree, "file": done["file"]})
        except Exception as exc:  # pylint: disable=broad-except
            current_app.logger.exception("Racines backup of tree %s failed", tree)
            failure = failure or exc
    if failure is not None:
        raise failure
    if result is None and not others:
        return None
    if result is None:
        result = {"skipped": True, "last_backup": service.last_backup(current)}
    return {**result, "others": others}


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
    if current_app.config.get("RACINES_LOCAL_MODE"):
        # un seul réglage pour tous les arbres de l'ordinateur
        for other in trees.list_ids():
            service.copy_settings(tree, other)
    return jsonify(settings)


@racines_bp.route("/backup/run", methods=["POST"])
@racines_bp.doc(operationId="post_racines_backup_run")
@require(PERMS)
def run_backup():
    """Back up the tree now.

    With ``{"only_if_due": true}``, only if the last backup is more than a day
    old and the daily backup is on (for the launcher, at start-up). An
    optional ``reason`` among ``REASONS`` goes in the file name and the
    manifest (e.g. ``"avant-fusion"`` before merging two people). With
    ``{"background": true}`` the backup runs in the background: 202
    ``{"started": true}``, then ``GET /backup/status`` tells when it is over.
    With ``{"all_trees": true}`` (launcher, local mode only) the other trees of
    the computer are backed up too, if they changed since their last backup.
    """
    body = request.get_json(silent=True) or {}
    only_if_due = body.get("only_if_due") is True
    reason = body.get("reason")
    if reason is not None and reason not in REASONS:
        abort_with_message(422, "Raison de sauvegarde inconnue.")
    tree = get_tree_from_jwt_or_fail()
    every = body.get("all_trees") is True and bool(
        current_app.config.get("RACINES_LOCAL_MODE")
    )
    if body.get("background") is True:
        if only_if_due and not _something_due(tree, every):
            return jsonify({"skipped": True, "last_backup": service.last_backup(tree)})
        started = start_background_backup(
            tree, get_jwt_identity(), reason=reason, only_if_due=only_if_due, every=every
        )
        return jsonify({"started": started, "running": True}), 202
    try:
        result = (backup_every_tree if every else backup_now)(
            tree, get_jwt_identity(), reason=reason, only_if_due=only_if_due
        )
    except service.BackupSpaceError as exc:
        current_app.logger.exception("Racines backup failed: disk full")
        abort_with_message(507, str(exc))
    except (OSError, service.BackupFileError, RuntimeError):
        current_app.logger.exception("Racines backup failed")
        abort_with_message(500, MSG_FAILED)
    if result is None:
        return jsonify({"skipped": True, "last_backup": service.last_backup(tree)})
    return jsonify(result), 200 if result.get("reused") or result.get("skipped") else 201


def _something_due(current: str, every: bool) -> bool:
    if service.is_due(current):
        return True
    return every and any(
        service.is_due(tree) and service.has_changed(tree)
        for tree in trees.list_ids()
        if tree != current
    )


# sauvegarde en tâche de fond (démarrage du lanceur) : une à la fois
_background: dict[str, Any] = {"thread": None, "error": None, "result": None}
_background_lock = threading.Lock()


def start_background_backup(
    tree: str,
    user_id: str,
    reason: str | None = None,
    only_if_due: bool = False,
    every: bool = False,
) -> bool:
    """Start a backup in a background thread; False if one is running."""
    app = current_app._get_current_object()  # pylint: disable=protected-access
    with _background_lock:
        thread = _background["thread"]
        if thread is not None and thread.is_alive():
            return False

        def work() -> None:
            with app.app_context():
                try:
                    _background["result"] = (
                        backup_every_tree if every else backup_now
                    )(tree, user_id, reason=reason, only_if_due=only_if_due)
                    _background["error"] = None
                except service.BackupSpaceError as exc:
                    app.logger.exception("Background backup failed: disk full")
                    _background["error"] = str(exc)
                except Exception:  # pylint: disable=broad-except
                    app.logger.exception("Background backup failed")
                    _background["error"] = MSG_FAILED

        thread = threading.Thread(target=work, name="racines-sauvegarde", daemon=False)
        _background.update(thread=thread, error=None, result=None)
        thread.start()
        return True


def wait_background(timeout: float | None = None) -> bool:
    """Wait for the background backup, if any; False if it still runs."""
    thread = _background["thread"]
    if thread is not None:
        thread.join(timeout)
    return not background_running()


def background_running() -> bool:
    """Return whether a background backup is running (for the launcher)."""
    thread = _background["thread"]
    return thread is not None and thread.is_alive()


@racines_bp.route("/backup/status", methods=["GET"])
@racines_bp.doc(operationId="get_racines_backup_status")
@require(PERMS)
def backup_status():
    """Tell whether a background backup runs, and how the last one ended."""
    tree = get_tree_from_jwt_or_fail()
    return jsonify(
        {
            "running": background_running(),
            "last_backup": service.last_backup(tree),
            "error": None if background_running() else _background["error"],
        }
    )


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
    """Replace the tree with a listed backup (a safety backup is made first).

    Body: ``{"file": "<name from /backup/list>", "location": "local" |
    "external"}``. Any other file name or path is refused (404).

    On her computer (local mode), a backup of another tree never replaces a
    tree that is not empty: 409 ``other_tree``, unless ``as_new_tree`` is true.
    The backup then becomes a separate tree, which is opened (``tree`` and
    ``tokens`` in the answer). ``as_new_tree`` also works with a backup of the
    open tree, to look at an old state without losing the present one.
    """
    body = request.get_json(silent=True) or {}
    location = body.get("location")
    if location not in (None, "local", "external"):
        abort_with_message(422, "Emplacement inconnu.")
    tree = get_tree_from_jwt_or_fail()
    user_id = get_jwt_identity()
    try:
        path, _ = service.find_backup(tree, body.get("file"), location)
    except service.BackupFileError as exc:
        abort_with_message(404, str(exc))
    stores = [d for _, d in service.locations(service.get_settings(tree))]
    if current_app.config.get("RACINES_LOCAL_MODE"):
        separate = _restore_apart(tree, user_id, path, stores, body)
        if separate is not None:
            return jsonify(separate)
    db = get_db_outside_request(
        tree=tree, view_private=True, readonly=False, user_id=user_id
    )
    try:
        with _restore_errors():
            result = service.restore_backup(
                db, tree, get_db_manager(tree).name, path, stores=stores
            )
    finally:
        close_db(db)
    update_usage_people(tree=tree, user_id=user_id)
    _reindex(tree, user_id)
    return jsonify(result)


@contextmanager
def _restore_errors() -> Iterator[None]:
    """Turn the failures of a restore into clear answers."""
    try:
        yield
    except service.BackupFileError as exc:
        abort_with_message(422, str(exc))
    except service.BackupSpaceError as exc:
        current_app.logger.exception("Safety backup before restore failed")
        abort_with_message(507, str(exc))
    except (OSError, RuntimeError):
        current_app.logger.exception("Restore failed")
        abort_with_message(
            500,
            "La restauration n'a pas pu se faire : votre arbre n'a pas été "
            "modifié. Prévenez la personne qui vous aide.",
        )


def _restore_apart(
    tree: str, user_id: str, path: str, stores: list[str], body: dict[str, Any]
) -> dict[str, Any] | None:
    """Restore into a separate tree if asked; None to restore into this one."""
    from ..trees.routes import restore_as_new_tree  # évite un cycle à l'import

    try:
        manifest = service.read_manifest(path)
    except service.BackupFileError as exc:
        abort_with_message(422, str(exc))
    info = manifest.get("tree") if isinstance(manifest.get("tree"), dict) else {}
    name = info.get("name") if isinstance(info.get("name"), str) else ""
    if body.get("as_new_tree") is True:
        with _restore_errors():
            result = restore_as_new_tree(
                path, name or trees.DEFAULT_TREE_NAME, stores, tree, user_id
            )
        new_tree = result["tree"]["id"]
        update_usage_people(tree=new_tree, user_id=user_id)
        _reindex(new_tree, user_id)
        return result
    if info.get("id") != tree and not trees.is_empty(tree):
        abort_with_message(
            409,
            f"Cette sauvegarde est celle de l'arbre « {name or '?'} », pas de "
            f"« {trees.tree_name(tree)} » qui est ouvert. Racines peut la "
            "restaurer dans un arbre à part, sans toucher à celui-ci.",
            error_type="other_tree",
            extra={"tree_name": name, "choices": ["as_new_tree"]},
        )
    return None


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
