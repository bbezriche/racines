"""Export GEDCOM 5.5.1 fidèle : export de Gramps puis réécriture des balises
d'origine conservées à l'import (voir ``rawstore``).

Utilisé par l'export GEDCOM de l'API (accroche ``RACINES:`` dans
``api/export.py``) et par l'import (contrôle d'aller-retour).
"""

from __future__ import annotations

import os
import tempfile

from gramps.gen.db.base import DbReadBase
from gramps.gen.errors import HandleError
from gramps.gen.proxy import LivingProxyDb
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


# Lignes gardées dans la famille d'un couple dont un membre est vivant :
# uniquement les liens (le reste, notes, attributs, divorce…, est privé).
FAMILY_LINK_TAGS = {"HUSB", "WIFE", "CHIL"}


def protected_ids(db: DbReadBase, options=None) -> tuple[set[str], set[str]]:
    """Ce que les filtres de l'export protègent : (objets, familles vivantes).

    - objets : identifiants des personnes et familles que les filtres ont
      modifiées ou retirées (vivants masqués, données privées). Les lignes
      d'origine conservées à l'import n'y sont pas réécrites : elles feraient
      ressortir ce que le filtre a caché ;
    - familles vivantes : familles dont un parent est masqué comme vivant.
      Gramps n'y retire que les événements ; Racines n'y laisse que les
      liens (mari, femme, enfants), sans notes ni attributs.

    Sans filtre de confidentialité, rien n'est protégé.
    """
    if options is None or not hasattr(options, "get_filtered_database"):
        return set(), set()
    living = getattr(options, "living", LivingProxyDb.MODE_INCLUDE_ALL)
    private = bool(getattr(options, "private", False))
    if living == LivingProxyDb.MODE_INCLUDE_ALL and not private:
        return set(), set()
    filtered = options.get_filtered_database(db)
    ids: set[str] = set()
    changed_people: set[str] = set()
    for person in db.iter_people():
        try:
            other = filtered.get_person_from_handle(person.handle)
        except HandleError:
            other = None
        if other is None or other.serialize() != person.serialize():
            ids.add(person.gramps_id)
            changed_people.add(person.handle)
    living_families: set[str] = set()
    for family in db.iter_families():
        try:
            other = filtered.get_family_from_handle(family.handle)
        except HandleError:
            other = None
        if other is None or other.serialize() != family.serialize():
            ids.add(family.gramps_id)
        parents = {family.get_father_handle(), family.get_mother_handle()} - {None}
        if living != LivingProxyDb.MODE_INCLUDE_ALL and parents & changed_people:
            ids.add(family.gramps_id)
            living_families.add(family.gramps_id)
    return ids, living_families


def scrub_living_families(gedfile, family_ids: set[str]) -> int:
    """Ne laisse que les liens dans les familles d'un couple vivant."""
    scrubbed = 0
    for record in gedfile.records:
        if record.tag != "FAM" or (record.xref or "").strip("@") not in family_ids:
            continue
        kept = [c for c in record.children if c.tag in FAMILY_LINK_TAGS]
        if len(kept) != len(record.children):
            record.children = kept
            scrubbed += 1
    return scrubbed


def postprocess_text(
    db: DbReadBase,
    text: str,
    protected: tuple[set[str], set[str]] | None = None,
) -> tuple[str, dict]:
    """Applique la réécriture Racines à un texte GEDCOM exporté par Gramps.

    ``protected`` : résultat de ``protected_ids`` (objets dont les lignes
    d'origine ne sont pas réécrites, familles vivantes à réduire aux liens).
    """
    protected_objects, living_families = protected or (set(), set())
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
            "living_families": 0,
        }
    renamed = rawstore.rename_custom_events(gedfile)
    entries, note_ids = collect_raw_entries(db)
    if protected_objects:
        entries = [
            (entry, current_id)
            for entry, current_id in entries
            if (current_id or entry.export_id) not in protected_objects
        ]
    rawstore.remove_notes(gedfile, note_ids)
    exact, approx, stale = rawstore.apply_entries(gedfile, entries)
    scrubbed = scrub_living_families(gedfile, living_families)
    stats = {
        "living_families": scrubbed,
        "renamed_events": renamed,
        "blocks_exact": exact,
        "blocks_approx": approx,
        "blocks_stale": stale,
    }
    return rawstore.serialize(gedfile), stats


def postprocess_file(db: DbReadBase, path: str, options=None) -> dict:
    """Réécrit sur place un fichier exporté par le greffon GEDCOM de Gramps.

    ``options`` : les options de l'export (filtres des personnes vivantes et
    des données privées), pour ne rien réécrire sur un objet protégé.
    """
    with open(path, encoding="utf-8", newline="") as handle:
        text = handle.read()
    new_text, stats = postprocess_text(db, text, protected_ids(db, options))
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(new_text)
    return stats


def export_gedcom(db: DbReadBase, path: str, option_box=None) -> dict:
    """Exporte toute la base en GEDCOM 5.5.1 fidèle vers ``path``."""
    if not export_data(db, path, User(), option_box):
        raise RuntimeError("L'export GEDCOM de Gramps a échoué.")
    return postprocess_file(db, path, option_box)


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
