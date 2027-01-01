"""Routes ``/api/racines/trees/merge…`` : « Fichier › Réunir deux arbres ».

1. ``POST …/merge/preview`` : les personnes communes, avec les raisons ;
2. ``POST …/merge`` : crée le nouvel arbre et l'ouvre ;
3. ``GET …/merge/report`` : le bilan, à relire quand on veut.
"""

from __future__ import annotations

import os
import re
import shutil
import sqlite3
from contextlib import closing, contextmanager
from dataclasses import asdict
from pathlib import Path
from typing import Any, Callable, Iterator

from flask import current_app, jsonify, request
from flask_jwt_extended import get_jwt_identity
from gramps.gen.display.place import displayer as place_displayer
from gramps.gen.errors import HandleError
from gramps.gen.lib import Person

from ...api.util import (
    abort_with_message,
    close_db,
    get_db_outside_request,
    get_locale_for_language,
    get_tree_from_jwt_or_fail,
)
from ...auth.const import PERM_EDIT_TREE, PERM_VIEW_PRIVATE
from .. import racines_bp
from ..common import get_tree_data_dir, read_json, write_json_atomic
from ..duplicates import add_ignored, load_ignored
from ..duplicates.engine import name_info
from ..duplicates.phonetic import normalize
from ..gedcom.atomic import atomic
from ..gedcom.routes import post_import_updates
from ..trees import store
from ..trees.routes import _body, forget, local_only, switch_to
from . import origins
from .matching import Matcher
from .union import Union, UnionRefused, UnionResult, display_name

REPORT_FILE = "reunion.json"
MAX_FOUND = 20
PERMS = [PERM_EDIT_TREE, PERM_VIEW_PRIVATE]
MSG_TWO_TREES = "Choisissez deux arbres différents à réunir."
MSG_FAILED = (
    "La réunion n'a pas pu se faire. Vos deux arbres n'ont pas été modifiés. Si le "
    "problème continue, prévenez la personne qui vous aide."
)


@contextmanager
def _reading(tree: str, readonly: bool = True) -> Iterator[Any]:
    db = get_db_outside_request(
        tree=tree, view_private=True, readonly=readonly, user_id=get_jwt_identity()
    )
    try:
        yield db
    finally:
        close_db(db)


def _show_date() -> Callable[[Any], str]:
    locale = get_locale_for_language("fr", default=True)
    assert locale is not None
    return locale.date_displayer.display


class Describer:
    """Ce qui permet à l'utilisatrice de reconnaître quelqu'un."""

    def __init__(self, db: Any):
        self.db = db
        self.show_date = _show_date()

    def _name(self, handle: str | None) -> str | None:
        """Le nom d'un proche ; rien pour une fiche « ? ? », qui n'aide pas."""
        if not handle:
            return None
        try:
            person = self.db.get_person_from_handle(handle)
        except HandleError:
            return None
        if name_info(person.get_primary_name()).unknown:
            return None
        return display_name(person)

    def _event(self, ref: Any) -> str | None:
        if ref is None:
            return None
        try:
            event = self.db.get_event_from_handle(ref.ref)
        except HandleError:
            return None
        parts = [self.show_date(event.get_date_object())]
        if event.get_place_handle():
            try:
                place = self.db.get_place_from_handle(event.get_place_handle())
                parts.append(place_displayer.display(self.db, place))
            except HandleError:
                pass
        return ", ".join(p for p in parts if p) or None

    def person(self, handle: str) -> dict[str, Any]:
        """Nom, naissance, décès, parents et conjoints, prêts à afficher."""
        person = self.db.get_person_from_handle(handle)
        parents: list[str | None] = []
        family_handle = person.get_main_parents_family_handle()
        if family_handle:
            family = self.db.get_family_from_handle(family_handle)
            parents = [
                self._name(family.get_father_handle()),
                self._name(family.get_mother_handle()),
            ]
        partners = []
        for family_handle in person.get_family_handle_list():
            family = self.db.get_family_from_handle(family_handle)
            for partner in (family.get_father_handle(), family.get_mother_handle()):
                if partner and partner != handle:
                    partners.append(self._name(partner))
        return {
            "handle": handle,
            "gramps_id": person.gramps_id,
            "name": display_name(person),
            "sex": {Person.MALE: "M", Person.FEMALE: "F"}.get(person.get_gender(), "U"),
            "birth": self._event(person.get_birth_ref()),
            "death": self._event(person.get_death_ref()),
            "parents": [p for p in parents if p],
            "partners": [p for p in partners if p],
        }


def _two_trees() -> tuple[str, str]:
    body = _body()
    first, second = body.get("first"), body.get("second")
    store.check_exists(first)
    store.check_exists(second)
    if first == second:
        abort_with_message(422, MSG_TWO_TREES, error_type="tree_refused")
    return first, second  # type: ignore[return-value]


def default_name(first: str, second: str) -> str:
    """« Durand et Martin », si ce nom est libre."""
    return store.free_name(f"{store.tree_name(first)} et {store.tree_name(second)}")


@racines_bp.route("/trees/merge/preview", methods=["POST"])
@racines_bp.doc(operationId="post_racines_trees_merge_preview")
@local_only(PERMS)
def merge_preview():
    """Les personnes présentes dans les deux arbres. N'écrit rien."""
    first, second = _two_trees()
    current = get_tree_from_jwt_or_fail()
    with _reading(first) as db1, _reading(second) as db2:
        one, two = Describer(db1), Describer(db2)
        pairs = [
            {
                "first": one.person(match.first),
                "second": two.person(match.second),
                "score": match.score,
                "sure": match.sure,
                "reasons_fr": match.reasons,
            }
            for match in Matcher(db1, db2).find()
        ]
    return jsonify(
        {
            "first": store.describe(first, current),
            "second": store.describe(second, current),
            "suggested_name": default_name(first, second),
            "pairs": pairs,
        }
    )


@racines_bp.route("/trees/<string:tree>/people", methods=["GET"])
@racines_bp.doc(operationId="get_racines_tree_people")
@local_only(PERMS)
def find_people(tree: str):
    """Cherche une personne par son nom dans un arbre, ouvert ou non (``q``)."""
    store.check_exists(tree)
    words = normalize(request.args.get("q", "")[:200]).split()
    if not words:
        return jsonify([])
    with _reading(tree) as db:
        found = []
        for person in db.iter_people():
            name = display_name(person)
            text = f" {normalize(name)}"
            if all(f" {word}" in text for word in words):
                found.append((name, person.handle))
        found.sort()
        describer = Describer(db)
        return jsonify([describer.person(h) for _name, h in found[:MAX_FOUND]])


# ---------------------------------------------------------------------------
# Réunion
# ---------------------------------------------------------------------------


def _copy_database(source: str, target: str) -> None:
    """Copie exacte de la base du premier arbre dans le nouveau.

    Par le mécanisme de copie de SQLite : la source n'est que lue, et la
    copie est cohérente même si une écriture était en cours.
    """
    uri = (store.tree_path(source) / store.DB_FILE).resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True, timeout=30)) as origin, closing(
        sqlite3.connect(store.tree_path(target) / store.DB_FILE, timeout=30)
    ) as copy:
        origin.backup(copy)


class PhotoCopier:
    """Copie les photos d'un arbre dans le dossier du nouvel arbre."""

    def __init__(self, source: str, target: str):
        self.source, self.target = store.media_dir(source), store.media_dir(target)
        self.missing = 0

    def __call__(self, media: Any) -> str | None:
        """Nouveau chemin relatif, None pour garder le chemin tel quel."""
        path = media.get_path()
        if self.source is None or self.target is None or not path:
            return None
        if os.path.isabs(path) or re.match(r"^[A-Za-z]:|^[\\/]", path):
            return None
        root = self.source.resolve()
        origin = (root / path).resolve()
        if root not in origin.parents or not origin.is_file():
            self.missing += 1
            return None
        return self._place(origin, Path(path))

    def _place(self, origin: Path, relative: Path) -> str:
        assert self.target is not None
        for number in range(1, 1000):
            name = relative
            if number > 1:
                name = relative.with_name(f"{relative.stem} ({number}){relative.suffix}")
            target = self.target / name
            if not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(origin, target)
                return name.as_posix()
            if _same_file(origin, target):
                return name.as_posix()
        raise OSError(f"Trop de fichiers nommés {relative.name}")


def _same_file(first: Path, second: Path) -> bool:
    if first.stat().st_size != second.stat().st_size:
        return False
    with open(first, "rb") as one, open(second, "rb") as two:
        while True:
            a, b = one.read(1 << 20), two.read(1 << 20)
            if a != b:
                return False
            if not a:
                return True


def _pairs(body: dict[str, Any]) -> list[tuple[str, str]]:
    pairs = body.get("pairs")
    if not isinstance(pairs, list) or not all(
        isinstance(p, list) and len(p) == 2 and all(isinstance(h, str) for h in p)
        for p in pairs
    ):
        abort_with_message(422, "La liste des personnes communes est mal écrite.")
    return [(p[0], p[1]) for p in pairs]  # type: ignore[union-attr]


def _fill(
    tree: str, first: str, second: str, pairs: list[tuple[str, str]]
) -> tuple[UnionResult, int]:
    """Écrit la réunion dans l'arbre ``tree``, tout ou rien."""
    _copy_database(first, tree)
    with _reading(second) as other, _reading(tree, readonly=False) as db:
        mine = PhotoCopier(first, tree)
        for media in db.iter_media():
            mine(media)  # même chemin : le dossier du nouvel arbre est vide
        photos = PhotoCopier(second, tree)
        # avant d'écrire : le nouvel arbre est encore une copie du premier
        sources = origins.sources_of(first, db), origins.sources_of(second, other)
        union = Union(db, other, pairs, show_date=_show_date())
        union.prepare()
        with atomic(db):
            result = union.write(photos)
        origins.save(
            tree, origins.combine(*sources, result.handles, db.get_person_handles())
        )
        if result.home_person:
            db.set_default_person_handle(result.home_person)
    return result, mine.missing + photos.missing


@racines_bp.route("/trees/merge", methods=["POST"])
@racines_bp.doc(operationId="post_racines_trees_merge")
@local_only(PERMS)
def merge_trees():
    """Réunit deux arbres dans un nouveau, puis l'ouvre.

    Corps : ``first``, ``second`` (identifiants), ``pairs`` (personnes communes
    confirmées : ``[[fiche du premier, fiche du second], …]``) et ``name``
    facultatif. Les deux arbres de départ ne sont que lus.
    """
    from ..backup import start_background_backup

    first, second = _two_trees()
    body = _body()
    pairs = _pairs(body)
    user_id = get_jwt_identity()
    name = (
        store.check_free_name(body["name"])
        if body.get("name")
        else default_name(first, second)
    )
    sources = [store.tree_name(first), store.tree_name(second)]
    tree = store.create(name, like=first, merged_from=sources)
    try:
        result, missing = _fill(tree, first, second, pairs)
        _carry_ignored(first, second, tree, result)
        report = {
            "created_at": store.now(),
            "name": name,
            "first": {"name": sources[0], "people": store.count_people(first)},
            "second": {"name": sources[1], "people": store.count_people(second)},
            "people": store.count_people(tree),
            "people_merged": result.people_merged,
            "people_added": result.people_added,
            "families_merged": result.families_merged,
            "places_merged": result.places_merged,
            "photos_missing": missing,
            **_numbers(tree, result),
        }
        write_json_atomic(os.path.join(get_tree_data_dir(tree), REPORT_FILE), report)
    except UnionRefused as exc:
        forget(tree)
        abort_with_message(422, str(exc), error_type="merge_refused")
    except Exception:  # pylint: disable=broad-except
        current_app.logger.exception("Réunion de deux arbres annulée")
        forget(tree)
        abort_with_message(500, MSG_FAILED, error_type="merge_failed")
    try:
        post_import_updates(tree, user_id)
    except Exception:  # pylint: disable=broad-except
        current_app.logger.exception("Mise à jour après réunion incomplète")
    opened = switch_to(tree, user_id)
    start_background_backup(tree, user_id)
    return jsonify({**opened, "report": report}), 201


def _numbers(tree: str, result: UnionResult) -> dict[str, Any]:
    """Différences et personne de départ, avec les numéros des fiches."""
    with _reading(tree) as db:

        def number(handle: str | None) -> str | None:
            return db.get_person_from_handle(handle).gramps_id if handle else None

        return {
            "home_person": number(result.home_person),
            "differences": [
                {**asdict(d), "gramps_id": number(d.person)} for d in result.differences
            ],
        }


def _carry_ignored(first: str, second: str, tree: str, result: UnionResult) -> None:
    """« Ce ne sont pas des doublons » : ses réponses suivent dans le nouvel arbre."""
    for a, b in load_ignored(first):
        add_ignored(tree, a, b)
    for a, b in load_ignored(second):
        one, two = result.handles.get(a, a), result.handles.get(b, b)
        if one != two:
            add_ignored(tree, one, two)


@racines_bp.route("/trees/merge/report", methods=["GET"])
@racines_bp.doc(operationId="get_racines_trees_merge_report")
@local_only(PERMS)
def merge_report():
    """Le bilan de la réunion dont vient l'arbre ouvert."""
    tree = get_tree_from_jwt_or_fail()
    report = read_json(os.path.join(get_tree_data_dir(tree), REPORT_FILE), None)
    if not isinstance(report, dict):
        abort_with_message(404, "Cet arbre ne vient pas d'une réunion.")
    return jsonify(report)
