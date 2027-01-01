"""Lanceur de Racines (application de bureau, d'abord pour Windows).

Un double-clic sur l'icône « Racines » lance ce script. Il :

1. prépare le dossier de données (``%LOCALAPPDATA%\\Racines`` sous Windows) ;
2. démarre le serveur local (waitress) sur 127.0.0.1, sur un port libre (le
   même d'une fois sur l'autre si possible, pour garder les réglages de
   l'interface), et ouvre tout de suite la fenêtre de l'application (Edge en
   mode application) sur un écran de chargement (ADR 0014) ;
3. pendant ce temps, charge Gramps et l'API, crée au premier lancement l'arbre
   et l'utilisatrice propriétaire, et cherche une mise à jour sur GitHub ;
4. passe la main à l'API : la page, qui a reçu ``window.__RACINES__`` (secret
   de connexion à usage local, renouvelé à chaque démarrage), affiche l'accueil ;
5. en temps masqué, charge le reste et demande la sauvegarde quotidienne (faite
   si la dernière date de plus de 24 h) ;
6. arrête proprement le serveur quand la fenêtre se ferme.

``--headless`` fait tout sauf la fenêtre et les mises à jour : pour les tests
et le test de fumée de l'intégration continue.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import logging
import logging.handlers
import os
import secrets
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from contextlib import closing
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterable

APP_NAME = "Racines"
DEFAULT_PORT = 47321
HOST = "127.0.0.1"
DEFAULT_UPDATE_REPO = "bbezriche/racines"
LOCAL_USER = "racines"
DEFAULT_TREE_NAME = "Mon arbre"
# nombre de modules chargés au démarrage précédent (réglages) : il étalonne la
# barre de chargement
MODULES_SETTING = "modules_au_demarrage"
DELETED_TREE_FILE = "supprime"  # voir gramps_webapi/racines/trees/store.py
INSTALLER_PREFIX = "Racines-Setup-"

LAUNCHER_DIR = Path(__file__).resolve().parent
REPO_ROOT = LAUNCHER_DIR.parent
if str(LAUNCHER_DIR) not in sys.path:
    sys.path.insert(0, str(LAUNCHER_DIR))

import racines_demarrage as demarrage  # noqa: E402
import racines_paquet as paquet  # noqa: E402

LOG = logging.getLogger("racines.launcher")


# --------------------------------------------------------------------------
# Dossiers et réglages
# --------------------------------------------------------------------------


def default_data_dir() -> Path:
    """Dossier de données de l'utilisatrice."""
    if env := os.environ.get("RACINES_DATA_DIR"):
        return Path(env)
    if sys.platform == "win32":
        base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(base) / APP_NAME
    base = os.environ.get("XDG_DATA_HOME") or str(Path.home() / ".local" / "share")
    return Path(base) / "racines"


@dataclass
class Paths:
    """Arborescence du dossier de données (noms en français pour l'aidant)."""

    root: Path

    @property
    def trees(self) -> Path:
        return self.root / "arbre"

    @property
    def media(self) -> Path:
        return self.root / "medias"

    @property
    def config(self) -> Path:
        return self.root / "config"

    @property
    def logs(self) -> Path:
        return self.root / "journaux"

    @property
    def backups(self) -> Path:
        return self.root / "sauvegardes"

    @property
    def cache(self) -> Path:
        return self.root / "cache"

    @property
    def run(self) -> Path:
        return self.root / "cache" / "run"

    @property
    def settings_file(self) -> Path:
        return self.config / "racines.json"

    @property
    def user_db(self) -> Path:
        return self.config / "utilisateurs.sqlite"

    @property
    def server_file(self) -> Path:
        return self.run / "serveur.json"

    @property
    def stop_file(self) -> Path:
        return self.run / "arreter"

    @property
    def show_file(self) -> Path:
        """Demande d'un second lancement : « remets ta fenêtre devant »."""
        return self.run / "montrer"

    @property
    def lock_file(self) -> Path:
        return self.run / "racines.lock"

    @property
    def instance_file(self) -> Path:
        return self.run / "instance.json"

    def ensure(self) -> None:
        for path in (
            self.trees,
            self.media,
            self.config,
            self.logs,
            self.backups,
            self.cache,
            self.run,
        ):
            path.mkdir(parents=True, exist_ok=True)


@dataclass
class Settings:
    """Réglages persistants (config/racines.json)."""

    secret_key: str = ""
    port: int = DEFAULT_PORT
    tree_id: str | None = None
    tree_name: str = DEFAULT_TREE_NAME
    user: str = LOCAL_USER
    update_repo: str = DEFAULT_UPDATE_REPO
    # jeton GitHub en lecture seule, seulement si le dépôt est privé
    update_token: str | None = None
    check_updates: bool = True
    last_backup: str | None = None
    extra: dict[str, Any] = field(default_factory=dict)
    # d'où viennent les réglages (voir load) ; jamais enregistré
    status: str = field(default="ok", compare=False)

    KNOWN = (
        "secret_key",
        "port",
        "tree_id",
        "tree_name",
        "user",
        "update_repo",
        "update_token",
        "check_updates",
        "last_backup",
    )

    # type attendu de chaque réglage (un réglage d'un autre type est ignoré)
    TYPES = {
        "secret_key": (str,),
        "port": (int,),
        "tree_id": (str, type(None)),
        "tree_name": (str,),
        "user": (str,),
        "update_repo": (str,),
        "update_token": (str, type(None)),
        "check_updates": (bool,),
        "last_backup": (str, type(None)),
    }

    @staticmethod
    def backup_path(path: Path) -> Path:
        return path.with_suffix(".json.bak")

    @staticmethod
    def _read(path: Path) -> dict[str, Any] | None:
        """Contenu d'un fichier de réglages, ou None s'il est illisible."""
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        return data if isinstance(data, dict) else None

    @classmethod
    def load(cls, path: Path) -> "Settings":
        """Lit les réglages ; un fichier abîmé est mis de côté et la copie
        ``.bak`` (dernier fichier valide) prend le relais.

        ``status`` dit d'où viennent les réglages : ``ok``, ``absent`` (premier
        lancement, ou fichier perdu), ``copie`` (repris de la copie) ou
        ``illisible`` (valeurs par défaut).
        """
        data: dict[str, Any] = {}
        status = "absent"
        if path.exists():
            read = cls._read(path)
            if read is not None:
                data, status = read, "ok"
            else:
                LOG.error("Réglages illisibles : %s mis de côté", path)
                try:
                    shutil.copyfile(path, path.with_suffix(".json.illisible"))
                except OSError:
                    LOG.exception("Copie des réglages illisibles impossible")
                status = "illisible"
        if status != "ok":
            backup = cls._read(cls.backup_path(path))
            if backup is not None:
                LOG.warning("Réglages repris de la copie %s", cls.backup_path(path))
                data, status = backup, "copie"
        known: dict[str, Any] = {}
        for key in cls.KNOWN:
            if key not in data:
                continue
            value = data[key]
            valid = isinstance(value, cls.TYPES[key]) and not (
                isinstance(value, bool) and bool not in cls.TYPES[key]
            )
            if key == "port" and valid and not 0 <= value <= 65535:
                valid = False
            if valid:
                known[key] = value
            else:
                LOG.error("Réglage « %s » invalide (%r) : ignoré", key, value)
        settings = cls(**known)
        settings.extra = {k: v for k, v in data.items() if k not in cls.KNOWN}
        settings.status = status
        if not settings.secret_key:
            settings.secret_key = secrets.token_urlsafe(48)
        return settings

    def save(self, path: Path) -> None:
        """Écriture sûre : fichier temporaire écrit sur le disque, copie du
        fichier précédent (``.bak``), puis remplacement."""
        data = {k: getattr(self, k) for k in self.KNOWN}
        data.update(self.extra)
        text = json.dumps(data, indent=2, ensure_ascii=False)
        tmp = path.with_suffix(".json.tmp")
        with open(tmp, "w", encoding="utf-8") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        if self._read(path) is not None:
            shutil.copyfile(path, self.backup_path(path))
        os.replace(tmp, path)


def write_json_atomic(path: Path, data: Any) -> None:
    """Fichier JSON écrit d'un coup (temporaire puis remplacement)."""
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    with open(tmp, "w", encoding="utf-8") as handle:
        handle.write(json.dumps(data))
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(tmp, path)


def setup_logging(paths: Paths, verbose: bool = False) -> None:
    """Journal tournant dans journaux/racines.log (+ console si disponible)."""
    root = logging.getLogger()
    root.setLevel(logging.DEBUG if verbose else logging.INFO)
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s")
    file_handler = logging.handlers.RotatingFileHandler(
        paths.logs / "racines.log", maxBytes=2_000_000, backupCount=5, encoding="utf-8"
    )
    file_handler.setFormatter(fmt)
    root.addHandler(file_handler)
    if sys.stderr is not None:
        console = logging.StreamHandler()
        console.setFormatter(fmt)
        root.addHandler(console)


def fix_windowless_streams() -> None:
    """Sous pythonw.exe, stdout/stderr valent None : on les redirige."""
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")


# --------------------------------------------------------------------------
# Port, secret, page d'accueil
# --------------------------------------------------------------------------


def port_is_free(port: int, host: str = HOST) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        if os.name != "nt":
            # comme waitress : une connexion en TIME_WAIT n'occupe pas le port.
            # (Sous Windows, SO_REUSEADDR permettrait de voler un port occupé.)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind((host, port))
        except OSError:
            return False
    return True


def choose_port(preferred: int | None, host: str = HOST) -> int:
    """Le port préféré s'il est libre (même origine => mêmes réglages
    d'interface), sinon un port libre attribué par le système."""
    if preferred and port_is_free(preferred, host):
        return preferred
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((host, 0))
        return sock.getsockname()[1]


def generate_secret() -> str:
    return secrets.token_urlsafe(32)


def inject_racines(index_html: str, payload: dict[str, Any]) -> str:
    """Insère ``window.__RACINES__`` dans la page, juste avant ``</head>``."""
    data = json.dumps(payload, ensure_ascii=True)
    # rien dans les données ne doit pouvoir fermer la balise <script>
    data = data.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    script = f"<script>window.__RACINES__ = {data};</script>"
    marker = "</head>"
    pos = index_html.lower().find(marker)
    if pos == -1:
        return script + index_html
    return index_html[:pos] + script + index_html[pos:]


def brand_index(index_html: str) -> str:
    """Titre de fenêtre « Racines » et langue française."""
    out = index_html.replace("<title>Gramps Web</title>", f"<title>{APP_NAME}</title>")
    return out.replace('<html lang="en">', '<html lang="fr">')


def _is_loopback_host(host_header: str) -> bool:
    host = host_header.strip().lower()
    if host.startswith("["):
        host = host[1:].split("]", 1)[0]
    else:
        host = host.rsplit(":", 1)[0] if host.count(":") == 1 else host
    return host in ("127.0.0.1", "localhost", "::1")


class IndexInjector:
    """Intergiciel WSGI : sert la page d'accueil avec ``window.__RACINES__``.

    Seules les navigations (``/``, ``/index.html`` et les routes de
    l'application, sans extension) sont interceptées, et seulement si l'en-tête
    Host désigne la boucle locale (protection contre le « DNS rebinding »).
    """

    def __init__(
        self,
        app: Callable,
        static_dir: Path,
        payload: dict[str, Any],
        is_ready: Callable[[], bool] = lambda: True,
    ):
        self.app = app
        self.static_dir = static_dir
        raw = (static_dir / "index.html").read_text(encoding="utf-8")
        page = demarrage.build_page(brand_index(raw), str(payload.get("version", "")))
        # « pret » : l'API répond déjà (page rechargée), l'écran de chargement
        # n'a pas à clignoter
        self._bodies = {
            ready: inject_racines(page, {**payload, "pret": ready}).encode("utf-8")
            for ready in (False, True)
        }
        self._is_ready = is_ready
        self._window = demarrage.WINDOW_PAGE.read_bytes()

    @property
    def body(self) -> bytes:
        return self._bodies[bool(self._is_ready())]

    def wants_index(self, environ: dict) -> bool:
        if environ.get("REQUEST_METHOD") not in ("GET", "HEAD"):
            return False
        path = environ.get("PATH_INFO") or "/"
        if path in ("/", "/index.html"):
            return True
        if path.startswith("/api/") or path in ("/api", "/ready", demarrage.STATUS_PATH):
            return False
        if os.path.splitext(path)[1]:
            return False
        return not (self.static_dir / path.lstrip("/")).is_file()

    def __call__(self, environ: dict, start_response: Callable) -> Iterable[bytes]:
        wants_index = self.wants_index(environ)
        if not wants_index and environ.get("PATH_INFO") != demarrage.STATUS_PATH:
            return self.app(environ, start_response)
        # l'avancement donne le nom de l'arbre : même protection que la page
        if not _is_loopback_host(environ.get("HTTP_HOST", "")):
            start_response("403 Forbidden", [("Content-Type", "text/plain")])
            return [b"Forbidden"]
        if not wants_index:
            return self.app(environ, start_response)
        is_window = environ.get("PATH_INFO") == demarrage.WINDOW_PATH
        body = self._window if is_window else self.body
        start_response(
            "200 OK",
            [
                ("Content-Type", "text/html; charset=utf-8"),
                ("Content-Length", str(len(body))),
                ("Cache-Control", "no-store"),
                # dans le cadre de Racines (/fenetre), jamais dans un autre site
                ("X-Frame-Options", "SAMEORIGIN"),
                ("Referrer-Policy", "no-referrer"),
            ],
        )
        return [] if environ["REQUEST_METHOD"] == "HEAD" else [body]


# --------------------------------------------------------------------------
# Localisation des fichiers livrés
# --------------------------------------------------------------------------


def find_frontend_dir(explicit: str | None = None) -> Path:
    candidates = [
        explicit,
        os.environ.get("RACINES_FRONTEND_DIR"),
        LAUNCHER_DIR / "frontend",
        REPO_ROOT / "gramps-web" / "dist",
    ]
    for cand in candidates:
        if cand and (Path(cand) / "index.html").is_file():
            # chemin absolu : Flask lirait un chemin relatif depuis son
            # propre dossier, et l'interface resterait blanche
            return Path(cand).resolve()
    raise FileNotFoundError(
        "Interface introuvable : construisez gramps-web (npm run build) "
        "ou indiquez --frontend-dir."
    )


def find_alembic_dir() -> Path | None:
    candidates = [
        os.environ.get("RACINES_ALEMBIC_DIR"),
        LAUNCHER_DIR / "alembic",
        REPO_ROOT / "gramps-web-api",
    ]
    for cand in candidates:
        if cand and (Path(cand) / "alembic.ini").is_file():
            return Path(cand)
    return None


def python_console_exe() -> str:
    """python.exe plutôt que pythonw.exe pour les sous-processus."""
    exe = Path(sys.executable)
    if exe.name.lower() == "pythonw.exe" and (exe.parent / "python.exe").exists():
        return str(exe.parent / "python.exe")
    return str(exe)


def no_window_flags() -> int:
    return getattr(subprocess, "CREATE_NO_WINDOW", 0)


# --------------------------------------------------------------------------
# Préparation de l'API
# --------------------------------------------------------------------------


def setup_runtime_env(executable: str | None = None) -> None:
    """Python embarqué (MSYS2) : où trouver les typelibs GObject et les DLL.

    Sans effet en développement, où ces dossiers n'existent pas à côté de
    l'interpréteur.
    """
    prefix = Path(executable or sys.executable).resolve().parent.parent
    typelibs = prefix / "lib" / "girepository-1.0"
    if typelibs.is_dir():
        os.environ.setdefault("GI_TYPELIB_PATH", str(typelibs))
    if (prefix / "share" / "glib-2.0").is_dir():
        os.environ.setdefault("XDG_DATA_DIRS", str(prefix / "share"))
    bindir = prefix / "bin"
    if sys.platform == "win32" and bindir.is_dir():
        os.environ["PATH"] = f"{bindir}{os.pathsep}{os.environ.get('PATH', '')}"
        os.add_dll_directory(str(bindir))


def setup_environment(paths: Paths) -> None:
    """Variables lues par Gramps à l'import : à poser AVANT d'importer gramps."""
    setup_runtime_env()
    os.environ["GRAMPSHOME"] = str(paths.cache / "gramps")
    os.environ["GRAMPS_DATABASE_PATH"] = str(paths.trees)
    (paths.cache / "gramps").mkdir(parents=True, exist_ok=True)
    os.environ.setdefault("RACINES_DATA_DIR", str(paths.root))


def build_app_config(
    paths: Paths, settings: Settings, secret: str, static_dir: Path, port: int
) -> dict[str, Any]:
    cache = paths.cache

    def fs_cache(name: str, threshold: int) -> dict[str, Any]:
        return {
            "CACHE_TYPE": "FileSystemCache",
            "CACHE_DIR": str(cache / name),
            "CACHE_THRESHOLD": threshold,
            "CACHE_DEFAULT_TIMEOUT": 0,
        }

    return {
        "TREE": settings.tree_name,
        "TREE_ID": settings.tree_id or "",
        "SECRET_KEY": settings.secret_key,
        "USER_DB_URI": f"sqlite:///{paths.user_db.as_posix()}",
        "SEARCH_INDEX_DB_URI": f"sqlite:///{(cache / 'recherche.sqlite').as_posix()}",
        "MEDIA_BASE_DIR": str(paths.media),
        "STATIC_PATH": str(static_dir),
        "BASE_URL": f"http://{HOST}:{port}/",
        "REQUEST_CACHE_CONFIG": fs_cache("requetes", 1000),
        "THUMBNAIL_CACHE_CONFIG": fs_cache("vignettes", 1000),
        "PERSISTENT_CACHE_CONFIG": fs_cache("persistant", 0),
        "REPORT_DIR": str(cache / "rapports"),
        "EXPORT_DIR": str(cache / "exports"),
        "BACKUP_DIR": str(paths.backups / "gramps-web"),
        # Verrou Gramps ignoré : un seul lanceur par dossier de données grâce
        # au verrou du lanceur (InstanceLock, pris avant tout le reste). Le
        # verrou Gramps est un fichier « lock » posé à chaque ouverture en
        # écriture (une par requête dans Gramps Web) : après une coupure de
        # courant, il resterait et bloquerait Racines au démarrage suivant,
        # et deux requêtes d'écriture simultanées se refuseraient l'une
        # l'autre. Notre verrou, lui, est libéré par le système à la mort du
        # processus. (Revue v0.1, I1.)
        "IGNORE_DB_LOCK": True,
        "DISABLE_TELEMETRY": True,
        "REGISTRATION_DISABLED": True,
        "LLM_MODEL": "",
        "RACINES_LOCAL_MODE": True,
        "RACINES_LOCAL_SECRET": secret,
        "RACINES_LOCAL_USER": settings.user,
        "RACINES_DATA_DIR": str(paths.root),
        "RACINES_BACKUP_DIR": str(paths.backups),
        "RACINES_LAST_BACKUP": settings.last_backup,
        "RACINES_UPDATE_AVAILABLE": None,
    }


class TreeMissingError(RuntimeError):
    """L'arbre noté dans les réglages a disparu : on ne crée pas d'arbre vide."""


def existing_trees(paths: Paths) -> list[tuple[str, str, float]]:
    """Arbres présents sur le disque : (dossier, nom, date de modification).

    Du plus récemment modifié au plus ancien.
    """
    found = []
    if not paths.trees.is_dir():
        return found
    for folder in paths.trees.iterdir():
        db_file = folder / "sqlite.db"
        if not folder.is_dir() or not db_file.is_file():
            continue
        if (folder / DELETED_TREE_FILE).exists():
            continue  # arbre supprimé dont Windows n'a pas pu tout effacer
        try:
            name = (folder / "name.txt").read_text(encoding="utf-8").strip()
        except OSError:
            name = ""
        found.append((folder.name, name or DEFAULT_TREE_NAME, db_file.stat().st_mtime))
    found.sort(key=lambda item: item[2], reverse=True)
    return found


def tree_on_disk(paths: Paths, tree_id: str) -> bool:
    """Vrai si l'arbre est présent, et pas en cours de suppression."""
    folder = paths.trees / tree_id
    return (folder / "sqlite.db").is_file() and not (folder / DELETED_TREE_FILE).exists()


def resolve_tree(paths: Paths, settings: Settings) -> None:
    """Retrouve l'arbre de l'utilisatrice, même si ``racines.json`` est perdu.

    Revue v0.1, I8 : ne jamais démarrer en silence sur un arbre vide alors
    qu'une base existe. Si l'arbre des réglages n'est pas sur le disque, on
    reprend l'arbre présent (le plus récemment modifié s'il y en a plusieurs).
    S'il n'y en a aucun alors que les réglages en nommaient un, on s'arrête
    avec un message clair plutôt que d'en créer un vide.
    """
    if settings.tree_id and tree_on_disk(paths, settings.tree_id):
        return
    trees = existing_trees(paths)
    if trees:
        dirname, name, _mtime = trees[0]
        LOG.warning(
            "Arbre des réglages %s introuvable (réglages : %s) : reprise de "
            "l'arbre « %s » (%s) trouvé sur le disque%s",
            settings.tree_id,
            settings.status,
            name,
            dirname,
            f", le plus récent de {len(trees)}" if len(trees) > 1 else "",
        )
        settings.tree_id = dirname
        settings.tree_name = name
        settings.extra["arbre_retrouve_le"] = time.strftime("%Y-%m-%dT%H:%M:%S")
        return
    if settings.tree_id:
        raise TreeMissingError(
            "Votre arbre est introuvable sur cet ordinateur (dossier "
            f"{paths.trees}). Racines ne crée pas un arbre vide à sa place. "
            "N'importez rien et appelez Brice : vos sauvegardes sont dans "
            f"{paths.backups}."
        )


def ensure_tree(settings: Settings) -> str:
    """Crée l'arbre au premier lancement ; renvoie son identifiant."""
    from gramps.gen.config import set as gramps_config_set
    from gramps_webapi.dbmanager import WebDbManager

    # create_app le fait aussi, mais l'arbre doit exister avant
    gramps_config_set("database.path", os.environ["GRAMPS_DATABASE_PATH"])
    if settings.tree_id:
        mgr = WebDbManager(dirname=settings.tree_id, create_if_missing=False)
    else:
        LOG.info("Premier lancement : création de l'arbre « %s »", settings.tree_name)
        mgr = WebDbManager(name=settings.tree_name, create_if_missing=True)
    settings.tree_id = mgr.dirname
    return mgr.dirname


_REVISION = re.compile(r"^revision\b[^=]*=\s*(.+)$", re.M)
_DOWN_REVISION = re.compile(r"^down_revision\b[^=]*=\s*(\([^)]*\)|.+)$", re.M)
_QUOTED = re.compile(r"""["']([^"']+)["']""")


def latest_user_db_revision(alembic_dir: Path) -> str | None:
    """Dernière migration livrée, lue dans les fichiers sans charger alembic.

    None au moindre doute (aucune, ou plusieurs têtes) : alembic tranchera.
    """
    revisions: set[str] = set()
    previous: set[str] = set()
    for file in (alembic_dir / "alembic_users" / "versions").glob("*.py"):
        text = file.read_text(encoding="utf-8")
        revision = _REVISION.search(text)
        down = _DOWN_REVISION.search(text)
        if revision is None or down is None:
            return None
        revisions.update(_QUOTED.findall(revision.group(1)))
        previous.update(_QUOTED.findall(down.group(1)))
    heads = revisions - previous
    return heads.pop() if len(heads) == 1 else None


def user_db_revision(user_db: Path) -> str | None:
    """Migration inscrite dans la base des comptes (None si illisible)."""
    if not user_db.is_file():
        return None
    import sqlite3

    try:
        with closing(sqlite3.connect(user_db, timeout=5)) as connection:
            rows = connection.execute("SELECT version_num FROM alembic_version").fetchall()
    except sqlite3.Error:
        return None
    return rows[0][0] if len(rows) == 1 else None


def migrate_user_db(paths: Paths) -> None:
    """Crée ou met à jour la base des comptes (migrations alembic).

    Alembic tourne dans un second Python, qui recharge toute l'API : plusieurs
    secondes à froid. On ne le lance que s'il a quelque chose à faire, c'est-à-
    dire au premier lancement et après certaines mises à jour.
    """
    alembic_dir = find_alembic_dir()
    if alembic_dir is not None:
        current = user_db_revision(paths.user_db)
        if current and current == latest_user_db_revision(alembic_dir):
            LOG.info("Base des comptes à jour (%s)", current)
            return
    uri = f"sqlite:///{paths.user_db.as_posix()}"
    if alembic_dir is None:
        LOG.warning("Migrations alembic introuvables : création directe des tables")
        return
    env = {k: v for k, v in os.environ.items() if not k.startswith("GRAMPSWEB_")}
    env["GRAMPSWEB_USER_DB_URI"] = uri
    proc = subprocess.run(
        [python_console_exe(), "-m", "alembic", "upgrade", "head"],
        cwd=alembic_dir,
        env=env,
        capture_output=True,
        text=True,
        creationflags=no_window_flags(),
        check=False,
    )
    if proc.returncode != 0:
        LOG.error("Migration de la base des comptes en échec :\n%s", proc.stderr)
        raise RuntimeError("Migration de la base des comptes en échec")
    LOG.info("Base des comptes à jour")


def ensure_owner(app: Any, settings: Settings) -> bool:
    """Crée l'utilisatrice propriétaire si aucun compte n'existe.

    Son mot de passe est aléatoire et n'est stocké nulle part : en mode local,
    la connexion se fait par le secret du lanceur. Renvoie True si créée.
    """
    from gramps_webapi.auth import User, add_user, user_db
    from gramps_webapi.auth.const import ROLE_OWNER

    with app.app_context():
        user_db.create_all()
        if user_db.session.query(User).filter_by(name=settings.user).scalar():
            return False
        LOG.info("Création de l'utilisatrice propriétaire « %s »", settings.user)
        add_user(
            name=settings.user,
            password=secrets.token_urlsafe(24),
            fullname="",
            role=ROLE_OWNER,
        )
        return True


def remember_tree(app: Any, paths: Paths, settings: Settings) -> Callable[[str, str], None]:
    """Ce que l'API appelle quand un autre arbre est ouvert (menu « Fichier »).

    Le choix est noté tout de suite : après une coupure de courant, Racines
    rouvre bien le dernier arbre ouvert.
    """

    def on_change(tree_id: str, name: str) -> None:
        if tree_id != settings.tree_id:
            # la date notée était celle de l'autre arbre ; l'API connaît la bonne
            settings.last_backup = None
            app.config["RACINES_LAST_BACKUP"] = None
        settings.tree_id = tree_id
        settings.tree_name = name
        settings.save(paths.settings_file)
        LOG.info("Arbre ouvert : « %s » (%s)", name, tree_id)

    return on_change


def sync_open_tree(app: Any, paths: Paths, settings: Settings) -> None:
    """Accorde l'arbre du compte et celui des réglages.

    Le compte est écrit en premier quand un arbre est ouvert : s'il désigne un
    arbre présent, il gagne (``racines.json`` a pu être perdu ou repris de sa
    copie). Sinon, le compte prend l'arbre des réglages.
    """
    from gramps_webapi.auth import User, modify_user, user_db
    from gramps_webapi.dbmanager import WebDbManager

    with app.app_context():
        user = user_db.session.query(User).filter_by(name=settings.user).scalar()
        if user is None:
            return
        if user.tree and tree_on_disk(paths, user.tree):
            if user.tree != settings.tree_id:
                LOG.warning(
                    "Réglages en retard : arbre %s au lieu de %s", settings.tree_id, user.tree
                )
                remember_tree(app, paths, settings)(user.tree, settings.tree_name)
        elif user.tree != settings.tree_id:
            modify_user(settings.user, tree=settings.tree_id)
        # le nom a pu changer depuis l'écran de Gramps Web
        settings.tree_name = WebDbManager(dirname=settings.tree_id, create_if_missing=False).name


def create_wsgi_app(
    paths: Paths,
    settings: Settings,
    secret: str,
    static_dir: Path,
    port: int,
    startup: demarrage.Startup | None = None,
):
    """Prépare l'arbre, les comptes et l'application Flask."""
    startup = startup or demarrage.Startup()
    startup.begin(demarrage.STEP_ENGINE)
    from gramps_webapi.app import create_app

    settings.extra[MODULES_SETTING] = startup.modules_loaded()
    startup.begin(demarrage.STEP_ACCOUNT)
    resolve_tree(paths, settings)
    ensure_tree(settings)
    migrate_user_db(paths)
    startup.begin(demarrage.STEP_TREE, f"« {settings.tree_name} »")
    config = build_app_config(paths, settings, secret, static_dir, port)
    override = paths.config / "avance.cfg"
    if override.is_file():
        # réglages avancés posés à la main par l'aidant (format Gramps Web)
        os.environ["GRAMPSWEB_CONFIG_FILE"] = str(override)
    app = create_app(config=config, config_from_env=False)
    ensure_owner(app, settings)
    app.config["RACINES_ON_TREE_CHANGE"] = remember_tree(app, paths, settings)
    sync_open_tree(app, paths, settings)
    return app


# --------------------------------------------------------------------------
# Serveur
# --------------------------------------------------------------------------


class Server:
    """Serveur waitress dans un fil d'exécution, arrêtable proprement."""

    def __init__(self, wsgi_app: Callable, port: int, host: str = HOST, threads: int = 8):
        from waitress.server import create_server

        self.port = port
        self.host = host
        self._server = create_server(
            wsgi_app, host=host, port=port, threads=threads, ident=APP_NAME
        )
        self._thread = threading.Thread(target=self._run, name="waitress", daemon=True)

    @property
    def url(self) -> str:
        return f"http://{self.host}:{self.port}/"

    def _run(self) -> None:
        try:
            self._server.run()
        except Exception:  # journalisé, puis le lanceur s'arrête
            LOG.exception("Le serveur s'est arrêté sur une erreur")

    def start(self) -> None:
        self._thread.start()

    def stop(self, timeout: float = 10.0) -> None:
        LOG.info("Arrêt du serveur")
        # les réponses en cours se terminent, puis tout se ferme
        self._server.task_dispatcher.shutdown(timeout=timeout)
        if self._thread.is_alive():
            # le fil du serveur ne s'arrête qu'une fois sa dernière connexion
            # fermée : celles que la fenêtre garde ouvertes sans s'en servir
            # le retenaient jusqu'au bout du délai (10 s, journal du 01/01/2027)
            self._server.trigger.pull_trigger(self._close_all)
            self._thread.join(timeout)
        else:
            self._close_all()

    def _close_all(self) -> None:
        for dispatcher in list(self._server._map.values()):  # pylint: disable=protected-access
            dispatcher.close()

    def is_alive(self) -> bool:
        return self._thread.is_alive()


class ApiClient:
    """Petit client HTTP vers l'API locale (sans dépendance externe)."""

    def __init__(self, base_url: str, timeout: float = 30.0):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.token: str | None = None

    def request(
        self,
        method: str,
        path: str,
        body: Any = None,
        data: bytes | None = None,
        content_type: str | None = None,
        timeout: float | None = None,
    ) -> tuple[int, Any]:
        headers = {"Accept": "application/json"}
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            content_type = "application/json"
        if content_type:
            headers["Content-Type"] = content_type
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        req = urllib.request.Request(
            self.base_url + path, data=data, method=method, headers=headers
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout or self.timeout) as resp:
                status, raw = resp.status, resp.read()
        except urllib.error.HTTPError as err:
            status, raw = err.code, err.read()
        try:
            payload = json.loads(raw) if raw else None
        except ValueError:
            payload = raw.decode("utf-8", "replace")
        return status, payload

    def wait_ready(self, timeout: float = 60.0) -> bool:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                status, _ = self.request("GET", "/ready", timeout=2)
                if status == 200:
                    return True
            except (urllib.error.URLError, OSError):
                pass
            time.sleep(0.2)
        return False

    def local_login(self, secret: str) -> bool:
        status, payload = self.request(
            "POST", "/api/racines/local-login", body={"secret": secret}
        )
        if status == 200 and isinstance(payload, dict):
            self.token = payload.get("access_token")
            return bool(self.token)
        LOG.error("Connexion locale refusée (%s)", status)
        return False


# --------------------------------------------------------------------------
# Sauvegarde automatique
# --------------------------------------------------------------------------


def run_backup(
    client: ApiClient,
    settings: Settings,
    paths: Paths,
    app: Any = None,
    *,
    only_if_due: bool = False,
    reason: str | None = None,
    background: bool = False,
) -> bool:
    """Appelle POST /api/racines/backup/run ; tolère son absence.

    C'est l'API qui décide si la sauvegarde quotidienne est due
    (``only_if_due``) : elle seule connaît la date de la dernière
    sauvegarde, y compris celles faites avant un import ou une fusion.
    Renvoie True si une sauvegarde a été faite (ou lancée en tâche de fond
    avec ``background``).
    """
    # tous les arbres de l'ordinateur, pas seulement celui qui est ouvert
    body: dict[str, Any] = {"all_trees": True}
    if only_if_due:
        body["only_if_due"] = True
    if background:
        body["background"] = True
    if reason:
        body["reason"] = reason
    try:
        status, payload = client.request(
            "POST", "/api/racines/backup/run", body=body, timeout=600
        )
    except (urllib.error.URLError, OSError) as exc:
        LOG.error("Sauvegarde impossible : %s", exc)
        return False
    if status in (404, 405):
        LOG.warning("Sauvegarde automatique indisponible (endpoint absent)")
        return False
    if status >= 300:
        LOG.error("Sauvegarde en échec (%s) : %s", status, payload)
        return False
    payload = payload if isinstance(payload, dict) else {}
    if status == 202:
        LOG.info("Sauvegarde lancée en tâche de fond")
        return True
    done = not payload.get("skipped")
    last = payload.get("created_at") if done else payload.get("last_backup")
    if last:
        settings.last_backup = last
        settings.save(paths.settings_file)
        if app is not None:
            app.config["RACINES_LAST_BACKUP"] = last
    if done:
        LOG.info("Sauvegarde faite : %s", payload.get("file"))
    else:
        LOG.info("Sauvegarde récente (%s), rien à faire", last)
    return done


def maybe_backup(client: ApiClient, settings: Settings, paths: Paths, app: Any = None) -> bool:
    """Sauvegarde quotidienne au démarrage, si l'API la juge due, en tâche de
    fond : la fenêtre s'ouvre sans attendre (revue v0.1, I9)."""
    return run_backup(client, settings, paths, app, only_if_due=True, background=True)


def backup_running(client: ApiClient) -> list[str]:
    """[« une sauvegarde »] si une sauvegarde tourne en tâche de fond."""
    try:
        status, payload = client.request("GET", "/api/racines/backup/status", timeout=10)
    except (urllib.error.URLError, OSError):
        return []
    if status == 200 and isinstance(payload, dict) and payload.get("running"):
        return ["une sauvegarde"]
    return []


def start_backup_after_window(
    client: ApiClient, settings: Settings, paths: Paths, app: Any, delay: float = 8.0
) -> threading.Thread:
    """Lance la sauvegarde quotidienne une fois l'accueil affiché et utilisable."""

    def work() -> None:
        time.sleep(delay)
        try:
            maybe_backup(client, settings, paths, app)
        except Exception:  # journalisé ; la fenêtre reste ouverte
            LOG.exception("Sauvegarde de démarrage impossible")

    thread = threading.Thread(target=work, name="sauvegarde-demarrage", daemon=True)
    thread.start()
    return thread


# --------------------------------------------------------------------------
# Mises à jour (GitHub Releases)
# --------------------------------------------------------------------------


def parse_version(text: str) -> tuple[int, ...]:
    text = text.strip().lstrip("vV")
    parts = []
    for piece in text.split("."):
        digits = "".join(ch for ch in piece if ch.isdigit())
        if not digits:
            break
        parts.append(int(digits))
        if len(digits) != len(piece):
            break
    return tuple(parts)


def is_newer(candidate: str, current: str) -> bool:
    cand, cur = parse_version(candidate), parse_version(current)
    return bool(cand) and cand > cur


# fichiers publiés avec chaque release (voir docs/adr/0008-mises-a-jour-signees.md)
SUMS_NAME = "SHA256SUMS"
SIGNATURE_NAME = "SHA256SUMS.minisig"
# clé publique de signature des mises à jour, livrée à côté du lanceur ; sans
# elle, aucune mise à jour automatique n'est proposée
PUBLIC_KEY_FILE = LAUNCHER_DIR / "cle-mise-a-jour.pub"
# adresse de l'API GitHub (le test de bout en bout la remplace par un faux
# GitHub local : desktop/e2e/mise_a_jour.py)
GITHUB_API = "https://api.github.com"


class UpdateRejected(IOError):
    """Mise à jour refusée : signature, empreinte ou version incorrecte."""


@dataclass
class UpdateInfo:
    version: str
    asset_name: str
    download_url: str
    api_url: str
    size: int
    # SHA256SUMS et sa signature minisign, publiés à côté de l'installateur
    sums_download_url: str | None = None
    sums_api_url: str | None = None
    signature_download_url: str | None = None
    signature_api_url: str | None = None


class _NoAuthOnRedirect(urllib.request.HTTPRedirectHandler):
    """Ne renvoie pas le jeton GitHub vers un autre hôte (revue v0.1, M9).

    GitHub redirige les téléchargements vers son stockage : y recopier
    ``Authorization`` ferait fuir le jeton, et le stockage refuse une double
    authentification.
    """

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None:
            old_host = urllib.parse.urlsplit(req.full_url).hostname
            if urllib.parse.urlsplit(newurl).hostname != old_host:
                new.remove_header("Authorization")
        return new


_OPENER = urllib.request.build_opener(_NoAuthOnRedirect)


def _github_request(url: str, token: str | None, accept: str) -> urllib.request.Request:
    headers = {"Accept": accept, "User-Agent": "Racines-mise-a-jour"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return urllib.request.Request(url, headers=headers)


def check_for_update(
    repo: str, current: str, token: str | None = None, timeout: float = 3.0
) -> UpdateInfo | None:
    """Dernière release GitHub si elle est plus récente et a un installateur."""
    url = f"{GITHUB_API}/repos/{repo}/releases/latest"
    req = _github_request(url, token, "application/vnd.github+json")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            release = json.loads(resp.read())
    except (urllib.error.URLError, OSError, ValueError) as exc:
        LOG.info("Vérification des mises à jour impossible : %s", exc)
        return None
    return select_update(release, current)


def select_update(release: dict[str, Any], current: str) -> UpdateInfo | None:
    """L'installateur de la release, seulement si elle est plus récente.

    Jamais de retour en arrière : une sauvegarde faite par une version ne se
    relit pas avec une version plus ancienne.
    """
    if release.get("draft") or release.get("prerelease"):
        return None
    version = str(release.get("tag_name", "")).lstrip("vV")
    if not is_newer(version, current):
        return None
    assets = {a.get("name"): a for a in release.get("assets") or []}
    # l'installateur doit porter la version de la release
    asset = assets.get(f"{INSTALLER_PREFIX}{version}.exe")
    if asset is None:
        return None
    sums = assets.get(SUMS_NAME) or {}
    sig = assets.get(SIGNATURE_NAME) or {}
    return UpdateInfo(
        version=version,
        asset_name=asset["name"],
        download_url=asset.get("browser_download_url", ""),
        api_url=asset.get("url", ""),
        size=int(asset.get("size") or 0),
        sums_download_url=sums.get("browser_download_url"),
        sums_api_url=sums.get("url"),
        signature_download_url=sig.get("browser_download_url"),
        signature_api_url=sig.get("url"),
    )


DOWNLOAD_CHUNK = 256 * 1024


def _download(
    url: str,
    token: str | None,
    dest: Path,
    timeout: float = 120.0,
    on_progress: Callable[[int, int], None] | None = None,
    expected_size: int = 0,
) -> None:
    # Dépôt privé : l'URL d'API avec Accept: octet-stream ; dépôt public : l'URL
    # de téléchargement directe.
    req = _github_request(url, token, "application/octet-stream")
    with _OPENER.open(req, timeout=timeout) as resp, open(dest, "wb") as out:
        try:
            total = int(resp.headers.get("Content-Length") or 0)
        except (TypeError, ValueError):
            total = 0
        total = total or expected_size
        done = 0
        while True:
            chunk = resp.read(DOWNLOAD_CHUNK)
            if not chunk:
                break
            out.write(chunk)
            done += len(chunk)
            if on_progress is not None:
                on_progress(done, total)


# --- signature minisign (Ed25519) ---------------------------------------------


def _b64(text: str) -> bytes:
    return base64.b64decode(text.strip(), validate=True)


def parse_public_key(text: str) -> tuple[bytes, bytes]:
    """Clé publique minisign : (identifiant de 8 octets, clé Ed25519)."""
    lines = [ln for ln in text.splitlines() if ln.strip() and not ln.startswith("untrusted comment:")]
    if not lines:
        raise UpdateRejected("Clé publique vide")
    raw = _b64(lines[0])
    if len(raw) != 42 or raw[:2] != b"Ed":
        raise UpdateRejected("Clé publique minisign invalide")
    return raw[2:10], raw[10:]


def load_public_keys() -> list[tuple[bytes, bytes]]:
    """Clés acceptées (fichier livré avec le lanceur) ; vide si absent."""
    if not PUBLIC_KEY_FILE.is_file():
        return []
    try:
        text = PUBLIC_KEY_FILE.read_text(encoding="ascii")
    except (OSError, ValueError):
        LOG.error("Clé de mise à jour illisible : %s", PUBLIC_KEY_FILE)
        return []
    try:
        return [parse_public_key(text)]
    except (UpdateRejected, ValueError):
        LOG.error("Clé de mise à jour illisible : %s", PUBLIC_KEY_FILE)
        return []


def verify_minisign(data: bytes, signature: str, keys: list[tuple[bytes, bytes]]) -> str:
    """Vérifie une signature minisign ; renvoie le commentaire de confiance.

    Formats ``Ed`` (signature du fichier) et ``ED`` (signature de son
    empreinte BLAKE2b-512, défaut de minisign), plus la signature globale qui
    couvre le commentaire de confiance.
    """
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

    lines = signature.splitlines()
    try:
        if not lines[0].startswith("untrusted comment:"):
            raise ValueError
        sig = _b64(lines[1])
        if not lines[2].startswith("trusted comment: "):
            raise ValueError
        trusted = lines[2][len("trusted comment: ") :]
        global_sig = _b64(lines[3])
    except (IndexError, ValueError) as exc:
        raise UpdateRejected("Signature illisible") from exc
    if len(sig) != 74 or len(global_sig) != 64 or sig[:2] not in (b"Ed", b"ED"):
        raise UpdateRejected("Signature illisible")
    algo, key_id, ed_sig = sig[:2], sig[2:10], sig[10:]
    key = next((pk for kid, pk in keys if kid == key_id), None)
    if key is None:
        raise UpdateRejected("Signature faite avec une clé inconnue")
    message = hashlib.blake2b(data, digest_size=64).digest() if algo == b"ED" else data
    public = Ed25519PublicKey.from_public_bytes(key)
    try:
        public.verify(ed_sig, message)
        public.verify(global_sig, ed_sig + trusted.encode("utf-8"))
    except InvalidSignature as exc:
        raise UpdateRejected("Signature invalide") from exc
    return trusted


def parse_sums(text: str) -> dict[str, str]:
    """Fichier SHA256SUMS : {nom de fichier: empreinte}."""
    sums = {}
    for line in text.splitlines():
        parts = line.strip().split(None, 1)
        if len(parts) == 2 and len(parts[0]) == 64:
            sums[parts[1].lstrip("*").strip()] = parts[0].lower()
    return sums


def _sha256_of(handle: Any) -> str:
    digest = hashlib.sha256()
    for block in iter(lambda: handle.read(1 << 20), b""):
        digest.update(block)
    return digest.hexdigest()


@dataclass
class VerifiedUpdate:
    installer: Path
    sha256: str
    version: str


def download_update(
    info: UpdateInfo,
    token: str | None,
    dest_dir: Path,
    keys: list[tuple[bytes, bytes]],
    progress: "UpdateProgress | None" = None,
) -> VerifiedUpdate:
    """Télécharge et vérifie une mise à jour (signature, empreinte, version).

    Dossier propre à l'utilisatrice (``%LOCALAPPDATA%\\Racines\\cache\\
    mises-a-jour``), dans un sous-dossier neuf à chaque fois.
    """
    if not keys:
        raise UpdateRejected("Aucune clé de vérification des mises à jour")
    sums_url = info.sums_api_url if token else info.sums_download_url
    sig_url = info.signature_api_url if token else info.signature_download_url
    if not sums_url or not sig_url:
        raise UpdateRejected("Release sans empreintes signées")
    dest_dir.mkdir(parents=True, exist_ok=True)
    for old in dest_dir.glob("v*"):
        shutil.rmtree(old, ignore_errors=True)
    folder = Path(tempfile.mkdtemp(prefix=f"v{info.version}-", dir=dest_dir))
    LOG.info("Téléchargement de la mise à jour %s", info.version)
    _download(sums_url, token, folder / SUMS_NAME, timeout=30)
    _download(sig_url, token, folder / SIGNATURE_NAME, timeout=30)
    sums_bytes = (folder / SUMS_NAME).read_bytes()
    trusted = verify_minisign(
        sums_bytes, (folder / SIGNATURE_NAME).read_text(encoding="utf-8"), keys
    )
    match = re.search(r"\bversion:(\S+)", trusted)
    if match and match.group(1).lstrip("vV") != info.version:
        raise UpdateRejected("Signature d'une autre version")
    expected = parse_sums(sums_bytes.decode("utf-8", "replace")).get(info.asset_name)
    if not expected:
        raise UpdateRejected("Installateur absent des empreintes signées")
    dest = folder / info.asset_name
    _download(
        info.api_url if token else info.download_url,
        token,
        dest,
        on_progress=progress.download if progress else None,
        expected_size=info.size,
    )
    if progress:
        progress.start(STEP_VERIFY)
    if info.size and dest.stat().st_size != info.size:
        dest.unlink(missing_ok=True)
        raise UpdateRejected("Téléchargement incomplet")
    with open(dest, "rb") as handle:
        actual = _sha256_of(handle)
    if actual != expected:
        dest.unlink(missing_ok=True)
        raise UpdateRejected("Empreinte SHA-256 incorrecte")
    return VerifiedUpdate(dest, expected, info.version)


def ask_yes_no(title: str, message: str) -> bool:
    """Question oui/non à l'utilisatrice (boîte de dialogue Windows)."""
    if sys.platform != "win32":
        LOG.info("%s — %s (pas de boîte de dialogue hors Windows : non)", title, message)
        return False
    import ctypes

    mb_yesno, mb_iconquestion, mb_topmost, idyes = 0x4, 0x20, 0x40000, 6
    answer = ctypes.windll.user32.MessageBoxW(
        None, message, title, mb_yesno | mb_iconquestion | mb_topmost
    )
    return answer == idyes


def show_error(message: str) -> None:
    LOG.error(message)
    if sys.platform == "win32":
        import ctypes

        ctypes.windll.user32.MessageBoxW(None, message, APP_NAME, 0x10 | 0x40000)


def show_info(message: str) -> None:
    """Information à l'utilisatrice (boîte de dialogue Windows, bouton OK)."""
    LOG.info(message)
    if sys.platform == "win32":
        import ctypes

        ctypes.windll.user32.MessageBoxW(None, message, APP_NAME, 0x40 | 0x40000)


def _open_for_exec(path: Path) -> Any:
    """Ouvre l'installateur en lecture en interdisant toute écriture.

    Sous Windows, partage « lecture seule » : tant que ce fichier est ouvert,
    aucun autre programme ne peut le modifier ni le remplacer ; l'empreinte
    lue par ce handle est donc celle du fichier exécuté (pas de TOCTOU).
    Ailleurs, simple ouverture (le test vérifie l'empreinte par ce handle).
    """
    if sys.platform != "win32":
        return open(path, "rb")  # noqa: SIM115 (fermé par l'appelant)
    import ctypes
    import msvcrt
    from ctypes import wintypes

    generic_read, file_share_read, open_existing = 0x80000000, 0x1, 3
    create_file = ctypes.windll.kernel32.CreateFileW
    create_file.restype = wintypes.HANDLE
    create_file.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.LPVOID,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.HANDLE,
    ]
    handle = create_file(str(path), generic_read, file_share_read, None, open_existing, 0, None)
    if handle in (None, wintypes.HANDLE(-1).value):
        raise ctypes.WinError()
    fd = msvcrt.open_osfhandle(handle, os.O_RDONLY | os.O_BINARY)
    return os.fdopen(fd, "rb")


def start_installer(update: VerifiedUpdate, paths: Paths) -> None:
    """Revérifie l'installateur juste avant de le lancer, puis le lance.

    L'installateur Inno Setup (silencieux, détaché du lanceur) attend que le
    lanceur se ferme, remplace les fichiers (jamais les données) puis relance
    Racines.
    """
    args = [
        str(update.installer),
        # /SILENT (et non /VERYSILENT) : la fenêtre d'Inno Setup montre la
        # barre d'installation, sans aucune question
        "/SILENT",
        "/SUPPRESSMSGBOXES",
        "/NORESTART",
        "/CLOSEAPPLICATIONS",
        f"/LOG={paths.logs / 'installation.log'}",
    ]
    flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(
        subprocess, "CREATE_NEW_PROCESS_GROUP", 0
    )
    with _open_for_exec(update.installer) as guard:
        if _sha256_of(guard) != update.sha256:
            raise UpdateRejected("L'installateur a changé depuis sa vérification")
        # le fichier reste ouvert (sans partage en écriture) pendant le lancement
        subprocess.Popen(args, creationflags=flags, close_fds=True)


MSG_DISK_FULL_UPDATE = (
    "La mise à jour est reportée : le disque est presque plein et votre arbre "
    "n'a pas pu être sauvegardé avant. Libérez de la place, ou appelez Brice. "
    "Racines va s'ouvrir normalement."
)
MSG_BACKUP_FAILED_UPDATE = (
    "La mise à jour est reportée : votre arbre n'a pas pu être sauvegardé "
    "avant. Racines va s'ouvrir normalement ; la mise à jour sera proposée au "
    "prochain démarrage."
)


def backup_before_update(client: ApiClient) -> tuple[bool, str | None]:
    """Sauvegarde synchrone avant mise à jour : (réussie, message si échec).

    201 (faite) et 200 ``reused`` (récente, réutilisée) sont des réussites ;
    507 (disque plein) et tout autre code sont des échecs.
    """
    try:
        status, payload = client.request(
            "POST",
            "/api/racines/backup/run",
            body={"reason": "avant-mise-a-jour", "all_trees": True},
            timeout=1800,
        )
    except (urllib.error.URLError, OSError) as exc:
        LOG.error("Sauvegarde avant mise à jour impossible : %s", exc)
        return False, MSG_BACKUP_FAILED_UPDATE
    payload = payload if isinstance(payload, dict) else {}
    if status == 201 or (status == 200 and payload.get("reused")):
        LOG.info("Sauvegarde avant mise à jour : %s", payload.get("file"))
        return True, None
    LOG.error("Sauvegarde avant mise à jour en échec (%s) : %s", status, payload)
    if status == 507:
        return False, MSG_DISK_FULL_UPDATE
    return False, MSG_BACKUP_FAILED_UPDATE


# --- progression visible de la mise à jour -----------------------------------
#
# Sans elle, tout se passait en silence pendant plusieurs minutes (Brice,
# 31/12/2026) : on ne savait pas si la mise à jour avançait. Une petite
# fenêtre montre maintenant chaque étape, puis la fenêtre d'installation
# d'Inno Setup prend le relais avec sa propre barre.

STEP_CONNECT, STEP_DOWNLOAD, STEP_VERIFY, STEP_BACKUP, STEP_INSTALL = range(5)
UPDATE_STEPS = (
    "Connexion à GitHub",
    "Téléchargement de la nouvelle version",
    "Vérification : elle vient bien de Brice",
    "Sauvegarde de vos arbres",
    "Installation, puis Racines se rouvre tout seul",
)
WAITING, RUNNING, DONE, FAILED = "attente", "en-cours", "fait", "echec"
# temps laissé à la fenêtre une fois l'installateur lancé (lecture du message)
INSTALL_NOTICE_SECONDS = 3.0


def format_megabytes(size: int) -> str:
    """« 0,4 Mo », « 12 Mo », « 142 Mo » (Mo = million d'octets)."""
    mb = size / 1_000_000
    if mb < 10:
        return f"{mb:.1f} Mo".replace(".", ",")
    return f"{mb:.0f} Mo"


def download_text(done: int, total: int) -> str:
    if total > 0:
        pct = min(100, int(done * 100 / total))
        return f"{format_megabytes(done)} sur {format_megabytes(total)} ({pct} %)"
    return f"{format_megabytes(done)} téléchargés"


class UpdateProgress:
    """Étapes de la mise à jour ; une « vue » les affiche (fenêtre ou journal).

    Appelée depuis le fil de travail : la vue se charge de repasser par le fil
    de la fenêtre. ``states`` garde l'état de chaque étape (pour les tests).
    """

    def __init__(self, view: Any, version: str) -> None:
        self.view = view
        self.version = version
        self.states = [WAITING] * len(UPDATE_STEPS)
        self._last_pct = -1

    def _set(self, index: int, state: str) -> None:
        if self.states[index] != state:
            self.states[index] = state
            self.view.set_step(index, state)

    def start(self, index: int) -> None:
        for i in range(index):
            if self.states[i] in (WAITING, RUNNING):
                self._set(i, DONE)
        self._set(index, RUNNING)
        LOG.info("Mise à jour %s : %s", self.version, UPDATE_STEPS[index])
        if index == STEP_DOWNLOAD:
            self.view.set_progress(0.0, "Début du téléchargement…")
        elif index == STEP_VERIFY:
            self.view.set_progress(1.0, "Téléchargement terminé")
        elif index == STEP_BACKUP:
            self.view.set_progress(None, "Sauvegarde en cours, cela peut prendre une minute…")
        elif index == STEP_INSTALL:
            self.view.set_progress(
                None,
                "La fenêtre d'installation va s'ouvrir. Racines se rouvrira "
                "tout seul dans quelques minutes.",
            )

    def download(self, done: int, total: int) -> None:
        pct = int(done * 100 / total) if total > 0 else -1
        if pct == self._last_pct and total > 0:
            return
        self._last_pct = pct
        fraction = min(1.0, done / total) if total > 0 else None
        self.view.set_progress(fraction, download_text(done, total))

    def fail(self, message: str) -> None:
        for i, state in enumerate(self.states):
            if state == RUNNING:
                self._set(i, FAILED)
        self.view.set_progress(None, message)


class LogProgressView:
    """Vue sans fenêtre (tests, ou fenêtre impossible) : le journal suffit."""

    def set_step(self, index: int, state: str) -> None:
        LOG.debug("Étape %s : %s", UPDATE_STEPS[index], state)

    def set_progress(self, fraction: float | None, text: str) -> None:
        LOG.debug("Progression : %s", text)

    def run(self, worker: Callable[[], None]) -> None:
        worker()


STEP_MARKS = {WAITING: "○", RUNNING: "●", DONE: "✓", FAILED: "✗"}
STEP_COLORS = {WAITING: "#8a8a8a", RUNNING: "#1a5fb4", DONE: "#26a269", FAILED: "#c01c28"}


class GtkProgressView:
    """Fenêtre « Mise à jour de Racines » (GTK 3, livré avec Gramps)."""

    def __init__(self, version: str) -> None:
        import gi  # pylint: disable=import-outside-toplevel

        gi.require_version("Gtk", "3.0")
        from gi.repository import GLib, Gtk  # pylint: disable=import-outside-toplevel

        self.GLib, self.Gtk = GLib, Gtk
        css = Gtk.CssProvider()
        css.load_from_data(
            b"window { font-size: 12pt; }"
            b" .titre { font-size: 15pt; font-weight: bold; }"
            b" .note { color: #5e5c64; }"
            b" progressbar trough, progressbar progress { min-height: 14px; }"
        )
        from gi.repository import Gdk  # pylint: disable=import-outside-toplevel

        screen = Gdk.Screen.get_default()
        if screen is not None:
            Gtk.StyleContext.add_provider_for_screen(
                screen, css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION
            )
        win = Gtk.Window(title="Mise à jour de Racines")
        win.set_default_size(560, -1)
        win.set_position(Gtk.WindowPosition.CENTER)
        win.set_keep_above(True)
        win.set_resizable(False)
        win.set_deletable(False)
        # pas de fermeture pendant le travail : il continue de toute façon
        win.connect("delete-event", lambda *_: True)
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=14)
        box.set_border_width(28)
        title = Gtk.Label(label=f"Racines passe à la version {version}")
        title.get_style_context().add_class("titre")
        title.set_xalign(0)
        box.pack_start(title, False, False, 0)
        grid = Gtk.Grid(column_spacing=14, row_spacing=10)
        self.marks: list[Any] = []
        self.labels: list[Any] = []
        for i, text in enumerate(UPDATE_STEPS):
            mark = Gtk.Label()
            label = Gtk.Label(label=text)
            label.set_xalign(0)
            grid.attach(mark, 0, i, 1, 1)
            grid.attach(label, 1, i, 1, 1)
            self.marks.append(mark)
            self.labels.append(label)
            self._paint(i, WAITING)
        box.pack_start(grid, False, False, 0)
        self.bar = Gtk.ProgressBar()
        box.pack_start(self.bar, False, False, 4)
        self.detail = Gtk.Label(label="Ne fermez rien : Racines s'occupe de tout.")
        self.detail.set_xalign(0)
        self.detail.set_line_wrap(True)
        self.detail.set_max_width_chars(52)
        self.detail.get_style_context().add_class("note")
        box.pack_start(self.detail, False, False, 0)
        win.add(box)
        self.window = win
        self._pulse_id: int | None = None

    def _paint(self, index: int, state: str) -> None:
        color = STEP_COLORS[state]
        self.marks[index].set_markup(
            f'<span foreground="{color}" weight="bold">{STEP_MARKS[state]}</span>'
        )
        text = self.GLib.markup_escape_text(UPDATE_STEPS[index])
        weight = "bold" if state == RUNNING else "normal"
        fg = "#8a8a8a" if state == WAITING else ("#c01c28" if state == FAILED else "")
        attrs = f' foreground="{fg}"' if fg else ""
        self.labels[index].set_markup(f'<span weight="{weight}"{attrs}>{text}</span>')

    def _pulse(self) -> bool:
        self.bar.pulse()
        return True

    def _show_progress(self, fraction: float | None, text: str) -> bool:
        if fraction is None:
            if self._pulse_id is None:
                self._pulse_id = self.GLib.timeout_add(120, self._pulse)
        else:
            if self._pulse_id is not None:
                self.GLib.source_remove(self._pulse_id)
                self._pulse_id = None
            self.bar.set_fraction(fraction)
        self.detail.set_text(text)
        return False

    # appelées depuis le fil de travail
    def set_step(self, index: int, state: str) -> None:
        self.GLib.idle_add(self._paint_idle, index, state)

    def _paint_idle(self, index: int, state: str) -> bool:
        self._paint(index, state)
        return False

    def set_progress(self, fraction: float | None, text: str) -> None:
        self.GLib.idle_add(self._show_progress, fraction, text)

    def run(self, worker: Callable[[], None]) -> None:
        """Montre la fenêtre et fait le travail dans un autre fil."""

        def target() -> None:
            try:
                worker()
            finally:
                self.GLib.idle_add(self._close)

        self.window.show_all()
        threading.Thread(target=target, name="mise-a-jour", daemon=True).start()
        self.Gtk.main()

    def _close(self) -> bool:
        if self._pulse_id is not None:
            self.GLib.source_remove(self._pulse_id)
        self.window.destroy()
        # laisser GTK effacer la fenêtre avant une éventuelle boîte d'erreur
        while self.Gtk.events_pending():
            self.Gtk.main_iteration()
        self.Gtk.main_quit()
        return False


def make_progress_view(version: str) -> Any:
    """Fenêtre GTK si possible, sinon le journal seul (jamais d'échec ici)."""
    try:
        import gi  # pylint: disable=import-outside-toplevel

        gi.require_version("Gtk", "3.0")
        from gi.repository import Gtk  # pylint: disable=import-outside-toplevel

        if not Gtk.init_check(None)[0]:
            return LogProgressView()
        return GtkProgressView(version)
    except Exception:  # pylint: disable=broad-except
        LOG.warning("Fenêtre de progression impossible : journal seul", exc_info=True)
        return LogProgressView()


def run_update_steps(
    client: ApiClient,
    info: UpdateInfo,
    token: str | None,
    paths: Paths,
    keys: list[tuple[bytes, bytes]],
    progress: UpdateProgress,
) -> str | None:
    """Télécharge, vérifie, sauvegarde, lance l'installateur.

    Renvoie None si l'installateur est lancé, sinon le message à montrer.
    """
    progress.start(STEP_DOWNLOAD)
    try:
        update = download_update(info, token, paths.cache / "mises-a-jour", keys, progress)
    except UpdateRejected as exc:
        LOG.error("Mise à jour %s refusée : %s", info.version, exc)
        message = (
            "Cette mise à jour n'a pas pu être vérifiée : elle n'est pas "
            "installée. Racines va s'ouvrir normalement. Prévenez Brice."
            f"\n\n({exc})"
        )
        progress.fail("Mise à jour refusée : elle n'a pas pu être vérifiée.")
        return message
    except (urllib.error.URLError, OSError) as exc:
        LOG.error("Téléchargement de la mise à jour %s impossible : %s", info.version, exc)
        progress.fail("Le téléchargement n'a pas abouti.")
        return (
            "La mise à jour n'a pas pu être téléchargée. Racines va s'ouvrir "
            f"normalement.\n\n({exc})"
        )
    progress.start(STEP_BACKUP)
    saved, message = backup_before_update(client)
    if not saved:
        progress.fail("La sauvegarde n'a pas pu être faite : mise à jour reportée.")
        return message or MSG_BACKUP_FAILED_UPDATE
    progress.start(STEP_INSTALL)
    try:
        start_installer(update, paths)
    except (UpdateRejected, OSError) as exc:
        LOG.error("Installation de la mise à jour refusée : %s", exc)
        progress.fail("L'installation n'a pas pu démarrer.")
        return (
            "La mise à jour n'a pas pu être lancée. Racines va s'ouvrir "
            f"normalement.\n\n({exc})"
        )
    time.sleep(INSTALL_NOTICE_SECONDS)
    return None


def find_update(settings: Settings, current: str) -> UpdateInfo | None:
    """Mise à jour publiée, vérifiable et plus récente, sinon None."""
    if not settings.check_updates:
        return None
    if not load_public_keys():
        LOG.warning("Pas de clé %s : mises à jour automatiques désactivées", PUBLIC_KEY_FILE)
        return None
    token = settings.update_token or os.environ.get("RACINES_UPDATE_TOKEN") or None
    return check_for_update(settings.update_repo, current, token)


class UpdateCheck:
    """Recherche d'une mise à jour pendant que Racines se prépare.

    L'attente d'Internet (3 s au plus) ne retarde plus l'ouverture : si la
    réponse n'est pas là quand l'arbre est prêt, l'accueil s'affiche et la
    question est posée à son arrivée.
    """

    def __init__(self, settings: Settings, current: str):
        self.info: UpdateInfo | None = None
        self.taken = False
        self._thread = threading.Thread(
            target=self._run, args=(settings, current), name="recherche-maj", daemon=True
        )
        self._thread.start()

    def _run(self, settings: Settings, current: str) -> None:
        try:
            self.info = find_update(settings, current)
        except Exception:  # jamais d'échec du démarrage à cause d'Internet
            LOG.exception("Recherche de mise à jour impossible")

    def take(self) -> UpdateInfo | None:
        """La mise à jour trouvée, une seule fois, et sans attendre."""
        if self.taken or self._thread.is_alive():
            return None
        self.taken = True
        return self.info


def handle_update(
    client: ApiClient,
    settings: Settings,
    paths: Paths,
    app: Any,
    current: str,
    info: UpdateInfo | None = None,
    on_accept: Callable[[], None] = lambda: None,
) -> bool:
    """Propose et installe une mise à jour. True si le lanceur doit quitter.

    Ordre : release plus récente → question → téléchargement et vérification
    (signature, empreinte) → sauvegarde obligatoire → revérification et
    lancement de l'installateur. ``info`` est la mise à jour déjà trouvée par
    ``UpdateCheck`` ; ``on_accept`` est appelé après « Oui » (fermer la fenêtre).
    """
    info = info or find_update(settings, current)
    if info is None:
        return False
    keys = load_public_keys()
    token = settings.update_token or os.environ.get("RACINES_UPDATE_TOKEN") or None
    app.config["RACINES_UPDATE_AVAILABLE"] = info.version
    question = (
        f"Une mise à jour de Racines est disponible (version {info.version}).\n\n"
        "L'installer maintenant ? Vos arbres sont sauvegardés avant, "
        "et Racines se rouvrira tout seul."
    )
    if not ask_yes_no(APP_NAME, question):
        return False
    on_accept()
    view = make_progress_view(info.version)
    progress = UpdateProgress(view, info.version)
    # la recherche de la nouvelle version vient de réussir
    progress.start(STEP_CONNECT)
    outcome: dict[str, str | None] = {}

    def work() -> None:
        try:
            outcome["message"] = run_update_steps(client, info, token, paths, keys, progress)
        except Exception:  # pylint: disable=broad-except
            LOG.exception("Mise à jour interrompue")
            progress.fail("La mise à jour s'est interrompue.")

    view.run(work)
    if "message" not in outcome:  # erreur imprévue dans le fil de travail
        show_error("La mise à jour s'est interrompue. Racines va s'ouvrir normalement.")
        return False
    if outcome["message"]:
        show_error(outcome["message"])
        return False
    return True


# --------------------------------------------------------------------------
# Fenêtre
# --------------------------------------------------------------------------


def find_edge() -> str | None:
    candidates = []
    for env in ("PROGRAMFILES(X86)", "PROGRAMFILES", "LOCALAPPDATA"):
        base = os.environ.get(env)
        if base:
            candidates.append(Path(base) / "Microsoft" / "Edge" / "Application" / "msedge.exe")
    for cand in candidates:
        if cand.is_file():
            return str(cand)
    for name in ("msedge", "microsoft-edge", "chromium", "chromium-browser", "google-chrome"):
        found = shutil.which(name)
        if found:
            return found
    return None


class WindowFocus:
    """Remet la fenêtre de Racines au premier plan (second lancement, I1).

    Chaque façon d'ouvrir la fenêtre y range sa méthode ; par défaut, on ouvre
    l'adresse dans le navigateur.
    """

    def __init__(self) -> None:
        self.url: str | None = None
        self._show: Callable[[], None] | None = None

    def set(self, url: str, show: Callable[[], None]) -> None:
        self.url, self._show = url, show

    def show(self) -> None:
        if self._show is not None:
            self._show()
        elif self.url:
            webbrowser.open(self.url)


WINDOW = WindowFocus()


def window_url(server_url: str) -> str:
    """Adresse de la fenêtre : le cadre qui porte le zoom (ADR 0021)."""
    return server_url.rstrip("/") + demarrage.WINDOW_PATH


ZOOM_MIN, ZOOM_MAX = 50, 200


def take_edge_zoom(profile: Path, host: str = HOST) -> int | None:
    """Retire le zoom qu'Edge a retenu pour Racines et le renvoie, en %.

    Avant le bouton « 100 % » (ADR 0021), Ctrl + molette réglait le zoom
    d'Edge. Laissé en place, il s'ajouterait à celui de Racines et le bouton
    afficherait un chiffre faux. Au moindre doute, rien n'est touché.
    """
    path = profile / "Default" / "Preferences"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        factor = None
        for hosts in data["partition"]["per_host_zoom_levels"].values():
            entry = hosts.pop(host, None)
            if entry is not None:
                level = entry["zoom_level"] if isinstance(entry, dict) else entry
                factor = 1.2 ** float(level)
        if factor is None:
            return None
        write_json_atomic(path, data)
    except FileNotFoundError:
        return None
    except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError) as exc:
        LOG.info("Zoom d'Edge non repris (%s)", exc.__class__.__name__)
        return None
    percent = min(ZOOM_MAX, max(ZOOM_MIN, round(factor * 10) * 10))
    LOG.info("Zoom d'Edge repris : %s %%", percent)
    return percent


def edge_app_args(browser: str, url: str, profile: Path) -> list[str]:
    return [
        browser,
        f"--app={url}",
        f"--user-data-dir={profile}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-sync",
        "--disable-features=Translate,msEdgeSidebarV2",
        "--window-size=1280,860",
        "--lang=fr-FR",
    ]


def wait_profile_closed(profile: Path, poll: float = 2.0, appear: float = 15.0) -> None:
    """Attend la fin de la fenêtre quand Edge l'a confiée à un autre processus.

    Edge peut rendre la main aussitôt (relancé par lui-même, souvent juste
    après une installation) : son verrou de profil n'apparaît qu'un instant plus
    tard. Ne pas l'attendre fermait Racines sous les yeux de l'utilisatrice
    (journaux des 22, 30 et 31/12/2026).
    """
    lock = profile / "lockfile"
    deadline = time.monotonic() + appear
    while not lock.exists():
        if time.monotonic() >= deadline:
            return
        time.sleep(min(poll, 0.2))
    while lock.exists():
        try:
            lock.unlink()
            return
        except OSError:
            time.sleep(poll)


def process_windows(pid: int) -> list[int]:
    """Fenêtres visibles d'un processus (Windows)."""
    if sys.platform != "win32":
        return []
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.WinDLL("user32")
    found: list[int] = []
    callback_type = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def visit(hwnd, _param):
        owner = wintypes.DWORD()
        user32.GetWindowThreadProcessId(wintypes.HWND(hwnd), ctypes.byref(owner))
        if owner.value == pid and user32.IsWindowVisible(wintypes.HWND(hwnd)):
            found.append(hwnd)
        return True

    user32.EnumWindows(callback_type(visit), 0)
    return found


def raise_process_window(pid: int) -> bool:
    """Remet devant la fenêtre d'un processus (Windows). Faux s'il n'en a pas."""
    windows = process_windows(pid)
    if not windows:
        return False
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.WinDLL("user32")
    hwnd = wintypes.HWND(windows[0])
    if user32.IsIconic(hwnd):
        user32.ShowWindow(hwnd, 9)  # SW_RESTORE
    user32.SetForegroundWindow(hwnd)
    return True


# Edge qui rend la main avant ce délai a confié la fenêtre à un autre processus
HANDED_OVER_SECONDS = 3.0


class AppWindow:
    """Fenêtre de Racines : ouverte dès le début, attendue, puis fermée."""

    def __init__(self, url: str, paths: Paths):
        self.url = url
        self.profile = paths.cache / "fenetre-edge"
        self.proc: subprocess.Popen | None = None
        self._args: list[str] = []
        self._opened = 0.0
        # durée de vie du processus ouvert ici, une fois terminé
        self._lifetime: float | None = None

    def open(self) -> None:
        """Ouvre la fenêtre sans attendre qu'elle se ferme."""
        self._opened = time.monotonic()
        self._lifetime = None
        browser = find_edge()
        if browser:
            zoom = take_edge_zoom(self.profile)
            url = f"{self.url}?zoom={zoom}" if zoom else self.url
            self._args = edge_app_args(browser, url, self.profile)
            WINDOW.set(self.url, self.show)
            LOG.info("Ouverture de la fenêtre (%s --app)", Path(browser).name)
            self.proc = subprocess.Popen(self._args)
            threading.Thread(
                target=self._watch, args=(self.proc,), name="fenetre", daemon=True
            ).start()
            return
        LOG.info("Ouverture dans le navigateur par défaut")
        WINDOW.set(self.url, lambda: webbrowser.open(self.url))
        webbrowser.open(self.url)

    def _watch(self, proc: subprocess.Popen) -> None:
        opened = self._opened
        proc.wait()
        if proc is self.proc:  # pas rouverte entre-temps
            self._lifetime = time.monotonic() - opened

    def show(self) -> None:
        """Devant les autres fenêtres ; rouverte si elle a disparu."""
        if self.proc is not None and self._lifetime is None:
            if raise_process_window(self.proc.pid):
                return
            if time.monotonic() - self._opened < 10:
                return  # elle est encore en train d'apparaître
        subprocess.Popen(self._args)

    def _handed_over(self) -> bool:
        """Edge a rendu la main aussitôt : la fenêtre est à un autre processus."""
        return self._lifetime is not None and self._lifetime < HANDED_OVER_SECONDS

    def closed(self) -> bool:
        """Vrai si l'utilisatrice a fermé la fenêtre."""
        return self._lifetime is not None and not self._handed_over()

    def wait(self, tick: Callable[[], bool] = lambda: False, poll: float = 0.25) -> None:
        """Attend la fermeture ; ``tick`` est appelé souvent, et l'attente
        s'arrête s'il renvoie vrai."""
        if self.proc is None:
            print(f"{APP_NAME} est ouvert sur {self.url} — Ctrl+C pour quitter")
        try:
            while self._lifetime is None:
                if tick():
                    return
                time.sleep(poll)
        except KeyboardInterrupt:
            return
        if self._handed_over():
            LOG.info("Edge a confié la fenêtre à un autre de ses processus")
            wait_profile_closed(self.profile)

    def close(self, timeout: float = 3.0) -> None:
        """Ferme la fenêtre (avant une mise à jour ou après un échec)."""
        if self.proc is None or self._lifetime is not None:
            return
        for hwnd in process_windows(self.proc.pid):
            import ctypes
            from ctypes import wintypes

            ctypes.WinDLL("user32").PostMessageW(wintypes.HWND(hwnd), 0x10, 0, 0)  # WM_CLOSE
        if sys.platform != "win32":
            self.proc.terminate()
        try:
            self.proc.wait(timeout)
        except subprocess.TimeoutExpired:
            self.proc.terminate()


def open_window(url: str, paths: Paths) -> None:
    """Ouvre une fenêtre et attend sa fermeture."""
    window = AppWindow(url, paths)
    window.open()
    window.wait()


# --------------------------------------------------------------------------
# Instance unique
# --------------------------------------------------------------------------


class InstanceLock:
    """Un seul lanceur par dossier de données (revue v0.1, I1).

    Verrou exclusif du système sur ``cache/run/racines.lock`` : ``fcntl.flock``
    sous Linux/macOS, ``msvcrt.locking`` sous Windows. Le système le libère
    tout seul quand le processus meurt (plantage, coupure) : pas de verrou
    périmé à nettoyer. Le numéro du processus est écrit au début du fichier,
    pour le journal ; l'octet verrouillé est plus loin (sous Windows, une zone
    verrouillée ne peut pas être lue par les autres).
    """

    LOCK_OFFSET = 1 << 20

    def __init__(self, path: Path):
        self.path = path
        self._handle: Any = None

    def acquire(self) -> bool:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        handle = open(self.path, "a+b")  # noqa: SIM115 (gardé ouvert)
        try:
            if os.name == "nt":
                import msvcrt

                handle.seek(self.LOCK_OFFSET)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            handle.close()
            return False
        self._handle = handle
        info = json.dumps({"pid": os.getpid(), "depuis": time.strftime("%Y-%m-%dT%H:%M:%S")})
        try:
            with open(self.path, "r+b") as out:
                out.write(info.encode("ascii").ljust(128))
        except OSError:
            LOG.debug("Numéro de processus non écrit dans %s", self.path)
        return True

    def holder(self) -> dict[str, Any]:
        """Ce que le lanceur qui tient le verrou a écrit (pour le journal)."""
        try:
            with open(self.path, "rb") as handle:
                return json.loads(handle.read(128).decode("ascii").strip() or "{}")
        except (OSError, ValueError):
            return {}

    def release(self) -> None:
        if self._handle is None:
            return
        try:
            if os.name == "nt":
                import msvcrt

                self._handle.seek(self.LOCK_OFFSET)
                msvcrt.locking(self._handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl

                fcntl.flock(self._handle.fileno(), fcntl.LOCK_UN)
        except OSError:
            pass
        finally:
            self._handle.close()
            self._handle = None


def running_instance_url(paths: Paths) -> str | None:
    """URL d'une instance déjà lancée qui répond, sinon None."""
    try:
        data = json.loads(paths.instance_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    url = data.get("url") if isinstance(data, dict) else None
    if not url:
        return None
    # la fenêtre existe avant que l'API soit prête : on interroge l'avancement
    # du démarrage, qui répond dès la première seconde (ADR 0014)
    try:
        status, _ = ApiClient(url).request("GET", demarrage.STATUS_PATH, timeout=1.5)
    except (urllib.error.URLError, OSError):
        return None
    return url if status == 200 else None


def write_instance(paths: Paths, url: str) -> None:
    write_json_atomic(paths.instance_file, {"pid": os.getpid(), "url": url})


def clear_run_files(paths: Paths) -> None:
    for path in (paths.instance_file, paths.server_file, paths.stop_file, paths.show_file):
        unlink_when_free(path)


def unlink_when_free(path: Path, timeout: float = 2.0) -> None:
    """Supprime un fichier, même si un second lancement est en train de le lire.

    Sous Windows, supprimer un fichier ouvert ailleurs échoue : deux clics
    rapprochés sur l'icône arrêtaient Racines sur un message d'erreur (journal
    du 31/12/2026, 21 h 35). Ce fichier n'est lu qu'un instant : on réessaie.
    """
    deadline = time.monotonic() + timeout
    while True:
        try:
            path.unlink(missing_ok=True)
            return
        except PermissionError:
            if time.monotonic() >= deadline:
                LOG.warning("Fichier occupé, laissé en place : %s", path)
                return
            time.sleep(0.05)


def allow_foreground() -> None:
    """Le clic vient d'ici : Windows n'accorde qu'à ce processus le droit de
    passer devant. On le cède au premier lanceur."""
    if sys.platform == "win32":
        import ctypes

        ctypes.windll.user32.AllowSetForegroundWindow(-1)  # ASFW_ANY


def hand_over_to_running_instance(
    paths: Paths,
    lock: InstanceLock,
    headless: bool,
    wait: float = 120.0,
    ack_timeout: float = 6.0,
    poll: float = 0.5,
) -> int:
    """Second lancement : remettre la fenêtre de Racines devant, sans second serveur.

    Le premier lanceur démarre peut-être encore (plusieurs secondes) : on
    attend qu'il réponde. Puis on dépose le fichier « montrer » ; le premier
    lanceur le retire et remet sa fenêtre au premier plan (ou la rouvre). S'il
    ne répond pas, on ouvre une fenêtre sur son adresse.
    """
    LOG.info("Racines est déjà lancé (%s)", lock.holder() or "processus inconnu")
    if headless:
        LOG.error("Un autre lanceur utilise déjà %s : arrêt", paths.root)
        return 3
    deadline = time.monotonic() + wait
    url = running_instance_url(paths)
    while url is None and time.monotonic() < deadline:
        time.sleep(poll)
        url = running_instance_url(paths)
    if url is None:
        show_info(
            "Racines est déjà en train de s'ouvrir. Patientez un instant : "
            "la fenêtre va apparaître."
        )
        return 0
    allow_foreground()
    paths.show_file.write_text(str(os.getpid()), encoding="utf-8")
    ack_deadline = time.monotonic() + ack_timeout
    while time.monotonic() < ack_deadline:
        if not paths.show_file.exists():
            LOG.info("La fenêtre de Racines a été remise au premier plan")
            return 0
        time.sleep(min(poll, 0.2))
    paths.show_file.unlink(missing_ok=True)
    LOG.warning("Le premier lanceur ne répond pas : nouvelle fenêtre sur %s", url)
    open_window(window_url(url), paths)
    return 0


def watch_show_requests(
    paths: Paths, on_show: Callable[[], None], stop: threading.Event, poll: float = 0.5
) -> threading.Thread:
    """Fil qui répond aux seconds lancements (fichier « montrer »)."""

    def run() -> None:
        while not stop.is_set():
            if paths.show_file.exists():
                try:
                    on_show()
                except Exception:  # la fenêtre ne doit pas faire tomber Racines
                    LOG.exception("Remise au premier plan impossible")
                finally:
                    # fichier retiré une fois la fenêtre montrée : c'est la
                    # réponse qu'attend le second lancement
                    paths.show_file.unlink(missing_ok=True)
            stop.wait(poll)

    thread = threading.Thread(target=run, name="montrer", daemon=True)
    thread.start()
    return thread


# --------------------------------------------------------------------------
# Opérations en cours à la fermeture (revue v0.1, I7)
# --------------------------------------------------------------------------

# une sauvegarde avec beaucoup de photos ou un gros import peut être long ;
# au-delà, on arrête quand même (le journal le dit) : l'import est atomique
# (ADR 0007) et une sauvegarde interrompue n'est qu'un .part.
OPERATIONS_TIMEOUT = 30 * 60


def wait_for_operations(
    client: ApiClient | None = None, timeout: float = OPERATIONS_TIMEOUT, poll: float = 0.5
) -> bool:
    """Attend la fin des imports, sauvegardes et restaurations en cours,
    y compris la sauvegarde en tâche de fond (``/backup/status``)."""
    try:
        from gramps_webapi.racines import operations
    except ImportError:
        return True

    def tell(running: list[str]) -> None:
        LOG.info("Fermeture demandée pendant : %s", ", ".join(running))
        threading.Thread(
            target=show_info,
            args=(
                f"Racines termine {running[0]}. Patientez : Racines se fermera "
                "tout seul dans un instant. N'éteignez pas l'ordinateur.",
            ),
            daemon=True,
        ).start()

    extra = (lambda: backup_running(client)) if client is not None else None
    return operations.wait_idle(timeout=timeout, poll=poll, on_wait=tell, extra=extra)


# --------------------------------------------------------------------------
# Programme principal
# --------------------------------------------------------------------------


def racines_version() -> str:
    """Version de Racines, lue sans charger l'API.

    ``from gramps_webapi.racines.version import …`` chargeait tout Gramps avant
    même la première ligne du journal (plusieurs secondes à froid).
    """
    import importlib.util

    try:
        spec = importlib.util.find_spec("gramps_webapi")
    except (ImportError, ValueError):
        return "0.0.0"
    for folder in (spec.submodule_search_locations or []) if spec else []:
        try:
            text = (Path(folder) / "racines" / "version.py").read_text(encoding="utf-8")
        except OSError:
            continue
        match = re.search(r'^__version__ = "([^"]+)"', text, re.M)
        if match:
            return match.group(1)
    return "0.0.0"


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="racines", description="Lanceur de Racines")
    parser.add_argument("--data-dir", help="dossier de données (défaut : %%LOCALAPPDATA%%\\Racines)")
    parser.add_argument("--frontend-dir", help="interface construite (gramps-web/dist)")
    parser.add_argument("--port", type=int, help="port à utiliser si libre")
    parser.add_argument("--headless", action="store_true", help="sans fenêtre (tests)")
    parser.add_argument("--no-update-check", action="store_true")
    parser.add_argument("--no-backup", action="store_true")
    parser.add_argument("--verbose", action="store_true")
    return parser.parse_args(argv)


def wait_for_stop(paths: Paths, server: Server) -> None:
    """Mode sans fenêtre : tourne jusqu'au fichier « arreter » ou Ctrl+C."""
    try:
        while server.is_alive() and not paths.stop_file.exists():
            time.sleep(0.3)
    except KeyboardInterrupt:
        pass


def main(argv: list[str] | None = None) -> int:
    fix_windowless_streams()
    args = parse_args(argv)
    paths = Paths(Path(args.data_dir) if args.data_dir else default_data_dir())
    try:
        paths.ensure()
        setup_logging(paths, args.verbose)
    except Exception as exc:  # dossier de données inaccessible
        show_error(f"Racines n'a pas pu préparer son dossier {paths.root}.\n\n({exc})")
        return 1
    age = demarrage.process_age()
    LOG.info(
        "Démarrage de %s %s (données : %s)%s",
        APP_NAME,
        racines_version(),
        paths.root,
        f", {age:.1f} s après le clic" if age is not None else "",
    )
    lock = InstanceLock(paths.lock_file)
    if not lock.acquire():
        return hand_over_to_running_instance(paths, lock, args.headless)
    try:
        return run(args, paths)
    except Exception as exc:
        # revue v0.1, M3 : sous pythonw, une exception sans message donnerait
        # « l'icône ne fait rien »
        LOG.exception("Erreur inattendue")
        show_error(
            "Racines a rencontré un problème. Appelez Brice ; le détail est "
            f"dans {paths.logs / 'racines.log'}.\n\n({exc})"
        )
        return 1
    finally:
        lock.release()


def prepare_api(
    args: argparse.Namespace,
    paths: Paths,
    settings: Settings,
    secret: str,
    static_dir: Path,
    port: int,
    startup: demarrage.Startup,
) -> tuple[Any, demarrage.DeferredModules | None]:
    """La partie longue du démarrage : Gramps, l'API, l'arbre."""
    setup_environment(paths)
    if paquet.install(LAUNCHER_DIR / paquet.PACKAGE_FILE) is None:
        LOG.info("Modules lus un par un (pas de paquet)")
    deferred = demarrage.defer_date_languages()
    app = create_wsgi_app(paths, settings, secret, static_dir, port, startup)
    settings.save(paths.settings_file)
    return app, deferred


def run(args: argparse.Namespace, paths: Paths) -> int:
    """Ouvre la fenêtre, prépare l'API derrière, attend la fermeture.

    Le verrou d'instance est déjà pris. Ordre voulu (ADR 0014) : serveur et
    fenêtre tout de suite, puis ce qui est long, puis ce qui peut attendre.
    """
    clear_run_files(paths)
    settings = Settings.load(paths.settings_file)
    port = choose_port(settings.port if args.port is None else args.port)
    secret = generate_secret()
    version = racines_version()
    modules = settings.extra.get(MODULES_SETTING)
    startup = demarrage.Startup(modules if isinstance(modules, int) else None)
    try:
        static_dir = find_frontend_dir(args.frontend_dir)
        boot = demarrage.BootApp(static_dir, startup)
        injector = IndexInjector(
            boot, static_dir, {"secret": secret, "version": version}, lambda: startup.ready
        )
        server = Server(injector, port)
    except Exception as exc:
        LOG.exception("Démarrage impossible")
        show_error(startup_error(paths, exc))
        return 1
    server.start()
    write_instance(paths, server.url)
    WINDOW.url = window_url(server.url)
    stop_watch = threading.Event()
    watch_show_requests(paths, WINDOW.show, stop_watch)
    window = None
    client = None
    updates = None
    exit_code = 0
    try:
        if not args.headless:
            window = AppWindow(window_url(server.url), paths)
            window.open()
            if not args.no_update_check:
                updates = UpdateCheck(settings, version)
        try:
            app, deferred = prepare_api(
                args, paths, settings, secret, static_dir, port, startup
            )
        except TreeMissingError as exc:
            LOG.error("%s", exc)
            startup.fail("Votre arbre est introuvable sur cet ordinateur.")
            show_error(str(exc))
            return 1
        except Exception as exc:
            LOG.exception("Démarrage impossible")
            startup.fail("Racines n'a pas pu démarrer.")
            show_error(startup_error(paths, exc))
            return 1
        if window is not None and window.closed():
            LOG.info("Fenêtre fermée pendant le démarrage")
            return 0
        boot.hand_over(app)
        client = ApiClient(server.url)
        LOG.info(
            "Serveur prêt sur %s en %.1f s (%s)", server.url, startup.elapsed(), startup.summary()
        )
        if not client.local_login(secret):
            raise RuntimeError("connexion locale refusée")
        demarrage.load_secondary(deferred, stop=stop_watch)
        if args.headless:
            if not args.no_backup:
                maybe_backup(client, settings, paths, app)
            info = {"url": server.url, "port": port, "secret": secret, "pid": os.getpid()}
            write_json_atomic(paths.server_file, info)
            LOG.info("Mode sans fenêtre : en attente de %s", paths.stop_file)
            wait_for_stop(paths, server)
            return 0
        if not args.no_backup:
            # l'accueil d'abord, la sauvegarde ensuite (en tâche de fond)
            start_backup_after_window(client, settings, paths, app)

        def install_update() -> bool:
            """Propose la mise à jour dès qu'elle est connue ; vrai si acceptée."""
            info = updates.take() if updates is not None else None
            if info is None:
                return False
            closed_here: list[bool] = []

            def close_window() -> None:
                closed_here.append(True)
                window.close()

            if handle_update(client, settings, paths, app, version, info, close_window):
                return True
            if closed_here:
                # mise à jour abandonnée en route : Racines continue
                window.open()
            return False

        window.wait(install_update)
    except Exception as exc:
        LOG.exception("Erreur pendant l'exécution")
        show_error(f"Racines a rencontré un problème : {exc}")
        exit_code = 1
    finally:
        stop_watch.set()
        # la fenêtre est fermée : on laisse finir import, sauvegarde ou
        # restauration avant d'arrêter le serveur (revue v0.1, I7)
        if client is not None:
            wait_for_operations(client)
        if window is not None:
            window.close()
        server.stop()
        clear_run_files(paths)
        LOG.info("Racines est fermé")
    return exit_code


def startup_error(paths: Paths, exc: Exception) -> str:
    return (
        "Racines n'a pas pu démarrer. Appelez Brice ; le détail est dans "
        f"{paths.logs / 'racines.log'}.\n\n({exc})"
    )


if __name__ == "__main__":
    sys.exit(main())
