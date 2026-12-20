"""Routes GEDCOM de Racines (voir docs/api-racines.md, § GEDCOM et migration).

- ``POST /api/racines/gedcom/analyze`` : analyse sans importer ;
- ``POST /api/racines/gedcom/import`` : sauvegarde automatique, import fidèle,
  rapport de migration ;
- ``GET /api/racines/gedcom/reports`` et ``/reports/<id>`` : rapports.
"""

from __future__ import annotations

import json
import os
import re
import time
import uuid
from pathlib import Path
from typing import Any

from flask import Flask, current_app, jsonify, request
from flask_jwt_extended import get_jwt_identity
from gramps.gen.db.utils import make_database
from gramps.gen.user import User
from gramps.plugins.export.exportxml import export_data as export_xml

from ...api.auth import jwt_required, require_permissions
from ...api.util import abort_with_message, get_db_handle, get_tree_from_jwt
from ...auth.const import PERM_IMPORT_FILE
from .. import racines_bp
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


def backup_before_import(db, folder: Path) -> str:
    """Sauvegarde Gramps XML de l'arbre avant import ; renvoie le chemin."""
    backups = folder / "sauvegardes"
    backups.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y-%m-%d_%H-%M-%S")
    path = backups / f"avant-import-{stamp}.gramps"
    if not export_xml(db, str(path), User()):
        raise RuntimeError("La sauvegarde avant import a échoué.")
    return str(path)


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


@racines_bp.route("/gedcom/import", methods=["POST"])
@racines_bp.doc(operationId="post_racines_gedcom_import")
@jwt_required
def import_file():
    """Sauvegarde l'arbre, importe le GEDCOM et produit le rapport."""
    require_permissions([PERM_IMPORT_FILE])
    data, name = _uploaded_bytes()
    db = get_db_handle(readonly=False)
    folder = data_dir(db)
    try:
        backup = backup_before_import(db, folder)
    except Exception:
        current_app.logger.exception("Sauvegarde avant import impossible")
        abort_with_message(
            500,
            "La sauvegarde automatique avant import a échoué : l'import est "
            "annulé pour protéger votre arbre.",
        )
    result = import_gedcom(db, data)
    report_id = uuid.uuid4().hex
    report = build_report(result, report_id, name)
    report["backup_file"] = backup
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
            }
        ),
        201,
    )


def save_report(folder: Path, report: dict) -> Path:
    """Écrit un rapport en JSON."""
    reports = folder / "rapports"
    reports.mkdir(parents=True, exist_ok=True)
    path = reports / f"{report['id']}.json"
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=False, indent=1)
    return path


@racines_bp.route("/gedcom/reports", methods=["GET"])
@racines_bp.doc(operationId="get_racines_gedcom_reports")
@jwt_required
def list_reports():
    """Liste des rapports de migration, du plus récent au plus ancien."""
    require_permissions([PERM_IMPORT_FILE])
    folder = data_dir(get_db_handle()) / "rapports"
    items = []
    if folder.is_dir():
        for path in folder.glob("*.json"):
            try:
                with open(path, encoding="utf-8") as handle:
                    report = json.load(handle)
            except (OSError, ValueError):
                continue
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
