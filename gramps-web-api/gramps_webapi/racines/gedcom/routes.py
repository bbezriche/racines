"""Routes GEDCOM de Racines (voir docs/api-racines.md, § GEDCOM et migration).

- ``POST /api/racines/gedcom/analyze`` : analyse sans importer ;
- ``POST /api/racines/gedcom/import`` : ajoute un fichier à l'arbre ouvert.
  Sauvegarde automatique, import fidèle en une seule transaction (ADR 0007),
  refus d'un second import du même fichier et d'un ajout dans un arbre qui
  n'est pas vide sans choix explicite (ADR 0011), copie des photos, rapport ;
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

from ...api.auth import jwt_required, require_permissions
from ...api.util import (
    abort_with_message,
    close_db,
    get_db_handle,
    get_db_manager,
    get_db_outside_request,
    get_tree_from_jwt,
)
from ...auth.const import PERM_IMPORT_FILE
from .. import racines_bp
from ..common import write_json_atomic
from .atomic import atomic
from . import files
from .media import add_media_to_report, media_import_job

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


def data_dir(db, tree: str | None = None) -> Path:
    """Dossier de données Racines d'un arbre (créé au besoin).

    Par défaut, l'arbre ouvert.
    """
    base = current_app.config.get("RACINES_DATA_DIR")
    if base:
        tree = tree or get_tree_from_jwt() or "arbre"
        path = Path(base) / re.sub(r"[^A-Za-z0-9_.-]", "_", tree)
    else:
        path = Path(db.get_save_path()) / "racines"
    path.mkdir(parents=True, exist_ok=True)
    return path


def uploaded_file() -> files.TreeFile:
    """Le fichier envoyé, format reconnu ; répond une erreur claire sinon."""
    upload = request.files.get("file")
    if upload is None:
        abort_with_message(400, "Aucun fichier reçu (champ « file »).")
    data = upload.read(current_app.config["RACINES_GEDCOM_MAX_BYTES"] + 1)
    if not data:
        abort_with_message(400, "Le fichier envoyé est vide.")
    if len(data) > current_app.config["RACINES_GEDCOM_MAX_BYTES"]:
        abort_with_message(413, "Le fichier est trop gros pour être importé.")
    name = os.path.basename(upload.filename or "arbre.ged")
    try:
        return files.TreeFile(name, data, files.detect_format(name, data))
    except files.UnreadableFile as exc:
        abort_with_message(422, str(exc), error_type="unreadable_file")
        raise  # mypy : jamais atteint


@racines_bp.route("/gedcom/analyze", methods=["POST"])
@racines_bp.doc(operationId="post_racines_gedcom_analyze")
@jwt_required
def analyze():
    """Analyse un fichier d'arbre sans rien importer."""
    require_permissions([PERM_IMPORT_FILE])
    file = uploaded_file()
    get_db_handle()  # charge les lecteurs de Gramps
    try:
        return jsonify(files.analyze(file)), 200
    except files.UnreadableFile as exc:
        abort_with_message(422, str(exc), error_type="unreadable_file")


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


def post_import_updates(tree: str, user_id: str) -> None:
    """Lieux sur la carte, puis index et compteurs comme l'import standard."""
    from ...api.tasks import (
        run_task,
        update_media_usage_task,
        update_search_indices_after_import,
    )
    from ...api.util import update_usage_people

    from ..lieux.routes import locate_after_change  # import tardif : évite un cycle

    locate_after_change(tree, user_id)
    update_usage_people(tree=tree, user_id=user_id)
    run_task(update_media_usage_task, tree=tree, user_id=user_id)
    update_search_indices_after_import(tree=tree, user_id=user_id)


# choix de l'utilisatrice quand le même fichier a déjà été importé
IF_ALREADY_IMPORTED = ("replace", "cancel")
MSG_OPEN_FAILED = (
    "Ce fichier n'a pas pu être ouvert. Vos autres arbres n'ont pas été "
    "modifiés. Si le problème continue, prévenez la personne qui vous aide."
)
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


def tree_not_empty_message(name: str, people: int) -> str:
    """Question posée avant d'ajouter un fichier à un arbre qui a du monde."""
    count = "1 personne" if people == 1 else f"{people} personnes"
    return (
        f"Votre arbre « {name} » contient déjà {count}. Voulez-vous "
        "ouvrir ce fichier comme un nouvel arbre, séparé, ou ajouter ses "
        f"personnes à « {name} » ? Si vous hésitez, choisissez le nouvel arbre : "
        "vous pourrez toujours réunir les deux ensuite."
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

    Un autre fichier n'est jamais mélangé à un arbre qui contient déjà des
    personnes sans le champ ``if_not_empty`` égal à ``add`` : la route répond
    409 ``tree_not_empty`` et l'écran propose d'en faire un arbre séparé.
    """
    require_permissions([PERM_IMPORT_FILE])
    file = uploaded_file()
    data, name = file.data, file.name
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
    people = reader.get_number_of_people()
    if people > 0:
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
    if people > 0 and not replace and request.form.get("if_not_empty") != "add":
        tree_name = get_db_manager(tree).name
        abort_with_message(
            409,
            tree_not_empty_message(tree_name, people),
            error_type="tree_not_empty",
            extra={"tree_name": tree_name, "people": people, "choices": ["add"]},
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
    report_id = uuid.uuid4().hex
    try:
        # tout ou rien : l'arbre ne garde jamais un import à moitié fait
        with atomic(db):
            if replace:
                _empty_tree(db)
            report, media = files.import_into(db, file, media_job, report_id)
    except files.UnreadableFile as exc:
        media_job.undo()
        abort_with_message(422, str(exc), error_type="unreadable_file")
    except Exception:
        media_job.undo()
        current_app.logger.exception("Import annulé")
        abort_with_message(500, MSG_IMPORT_FAILED, error_type="import_failed")
    report["file_sha256"] = sha256
    report["replaced_previous_import"] = previous.get("id") if replace else None
    report["backup_file"] = backup
    add_media_to_report(report, media)
    save_report(folder, report)
    try:
        post_import_updates(tree, get_jwt_identity())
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


def fill_tree(tree: str, user_id: str, file: files.TreeFile, sha256: str) -> dict:
    """Remplit un arbre vide depuis un fichier (« Ouvrir ») ; renvoie le rapport.

    Comme pour un import : tout ou rien, photos copiées, rapport enregistré.
    L'arbre vient d'être créé, il n'y a donc rien à sauvegarder avant.
    """
    db = get_db_outside_request(
        tree=tree, view_private=True, readonly=False, user_id=user_id
    )
    try:
        media_job = media_import_job(db, tree, file.name, len(file.data))
        report_id = uuid.uuid4().hex
        try:
            with atomic(db):
                report, media = files.import_into(db, file, media_job, report_id)
        except files.UnreadableFile as exc:
            media_job.undo()
            abort_with_message(422, str(exc), error_type="unreadable_file")
        except Exception:
            media_job.undo()
            current_app.logger.exception("Ouverture d'un fichier annulée")
            abort_with_message(500, MSG_OPEN_FAILED, error_type="import_failed")
        report["file_sha256"] = sha256
        add_media_to_report(report, media)
        save_report(data_dir(db, tree), report)
    finally:
        close_db(db)
    try:
        post_import_updates(tree, user_id)
    except Exception:
        current_app.logger.exception("Mise à jour après ouverture incomplète")
    return report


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
