"""Sauvegarde automatique de l'arbre dans un fichier ZIP.

Contenu du ZIP :

- ``manifeste.json`` : version, date, raison, nombre de personnes, familles…,
  liste des fichiers avec leur taille et leur empreinte SHA-256 ;
- ``arbre.gramps`` : l'arbre complet au format Gramps XML (export existant de
  Gramps, sans filtre) — c'est lui qui sert à la restauration ;
- ``arbre-gedcom7.ged`` : le même arbre en GEDCOM 7 (exporteur de Gramps Web),
  lisible par les autres logiciels de généalogie ;
- ``medias/…`` : les photos et documents, si l'option est cochée.

Le ZIP est écrit sous un nom temporaire, vérifié (CRC et empreintes), puis
renommé : un fichier ``racines-*.zip`` est donc toujours complet. Seules les
``keep`` sauvegardes les plus récentes sont gardées dans chaque dossier.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import tempfile
import threading
import zipfile
from datetime import datetime, timedelta
from typing import Any, Callable

import gramps_gedcom7
from flask import current_app
from gramps.gen.const import ENV
from gramps.gen.db.base import DbReadBase

from ...api.backup import _export_xml
from ...api.file import LocalFileHandler
from ...api.media import get_media_handler
from ...api.resources.restore import (
    apply_reset_changeset,
    compute_reset_changeset,
    load_backup_db,
    summarize_changeset,
)
from ...const import GRAMPS_OBJECT_PLURAL, VERSION
from ..common import get_tree_data_dir, read_json, write_json_atomic
from . import drives

FORMAT = "racines-sauvegarde"
FORMAT_VERSION = 1
MANIFEST_NAME = "manifeste.json"
DATA_NAME = "arbre.gramps"
GEDCOM_NAME = "arbre-gedcom7.ged"
MEDIA_PREFIX = "medias/"
SETTINGS_FILE = "sauvegarde-reglages.json"
STATE_FILE = "sauvegarde-etat.json"
FILE_PATTERN = re.compile(r"racines-\d{8}-\d{6}(-[a-z0-9]+)*\.zip")
REASON_PATTERN = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")
MAX_MANIFEST_BYTES = 4 * 1024 * 1024
DAILY_INTERVAL = timedelta(hours=24)

DEFAULT_SETTINGS: dict[str, Any] = {
    "daily": True,
    "keep": 30,
    "local_dir": None,  # remplacé par <dossier de données>/<arbre>/sauvegardes
    "external_dir": None,
    "include_media": True,
}

# une seule sauvegarde ou restauration à la fois dans ce processus
LOCK = threading.Lock()


class BackupFileError(ValueError):
    """The file is not a valid Racines backup. The message is in French."""


# ---------------------------------------------------------------------------
# Réglages
# ---------------------------------------------------------------------------


def _settings_path(tree: str) -> str:
    return os.path.join(get_tree_data_dir(tree), SETTINGS_FILE)


CONFIG_BACKUP_DIR = "RACINES_BACKUP_DIR"


def default_local_dir(tree: str) -> str:
    """Return the default backup folder of a tree.

    The ``RACINES_BACKUP_DIR`` option (set by the Windows launcher to
    ``%LOCALAPPDATA%\\Racines\\sauvegardes``) wins; otherwise a folder of the
    tree's data directory.
    """
    configured = current_app.config.get(CONFIG_BACKUP_DIR)
    if configured:
        return str(configured)
    return os.path.join(get_tree_data_dir(tree), "sauvegardes")


def get_settings(tree: str) -> dict[str, Any]:
    """Return the backup settings of a tree, with defaults filled in."""
    stored = read_json(_settings_path(tree), {})
    settings = dict(DEFAULT_SETTINGS)
    if isinstance(stored, dict):
        try:
            settings.update(validate_settings(stored))
        except ValueError:
            pass  # fichier abîmé : on repart des réglages par défaut
    if not settings["local_dir"]:
        settings["local_dir"] = default_local_dir(tree)
    return settings


def validate_settings(changes: Any) -> dict[str, Any]:
    """Return the validated changes, or raise ValueError with a French message."""
    if not isinstance(changes, dict):
        raise ValueError("Les réglages doivent être un objet JSON.")
    unknown = set(changes) - set(DEFAULT_SETTINGS)
    if unknown:
        raise ValueError(f"Réglage inconnu : {', '.join(sorted(unknown))}.")
    valid: dict[str, Any] = {}
    for key in ("daily", "include_media"):
        if key in changes:
            if not isinstance(changes[key], bool):
                raise ValueError(f"« {key} » doit valoir vrai ou faux.")
            valid[key] = changes[key]
    if "keep" in changes:
        keep = changes["keep"]
        if isinstance(keep, bool) or not isinstance(keep, int) or not 1 <= keep <= 365:
            raise ValueError("Le nombre de sauvegardes à garder doit être entre 1 et 365.")
        valid["keep"] = keep
    for key in ("local_dir", "external_dir"):
        if key in changes:
            value = changes[key]
            if value in (None, ""):
                valid[key] = None
                continue
            if not isinstance(value, str) or not _is_absolute(value) or "\0" in value:
                raise ValueError(
                    "Le dossier de sauvegarde doit être un chemin complet, "
                    "par exemple E:\\Racines-sauvegardes."
                )
            valid[key] = value
    return valid


def _is_absolute(path: str) -> bool:
    # chemins Windows (E:\…) acceptés aussi quand l'API tourne sous Linux
    return os.path.isabs(path) or bool(re.match(r"^[A-Za-z]:[\\/]", path))


def update_settings(tree: str, changes: Any) -> dict[str, Any]:
    """Validate and save changes to the settings; return the new settings."""
    valid = validate_settings(changes)
    stored = read_json(_settings_path(tree), {})
    if not isinstance(stored, dict):
        stored = {}
    try:
        stored = validate_settings(stored)
    except ValueError:
        stored = {}
    stored.update(valid)
    write_json_atomic(_settings_path(tree), stored)
    return get_settings(tree)


def get_state(tree: str) -> dict[str, Any]:
    """Return the date and file of the last backup."""
    state = read_json(os.path.join(get_tree_data_dir(tree), STATE_FILE), {})
    return state if isinstance(state, dict) else {}


def last_backup(tree: str) -> str | None:
    """Return the ISO date of the last successful backup, or None."""
    return get_state(tree).get("last_backup")


def is_due(tree: str, now: datetime | None = None) -> bool:
    """Return whether the daily backup should run now."""
    settings = get_settings(tree)
    if not settings["daily"]:
        return False
    last = last_backup(tree)
    if not last:
        return True
    try:
        last_date = datetime.fromisoformat(last)
    except ValueError:
        return True
    now = now or datetime.now().astimezone()
    return now - last_date >= DAILY_INTERVAL


# ---------------------------------------------------------------------------
# Écriture
# ---------------------------------------------------------------------------


def _sha256(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _counts(db: DbReadBase) -> dict[str, int]:
    return {
        plural: getattr(db, f"get_number_of_{plural}")()
        for plural in GRAMPS_OBJECT_PLURAL.values()
    }


def _media_files(db: DbReadBase, tree: str) -> tuple[list[tuple[str, str]], list[str]]:
    """Return (file path, name in the ZIP) of the media files, and the missing."""
    handler = get_media_handler(db, tree=tree)
    files, missing, seen = [], [], set()
    for media in db.iter_media():
        file_handler = handler.get_file_handler(media.handle, db_handle=db)
        if not isinstance(file_handler, LocalFileHandler) or not file_handler.file_exists():
            missing.append(media.gramps_id)
            continue
        arcname = MEDIA_PREFIX + file_handler.path_rel.replace(os.sep, "/").lstrip("/")
        if arcname in seen:
            continue
        seen.add(arcname)
        files.append((file_handler.path_abs, arcname))
    return files, missing


def _new_file_name(directory: str, now: datetime, reason: str | None) -> str:
    base = f"racines-{now:%Y%m%d-%H%M%S}"
    if reason:
        base += f"-{reason}"
    # toujours un numéro plus grand que les existants, même si une sauvegarde
    # de la même seconde a été supprimée entre-temps par la rotation
    pattern = re.compile(re.escape(base) + r"(?:-(\d+))?\.zip")
    counters = [
        int(match.group(1) or 1)
        for match in map(pattern.fullmatch, os.listdir(directory))
        if match
    ]
    if not counters:
        return f"{base}.zip"
    return f"{base}-{max(counters) + 1}.zip"


def verify_zip(path: str) -> dict[str, Any]:
    """Check a backup ZIP (CRC, manifest, checksums) and return its manifest."""
    try:
        with zipfile.ZipFile(path) as archive:
            bad = archive.testzip()
            if bad is not None:
                raise BackupFileError(f"Le fichier {bad} de la sauvegarde est abîmé.")
            manifest = _read_manifest(archive)
            names = set(archive.namelist())
            for entry in manifest.get("files", []):
                if entry["name"] not in names:
                    raise BackupFileError("La sauvegarde est incomplète.")
                digest = hashlib.sha256()
                with archive.open(entry["name"]) as member:
                    for chunk in iter(lambda: member.read(1024 * 1024), b""):
                        digest.update(chunk)
                if digest.hexdigest() != entry["sha256"]:
                    raise BackupFileError("La sauvegarde est abîmée.")
    except (zipfile.BadZipFile, OSError, KeyError, TypeError) as exc:
        raise BackupFileError("Ce fichier n'est pas une sauvegarde lisible.") from exc
    if DATA_NAME not in names:
        raise BackupFileError("La sauvegarde ne contient pas l'arbre.")
    return manifest


def _read_manifest(archive: zipfile.ZipFile) -> dict[str, Any]:
    try:
        info = archive.getinfo(MANIFEST_NAME)
    except KeyError as exc:
        raise BackupFileError("Ce fichier n'est pas une sauvegarde Racines.") from exc
    if info.file_size > MAX_MANIFEST_BYTES:
        raise BackupFileError("Ce fichier n'est pas une sauvegarde Racines.")
    try:
        manifest = json.loads(archive.read(info))
    except ValueError as exc:
        raise BackupFileError("Ce fichier n'est pas une sauvegarde Racines.") from exc
    if not isinstance(manifest, dict) or manifest.get("format") != FORMAT:
        raise BackupFileError("Ce fichier n'est pas une sauvegarde Racines.")
    if not isinstance(manifest.get("format_version"), int) or manifest[
        "format_version"
    ] > FORMAT_VERSION:
        raise BackupFileError(
            "Cette sauvegarde vient d'une version plus récente de Racines."
        )
    if not isinstance(manifest.get("files", []), list):
        raise BackupFileError("Ce fichier n'est pas une sauvegarde Racines.")
    return manifest


def read_manifest(path: str) -> dict[str, Any]:
    """Return the manifest of a backup without checking its contents."""
    try:
        with zipfile.ZipFile(path) as archive:
            return _read_manifest(archive)
    except (zipfile.BadZipFile, OSError) as exc:
        raise BackupFileError("Ce fichier n'est pas une sauvegarde lisible.") from exc


def _write_zip(
    target_path: str,
    members: list[tuple[str, str]],
    manifest: dict[str, Any],
) -> dict[str, Any]:
    """Write the ZIP atomically and verify it; return its manifest."""
    directory = os.path.dirname(target_path)
    os.makedirs(directory, exist_ok=True)
    fd, partial = tempfile.mkstemp(prefix=".racines-", suffix=".part", dir=directory)
    os.close(fd)
    try:
        with zipfile.ZipFile(partial, "w", allowZip64=True) as archive:
            for path, arcname in members:
                # les fichiers déjà compressés (.gramps, photos) sont stockés tels quels
                compress = (
                    zipfile.ZIP_DEFLATED
                    if arcname.endswith((".ged", ".txt", ".json"))
                    else zipfile.ZIP_STORED
                )
                archive.write(path, arcname, compress_type=compress)
            archive.writestr(
                MANIFEST_NAME,
                json.dumps(manifest, ensure_ascii=False, indent=2),
                compress_type=zipfile.ZIP_DEFLATED,
            )
        with open(partial, "rb") as f:
            os.fsync(f.fileno())
        verify_zip(partial)
        os.replace(partial, target_path)
    except BaseException:
        if os.path.exists(partial):
            os.remove(partial)
        raise
    return manifest


def _copy_verified(source: str, directory: str) -> str:
    """Copy a backup into another folder atomically and verify the copy."""
    os.makedirs(directory, exist_ok=True)
    target = os.path.join(directory, os.path.basename(source))
    fd, partial = tempfile.mkstemp(prefix=".racines-", suffix=".part", dir=directory)
    os.close(fd)
    try:
        shutil.copyfile(source, partial)
        verify_zip(partial)
        os.replace(partial, target)
    except BaseException:
        if os.path.exists(partial):
            os.remove(partial)
        raise
    return target


_COUNTER = re.compile(r"-(\d+)$")


def sort_key(name: str) -> tuple[str, int, str]:
    """Return a key that orders backup names from oldest to newest.

    ``racines-20261220-101500-2.zip`` (second backup of that second) comes
    after ``racines-20261220-101500.zip``.
    """
    stem = name[len("racines-") : -len(".zip")]
    stamp, rest = stem[:15], stem[15:]
    counter = _COUNTER.search(rest)
    return stamp, int(counter.group(1)) if counter else 1, name


def rotate(directory: str, keep: int, protect: str | None = None) -> list[str]:
    """Delete all but the ``keep`` newest backups in a folder; return deleted."""
    names = sorted(
        (name for name in os.listdir(directory) if FILE_PATTERN.fullmatch(name)),
        key=sort_key,
        reverse=True,
    )
    deleted = []
    kept = 0
    for name in names:
        if name == protect or kept < keep:
            kept += 1
            continue
        try:
            os.remove(os.path.join(directory, name))
            deleted.append(name)
        except OSError:
            pass
    return deleted


def run_backup(
    db: DbReadBase,
    tree: str,
    tree_name: str,
    reason: str | None = None,
    settings: dict[str, Any] | None = None,
    now: datetime | None = None,
    gedcom_exporter: Callable = gramps_gedcom7.export_gedcom,
) -> dict[str, Any]:
    """Back up the tree; return the file, size, date and destinations.

    ``db`` must see private records. Requires the app context.
    """
    if reason is not None and not REASON_PATTERN.fullmatch(reason):
        raise ValueError("Invalid reason")
    settings = settings or get_settings(tree)
    now = now or datetime.now().astimezone()
    warnings: list[str] = []
    with LOCK, tempfile.TemporaryDirectory(prefix="racines-sauvegarde-") as tmp:
        data_path = os.path.join(tmp, DATA_NAME)
        _export_xml(db, data_path, user=None)
        members = [(data_path, DATA_NAME)]
        gedcom_path = os.path.join(tmp, GEDCOM_NAME)
        try:
            gedcom_exporter(db, gedcom_path)
            members.append((gedcom_path, GEDCOM_NAME))
        except Exception:  # pylint: disable=broad-except
            current_app.logger.exception("GEDCOM 7 export failed during backup")
            warnings.append(
                "La copie au format GEDCOM 7 n'a pas pu être faite ; "
                "l'arbre complet est bien sauvegardé."
            )
        media_info: dict[str, Any] = {"included": settings["include_media"]}
        if settings["include_media"]:
            media_files, missing = _media_files(db, tree)
            members.extend(media_files)
            media_info.update(count=len(media_files), missing=missing)
            if missing:
                warnings.append(
                    f"{len(missing)} photo(s) ou document(s) introuvable(s) "
                    "n'ont pas pu être sauvegardé(s)."
                )
        manifest = {
            "format": FORMAT,
            "format_version": FORMAT_VERSION,
            "created_at": now.isoformat(timespec="seconds"),
            "reason": reason,
            "versions": {"racines_api": VERSION, "gramps": ENV["VERSION"]},
            "tree": {"id": tree, "name": tree_name},
            "counts": _counts(db),
            "media": media_info,
            "files": [
                {"name": arcname, "size": os.path.getsize(path), "sha256": _sha256(path)}
                for path, arcname in members
            ],
            "warnings": warnings,
        }
        local_dir = settings["local_dir"]
        os.makedirs(local_dir, exist_ok=True)
        name = _new_file_name(local_dir, now, reason)
        local_path = os.path.join(local_dir, name)
        _write_zip(local_path, members, manifest)
    destinations = [local_path]
    rotate(local_dir, settings["keep"], protect=name)
    external = settings.get("external_dir")
    if external:
        if drives.is_available(external):
            try:
                destinations.append(_copy_verified(local_path, external))
                rotate(external, settings["keep"], protect=name)
            except (OSError, BackupFileError):
                current_app.logger.exception("Copy to the external disk failed")
                warnings.append(
                    "La copie sur le disque externe a échoué. "
                    "Vérifiez qu'il n'est pas plein."
                )
        else:
            warnings.append(
                "Le disque externe n'est pas branché : la copie sera faite "
                "à la prochaine sauvegarde."
            )
    write_json_atomic(
        os.path.join(get_tree_data_dir(tree), STATE_FILE),
        {"last_backup": manifest["created_at"], "last_file": name},
    )
    return {
        "file": name,
        "size": os.path.getsize(local_path),
        "created_at": manifest["created_at"],
        "destinations": destinations,
        "counts": manifest["counts"],
        "warnings": warnings,
    }


# ---------------------------------------------------------------------------
# Liste et restauration
# ---------------------------------------------------------------------------


def _locations(settings: dict[str, Any]) -> list[tuple[str, str]]:
    locations = [("local", settings["local_dir"])]
    external = settings.get("external_dir")
    if external and os.path.isdir(external):
        locations.append(("external", external))
    return locations


def list_backups(tree: str) -> list[dict[str, Any]]:
    """Return the backups of the tree on the PC and the external disk, newest first."""
    settings = get_settings(tree)
    backups = []
    for location, directory in _locations(settings):
        if not os.path.isdir(directory):
            continue
        for name in os.listdir(directory):
            if not FILE_PATTERN.fullmatch(name):
                continue
            path = os.path.join(directory, name)
            entry: dict[str, Any] = {
                "file": name,
                "location": location,
                "path": path,
                "size": os.path.getsize(path),
            }
            try:
                manifest = read_manifest(path)
            except BackupFileError:
                entry.update(valid=False, created_at=None, counts=None, reason=None)
            else:
                entry.update(
                    valid=True,
                    created_at=manifest.get("created_at"),
                    counts=manifest.get("counts"),
                    reason=manifest.get("reason"),
                )
            backups.append(entry)
    backups.sort(
        key=lambda b: (sort_key(b["file"]), b["location"] == "local"), reverse=True
    )
    return backups


def find_backup(tree: str, file_name: str, location: str | None = None) -> str:
    """Return the path of a listed backup, or raise BackupFileError."""
    if not isinstance(file_name, str) or not FILE_PATTERN.fullmatch(file_name):
        raise BackupFileError("Cette sauvegarde n'existe pas.")
    for place, directory in _locations(get_settings(tree)):
        if location and place != location:
            continue
        path = os.path.join(directory, file_name)
        if os.path.isfile(path):
            return path
    raise BackupFileError("Cette sauvegarde n'existe pas.")


def restore_backup(
    db_write: DbReadBase,
    tree: str,
    tree_name: str,
    file_path: str,
) -> dict[str, Any]:
    """Replace the tree with a backup, after a safety backup of the current tree.

    ``db_write`` is the writable database of the tree.
    """
    verify_zip(file_path)
    with tempfile.TemporaryDirectory(prefix="racines-restauration-") as tmp:
        # copie d'abord : la rotation de la sauvegarde de sécurité pourrait
        # supprimer le fichier choisi
        copy = os.path.join(tmp, "a-restaurer.zip")
        shutil.copyfile(file_path, copy)
        safety = run_backup(db_write, tree, tree_name, reason="avant-restauration")
        data_path = os.path.join(tmp, DATA_NAME)
        with zipfile.ZipFile(copy) as archive, archive.open(DATA_NAME) as source, open(
            data_path, "wb"
        ) as target:
            shutil.copyfileobj(source, target)
        with LOCK:
            backup_db = load_backup_db(file_name=data_path, extension="gramps")
            try:
                changeset = compute_reset_changeset(db_write, backup_db)
            finally:
                backup_db.close()
            summary = summarize_changeset(db_write, changeset)
            apply_reset_changeset(db_write, changeset)
    return {
        "restored": os.path.basename(file_path),
        "safety_backup": safety["file"],
        "changes": summary,
        "counts": _counts(db_write),
    }
