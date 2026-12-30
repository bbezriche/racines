"""Photos et documents d'un GEDCOM importé (revue v0.1, I10).

Un GEDCOM d'un autre logiciel cite ses photos par leur chemin sur le PC
(``C:\\Users\\Mamie\\Documents\\ELIE\\Photos\\x.jpg``) ou par un chemin
relatif au fichier ``.ged`` (``Photos\\x.jpg``). Hors du dossier des médias
de Racines, Gramps Web ne les affiche pas et la sauvegarde ne les contient pas.

À l'import, en mode local seulement (Racines tourne sur le PC de
l'utilisatrice) :

1. chaque nouveau média est cherché : chemin tel quel, puis la fin de son
   chemin dans le dossier du fichier ``.ged`` (retrouvé par son nom et sa
   taille dans les dossiers habituels : Bureau, Documents, Téléchargements,
   Images…) ;
2. un fichier trouvé est **copié** (l'original n'est jamais modifié) dans
   ``<médias>/Photos importées/<nom du .ged>/`` et le média pointe vers la
   copie ; le chemin d'origine est gardé dans un attribut ;
3. les fichiers introuvables sont listés dans le rapport de migration.

Seuls les types de fichiers de photos, sons, vidéos et documents sont
copiés : un GEDCOM ne peut pas faire recopier un fichier quelconque du PC.
Les copies faites sont retirées si l'import échoue (``undo``).
"""

from __future__ import annotations

import hashlib
import logging
import os
import re
import shutil
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

from flask import current_app, request
from gramps.gen.db import DbTxn
from gramps.gen.lib import Attribute, AttributeType
from gramps.gen.utils.file import create_checksum

from ..trees.store import media_prefix
from .importer import MEDIA_ORIGINAL_PATH

_LOG = logging.getLogger(__name__)

IMPORT_FOLDER = "Photos importées"
MEDIA_EXTENSIONS = {
    # photos
    ".jpg", ".jpeg", ".jpe", ".png", ".gif", ".bmp", ".tif", ".tiff",
    ".webp", ".heic", ".heif",
    # documents
    ".pdf", ".doc", ".docx", ".odt", ".rtf", ".txt",
    # sons et vidéos
    ".mp3", ".wav", ".m4a", ".ogg", ".mp4", ".avi", ".mov", ".mpg",
    ".mpeg", ".wmv",
}  # fmt: skip
MAX_FILE_BYTES = 500 * 1024 * 1024
# dossiers où l'on cherche le fichier .ged envoyé (sous le dossier personnel)
USUAL_FOLDERS = (
    "Desktop",
    "Bureau",
    "Documents",
    "Downloads",
    "Téléchargements",
    "Pictures",
    "Images",
    "OneDrive",
)
SEARCH_DEPTH = 4
SEARCH_MAX_DIRS = 20000
MISSING_LISTED = 200

_WIN_DRIVE = re.compile(r"^[A-Za-z]:[\\/]")


@dataclass
class MediaOutcome:
    """Ce qui est arrivé aux médias d'un import."""

    checked: bool = True
    copied: list[dict[str, str]] = field(default_factory=list)
    in_place: int = 0
    missing: list[dict[str, str]] = field(default_factory=list)
    refused: list[dict[str, str]] = field(default_factory=list)

    def summary(self) -> dict[str, Any]:
        return {
            "checked": self.checked,
            "copied": len(self.copied),
            "in_place": self.in_place,
            "missing": len(self.missing),
            "refused": len(self.refused),
        }


def path_parts(path: str) -> list[str]:
    """Morceaux d'un chemin Windows ou POSIX, sans lecteur ni « . »/« .. »."""
    text = _WIN_DRIVE.sub("", path.strip())
    parts = [p for p in re.split(r"[\\/]+", text) if p not in ("", ".", "..")]
    return parts


def is_absolute(path: str) -> bool:
    return bool(_WIN_DRIVE.match(path)) or path.startswith(("\\\\", "/"))


def _inside(base: Path, candidate: Path) -> bool:
    try:
        candidate.resolve().relative_to(base.resolve())
    except ValueError:
        return False
    return True


def find_source_dirs(file_name: str, size: int, roots: Iterable[Path]) -> list[Path]:
    """Dossiers qui contiennent un fichier ``file_name`` de ``size`` octets.

    Recherche bornée (profondeur et nombre de dossiers) dans ``roots`` ; les
    dossiers cachés et ``AppData`` sont ignorés.
    """
    found: list[Path] = []
    visited = 0
    for root in roots:
        if not root.is_dir():
            continue
        stack = [(root, 0)]
        while stack and visited < SEARCH_MAX_DIRS:
            folder, depth = stack.pop()
            visited += 1
            try:
                entries = list(os.scandir(folder))
            except OSError:
                continue
            for entry in entries:
                try:
                    if entry.is_file() and entry.name == file_name:
                        if entry.stat().st_size == size and Path(folder) not in found:
                            found.append(Path(folder))
                    elif (
                        entry.is_dir(follow_symlinks=False)
                        and depth < SEARCH_DEPTH
                        and not entry.name.startswith(".")
                        and entry.name.lower() != "appdata"
                    ):
                        stack.append((Path(entry.path), depth + 1))
                except OSError:
                    continue
    return found


def default_search_roots() -> list[Path]:
    """Dossiers habituels de l'utilisatrice (ou ``RACINES_MEDIA_SEARCH_DIRS``)."""
    configured = current_app.config.get("RACINES_MEDIA_SEARCH_DIRS")
    if configured is not None:
        return [Path(p) for p in configured]
    home = Path.home()
    return [home / name for name in USUAL_FOLDERS]


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def _safe_name(text: str) -> str:
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", text).strip(" .")
    return name[:80] or "import"


class MediaImportJob:
    """Copie des médias d'un import ; ``undo`` retire les copies faites."""

    def __init__(
        self,
        db: Any,
        base_dir: str | None,
        ged_name: str,
        source_dirs: list[Path],
        enabled: bool,
    ):
        self.db = db
        self.base_dir = Path(base_dir) if base_dir else None
        self.ged_name = ged_name
        self.source_dirs = source_dirs
        # photos livrées avec l'arbre (.gpkg) : elles passent avant tout le reste
        self.package_dir: Path | None = None
        self.enabled = enabled and self.base_dir is not None
        self.created: list[Path] = []
        self.before = set(db.get_media_handles()) if self.enabled else set()

    # -- recherche ----------------------------------------------------------

    def locate(self, path: str) -> tuple[str, Path | None]:
        """(``in_place``|``found``|``missing``, fichier trouvé)."""
        assert self.base_dir is not None
        if self.package_dir is not None and path_parts(path):
            packed = self.package_dir.joinpath(*path_parts(path))
            if packed.is_file() and _inside(self.package_dir, packed):
                return "found", packed
        if path and not is_absolute(path):
            local = (
                self.base_dir / Path(*path_parts(path)) if path_parts(path) else None
            )
            if local is not None and local.is_file() and _inside(self.base_dir, local):
                return "in_place", local
        if path and is_absolute(path) and os.path.isfile(path):
            if _inside(self.base_dir, Path(path)):
                return "in_place", Path(path)
            return "found", Path(path)
        parts = path_parts(path)
        # la fin du chemin la plus longue d'abord : « Photos/x.jpg » avant « x.jpg »
        for size in range(min(4, len(parts)), 0, -1):
            tail = parts[-size:]
            for folder in self.source_dirs:
                candidate = folder.joinpath(*tail)
                if candidate.is_file():
                    return "found", candidate
        return "missing", None

    # -- copie --------------------------------------------------------------

    def _destination(self, source: Path) -> tuple[Path, bool]:
        """Fichier de destination, et True s'il existe déjà à l'identique."""
        assert self.base_dir is not None
        folder = self.base_dir / IMPORT_FOLDER / _safe_name(Path(self.ged_name).stem)
        folder.mkdir(parents=True, exist_ok=True)
        stem, suffix = source.stem, source.suffix
        digest = None
        for i in range(1, 1000):
            name = f"{stem}{suffix}" if i == 1 else f"{stem} ({i}){suffix}"
            dest = folder / name
            if not dest.exists():
                return dest, False
            if dest.stat().st_size == source.stat().st_size:
                digest = digest or _sha256(source)
                if _sha256(dest) == digest:
                    return dest, True
        raise OSError(f"Trop de fichiers nommés {source.name}")

    def _copy(self, source: Path) -> Path:
        dest, same = self._destination(source)
        if same:
            return dest
        fd, tmp = tempfile.mkstemp(prefix=".racines-", dir=dest.parent)
        os.close(fd)
        try:
            shutil.copyfile(source, tmp)
            os.replace(tmp, dest)
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise
        self.created.append(dest)
        return dest

    def run(self, _result: Any = None) -> MediaOutcome:
        """Cherche et copie les médias créés par l'import."""
        outcome = MediaOutcome(checked=self.enabled)
        if not self.enabled:
            return outcome
        assert self.base_dir is not None
        new_handles = [h for h in self.db.get_media_handles() if h not in self.before]
        changed = []
        for handle in new_handles:
            media = self.db.get_media_from_handle(handle)
            path = media.get_path() or ""
            item = {"title": media.get_description() or "", "path": path}
            status, found = self.locate(path)
            if status == "in_place":
                outcome.in_place += 1
                continue
            if found is None:
                outcome.missing.append(item)
                continue
            if found.suffix.lower() not in MEDIA_EXTENSIONS:
                outcome.refused.append({**item, "reason": "type"})
                continue
            if found.stat().st_size > MAX_FILE_BYTES:
                outcome.refused.append({**item, "reason": "taille"})
                continue
            dest = self._copy(found)
            rel = dest.relative_to(self.base_dir).as_posix()
            if not any(
                str(a.get_type()) == MEDIA_ORIGINAL_PATH
                for a in media.get_attribute_list()
            ):
                attr = Attribute()
                attr.set_type(
                    AttributeType((AttributeType.CUSTOM, MEDIA_ORIGINAL_PATH))
                )
                attr.set_value(path)
                media.add_attribute(attr)
            media.set_path(rel)
            media.set_checksum(create_checksum(str(dest)))
            changed.append(media)
            outcome.copied.append({**item, "copy": rel})
        if changed:
            with DbTxn(
                "Racines : photos copiées dans le dossier des médias", self.db
            ) as trans:
                for media in changed:
                    self.db.commit_media(media, trans)
        return outcome

    def undo(self) -> None:
        """Retire les copies faites (import annulé)."""
        for path in self.created:
            try:
                path.unlink()
            except OSError:
                _LOG.warning("Copie de média non retirée : %s", path)
        self.created.clear()


def media_import_job(
    db: Any, tree: str | None, ged_name: str, ged_size: int
) -> MediaImportJob:
    """Prépare la copie des médias d'un import dans l'arbre ``tree``."""
    config = current_app.config
    enabled = bool(config.get("RACINES_LOCAL_MODE"))
    base_dir = config.get("MEDIA_BASE_DIR") or None
    if base_dir and base_dir.startswith("s3://"):
        enabled = False
    if base_dir and tree:
        prefix = tree if config.get("MEDIA_PREFIX_TREE") else media_prefix(tree)
        if prefix:
            base_dir = os.path.join(base_dir, prefix)
    source_dirs: list[Path] = []
    if enabled:
        explicit = request.form.get("source_dir")
        if explicit and Path(explicit).is_dir():
            source_dirs.append(Path(explicit))
        for folder in find_source_dirs(ged_name, ged_size, default_search_roots()):
            if folder not in source_dirs:
                source_dirs.append(folder)
    return MediaImportJob(db, base_dir, ged_name, source_dirs, enabled)


def add_media_to_report(report: dict, outcome: MediaOutcome) -> None:
    """Ajoute au rapport le devenir des photos, avec des messages simples."""
    report["media"] = {
        "summary": outcome.summary(),
        "copied": outcome.copied,
        "missing": outcome.missing[:MISSING_LISTED],
        "refused": outcome.refused,
    }
    warnings = report.setdefault("warnings", [])
    if outcome.copied:
        count = len(outcome.copied)
        warnings.append(
            {
                "level": "info",
                "message_fr": f"{count} photo(s) ou document(s) ont été copiés "
                "dans Racines : ils sont maintenant sauvegardés avec votre "
                "arbre. Vos fichiers d'origine n'ont pas été touchés.",
                "line": None,
            }
        )
    if outcome.missing:
        count = len(outcome.missing)
        warnings.append(
            {
                "level": "attention",
                "message_fr": f"{count} photo(s) ou document(s) n'ont pas été "
                "trouvés sur cet ordinateur. Ils restent dans votre arbre avec "
                "une icône « photo absente ». Si vous les retrouvez, vous "
                "pourrez les ajouter plus tard.",
                "line": None,
            }
        )
    if outcome.refused:
        warnings.append(
            {
                "level": "attention",
                "message_fr": f"{len(outcome.refused)} fichier(s) cités par le "
                "GEDCOM n'ont pas été copiés (type de fichier inhabituel ou "
                "fichier trop gros). Ils restent listés dans le rapport.",
                "line": None,
            }
        )
