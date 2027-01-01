"""Sauvegarde automatique de l'arbre (voir ``docs/adr/0006-sauvegardes.md``).

Une sauvegarde est un fichier ``racines-AAAAMMJJ-HHMMSS[-raison].zip`` qui
contient :

- ``manifeste.json`` : version, date, raison, arbre, nombre de personnes,
  familles…, liste des fichiers du ZIP avec leur taille et leur empreinte
  SHA-256, et liste des photos et documents (chemin, taille, empreinte) ;
- ``arbre.gramps`` : l'arbre complet au format Gramps XML (export existant de
  Gramps, sans filtre) — c'est lui qui sert à la restauration ;
- ``arbre-gedcom7.ged`` : le même arbre en GEDCOM 7, lisible par les autres
  logiciels de généalogie ;
- ``origines.json``, pour un arbre réuni : de quel arbre vient chacun.

Les photos et documents ne sont pas recopiés dans chaque ZIP : ils sont rangés
une seule fois, par empreinte, dans le dossier ``racines-medias`` à côté des
ZIP (format 2). Une photo qui ne change pas n'occupe donc qu'une place, quel
que soit le nombre de sauvegardes. Les sauvegardes du format 1 (médias dans le
ZIP) restent lisibles et restaurables.

Toutes les écritures sont atomiques et portables (Windows compris) : fichier
temporaire ouvert en écriture, ``flush`` + ``fsync`` sur ce même descripteur,
vérification, puis ``os.replace``. Un fichier ``racines-*.zip`` est donc
toujours complet.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import shutil
import tempfile
import threading
import time
import zipfile
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, BinaryIO, Callable, Iterable

import gramps_gedcom7
from flask import current_app
from gramps.gen.const import ENV
from gramps.gen.db.base import DbReadBase

from ...api.backup import _export_xml
from ...api.file import LocalFileHandler
from ...api.media import MediaHandlerLocal, get_media_handler
from ...api.resources.restore import (
    apply_reset_changeset,
    compute_reset_changeset,
    load_backup_db,
    summarize_changeset,
)
from ...const import GRAMPS_OBJECT_PLURAL, VERSION
from ..common import get_tree_data_dir, read_json, write_json_atomic
from ..reunion import origins
from ..trees.store import is_empty, signature
from . import drives

_LOG = logging.getLogger(__name__)

FORMAT = "racines-sauvegarde"
FORMAT_VERSION = 2
MANIFEST_NAME = "manifeste.json"
DATA_NAME = "arbre.gramps"
GEDCOM_NAME = "arbre-gedcom7.ged"
ORIGINS_NAME = "origines.json"
MEDIA_PREFIX = "medias/"  # format 1 : médias dans le ZIP
MEDIA_STORE = "racines-medias"  # format 2 : médias partagés, par empreinte
EXTERNAL_FOLDER = "Racines-sauvegardes"
SETTINGS_FILE = "sauvegarde-reglages.json"
STATE_FILE = "sauvegarde-etat.json"
HASH_CACHE_FILE = "sauvegarde-empreintes.json"
FILE_PATTERN = re.compile(r"racines-\d{8}-\d{6}(-[a-z0-9]+)*\.zip")
REASON_PATTERN = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")
BLOB_PATTERN = re.compile(r"[0-9a-f]{64}")
PART_PATTERN = re.compile(r"\.racines-.*\.part")
MAX_MANIFEST_BYTES = 64 * 1024 * 1024
DAILY_INTERVAL = timedelta(hours=24)
DAILY = "quotidienne"  # catégorie des sauvegardes sans raison

# Politique de conservation (voir l'ADR 0006)
EVENT_KEEP = 10  # sauvegardes gardées par raison (avant-import, avant-fusion…)
EVENT_MIN_AGE = timedelta(days=30)  # et toutes celles de moins de 30 jours
# une sauvegarde « avant-fusion » sert pour toutes les fusions de la séance
MERGE_SESSION = timedelta(minutes=15)
# raisons dont une sauvegarde récente resert
BEFORE_DELETION = "avant-suppression-fiche"
SESSION_REASONS = ("avant-fusion", BEFORE_DELETION)
# un fichier temporaire ou un média non référencé plus récent que ceci
# appartient peut-être à une sauvegarde en cours : on n'y touche pas
STALE_AFTER = timedelta(hours=6)
FREE_SPACE_MARGIN = 200 * 1024 * 1024
CHUNK = 1024 * 1024

DEFAULT_SETTINGS: dict[str, Any] = {
    "daily": True,
    "keep": 30,
    "local_dir": None,  # RACINES_BACKUP_DIR, sinon <données>/<arbre>/sauvegardes
    "external_dir": None,
    "include_media": True,
}

# une seule sauvegarde ou restauration à la fois dans ce processus
LOCK = threading.Lock()


class BackupFileError(ValueError):
    """The file is not a valid Racines backup. The message is in French."""


class BackupSpaceError(OSError):
    """Not enough free space. The message is in French."""


# ---------------------------------------------------------------------------
# Écritures atomiques portables
# ---------------------------------------------------------------------------


def fsync_dir(directory: str) -> None:
    """Flush a folder entry to disk (POSIX only; Windows cannot open folders)."""
    if os.name == "nt":
        return
    try:
        fd = os.open(directory, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def atomic_write(
    target: str,
    writer: Callable[[BinaryIO], Any],
    check: Callable[[str], Any] | None = None,
    overwrite: bool = True,
) -> Any:
    """Write ``target`` atomically; return what ``writer`` returns.

    ``writer`` gets the temporary file opened for writing. The data is flushed
    and ``fsync``-ed on that same (writable) descriptor — Windows refuses
    ``fsync`` on a read-only one — then ``check`` may verify the temporary
    file before it is renamed. With ``overwrite=False`` an existing target is
    left untouched (``FileExistsError``).
    """
    directory = os.path.dirname(target) or "."
    os.makedirs(directory, exist_ok=True)
    fd, partial = tempfile.mkstemp(prefix=".racines-", suffix=".part", dir=directory)
    try:
        with os.fdopen(fd, "wb") as f:
            result = writer(f)
            f.flush()
            os.fsync(f.fileno())
        if check is not None:
            check(partial)
        if not overwrite and os.path.lexists(target):
            raise FileExistsError(target)
        os.replace(partial, target)
    except BaseException:
        if os.path.exists(partial):
            os.remove(partial)
        raise
    fsync_dir(directory)
    return result


def _copy_from(source: str) -> Callable[[BinaryIO], str]:
    """Return a writer that copies ``source`` and returns its SHA-256."""

    def writer(out: BinaryIO) -> str:
        digest = hashlib.sha256()
        with open(source, "rb") as src:
            for chunk in iter(lambda: src.read(CHUNK), b""):
                digest.update(chunk)
                out.write(chunk)
        return digest.hexdigest()

    return writer


def _sha256(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(CHUNK), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _write_state(path: str, data: Any, attempts: int = 5) -> None:
    """Write a JSON state file; retry briefly if Windows holds it open."""
    for attempt in range(attempts):
        try:
            write_json_atomic(path, data)
            return
        except PermissionError:
            if attempt == attempts - 1:
                raise
            time.sleep(0.05 * (attempt + 1))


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


MSG_BAD_DIR = (
    "Le dossier de sauvegarde doit être un chemin complet, "
    "par exemple E:\\Racines-sauvegardes."
)
MSG_SYSTEM_DIR = "Ce dossier appartient au système : choisissez-en un autre."
_WINDOWS_PATH = re.compile(r"^[A-Za-z]:[\\/]")
_WINDOWS_SYSTEM = (
    "windows",
    "program files",
    "program files (x86)",
    "programdata",
    "$recycle.bin",
    "system volume information",
    "recovery",
)
_POSIX_SYSTEM = (
    "bin",
    "boot",
    "dev",
    "etc",
    "lib",
    "lib64",
    "proc",
    "root",
    "run",
    "sbin",
    "sys",
    "usr",
    "var",
)


def validate_dir(value: Any) -> str:
    """Return a backup folder path, or raise ValueError with a French message.

    Only absolute paths (``E:\\…``, ``\\\\serveur\\partage\\…`` or ``/…``)
    without ``..`` are accepted, and never a system folder.
    """
    if not isinstance(value, str) or not value or "\0" in value or len(value) > 1000:
        raise ValueError(MSG_BAD_DIR)
    if any(ord(c) < 32 for c in value):
        raise ValueError(MSG_BAD_DIR)
    windows = bool(_WINDOWS_PATH.match(value)) or value.startswith("\\\\")
    if not windows and not value.startswith("/"):
        raise ValueError(MSG_BAD_DIR)
    parts = [p for p in re.split(r"[\\/]+", value) if p]
    if any(p in (".", "..") for p in parts):
        raise ValueError(MSG_BAD_DIR)
    if windows:
        if value.startswith("\\\\"):
            if len(parts) < 2:  # \\serveur\partage au minimum
                raise ValueError(MSG_BAD_DIR)
        else:
            first = parts[1].lower() if len(parts) > 1 else ""
            if first in _WINDOWS_SYSTEM:
                raise ValueError(MSG_SYSTEM_DIR)
    else:
        if not parts:
            raise ValueError(MSG_SYSTEM_DIR)
        if parts[0] in _POSIX_SYSTEM and not (
            parts[0] == "run" and len(parts) > 2 and parts[1] == "media"
        ):
            raise ValueError(MSG_SYSTEM_DIR)
    return value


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
            raise ValueError(
                "Le nombre de sauvegardes à garder doit être entre 1 et 365."
            )
        valid["keep"] = keep
    for key in ("local_dir", "external_dir"):
        if key in changes:
            value = changes[key]
            valid[key] = None if value in (None, "") else validate_dir(value)
    return valid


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


def copy_settings(source: str, target: str) -> None:
    """Give a tree the backup settings of another (same disk, same number kept).

    The settings screen is one for the whole application: she never has to
    choose her external disk again for each tree.
    """
    stored = read_json(_settings_path(source), {})
    if isinstance(stored, dict) and stored and source != target:
        write_json_atomic(_settings_path(target), stored)


def external_backup_dir(external: str | None) -> str | None:
    """Return the Racines folder on the external disk.

    Racines only writes in its own ``Racines-sauvegardes`` folder: if the
    chosen folder is the root of the disk (``E:\\``) or any other folder, the
    backups go into ``<folder>/Racines-sauvegardes``.
    """
    if not external:
        return None
    stripped = external.rstrip("\\/")
    name = re.split(r"[\\/]+", stripped)[-1] if stripped else ""
    if name.lower() == EXTERNAL_FOLDER.lower():
        return external
    if os.name != "nt" and (
        _WINDOWS_PATH.match(external) or external.startswith("\\\\")
    ):
        # chemin Windows vu depuis une API qui tourne ailleurs (tests)
        return stripped + "\\" + EXTERNAL_FOLDER
    return os.path.join(external, EXTERNAL_FOLDER)


def get_state(tree: str) -> dict[str, Any]:
    """Return the date and file of the last backup."""
    state = read_json(os.path.join(get_tree_data_dir(tree), STATE_FILE), {})
    return state if isinstance(state, dict) else {}


def last_backup(tree: str) -> str | None:
    """Return the ISO date of the last successful backup, or None."""
    return get_state(tree).get("last_backup")


def _parse_date(value: Any) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        date = datetime.fromisoformat(value)
    except ValueError:
        return None
    return date if date.tzinfo else date.astimezone()


def is_due(tree: str, now: datetime | None = None) -> bool:
    """Return whether the daily backup should run now."""
    settings = get_settings(tree)
    if not settings["daily"]:
        return False
    last_date = _parse_date(last_backup(tree))
    if last_date is None:
        return True
    now = now or datetime.now().astimezone()
    return now - last_date >= DAILY_INTERVAL


def has_changed(tree: str) -> bool:
    """Return whether the tree has changed since its last backup.

    An empty tree without a backup has nothing to save. In doubt (backup made
    by an older version, unreadable tree), the answer is yes.
    """
    saved = get_state(tree).get("signature")
    if saved is None and last_backup(tree) is None and is_empty(tree):
        return False
    return saved is None or saved != signature(tree)


def recent_merge_backup(
    tree: str, now: datetime | None = None, reason: str = "avant-fusion"
) -> str | None:
    """Return the path of an « avant-fusion » backup of the current session.

    Merging 35 pairs in an afternoon makes one backup, not 35: the state
    before the session is what the user wants to come back to. The same goes
    for the people deleted one after the other (``SESSION_REASONS``).
    """
    entry = get_state(tree).get("by_reason", {}).get(reason)
    if not isinstance(entry, dict):
        return None
    created = _parse_date(entry.get("created_at"))
    now = now or datetime.now().astimezone()
    if created is None or not timedelta(0) <= now - created < MERGE_SESSION:
        return None
    name = entry.get("file")
    if not isinstance(name, str) or not FILE_PATTERN.fullmatch(name):
        return None
    path = os.path.join(get_settings(tree)["local_dir"], name)
    return path if os.path.isfile(path) else None


# ---------------------------------------------------------------------------
# Médias partagés (format 2)
# ---------------------------------------------------------------------------


def blob_path(store: str, digest: str) -> str:
    """Return the path of a media file in a shared media folder."""
    return os.path.join(store, digest[:2], digest)


def _media_files(db: DbReadBase, tree: str) -> tuple[list[tuple[str, str]], list[str]]:
    """Return (file path, path relative to the media folder), and the missing."""
    handler = get_media_handler(db, tree=tree)
    files, missing, seen = [], [], set()
    for media in db.iter_media():
        file_handler = handler.get_file_handler(media.handle, db_handle=db)
        if (
            not isinstance(file_handler, LocalFileHandler)
            or not file_handler.file_exists()
        ):
            missing.append(media.gramps_id)
            continue
        rel = file_handler.path_rel.replace(os.sep, "/").lstrip("/")
        if rel in seen:
            continue
        seen.add(rel)
        files.append((file_handler.path_abs, rel))
    return files, missing


def _store_media(store: str, path: str, cache: dict[str, Any]) -> tuple[str, int, bool]:
    """Put a media file in the shared folder; return (sha256, size, copied).

    A file whose size and date have not changed since the last backup, and
    which is already in the folder, is neither read nor copied again.
    """
    stat = os.stat(path)
    cached = cache.get(path)
    if (
        isinstance(cached, dict)
        and cached.get("size") == stat.st_size
        and cached.get("mtime_ns") == stat.st_mtime_ns
        and isinstance(cached.get("sha256"), str)
        and BLOB_PATTERN.fullmatch(cached["sha256"])
    ):
        blob = blob_path(store, cached["sha256"])
        if os.path.isfile(blob) and os.path.getsize(blob) == stat.st_size:
            return cached["sha256"], stat.st_size, False
    # copie avec calcul de l'empreinte en une seule lecture, puis rangement
    os.makedirs(store, exist_ok=True)
    fd, partial = tempfile.mkstemp(prefix=".racines-", suffix=".part", dir=store)
    copied = False
    try:
        with os.fdopen(fd, "wb") as out:
            digest = _copy_from(path)(out)
            out.flush()
            os.fsync(out.fileno())
        size = os.path.getsize(partial)
        blob = blob_path(store, digest)
        if os.path.isfile(blob) and os.path.getsize(blob) == size:
            os.remove(partial)
        else:
            os.makedirs(os.path.dirname(blob), exist_ok=True)
            os.replace(partial, blob)
            fsync_dir(os.path.dirname(blob))
            copied = True
    except BaseException:
        if os.path.exists(partial):
            os.remove(partial)
        raise
    cache[path] = {"size": size, "mtime_ns": stat.st_mtime_ns, "sha256": digest}
    return digest, size, copied


def _copy_blob(source_store: str, target_store: str, entry: dict[str, Any]) -> None:
    """Copy one media file between two shared folders, if it is not there."""
    target = blob_path(target_store, entry["sha256"])
    if os.path.isfile(target) and os.path.getsize(target) == entry["size"]:
        return

    def check(partial: str) -> None:
        if _sha256(partial) != entry["sha256"]:
            raise BackupFileError("Une photo de la sauvegarde est abîmée.")

    atomic_write(target, _copy_from(blob_path(source_store, entry["sha256"])), check)


def media_entries(manifest: dict[str, Any]) -> list[dict[str, Any]]:
    """Return the media files listed in a manifest (format 2), checked."""
    media = manifest.get("media")
    if not isinstance(media, dict):
        return []
    entries = media.get("files", [])
    if not isinstance(entries, list):
        raise BackupFileError("Ce fichier n'est pas une sauvegarde Racines.")
    for entry in entries:
        if not (
            isinstance(entry, dict)
            and isinstance(entry.get("path"), str)
            and isinstance(entry.get("sha256"), str)
            and BLOB_PATTERN.fullmatch(entry["sha256"])
            and isinstance(entry.get("size"), int)
            and not isinstance(entry.get("size"), bool)
        ):
            raise BackupFileError("Ce fichier n'est pas une sauvegarde Racines.")
    return entries


# ---------------------------------------------------------------------------
# ZIP : écriture et vérification
# ---------------------------------------------------------------------------


def _counts(db: DbReadBase) -> dict[str, int]:
    return {
        plural: getattr(db, f"get_number_of_{plural}")()
        for plural in GRAMPS_OBJECT_PLURAL.values()
    }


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
                    for chunk in iter(lambda: member.read(CHUNK), b""):
                        digest.update(chunk)
                if digest.hexdigest() != entry["sha256"]:
                    raise BackupFileError("La sauvegarde est abîmée.")
    except (zipfile.BadZipFile, OSError, KeyError, TypeError) as exc:
        raise BackupFileError("Ce fichier n'est pas une sauvegarde lisible.") from exc
    if DATA_NAME not in names:
        raise BackupFileError("La sauvegarde ne contient pas l'arbre.")
    media_entries(manifest)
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
    if (
        not isinstance(manifest.get("format_version"), int)
        or manifest["format_version"] > FORMAT_VERSION
    ):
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

    def writer(f: BinaryIO) -> None:
        with zipfile.ZipFile(f, "w", allowZip64=True) as archive:
            for path, arcname in members:
                # les fichiers déjà compressés (.gramps) sont stockés tels quels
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

    atomic_write(target_path, writer, check=verify_zip)
    return manifest


def _copy_verified(source: str, directory: str) -> str:
    """Copy a backup into another folder atomically and verify the copy."""
    target = os.path.join(directory, os.path.basename(source))
    atomic_write(target, _copy_from(source), check=verify_zip)
    return target


def _check_space(directory: str, needed: int) -> None:
    try:
        free = shutil.disk_usage(directory).free
    except OSError:
        return
    if free < needed + FREE_SPACE_MARGIN:
        raise BackupSpaceError(
            "Le disque est presque plein : la sauvegarde n'a pas pu être faite. "
            "Prévenez la personne qui vous aide."
        )


# ---------------------------------------------------------------------------
# Conservation (rotation) et ménage
# ---------------------------------------------------------------------------


def category(reason: Any) -> str:
    """Return the rotation category of a backup: its reason, or « quotidienne »."""
    return reason if isinstance(reason, str) and reason else DAILY


def _scan(directory: str) -> list[dict[str, Any]]:
    """Return the Racines backups of a folder, with their manifest (or None)."""
    found = []
    try:
        names = os.listdir(directory)
    except OSError:
        return []
    for name in names:
        if not FILE_PATTERN.fullmatch(name):
            continue
        path = os.path.join(directory, name)
        try:
            manifest: dict[str, Any] | None = read_manifest(path)
        except BackupFileError:
            manifest = None
        created = _parse_date((manifest or {}).get("created_at"))
        if created is None:
            try:
                created = datetime.fromtimestamp(os.path.getmtime(path)).astimezone()
            except OSError:
                continue
        found.append(
            {"name": name, "path": path, "manifest": manifest, "created": created}
        )
    found.sort(key=lambda e: (e["created"], sort_key(str(e["name"]))), reverse=True)
    return found


def plan_rotation(
    entries: list[dict[str, Any]],
    tree: str,
    keep: int,
    now: datetime,
    protect: str | None = None,
) -> list[str]:
    """Return the backups to delete (names), newest-first ``entries`` given.

    - only backups of this tree are considered: unreadable files and backups
      of another tree (shared USB key) are never deleted;
    - daily backups (no reason): the ``keep`` newest are kept;
    - each other reason (avant-import, avant-fusion, avant-restauration,
      avant-mise-a-jour, manuelle…): the ``EVENT_KEEP`` newest are kept, and
      all those less than ``EVENT_MIN_AGE`` old;
    - the newest of each category and the newest backup with the media are
      always kept.
    """
    ours = [
        e
        for e in entries
        if e["manifest"] is not None
        and isinstance(e["manifest"].get("tree"), dict)
        and e["manifest"]["tree"].get("id") == tree
    ]
    keepers: set[str] = set()
    if protect:
        keepers.add(protect)
    complete = next(
        (e for e in ours if (e["manifest"].get("media") or {}).get("included")), None
    )
    if complete:
        keepers.add(complete["name"])
    seen: dict[str, int] = {}
    deleted = []
    for entry in ours:
        cat = category(entry["manifest"].get("reason"))
        rank = seen.get(cat, 0)
        seen[cat] = rank + 1
        if entry["name"] in keepers:
            continue
        if cat == DAILY:
            if rank < max(keep, 1):
                continue
        elif rank < EVENT_KEEP or now - entry["created"] < EVENT_MIN_AGE:
            continue
        deleted.append(entry["name"])
    return deleted


def rotate(
    directory: str,
    tree: str,
    keep: int,
    protect: str | None = None,
    now: datetime | None = None,
) -> list[str]:
    """Apply the retention policy to a folder; return the deleted backups."""
    now = now or datetime.now().astimezone()
    deleted = []
    for name in plan_rotation(_scan(directory), tree, keep, now, protect):
        try:
            os.remove(os.path.join(directory, name))
            deleted.append(name)
        except OSError:
            pass
    collect_garbage(directory, now)
    return deleted


def _is_stale(path: str, now: datetime) -> bool:
    try:
        mtime = datetime.fromtimestamp(os.path.getmtime(path)).astimezone()
    except OSError:
        return False
    return now - mtime > STALE_AFTER


def collect_garbage(directory: str, now: datetime | None = None) -> list[str]:
    """Delete leftovers: old temporary files and unreferenced media files.

    If one backup of the folder cannot be read, no media file is deleted: it
    might be one of its photos.
    """
    now = now or datetime.now().astimezone()
    removed = []
    store = os.path.join(directory, MEDIA_STORE)
    for folder in (directory, store):
        try:
            names = os.listdir(folder)
        except OSError:
            continue
        for name in names:
            path = os.path.join(folder, name)
            if PART_PATTERN.fullmatch(name) and _is_stale(path, now):
                try:
                    os.remove(path)
                    removed.append(path)
                except OSError:
                    pass
    if not os.path.isdir(store):
        return removed
    referenced: set[str] = set()
    for entry in _scan(directory):
        if entry["manifest"] is None:
            return removed
        try:
            referenced.update(e["sha256"] for e in media_entries(entry["manifest"]))
        except BackupFileError:
            return removed
    for prefix in os.listdir(store):
        sub = os.path.join(store, prefix)
        if not (len(prefix) == 2 and os.path.isdir(sub)):
            continue
        for name in os.listdir(sub):
            path = os.path.join(sub, name)
            if (
                BLOB_PATTERN.fullmatch(name)
                and name not in referenced
                and _is_stale(path, now)
            ):
                try:
                    os.remove(path)
                    removed.append(path)
                except OSError:
                    pass
    return removed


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


# ---------------------------------------------------------------------------
# Sauvegarde
# ---------------------------------------------------------------------------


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
    local_dir = settings["local_dir"]
    store = os.path.join(local_dir, MEDIA_STORE)
    cache_path = os.path.join(get_tree_data_dir(tree), HASH_CACHE_FILE)
    with LOCK, tempfile.TemporaryDirectory(prefix="racines-sauvegarde-") as tmp:
        # lue avant l'export : une fiche changée pendant la sauvegarde sera
        # vue comme un changement la prochaine fois
        content = signature(tree)
        os.makedirs(local_dir, exist_ok=True)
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
        origins_path = origins.origins_path(tree)
        if os.path.isfile(origins_path):
            # copie : une fusion peut le réécrire pendant la sauvegarde
            members.append(
                (shutil.copy(origins_path, os.path.join(tmp, ORIGINS_NAME)), ORIGINS_NAME)
            )
        _check_space(local_dir, sum(os.path.getsize(p) for p, _ in members))
        media_info: dict[str, Any] = {"included": settings["include_media"]}
        if settings["include_media"]:
            media_files, missing = _media_files(db, tree)
            cache = read_json(cache_path, {})
            cache = cache if isinstance(cache, dict) else {}
            new_cache: dict[str, Any] = {}
            entries = []
            for path, rel in media_files:
                if path not in cache:
                    _check_space(local_dir, os.path.getsize(path))
                else:
                    new_cache[path] = cache[path]
                digest, size, _ = _store_media(store, path, new_cache)
                entries.append({"path": rel, "sha256": digest, "size": size})
            try:
                _write_state(cache_path, new_cache)
            except OSError:
                _LOG.warning("Could not save the media checksum cache")
            media_info.update(
                count=len(entries), missing=missing, store=MEDIA_STORE, files=entries
            )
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
                {
                    "name": arcname,
                    "size": os.path.getsize(path),
                    "sha256": _sha256(path),
                }
                for path, arcname in members
            ],
            "warnings": warnings,
        }
        name = _new_file_name(local_dir, now, reason)
        local_path = os.path.join(local_dir, name)
        _write_zip(local_path, members, manifest)
        destinations = [local_path]
        rotate(local_dir, tree, settings["keep"], protect=name, now=now)
        external = external_backup_dir(settings.get("external_dir"))
        if external:
            if drives.is_available(external):
                try:
                    destinations.append(
                        copy_backup(local_path, manifest, local_dir, external)
                    )
                    rotate(external, tree, settings["keep"], protect=name, now=now)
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
    state = get_state(tree)
    by_reason: dict[str, Any] = {}
    if isinstance(state.get("by_reason"), dict):
        by_reason.update(state["by_reason"])
    by_reason[category(reason)] = {"created_at": manifest["created_at"], "file": name}
    try:
        _write_state(
            os.path.join(get_tree_data_dir(tree), STATE_FILE),
            {
                "last_backup": manifest["created_at"],
                "last_file": name,
                "by_reason": by_reason,
                "signature": content,
            },
        )
    except OSError:
        # la sauvegarde est faite : ne pas la déclarer ratée pour un fichier d'état
        current_app.logger.exception("Could not save the backup state")
    return {
        "file": name,
        "size": os.path.getsize(local_path),
        "created_at": manifest["created_at"],
        "reason": reason,
        "destinations": destinations,
        "counts": manifest["counts"],
        "warnings": warnings,
    }


def copy_backup(
    local_path: str, manifest: dict[str, Any], local_dir: str, target_dir: str
) -> str:
    """Copy a backup and its new media files to another folder; return the copy.

    The media files go first: a ZIP is only there once all its photos are.
    """
    os.makedirs(target_dir, exist_ok=True)
    source_store = os.path.join(local_dir, MEDIA_STORE)
    target_store = os.path.join(target_dir, MEDIA_STORE)
    entries = media_entries(manifest)
    needed = sum(
        e["size"]
        for e in entries
        if not os.path.isfile(blob_path(target_store, e["sha256"]))
    ) + os.path.getsize(local_path)
    _check_space(target_dir, needed)
    for entry in entries:
        _copy_blob(source_store, target_store, entry)
    return _copy_verified(local_path, target_dir)


# ---------------------------------------------------------------------------
# Liste et restauration
# ---------------------------------------------------------------------------


def locations(settings: dict[str, Any]) -> list[tuple[str, str]]:
    """Return the backup folders: (``local`` | ``external``, path)."""
    found = [("local", settings["local_dir"])]
    external = external_backup_dir(settings.get("external_dir"))
    if external and os.path.isdir(external):
        found.append(("external", external))
    return found


def list_backups(tree: str) -> list[dict[str, Any]]:
    """Return the backups on the PC and the external disk, newest first.

    Backups of another tree (a USB key shared in the family, an old PC) are
    listed with ``other_tree: true``; they can be restored but are never
    deleted by the rotation.
    """
    backups = []
    for location, directory in locations(get_settings(tree)):
        for scanned in _scan(directory):
            manifest = scanned["manifest"]
            path = scanned["path"]
            try:
                size = os.path.getsize(path)
            except OSError:
                continue
            entry: dict[str, Any] = {
                "file": scanned["name"],
                "location": location,
                "path": path,
                "size": size,
            }
            if manifest is None:
                entry.update(
                    valid=False,
                    created_at=None,
                    counts=None,
                    reason=None,
                    other_tree=False,
                    tree_name=None,
                    media_included=False,
                )
            else:
                tree_info = (
                    manifest.get("tree")
                    if isinstance(manifest.get("tree"), dict)
                    else {}
                )
                entry.update(
                    valid=True,
                    created_at=manifest.get("created_at"),
                    counts=manifest.get("counts"),
                    reason=manifest.get("reason"),
                    other_tree=tree_info.get("id") != tree,
                    tree_name=tree_info.get("name"),
                    media_included=bool((manifest.get("media") or {}).get("included")),
                )
            entry["_created"] = scanned["created"]
            backups.append(entry)
    backups.sort(
        key=lambda b: (b["_created"], sort_key(b["file"]), b["location"] == "local"),
        reverse=True,
    )
    for entry in backups:
        del entry["_created"]
    return backups


def find_backup(
    tree: str, file_name: Any, location: str | None = None
) -> tuple[str, str]:
    """Return (path, folder) of a listed backup, or raise BackupFileError.

    Only a bare file name that is in one of the backup folders is accepted.
    """
    if not isinstance(file_name, str) or not FILE_PATTERN.fullmatch(file_name):
        raise BackupFileError("Cette sauvegarde n'existe pas.")
    for place, directory in locations(get_settings(tree)):
        if location and place != location:
            continue
        try:
            if file_name not in os.listdir(directory):
                continue
        except OSError:
            continue
        path = os.path.join(directory, file_name)
        if os.path.isfile(path):
            return path, directory
    raise BackupFileError("Cette sauvegarde n'existe pas.")


def safe_media_target(base_dir: str, rel: str) -> str | None:
    """Return where a media file goes in ``base_dir``, or None if unsafe.

    Refuses absolute paths, Windows drives (``C:``), ``..`` and anything that
    would end outside ``base_dir`` (zip slip), symbolic links included.
    """
    if not isinstance(rel, str) or not rel or "\0" in rel or len(rel) > 1000:
        return None
    if rel.startswith(("/", "\\")) or re.match(r"^[A-Za-z]:", rel):
        return None
    parts = [p for p in re.split(r"[\\/]+", rel) if p]
    if not parts or any(p in (".", "..") or ":" in p for p in parts):
        return None
    base = Path(base_dir).resolve()
    target = base.joinpath(*parts)
    try:
        resolved = target.resolve()
    except (OSError, RuntimeError):
        return None
    if base not in resolved.parents:
        return None
    return str(target)


def _check_counts(manifest: dict[str, Any], db: DbReadBase) -> None:
    """The tree in the backup must match the counts of its manifest."""
    expected = manifest.get("counts")
    if not isinstance(expected, dict):
        return
    actual = _counts(db)
    for key, value in expected.items():
        if key in actual and value != actual[key]:
            raise BackupFileError(
                "Cette sauvegarde n'est pas cohérente (le nombre de fiches ne "
                "correspond pas) : elle n'a pas été restaurée."
            )


def _plan_media(
    manifest: dict[str, Any],
    archive_path: str,
    base_dir: str | None,
    stores: list[str],
) -> tuple[list[tuple[str, Callable[[BinaryIO], str], str | None]], dict[str, int]]:
    """Return the media files to write back, and counts by outcome.

    Each file to write is (target, writer, expected sha256). Existing files
    are never overwritten: identical ones are ``unchanged``, different ones
    are ``kept_current``. Nothing is written yet.
    """
    stats = {
        "restored": 0,
        "unchanged": 0,
        "kept_current": 0,
        "missing": 0,
        "refused": 0,
    }
    plan: list[tuple[str, Callable[[BinaryIO], str], str | None]] = []
    if base_dir is None:
        return plan, stats
    entries = media_entries(manifest)
    if entries:
        for entry in entries:
            target = safe_media_target(base_dir, entry["path"])
            if target is None:
                stats["refused"] += 1
                continue
            if os.path.lexists(target):
                same = (
                    os.path.isfile(target)
                    and os.path.getsize(target) == entry["size"]
                    and _sha256(target) == entry["sha256"]
                )
                stats["unchanged" if same else "kept_current"] += 1
                continue
            source = None
            for store in stores:
                candidate = blob_path(os.path.join(store, MEDIA_STORE), entry["sha256"])
                if os.path.isfile(candidate) and _sha256(candidate) == entry["sha256"]:
                    source = candidate
                    break
            if source is None:
                stats["missing"] += 1
                continue
            plan.append((target, _copy_from(source), entry["sha256"]))
        return plan, stats
    # format 1 : médias dans le ZIP (déjà vérifiés par CRC et empreinte)
    with zipfile.ZipFile(archive_path) as archive:
        for name in archive.namelist():
            if not name.startswith(MEDIA_PREFIX) or name.endswith("/"):
                continue
            target = safe_media_target(base_dir, name[len(MEDIA_PREFIX) :])
            if target is None:
                stats["refused"] += 1
                continue
            if os.path.lexists(target):
                stats["kept_current"] += 1
                continue
            plan.append((target, _zip_member_writer(archive_path, name), None))
    return plan, stats


def _zip_member_writer(archive_path: str, name: str) -> Callable[[BinaryIO], str]:
    def writer(out: BinaryIO) -> str:
        digest = hashlib.sha256()
        with zipfile.ZipFile(archive_path) as archive, archive.open(name) as member:
            for chunk in iter(lambda: member.read(CHUNK), b""):
                digest.update(chunk)
                out.write(chunk)
        return digest.hexdigest()

    return writer


def _media_base_dir(db: DbReadBase, tree: str) -> str | None:
    handler = get_media_handler(db, tree=tree)
    if not isinstance(handler, MediaHandlerLocal) or not handler.base_dir:
        return None
    return os.path.abspath(handler.base_dir)


def _restore_origins(archive_path: str, tree: str) -> None:
    """Put back where each person comes from, for a tree made by a union.

    Only a help for one screen: a failure here never spoils a restore.
    """
    try:
        with zipfile.ZipFile(archive_path) as archive:
            if ORIGINS_NAME not in archive.namelist():
                return
            data = origins.clean(json.loads(archive.read(ORIGINS_NAME)))
        if data:
            write_json_atomic(origins.origins_path(tree), data)
    except (OSError, ValueError):
        _LOG.warning("Origins of the people not restored", exc_info=True)


def restore_backup(
    db_write: DbReadBase,
    tree: str,
    tree_name: str,
    file_path: str,
    stores: Iterable[str] = (),
    safety: bool = True,
) -> dict[str, Any]:
    """Replace the tree with a backup, after a safety backup of the current tree.

    In order, before anything is changed: the backup is copied, the copy is
    checked (CRC, checksums, manifest), its tree is read and compared with
    the counts of the manifest, and its photos are located and checked. Then
    a safety backup of the current tree is made (the restore stops if it
    fails), the tree is replaced in one transaction, and the missing photos
    and documents are written back (existing files are never overwritten).

    ``db_write`` is the writable database of the tree; ``stores`` are the
    backup folders whose shared media folder may hold the photos. ``safety``
    is only off for a tree just created to receive the backup: it is empty.
    """
    warnings: list[str] = []
    with tempfile.TemporaryDirectory(prefix="racines-restauration-") as tmp:
        # copie d'abord : la rotation de la sauvegarde de sécurité pourrait
        # supprimer le fichier choisi, et un disque externe peut être retiré
        copy = os.path.join(tmp, "a-restaurer.zip")
        shutil.copyfile(file_path, copy)
        manifest = verify_zip(copy)
        data_path = os.path.join(tmp, DATA_NAME)
        with zipfile.ZipFile(copy) as archive, archive.open(DATA_NAME) as source, open(
            data_path, "wb"
        ) as target:
            shutil.copyfileobj(source, target)
        try:
            backup_db = load_backup_db(file_name=data_path, extension="gramps")
        except Exception as exc:  # pylint: disable=broad-except
            raise BackupFileError(
                "L'arbre de cette sauvegarde est illisible : il n'a pas été restauré."
            ) from exc
        try:
            _check_counts(manifest, backup_db)
            base_dir = _media_base_dir(db_write, tree)
            folders = [os.path.dirname(file_path)] + [
                s for s in stores if s != os.path.dirname(file_path)
            ]
            plan, media = _plan_media(manifest, copy, base_dir, folders)
            safety_file = None
            if safety:
                safety_file = run_backup(
                    db_write, tree, tree_name, reason="avant-restauration"
                )["file"]
            with LOCK:
                changeset = compute_reset_changeset(db_write, backup_db)
                summary = summarize_changeset(db_write, changeset)
                apply_reset_changeset(db_write, changeset)
        finally:
            backup_db.close()
        _restore_origins(copy, tree)
        for media_target, writer, digest in plan:

            def check(partial: str, digest: str | None = digest) -> None:
                if digest is not None and _sha256(partial) != digest:
                    raise BackupFileError("Une photo de la sauvegarde est abîmée.")

            try:
                atomic_write(media_target, writer, check=check, overwrite=False)
                media["restored"] += 1
            except FileExistsError:
                media["kept_current"] += 1
            except (OSError, BackupFileError):
                current_app.logger.exception("Media restore failed: %s", media_target)
                media["missing"] += 1
    if base_dir is None and media_entries(manifest):
        warnings.append(
            "Les photos et documents n'ont pas pu être remis en place "
            "(dossier des médias inconnu)."
        )
    if media["missing"]:
        warnings.append(
            f"{media['missing']} photo(s) ou document(s) de la sauvegarde "
            "n'ont pas pu être remis en place."
        )
    if media["kept_current"]:
        warnings.append(
            f"{media['kept_current']} photo(s) ou document(s) avaient changé "
            "depuis : la version actuelle a été gardée."
        )
    return {
        "restored": os.path.basename(file_path),
        "safety_backup": safety_file,
        "changes": summary,
        "counts": _counts(db_write),
        "media": media,
        "warnings": warnings,
    }
