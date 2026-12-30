"""Les arbres présents sur l'ordinateur (voir ``docs/adr/0011-plusieurs-arbres.md``).

Chaque arbre est une base Gramps séparée (un dossier de ``database.path``).
L'arbre ouvert est celui du compte de l'utilisatrice (``User.tree``) : ouvrir un
autre arbre ne déplace ni ne modifie aucun fichier.

Photos : l'arbre d'origine (celui des versions 0.1 et 0.2) garde les siennes à
la racine du dossier des médias. Tout arbre créé ensuite a son propre dossier
``<médias>/<identifiant de l'arbre>/``, créé en même temps que lui : deux arbres
ne partagent jamais une photo, et l'arbre d'origine n'est pas déplacé.
"""

from __future__ import annotations

import logging
import os
import re
import shutil
import sqlite3
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

from flask import current_app
from gramps.cli.clidbman import NAME_FILE
from gramps.gen.config import config as gramps_config

from ...dbmanager import WebDbManager, _backend_cache, _name_cache
from ..common import get_data_dir, get_tree_data_dir, read_json, write_json_atomic

_LOG = logging.getLogger(__name__)

DEFAULT_TREE_NAME = "Mon arbre"
MAX_NAME_LENGTH = 80
INFO_FILE = "arbre.json"
DB_FILE = "sqlite.db"
# posé dans le dossier d'un arbre supprimé : s'il reste des fichiers (sous
# Windows, un fichier ouvert ne s'efface pas), ils ne seront jamais repris
DELETED_FILE = "supprime"
TREE_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")
OBJECT_TABLES = (
    "person",
    "family",
    "event",
    "place",
    "source",
    "citation",
    "repository",
    "media",
    "note",
    "tag",
)

MSG_UNKNOWN_TREE = "Cet arbre n'existe pas (ou plus) sur cet ordinateur."
MSG_NAME_EMPTY = "Donnez un nom à l'arbre."
MSG_NAME_TAKEN = "Vous avez déjà un arbre qui porte ce nom. Choisissez-en un autre."


class TreeError(ValueError):
    """Demande refusée ; le message est en français simple."""


# ---------------------------------------------------------------------------
# Dossiers
# ---------------------------------------------------------------------------


def trees_dir() -> Path:
    """Dossier qui contient les bases des arbres."""
    return Path(gramps_config.get("database.path"))


def tree_path(tree: str) -> Path:
    """Dossier d'un arbre ; refuse tout ce qui n'est pas un identifiant."""
    if not isinstance(tree, str) or not TREE_ID.fullmatch(tree):
        raise TreeError(MSG_UNKNOWN_TREE)
    return trees_dir() / tree


def exists(tree: Any) -> bool:
    """Vrai si l'arbre est présent (et pas en cours de suppression)."""
    try:
        path = tree_path(tree)
    except TreeError:
        return False
    return (
        (path / DB_FILE).is_file()
        and (path / NAME_FILE).is_file()
        and not (path / DELETED_FILE).exists()
    )


def check_exists(tree: Any) -> str:
    """Renvoie l'identifiant, ou lève ``TreeError``."""
    if not exists(tree):
        raise TreeError(MSG_UNKNOWN_TREE)
    return tree


def list_ids() -> list[str]:
    """Identifiants des arbres présents."""
    try:
        names = os.listdir(trees_dir())
    except OSError:
        return []
    return sorted(name for name in names if exists(name))


def _media_base() -> str | None:
    base = current_app.config.get("MEDIA_BASE_DIR") or None
    if base is None or base.startswith("s3://"):
        return None
    return base


def media_prefix(tree: str | None) -> str | None:
    """Sous-dossier des photos d'un arbre, None pour l'arbre d'origine.

    En mode local seulement : ailleurs, ``MEDIA_PREFIX_TREE`` décide.
    """
    if not tree or not current_app.config.get("RACINES_LOCAL_MODE"):
        return None
    base = _media_base()
    if base is None or not TREE_ID.fullmatch(tree):
        return None
    if os.path.isdir(os.path.join(base, tree)):
        return tree
    # dossier effacé à la main : l'arbre garde quand même son dossier à lui
    return tree if read_info(tree).get("own_media") else None


def media_dir(tree: str) -> Path | None:
    """Dossier des photos d'un arbre, None s'il n'y en a pas de réglé."""
    base = _media_base()
    if base is None:
        return None
    prefix = media_prefix(tree)
    return Path(base) / prefix if prefix else Path(base)


# ---------------------------------------------------------------------------
# Fiche d'un arbre
# ---------------------------------------------------------------------------


def now() -> str:
    """Date et heure locales, au format ISO."""
    return datetime.now().astimezone().isoformat(timespec="seconds")


def read_info(tree: str) -> dict[str, Any]:
    """Ce que Racines note sur un arbre (ouvert le, fichier d'origine…)."""
    info = read_json(os.path.join(get_tree_data_dir(tree), INFO_FILE), {})
    return info if isinstance(info, dict) else {}


def update_info(tree: str, **changes: Any) -> dict[str, Any]:
    """Complète la fiche d'un arbre."""
    info = {**read_info(tree), **changes}
    write_json_atomic(os.path.join(get_tree_data_dir(tree), INFO_FILE), info)
    return info


def tree_name(tree: str) -> str:
    """Nom affiché d'un arbre."""
    return WebDbManager(dirname=tree, create_if_missing=False).name


def download_name(tree: str | None, extension: str, what: str = "") -> str | None:
    """Nom du fichier téléchargé : « Durand.ged », « Durand - photos.zip ».

    ``None`` hors du mode local : Gramps Web garde alors ses propres noms.
    """
    if not tree or not current_app.config.get("RACINES_LOCAL_MODE"):
        return None
    name = " ".join(re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", tree_name(tree)).split())
    name = name.rstrip(". ") or "mon-arbre"
    return f"{name} - {what}{extension}" if what else f"{name}{extension}"


def _connect(tree: str) -> sqlite3.Connection:
    uri = (tree_path(tree) / DB_FILE).resolve().as_uri() + "?mode=ro"
    return sqlite3.connect(uri, uri=True, timeout=10)


def _query(tree: str, query: str) -> list[tuple]:
    try:
        connection = _connect(tree)
    except sqlite3.Error:
        return []
    try:
        return connection.execute(query).fetchall()
    except sqlite3.Error:
        return []
    finally:
        connection.close()


def count_people(tree: str) -> int | None:
    """Nombre de personnes, lu directement (sans ouvrir l'arbre)."""
    rows = _query(tree, "SELECT COUNT(*) FROM person")
    return rows[0][0] if rows else None


def signature(tree: str) -> str | None:
    """Empreinte rapide du contenu : change dès qu'une fiche change.

    Nombre de fiches et date de la dernière modification, table par table.
    """
    rows = _query(
        tree,
        " UNION ALL ".join(
            f"SELECT '{table}', COUNT(*), COALESCE(MAX(change), 0) FROM {table}"
            for table in OBJECT_TABLES
        ),
    )
    if not rows:
        return None
    return ";".join(f"{name}:{count}:{change}" for name, count, change in rows)


def is_empty(tree: str) -> bool:
    """Vrai si l'arbre ne contient encore aucune fiche."""
    rows = _query(
        tree,
        " UNION ALL ".join(f"SELECT COUNT(*) FROM {t}" for t in OBJECT_TABLES if t != "tag"),
    )
    return bool(rows) and not any(count for (count,) in rows)


def last_change(tree: str) -> str | None:
    """Date de la dernière modification d'une fiche."""
    rows = _query(
        tree,
        "SELECT MAX(m) FROM ("
        + " UNION ALL ".join(f"SELECT MAX(change) AS m FROM {t}" for t in OBJECT_TABLES)
        + ")",
    )
    if not rows or not rows[0][0]:
        return None
    return datetime.fromtimestamp(rows[0][0]).astimezone().isoformat(timespec="seconds")


def describe(tree: str, current: str | None = None) -> dict[str, Any]:
    """Ce que l'écran « Mes arbres » montre d'un arbre."""
    info = read_info(tree)
    return {
        "id": tree,
        "name": tree_name(tree),
        "people": count_people(tree),
        "current": tree == current,
        "opened_at": info.get("opened_at"),
        "changed_at": last_change(tree),
        "source_file": info.get("source_file"),
        "merged_from": info.get("merged_from"),
    }


def list_trees(current: str | None = None) -> list[dict[str, Any]]:
    """Tous les arbres, l'arbre ouvert puis les plus récemment ouverts."""
    found = [describe(tree, current) for tree in list_ids()]
    found.sort(key=lambda t: t["name"].casefold())
    found.sort(key=lambda t: t["opened_at"] or "", reverse=True)
    found.sort(key=lambda t: not t["current"])
    return found


# ---------------------------------------------------------------------------
# Noms
# ---------------------------------------------------------------------------


def clean_name(name: Any) -> str:
    """Nom propre à l'affichage, ou ``TreeError``."""
    if not isinstance(name, str):
        raise TreeError(MSG_NAME_EMPTY)
    text = re.sub(r"[\x00-\x1f\x7f\s]+", " ", name).strip()
    if not text:
        raise TreeError(MSG_NAME_EMPTY)
    if len(text) > MAX_NAME_LENGTH:
        raise TreeError(f"Ce nom est trop long ({MAX_NAME_LENGTH} caractères au plus).")
    return text


def _taken_names(except_tree: str | None = None) -> set[str]:
    return {tree_name(t).casefold() for t in list_ids() if t != except_tree}


def free_name(name: str) -> str:
    """Le nom demandé, suivi de (2), (3)… s'il est déjà pris."""
    base = re.sub(r"[\x00-\x1f\x7f\s]+", " ", name).strip()[: MAX_NAME_LENGTH - 6]
    base = base.strip() or DEFAULT_TREE_NAME
    taken = _taken_names()
    candidate, number = base, 1
    while candidate.casefold() in taken:
        number += 1
        candidate = f"{base} ({number})"
    return candidate


def check_free_name(name: Any, except_tree: str | None = None) -> str:
    """Nom valable et pas encore pris, ou ``TreeError``."""
    text = clean_name(name)
    if text.casefold() in _taken_names(except_tree):
        raise TreeError(MSG_NAME_TAKEN)
    return text


# ---------------------------------------------------------------------------
# Créer, renommer, supprimer
# ---------------------------------------------------------------------------


def create(name: str, like: str | None = None, **info: Any) -> str:
    """Crée un arbre vide, avec son dossier de photos ; renvoie son identifiant.

    ``like`` : l'arbre dont on reprend les réglages de sauvegarde (disque
    externe, nombre de sauvegardes gardées…).
    """
    from ..backup import service as backup  # import tardif : évite un cycle

    tree = str(uuid.uuid4())
    try:
        WebDbManager(
            dirname=tree,
            name=name,
            create_if_missing=True,
            ignore_lock=current_app.config["IGNORE_DB_LOCK"],
        )
        base = _media_base()
        if base is not None and current_app.config.get("RACINES_LOCAL_MODE"):
            os.makedirs(os.path.join(base, tree), exist_ok=True)
            info["own_media"] = True
        update_info(tree, created_at=now(), **info)
        if like:
            backup.copy_settings(like, tree)
    except BaseException:
        remove(tree)
        raise
    _LOG.info("Arbre créé : « %s » (%s)", name, tree)
    return tree


def rename(tree: str, name: Any) -> str:
    """Renomme un arbre ; renvoie le nom retenu."""
    text = check_free_name(name, except_tree=tree)
    WebDbManager(dirname=tree, create_if_missing=False).rename_database(text)
    return text


def _remove_folder(path: Path, attempts: int = 5) -> bool:
    """Efface un dossier ; réessaie un peu si Windows tient un fichier ouvert."""
    for attempt in range(attempts):
        shutil.rmtree(path, ignore_errors=True)
        if not path.exists():
            return True
        time.sleep(0.05 * (attempt + 1))
    _LOG.warning("Dossier pas entièrement effacé pour l'instant : %s", path)
    return False


def _own_files(tree: str) -> list[Path]:
    """Photos de l'arbre d'origine : celles que ses fiches citent.

    Elles sont à la racine du dossier des médias, à côté des dossiers des
    autres arbres : on n'efface que ce que cet arbre cite, jamais un dossier.
    """
    base = media_dir(tree)
    if base is None:
        return []
    root = base.resolve()
    others = {root / other for other in list_ids() if other != tree}
    found = []
    for (path,) in _query(tree, "SELECT path FROM media"):
        if not path or os.path.isabs(path) or re.match(r"^[A-Za-z]:|^[\\/]", path):
            continue  # hors du dossier de Racines : fichier de l'utilisatrice
        target = (root / path).resolve()
        if root not in target.parents or others & set(target.parents):
            continue
        if target.is_file():
            found.append(target)
    return found


def remove(tree: str) -> None:
    """Efface un arbre, ses photos et ses fichiers de travail.

    La sauvegarde de sécurité est faite avant, par l'appelant. Les
    sauvegardes ne sont jamais effacées.
    """
    path = tree_path(tree)
    prefix = media_prefix(tree)
    files = [] if prefix else (_own_files(tree) if exists(tree) else [])
    media = media_dir(tree)
    if path.is_dir():
        (path / DELETED_FILE).write_text(now(), encoding="utf-8")
        try:
            (path / NAME_FILE).unlink(missing_ok=True)
        except OSError:
            _LOG.warning("Nom de l'arbre supprimé encore présent : %s", path)
    # l'arbre n'est plus visible à partir d'ici, même si l'effacement traîne
    key = os.path.join(gramps_config.get("database.path"), tree)
    _name_cache.pop(key, None)
    _backend_cache.pop(key, None)
    if prefix and media is not None:
        _remove_folder(media)
    for file in files:
        try:
            file.unlink()
        except OSError:
            _LOG.warning("Photo non effacée : %s", file)
    for folder in (
        Path(get_tree_data_dir(tree)),
        Path(get_data_dir()) / re.sub(r"[^A-Za-z0-9_.-]", "_", tree),
    ):
        if not folder.is_dir():
            continue
        for child in folder.iterdir():
            if child.name == "sauvegardes":
                continue  # sauvegardes rangées avec l'arbre : on les garde
            if child.is_dir():
                _remove_folder(child)
            else:
                child.unlink(missing_ok=True)
        try:
            folder.rmdir()
        except OSError:
            pass
    _remove_folder(path)
    _LOG.info("Arbre supprimé : %s", tree)


def clean_leftovers() -> list[str]:
    """Efface ce qui reste d'arbres supprimés (fichiers alors ouverts)."""
    cleaned = []
    root = trees_dir()
    try:
        names = os.listdir(root)
    except OSError:
        return []
    for name in names:
        if TREE_ID.fullmatch(name) and (root / name / DELETED_FILE).is_file():
            if _remove_folder(root / name, attempts=1):
                cleaned.append(name)
    return cleaned
