"""Fichiers que Racines sait ouvrir ou importer, et leur lecture.

- ``.ged`` (GEDCOM 5.5 ou 5.5.1) : lecteur Racines, sans perte silencieuse
  (``importer``) ;
- ``.ged`` (GEDCOM 7), ``.gramps`` (Gramps) et ``.gw`` (GeneWeb) : lecteurs de
  Gramps Web ;
- ``.gpkg`` (Gramps, arbre et photos ensemble) : l'archive est dépliée dans un
  dossier temporaire, l'arbre est lu comme un ``.gramps`` et les photos sont
  copiées par le même mécanisme que celles d'un GEDCOM (``media``).

``import_into`` écrit dans une base déjà ouverte : l'appelant l'entoure de
``atomic(db)`` pour que tout soit validé ou annulé ensemble.
"""

from __future__ import annotations

import os
import re
import tarfile
import tempfile
import time
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterator

from flask import current_app
from gramps.gen.db.utils import make_database
from werkzeug.exceptions import HTTPException

from .importer import build_report, file_stats, import_gedcom, unknown_tags

GEDCOM5 = "gedcom5"
GEDCOM7 = "gedcom7"
GRAMPS = "gramps"
GPKG = "gpkg"
GENEWEB = "geneweb"

# format → (extension du lecteur de Gramps Web, nom affiché)
FORMATS = {
    GEDCOM5: ("ged", "GEDCOM"),
    GEDCOM7: ("ged", "GEDCOM 7"),
    GRAMPS: ("gramps", "Gramps"),
    GPKG: ("gramps", "Gramps, avec les photos"),
    GENEWEB: ("gw", "GeneWeb"),
}
_BY_EXTENSION = {".gramps": GRAMPS, ".gpkg": GPKG, ".gw": GENEWEB}
_GEDCOM_7 = re.compile(rb"^\s*2\s+VERS\s+7\.", re.MULTILINE)
_BOM = b"\xef\xbb\xbf\xff\xfe\x00"
GPKG_DATA = "data.gramps"

MSG_NOT_READABLE = (
    "Racines ne sait pas lire ce fichier. Les fichiers acceptés se terminent par "
    ".ged (GEDCOM), .gramps, .gpkg ou .gw. Dans votre ancien logiciel, choisissez "
    "« Exporter » puis « GEDCOM »."
)
MSG_IS_BACKUP = (
    "Ce fichier est une sauvegarde de Racines. Pour la retrouver, ouvrez la page "
    "« Sauvegardes » et choisissez « Restaurer »."
)
MSG_DAMAGED = "Ce fichier n'a pas pu être lu : il est abîmé ou incomplet."


class UnreadableFile(ValueError):
    """Fichier refusé ; le message est en français simple."""


@dataclass
class TreeFile:
    """Un fichier envoyé par l'utilisatrice."""

    name: str
    data: bytes
    format: str

    @property
    def stem(self) -> str:
        """Nom sans extension (« Famille Durand.ged » → « Famille Durand »)."""
        return Path(self.name).stem

    @property
    def format_label(self) -> str:
        """Nom du format, pour l'écran."""
        return FORMATS[self.format][1]


def detect_format(name: str, data: bytes) -> str:
    """Reconnaît le format au nom et au contenu ; ``UnreadableFile`` sinon."""
    extension = os.path.splitext(name)[1].lower()
    if data[:4] == b"PK\x03\x04":
        raise UnreadableFile(MSG_IS_BACKUP if extension == ".zip" else MSG_NOT_READABLE)
    known = _BY_EXTENSION.get(extension)
    if known:
        return known
    start = data[:4096]
    if not start.lstrip(_BOM).lstrip().startswith(b"0") and b"HEAD" not in start:
        raise UnreadableFile(MSG_NOT_READABLE)
    return GEDCOM7 if _GEDCOM_7.search(start) else GEDCOM5


@contextmanager
def _on_disk(file: TreeFile) -> Iterator[tuple[str, Path | None]]:
    """Le fichier à donner au lecteur, et le dossier de ses photos (.gpkg)."""
    with tempfile.TemporaryDirectory(prefix="racines-ouvrir-") as tmp:
        extension = FORMATS[file.format][0]
        path = os.path.join(tmp, f"arbre.{extension}")
        if file.format != GPKG:
            Path(path).write_bytes(file.data)
            yield path, None
            return
        archive_path = os.path.join(tmp, "archive.gpkg")
        Path(archive_path).write_bytes(file.data)
        folder = Path(tmp) / "contenu"
        folder.mkdir()
        try:
            with tarfile.open(archive_path) as archive:
                # filtre « data » : ni chemin absolu, ni « .. », ni lien sortant
                archive.extractall(folder, filter="data")
        except (tarfile.TarError, OSError, EOFError) as exc:
            raise UnreadableFile(MSG_DAMAGED) from exc
        data = folder / GPKG_DATA
        if not data.is_file():
            raise UnreadableFile(MSG_DAMAGED)
        os.replace(data, path)
        yield path, folder


def _run_reader(db: Any, path: str, extension: str) -> list[str]:
    """Lecteur de Gramps Web ; ses erreurs deviennent ``UnreadableFile``."""
    from ...api.resources.util import run_import

    try:
        return run_import(db, path, extension, delete=False)
    except HTTPException as exc:
        current_app.logger.warning("Fichier refusé par le lecteur %s : %s", extension, exc)
        raise UnreadableFile(MSG_DAMAGED) from exc


def _counts(db: Any) -> dict[str, int]:
    return {
        "people": db.get_number_of_people(),
        "families": db.get_number_of_families(),
        "events": db.get_number_of_events(),
        "sources": db.get_number_of_sources(),
        "media": db.get_number_of_media(),
    }


def _scratch() -> Any:
    db = make_database("sqlite")
    db.load(":memory:")
    return db


def analyze(file: TreeFile) -> dict[str, Any]:
    """Ce que contient le fichier, sans rien écrire dans un arbre."""
    scratch = _scratch()
    try:
        if file.format == GEDCOM5:
            result = import_gedcom(scratch, file.data)
            report = build_report(result, "analyse", file.name)
            return {
                "format": file.format,
                "format_label": file.format_label,
                **file_stats(result.original),
                "charset_detected": result.decoded.label,
                "charset_declared": result.decoded.declared,
                "unknown_tags": unknown_tags(result.original, result.fates),
                "warnings": report["warnings"],
                "preview": report["summary"],
            }
        with _on_disk(file) as (path, _photos):
            _run_reader(scratch, path, FORMATS[file.format][0])
        return {
            "format": file.format,
            "format_label": file.format_label,
            "source_software": None,
            "gedcom_version": "7.0" if file.format == GEDCOM7 else None,
            **_counts(scratch),
            "date_range": {"min": None, "max": None},
            "charset_detected": None,
            "charset_declared": None,
            "unknown_tags": [],
            "warnings": [],
            "preview": None,
        }
    finally:
        scratch.close()


def suggest_home_person(db: Any) -> str | None:
    """Identifiant de la personne de départ : celle qui a le plus d'ancêtres.

    La personne par défaut enregistrée dans le fichier est prise en premier.
    """
    default = db.get_default_person()
    if default is not None:
        return default.gramps_id
    families = {
        family.handle: [
            h for h in (family.get_father_handle(), family.get_mother_handle()) if h
        ]
        for family in db.iter_families()
    }
    parents: dict[str, list[str]] = {}
    ids: dict[str, str] = {}
    for person in db.iter_people():
        ids[person.handle] = person.gramps_id
        main = person.get_main_parents_family_handle()
        parents[person.handle] = families.get(main, []) if main else []
    if not ids:
        return None

    def ancestors(start: str) -> int:
        seen: set[str] = set()
        todo = list(parents[start])
        while todo:
            handle = todo.pop()
            if handle not in seen:
                seen.add(handle)
                todo.extend(parents.get(handle, []))
        return len(seen)

    # les personnes sans enfant suffisent : leurs ancêtres en ont moins qu'elles
    with_children = {h for found in parents.values() for h in found}
    candidates = [h for h in ids if h not in with_children] or list(ids)
    return ids[max(candidates, key=lambda h: (ancestors(h), ids[h]))]


def import_into(
    db: Any, file: TreeFile, media_job: Any, report_id: str
) -> tuple[dict[str, Any], Any]:
    """Lit le fichier dans ``db`` ; renvoie (rapport, devenir des photos)."""
    if file.format == GEDCOM5:
        result = import_gedcom(db, file.data)
        report = build_report(result, report_id, file.name)
        report["format"] = file.format
        return report, media_job.run(result)
    start = time.monotonic()
    before = db.get_number_of_people()
    with _on_disk(file) as (path, photos):
        messages = _run_reader(db, path, FORMATS[file.format][0])
        if messages:
            # messages du lecteur en anglais : pour l'aidant, dans le journal
            current_app.logger.info("Import de %s : %s", file.name, messages)
        if photos is not None:
            media_job.package_dir = photos
        media = media_job.run()
    return {
        "id": report_id,
        "format": file.format,
        "file_name": file.name,
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "source_software": None,
        "gedcom_version": "7.0" if file.format == GEDCOM7 else None,
        "charset_declared": None,
        "charset_detected": None,
        "summary": None,
        "by_tag": [],
        "people_imported": db.get_number_of_people() - before,
        "suggested_home_person": suggest_home_person(db),
        "duration_s": round(time.monotonic() - start, 2),
        "warnings": [
            {
                "level": "info",
                "message_fr": "Le lecteur du format "
                f"« {file.format_label} » a laissé {len(messages)} remarque(s) "
                "techniques : elles sont dans le journal de Racines.",
                "line": None,
            }
        ]
        if messages
        else [],
        "header": [],
    }, media
