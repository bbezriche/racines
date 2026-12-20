"""Routes GEDCOM de Racines (voir docs/api-racines.md, § GEDCOM et migration).

- ``POST /api/racines/gedcom/analyze`` : analyse sans importer ;
- ``POST /api/racines/gedcom/import`` : sauvegarde automatique, import fidèle
  en une seule transaction (ADR 0007), refus d'un second import du même
  fichier sans choix explicite, copie des photos, rapport de migration ;
- ``GET /api/racines/gedcom/reports`` et ``/reports/<id>`` : rapports.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import uuid
from pathlib import Path
from typing import Any

from flask import Flask, current_app, jsonify, request
from flask_jwt_extended import get_jwt_identity
from gramps.gen.db.utils import make_database

from ...api.auth import jwt_required, require_permissions
from ...api.util import abort_with_message, get_db_handle, get_tree_from_jwt
from ...auth.const import PERM_IMPORT_FILE
from .. import racines_bp
from ..common import write_json_atomic
from .atomic import atomic
from .media import add_media_to_report, media_import_job
from .importer import build_report, file_stats, import_gedcom, unknown_tags

DEFAULTS: dict[str, Any] = {
    # dossier des sauvegardes avant import et des rapports ; par défaut un
    # sous-dossier « racines » du dossier de l'arbre
    "RACINES_DATA_DIR": None,
    # taille maximale d'un fichier GEDCOM envoyé (octets)
    "RACINES_GEDCOM_MAX_BYTES": 200 * 1024 * 1024,
}

_REPORT_ID = re.compile(r"^[0-9a-f]{32}$")


def init_app(app: Flask) -> None:
    """Valeurs par défaut de la configuration GEDCOM."""
    for key, value in DEFAULTS.items():
        app.config.setdefault(key, value)


def data_dir(db) -> Path:
    """Dossier de données Racines de l'arbre courant (créé au besoin)."""
    base = current_app.config.get("RACINES_DATA_DIR")
    if base:
        tree = get_tree_from_jwt() or "arbre"
        path = Path(base) / re.sub(r"[^A-Za-z0-9_.-]", "_", tree)
    else:
        path = Path(db.get_save_path()) / "racines"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _uploaded_bytes() -> tuple[bytes, str]:
    upload = request.files.get("file")
    if upload is None:
        abort_with_message(400, "Aucun fichier reçu (champ « file »).")
    data = upload.read(current_app.config["RACINES_GEDCOM_MAX_BYTES"] + 1)
    if not data:
        abort_with_message(400, "Le fichier envoyé est vide.")
    if len(data) > current_app.config["RACINES_GEDCOM_MAX_BYTES"]:
        abort_with_message(413, "Le fichier est trop gros pour être importé.")
    name = os.path.basename(upload.filename or "arbre.ged")
    head = data[:4096].lstrip(b"\xef\xbb\xbf\xff\xfe\x00")
    if not head.lstrip().startswith(b"0") and b"HEAD" not in data[:4096]:
        abort_with_message(
            422,
            "Ce fichier ne ressemble pas à un fichier GEDCOM (.ged). "
            "Dans votre ancien logiciel, choisissez « Exporter » puis « GEDCOM ».",
        )
    if re.search(rb"^\s*2\s+VERS\s+7\.", data[:4096], re.MULTILINE):
        abort_with_message(
            422,
            "Ce fichier est au format GEDCOM 7 : utilisez l'import habituel.",
        )
    return data, name


@racines_bp.route("/gedcom/analyze", methods=["POST"])
@racines_bp.doc(operationId="post_racines_gedcom_analyze")
@jwt_required
def analyze():
    """Analyse un GEDCOM sans rien importer dans l'arbre."""
    require_permissions([PERM_IMPORT_FILE])
    data, name = _uploaded_bytes()
    scratch = make_database("sqlite")
    scratch.load(":memory:")
    try:
        result = import_gedcom(scratch, data)
    finally:
        scratch.close()
    report = build_report(result, "analyse", name)
    stats = file_stats(result.original)
    payload = {
        **stats,
        "charset_detected": result.decoded.label,
        "charset_declared": result.decoded.declared,
        "unknown_tags": unknown_tags(result.original, result.fates),
        "warnings": report["warnings"],
        "preview": report["summary"],
    }
    return jsonify(payload), 200


def backup_before_import(tree: str, user_id: str) -> str:
    """Sauvegarde Racines complète (ZIP) avant import ; renvoie son chemin.

    C'est la même sauvegarde que celle de l'écran « Sauvegardes » : elle y
    apparaît et se restaure en un clic.
    """
    from ..backup import backup_now  # import tardif : évite un cycle

    result = backup_now(tree, user_id, reason="avant-import")
    if not result:
        raise RuntimeError("La sauvegarde avant import a échoué.")
    return result["destinations"][0]


def _post_import_updates() -> None:
    """Index de recherche et compteurs, comme l'import standard."""
    from ...api.tasks import (
        run_task,
        update_media_usage_task,
        update_search_indices_after_import,
    )
    from ...api.util import update_usage_people

    tree = get_tree_from_jwt()
    user_id = get_jwt_identity()
    update_usage_people(tree=tree, user_id=user_id)
    run_task(update_media_usage_task, tree=tree, user_id=user_id)
    update_search_indices_after_import(tree=tree, user_id=user_id)


# choix de l'utilisatrice quand le même fichier a déjà été importé
IF_ALREADY_IMPORTED = ("replace", "cancel")
MSG_IMPORT_FAILED = (
    "L'import n'a pas pu se faire. Votre arbre n'a pas été modifié : vous "
    "pouvez réessayer sans risque de doublons. Si le problème continue, "
    "prévenez la personne qui vous aide."
)


def file_sha256(data: bytes) -> str:
    """Empreinte SHA-256 d'un fichier envoyé (pour reconnaître un réimport)."""
    return hashlib.sha256(data).hexdigest()


def find_previous_import(folder: Path, sha256: str) -> dict | None:
    """Le dernier rapport d'import du même fichier (même empreinte), s'il existe."""
    found = None
    for report in _read_reports(folder):
        if report.get("file_sha256") != sha256:
            continue
        if found is None or (report.get("created_at") or "") > (
            found.get("created_at") or ""
        ):
            found = report
    return found


def _date_fr(value: str | None) -> str:
    match = re.match(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})", value or "")
    if not match:
        return "déjà"
    year, month, day, hour, minute = match.groups()
    return f"le {day}/{month}/{year} à {hour} h {minute}"


def already_imported_message(previous: dict) -> str:
    """Message en français simple quand le même fichier a déjà été importé."""
    people = previous.get("people_imported")
    who = f", {people} personnes" if isinstance(people, int) else ""
    return (
        f"Ce fichier a été importé {_date_fr(previous.get('created_at'))} "
        f"(« {previous.get('file_name') or 'fichier GEDCOM'} »{who}). "
        "L'importer encore une fois mettrait toutes les personnes en double. "
        "Choisissez « Remplacer » pour vider votre arbre et le reprendre "
        "depuis ce fichier (une sauvegarde est faite avant ; ce que vous "
        "avez changé depuis le premier import sera retiré), ou « Annuler »."
    )


@racines_bp.route("/gedcom/import", methods=["POST"])
@racines_bp.doc(operationId="post_racines_gedcom_import")
@jwt_required
def import_file():
    """Sauvegarde l'arbre, importe le GEDCOM et produit le rapport.

    Champ de formulaire facultatif ``if_already_imported`` : ``replace``
    (vider l'arbre puis importer) ou ``cancel`` (ne rien faire), quand le
    même fichier a déjà été importé dans un arbre qui n'est pas vide. Sans
    lui, la route répond 409 ``already_imported``.
    """
    require_permissions([PERM_IMPORT_FILE])
    data, name = _uploaded_bytes()
    choice = request.form.get("if_already_imported") or None
    if choice is not None and choice not in IF_ALREADY_IMPORTED:
        abort_with_message(
            422,
            "Choix inconnu : « replace » (remplacer) ou « cancel » (annuler).",
        )
    sha256 = file_sha256(data)
    tree = get_tree_from_jwt()
    reader = get_db_handle()
    folder = data_dir(reader)
    previous = None
    if reader.get_number_of_people() > 0:
        # dans un arbre vide, un réimport ne peut rien mettre en double
        previous = find_previous_import(folder, sha256)
    replace = previous is not None and choice == "replace"
    if previous is not None and choice == "cancel":
        return jsonify({"cancelled": True}), 200
    if previous is not None and not replace:
        abort_with_message(
            409,
            already_imported_message(previous),
            error_type="already_imported",
            extra={
                "previous_import": {
                    "report_id": previous.get("id"),
                    "file_name": previous.get("file_name"),
                    "created_at": previous.get("created_at"),
                    "people_imported": previous.get("people_imported"),
                },
                "choices": list(IF_ALREADY_IMPORTED),
            },
        )
    try:
        backup = backup_before_import(tree, get_jwt_identity())
    except Exception:
        current_app.logger.exception("Sauvegarde avant import impossible")
        abort_with_message(
            500,
            "La sauvegarde automatique avant import a échoué : l'import est "
            "annulé pour protéger votre arbre.",
        )
    db = get_db_handle(readonly=False)
    media_job = media_import_job(db, tree, name, len(data))
    try:
        # tout ou rien : l'arbre ne garde jamais un import à moitié fait
        with atomic(db):
            if replace:
                _empty_tree(db)
            result = import_gedcom(db, data)
            media = media_job.run(result)
    except Exception:
        media_job.undo()
        current_app.logger.exception("Import GEDCOM annulé")
        abort_with_message(500, MSG_IMPORT_FAILED, error_type="import_failed")
    report_id = uuid.uuid4().hex
    report = build_report(result, report_id, name)
    report["file_sha256"] = sha256
    report["replaced_previous_import"] = previous.get("id") if replace else None
    report["backup_file"] = backup
    add_media_to_report(report, media)
    save_report(folder, report)
    try:
        _post_import_updates()
    except Exception:
        # l'import est fait ; seul l'index de recherche sera en retard
        current_app.logger.exception("Mise à jour après import incomplète")
    return (
        jsonify(
            {
                "report_id": report_id,
                "summary": report["summary"],
                "backup_file": backup,
                "media": report["media"]["summary"],
            }
        ),
        201,
    )


def _empty_tree(db) -> None:
    """Vide l'arbre (dans la transaction de l'import) : « Remplacer »."""
    from ...api.resources.delete import delete_all_objects

    delete_all_objects(db)


def save_report(folder: Path, report: dict) -> Path:
    """Écrit un rapport en JSON."""
    path = folder / "rapports" / f"{report['id']}.json"
    # écriture atomique : jamais de rapport tronqué (revue v0.1, M7)
    write_json_atomic(str(path), report)
    return path


def _read_reports(folder: Path):
    """Les rapports lisibles du dossier ``rapports``."""
    reports = folder / "rapports"
    if not reports.is_dir():
        return
    for path in reports.glob("*.json"):
        try:
            with open(path, encoding="utf-8") as handle:
                report = json.load(handle)
        except (OSError, ValueError):
            current_app.logger.warning("Rapport d'import illisible : %s", path)
            continue
        if isinstance(report, dict):
            yield report


@racines_bp.route("/gedcom/reports", methods=["GET"])
@racines_bp.doc(operationId="get_racines_gedcom_reports")
@jwt_required
def list_reports():
    """Liste des rapports de migration, du plus récent au plus ancien."""
    require_permissions([PERM_IMPORT_FILE])
    items = []
    for report in _read_reports(data_dir(get_db_handle())):
        items.append(
            {
                "report_id": report.get("id"),
                "file_name": report.get("file_name"),
                "created_at": report.get("created_at"),
                "people_imported": report.get("people_imported"),
                "summary": report.get("summary"),
            }
        )
    items.sort(key=lambda x: x.get("created_at") or "", reverse=True)
    return jsonify(items), 200


@racines_bp.route("/gedcom/reports/<string:report_id>", methods=["GET"])
@racines_bp.doc(operationId="get_racines_gedcom_report")
@jwt_required
def get_report(report_id: str):
    """Un rapport de migration."""
    require_permissions([PERM_IMPORT_FILE])
    if not _REPORT_ID.match(report_id):
        abort_with_message(404, "Rapport introuvable.")
    path = data_dir(get_db_handle()) / "rapports" / f"{report_id}.json"
    if not path.is_file():
        abort_with_message(404, "Rapport introuvable.")
    with open(path, encoding="utf-8") as handle:
        return jsonify(json.load(handle)), 200
