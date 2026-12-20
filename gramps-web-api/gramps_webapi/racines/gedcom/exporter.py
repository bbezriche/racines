"""Export GEDCOM 5.5.1 fidèle : export de Gramps puis réécriture des balises
d'origine conservées à l'import (voir ``rawstore``).

Utilisé par l'export GEDCOM de l'API (accroche ``RACINES:`` dans
``api/export.py``) et par l'import (contrôle d'aller-retour).
"""

from __future__ import annotations

import os
import tempfile

from gramps.gen.db.base import DbReadBase
from gramps.gen.user import User
from gramps.plugins.export.exportgedcom import export_data

from . import rawstore
from .tokenizer import LINE_SPLIT_RE, parse

# Classe Gramps → méthode de lecture et balise GEDCOM de l'enregistrement.
_CLASSES = {
    "Person": "get_person_from_handle",
    "Family": "get_family_from_handle",
    "Source": "get_source_from_handle",
    "Media": "get_media_from_handle",
    "Repository": "get_repository_from_handle",
}


def raw_note_type_matches(note) -> bool:
    """Vrai pour une note « Racines : GEDCOM d'origine »."""
    return note.get_type().xml_str() == rawstore.RAW_NOTE_TYPE


def collect_raw_entries(db: DbReadBase):
    """Notes Racines de la base : [(entrée, id actuel du porteur)], ids des notes."""
    entries = []
    note_ids: set[str] = set()
    for note in db.iter_notes():
        if not raw_note_type_matches(note):
            continue
        note_ids.add(note.gramps_id)
        entry = rawstore.parse_note_text(note.get())
        if entry is None:
            continue
        current_id = None
        for class_name, handle in db.find_backlink_handles(note.handle):
            getter = _CLASSES.get(class_name)
            if getter is None:
                continue
            obj = getattr(db, getter)(handle)
            if obj is not None:
                current_id = obj.gramps_id
                break
        entries.append((entry, current_id))
    return entries, note_ids


def postprocess_text(db: DbReadBase, text: str) -> tuple[str, dict]:
    """Applique la réécriture Racines à un texte GEDCOM exporté par Gramps."""
    lines = LINE_SPLIT_RE.split(text.lstrip("\ufeff"))
    if lines and lines[-1] == "":
        lines.pop()
    gedfile = parse(lines)
    if gedfile.malformed:
        # ligne que l'on ne saurait pas réécrire : on rend l'export intact
        return text, {
            "renamed_events": 0,
            "blocks_exact": 0,
            "blocks_approx": 0,
            "blocks_stale": 0,
        }
    renamed = rawstore.rename_custom_events(gedfile)
    entries, note_ids = collect_raw_entries(db)
    rawstore.remove_notes(gedfile, note_ids)
    exact, approx, stale = rawstore.apply_entries(gedfile, entries)
    stats = {
        "renamed_events": renamed,
        "blocks_exact": exact,
        "blocks_approx": approx,
        "blocks_stale": stale,
    }
    return rawstore.serialize(gedfile), stats


def postprocess_file(db: DbReadBase, path: str) -> dict:
    """Réécrit sur place un fichier exporté par le greffon GEDCOM de Gramps."""
    with open(path, encoding="utf-8", newline="") as handle:
        text = handle.read()
    new_text, stats = postprocess_text(db, text)
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(new_text)
    return stats


def export_gedcom(db: DbReadBase, path: str, option_box=None) -> dict:
    """Exporte toute la base en GEDCOM 5.5.1 fidèle vers ``path``."""
    if not export_data(db, path, User(), option_box):
        raise RuntimeError("L'export GEDCOM de Gramps a échoué.")
    return postprocess_file(db, path)


def export_gedcom_text(db: DbReadBase, postprocess: bool = True) -> str:
    """Export GEDCOM renvoyé sous forme de texte (fichier temporaire)."""
    with tempfile.TemporaryDirectory(prefix="racines-ged-") as tmp:
        path = os.path.join(tmp, "export.ged")
        if not export_data(db, path, User(), None):
            raise RuntimeError("L'export GEDCOM de Gramps a échoué.")
        with open(path, encoding="utf-8", newline="") as handle:
            text = handle.read()
    if postprocess:
        return postprocess_text(db, text)[0]
    return text
