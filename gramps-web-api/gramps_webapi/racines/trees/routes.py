"""Routes ``/api/racines/trees/…`` : les commandes du menu « Fichier ».

Réservées au mode local (l'utilisatrice est seule sur son ordinateur) et au
rôle propriétaire : sur un serveur partagé, changer d'arbre donnerait accès à
l'arbre de quelqu'un d'autre.

Ouvrir un arbre change l'arbre du compte (``User.tree``) et renvoie de
nouveaux jetons : ceux de l'ancien arbre restent valables pour l'ancien arbre
seulement, une page restée ouverte ne peut donc pas écrire dans le mauvais.
"""

from __future__ import annotations

import os
from functools import wraps
from typing import Any, Callable

from flask import current_app, jsonify, request
from flask_jwt_extended import get_jwt_identity

from ...api.resources.token import get_tokens
from ...api.util import (
    abort_with_message,
    close_db,
    get_db_outside_request,
    get_tree_from_jwt_or_fail,
)
from ...auth import Tree, get_name, get_permissions, modify_user, user_db
from ...auth.const import PERM_DEL_OBJ, PERM_EDIT_TREE, PERM_IMPORT_FILE
from .. import racines_bp
from ..common import require
from . import store

MSG_LOCAL_ONLY = "Cette fonction n'existe que dans Racines installé sur un ordinateur."
MSG_LAST_TREE = (
    "C'est votre seul arbre : Racines en garde toujours un. Ouvrez ou créez un "
    "autre arbre avant de supprimer celui-ci."
)
MSG_BACKUP_FAILED = (
    "La sauvegarde de sécurité n'a pas pu être faite : l'arbre n'est pas supprimé."
)


def local_only(permissions: list[str]) -> Callable:
    """Décore une route : mode local, jeton valide et permissions."""

    def decorator(func: Callable) -> Callable:
        @wraps(func)
        def wrapper(*args, **kwargs):
            if not current_app.config.get("RACINES_LOCAL_MODE"):
                abort_with_message(403, MSG_LOCAL_ONLY, error_type="local_mode_off")
            try:
                return func(*args, **kwargs)
            except store.TreeError as exc:
                status = 404 if str(exc) == store.MSG_UNKNOWN_TREE else 422
                abort_with_message(status, str(exc), error_type="tree_refused")

        return require(permissions)(wrapper)

    return decorator


def switch_to(tree: str, user_id: str) -> dict[str, Any]:
    """Ouvre un arbre pour l'utilisatrice ; renvoie l'arbre et ses jetons."""
    store.check_exists(tree)
    name = get_name(user_id)
    modify_user(name, tree=tree)
    store.update_info(tree, opened_at=store.now())
    notify(tree)
    tokens = get_tokens(
        user_id=user_id,
        permissions=get_permissions(username=name, tree=tree),
        tree_id=tree,
        include_refresh=True,
        fresh=True,
    )
    return {"tree": store.describe(tree, current=tree), "tokens": tokens}


def notify(tree: str) -> None:
    """Prévient le lanceur : il rouvrira cet arbre au prochain démarrage."""
    callback = current_app.config.get("RACINES_ON_TREE_CHANGE")
    if callback is None:
        return
    try:
        callback(tree, store.tree_name(tree))
    except Exception:  # pylint: disable=broad-except
        # l'arbre est bien ouvert ; le compte garde aussi cette information
        current_app.logger.exception("Le lanceur n'a pas pu noter l'arbre ouvert")


def _body() -> dict[str, Any]:
    body = request.get_json(silent=True)
    return body if isinstance(body, dict) else {}


@racines_bp.route("/trees", methods=["GET"])
@racines_bp.doc(operationId="get_racines_trees")
@local_only([PERM_EDIT_TREE])
def list_trees():
    """Les arbres de l'ordinateur, l'arbre ouvert en premier."""
    store.clean_leftovers()
    return jsonify(store.list_trees(get_tree_from_jwt_or_fail()))


@racines_bp.route("/trees", methods=["POST"])
@racines_bp.doc(operationId="post_racines_trees")
@local_only([PERM_EDIT_TREE])
def create_tree():
    """Crée un arbre vide et l'ouvre. Corps : ``{"name": "…"}``."""
    name = store.check_free_name(_body().get("name"))
    tree = store.create(name, like=get_tree_from_jwt_or_fail())
    return jsonify(switch_to(tree, get_jwt_identity())), 201


@racines_bp.route("/trees/<string:tree>/open", methods=["POST"])
@racines_bp.doc(operationId="post_racines_tree_open")
@local_only([PERM_EDIT_TREE])
def open_tree(tree: str):
    """Ouvre un arbre de l'ordinateur ; renvoie les jetons de cet arbre."""
    return jsonify(switch_to(tree, get_jwt_identity()))


@racines_bp.route("/trees/<string:tree>", methods=["PUT"])
@racines_bp.doc(operationId="put_racines_tree")
@local_only([PERM_EDIT_TREE])
def rename_tree(tree: str):
    """Renomme un arbre. Corps : ``{"name": "…"}``."""
    store.check_exists(tree)
    store.rename(tree, _body().get("name"))
    current = get_tree_from_jwt_or_fail()
    if tree == current:
        notify(tree)
    return jsonify(store.describe(tree, current))


@racines_bp.route("/trees/<string:tree>", methods=["DELETE"])
@racines_bp.doc(operationId="delete_racines_tree")
@local_only([PERM_EDIT_TREE, PERM_DEL_OBJ])
def delete_tree(tree: str):
    """Supprime un arbre, après une sauvegarde complète (photos comprises).

    Si c'est l'arbre ouvert, l'arbre ouvert juste avant prend sa place et la
    réponse contient ses jetons.
    """
    from ..backup import backup_now, service

    store.check_exists(tree)
    user_id = get_jwt_identity()
    others = [t for t in store.list_trees() if t["id"] != tree]
    if not others:
        abort_with_message(409, MSG_LAST_TREE, error_type="last_tree")
    saved = None
    if not store.is_empty(tree):
        settings = {**service.get_settings(tree), "include_media": True}
        try:
            saved = backup_now(
                tree, user_id, reason="avant-suppression", settings=settings
            )
        except service.BackupSpaceError as exc:
            current_app.logger.exception("Disque plein avant une suppression")
            abort_with_message(507, str(exc))
        except Exception:  # pylint: disable=broad-except
            current_app.logger.exception("Sauvegarde avant suppression impossible")
            abort_with_message(500, MSG_BACKUP_FAILED)
    payload: dict[str, Any] = {"deleted": tree, "backup": saved["file"] if saved else None}
    if tree == get_tree_from_jwt_or_fail():
        payload.update(switch_to(others[0]["id"], user_id))
    forget(tree)
    return jsonify(payload)


def forget(tree: str) -> None:
    """Efface l'arbre et tout ce que Racines sait de lui, hors sauvegardes."""
    from ...api.search import get_search_indexer

    store.remove(tree)
    session = user_db.session  # pylint: disable=no-member
    session.query(Tree).filter_by(id=tree).delete()
    session.commit()
    try:
        get_search_indexer(tree)._delete_all()  # pylint: disable=protected-access
    except Exception:  # pylint: disable=broad-except
        current_app.logger.exception("Index de recherche non nettoyé : %s", tree)


# ---------------------------------------------------------------------------
# Ouvrir un fichier : un arbre à part
# ---------------------------------------------------------------------------


def find_opened_file(sha256: str) -> str | None:
    """L'arbre déjà créé depuis ce même fichier, s'il existe encore."""
    for tree in store.list_ids():
        if store.read_info(tree).get("source_sha256") == sha256:
            return tree
    return None


@racines_bp.route("/trees/open-file", methods=["POST"])
@racines_bp.doc(operationId="post_racines_trees_open_file")
@local_only([PERM_EDIT_TREE, PERM_IMPORT_FILE])
def open_file():
    """Ouvre un fichier (.ged, .gramps…) comme un arbre séparé.

    Champs : ``file`` ; ``name`` facultatif (par défaut, le nom du fichier) ;
    ``if_already_open`` égal à ``copy`` pour ouvrir encore une fois un fichier
    qui a déjà son arbre (sinon 409 ``already_open``). L'arbre ouvert n'est
    jamais modifié ; seul l'arbre vide du premier lancement est réutilisé.
    """
    from ..backup import start_background_backup
    from ..gedcom import routes as gedcom

    file = gedcom.uploaded_file()
    sha256 = gedcom.file_sha256(file.data)
    current = get_tree_from_jwt_or_fail()
    user_id = get_jwt_identity()
    known = find_opened_file(sha256)
    if known and request.form.get("if_already_open") != "copy":
        info = store.describe(known, current)
        abort_with_message(
            409,
            f"Ce fichier est déjà ouvert dans Racines : c'est votre arbre "
            f"« {info['name']} ». Le mieux est d'ouvrir cet arbre : vous y "
            "retrouverez aussi ce que vous avez ajouté depuis.",
            error_type="already_open",
            extra={"tree": info, "choices": ["copy"]},
        )
    wanted = request.form.get("name") or file.stem
    # l'arbre « Mon arbre » vide du premier lancement ne sert à rien d'autre
    reuse = store.is_empty(current) and store.tree_name(current) == store.DEFAULT_TREE_NAME
    if reuse:
        tree = current
        if store.clean_name(wanted) != store.DEFAULT_TREE_NAME:
            store.rename(tree, store.free_name(wanted))
    else:
        tree = store.create(store.free_name(wanted), like=current)
    try:
        report = gedcom.fill_tree(tree, user_id, file, sha256)
        store.update_info(tree, source_file=file.name, source_sha256=sha256)
    except BaseException:
        if reuse:
            store.rename(tree, store.DEFAULT_TREE_NAME)
        else:
            forget(tree)
        raise
    opened = switch_to(tree, user_id)
    # le fichier d'origine peut disparaître : l'arbre a tout de suite sa sauvegarde
    start_background_backup(tree, user_id)
    return (
        jsonify(
            {
                **opened,
                "report_id": report["id"],
                "summary": report["summary"],
                "people_imported": report["people_imported"],
                "media": report["media"]["summary"],
            }
        ),
        201,
    )


# ---------------------------------------------------------------------------
# Restaurer la sauvegarde d'un autre arbre : un arbre à part
# ---------------------------------------------------------------------------


def restore_as_new_tree(
    path: str, name: str, stores: list[str], current: str, user_id: str
) -> dict[str, Any]:
    """Crée un arbre depuis une sauvegarde et l'ouvre."""
    from ..backup import service

    tree = store.create(
        store.free_name(name), like=current, restored_from=os.path.basename(path)
    )
    try:
        db = get_db_outside_request(
            tree=tree, view_private=True, readonly=False, user_id=user_id
        )
        try:
            result = service.restore_backup(
                db, tree, store.tree_name(tree), path, stores=stores, safety=False
            )
        finally:
            close_db(db)
    except BaseException:
        forget(tree)
        raise
    return {**result, **switch_to(tree, user_id)}

