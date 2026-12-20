"""Lanceur de Racines (application de bureau, d'abord pour Windows).

Un double-clic sur l'icône « Racines » lance ce script. Il :

1. prépare le dossier de données (``%LOCALAPPDATA%\\Racines`` sous Windows) ;
2. au premier lancement, crée l'arbre et l'utilisatrice propriétaire ;
3. démarre l'API Gramps Web (serveur waitress) sur 127.0.0.1, sur un port
   libre (le même d'une fois sur l'autre si possible, pour garder les
   réglages de l'interface) ;
4. sert l'interface construite en y injectant ``window.__RACINES__`` (secret
   de connexion à usage local, renouvelé à chaque démarrage) ;
5. demande à l'API la sauvegarde quotidienne (faite si la dernière date de
   plus de 24 h) ;
6. propose les mises à jour publiées sur GitHub ;
7. ouvre la fenêtre de l'application (pywebview/WebView2, sinon Edge en mode
   application) et arrête proprement le serveur quand elle se ferme.

``--headless`` fait tout sauf la fenêtre et les mises à jour : pour les tests
et le test de fumée de l'intégration continue.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import logging.handlers
import os
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterable

APP_NAME = "Racines"
DEFAULT_PORT = 47321
HOST = "127.0.0.1"
DEFAULT_UPDATE_REPO = "bbezriche/racines"
LOCAL_USER = "racines"
DEFAULT_TREE_NAME = "Mon arbre"
INSTALLER_PREFIX = "Racines-Setup-"

LAUNCHER_DIR = Path(__file__).resolve().parent
REPO_ROOT = LAUNCHER_DIR.parent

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

    def __init__(self, app: Callable, static_dir: Path, payload: dict[str, Any]):
        self.app = app
        self.static_dir = static_dir
        raw = (static_dir / "index.html").read_text(encoding="utf-8")
        self.body = inject_racines(brand_index(raw), payload).encode("utf-8")

    def wants_index(self, environ: dict) -> bool:
        if environ.get("REQUEST_METHOD") not in ("GET", "HEAD"):
            return False
        path = environ.get("PATH_INFO") or "/"
        if path in ("/", "/index.html"):
            return True
        if path.startswith("/api/") or path == "/api" or path == "/ready":
            return False
        if os.path.splitext(path)[1]:
            return False
        return not (self.static_dir / path.lstrip("/")).is_file()

    def __call__(self, environ: dict, start_response: Callable) -> Iterable[bytes]:
        if not self.wants_index(environ):
            return self.app(environ, start_response)
        if not _is_loopback_host(environ.get("HTTP_HOST", "")):
            start_response("403 Forbidden", [("Content-Type", "text/plain")])
            return [b"Forbidden"]
        start_response(
            "200 OK",
            [
                ("Content-Type", "text/html; charset=utf-8"),
                ("Content-Length", str(len(self.body))),
                ("Cache-Control", "no-store"),
                ("X-Frame-Options", "DENY"),
                ("Referrer-Policy", "no-referrer"),
            ],
        )
        return [] if environ["REQUEST_METHOD"] == "HEAD" else [self.body]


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
        try:
            name = (folder / "name.txt").read_text(encoding="utf-8").strip()
        except OSError:
            name = ""
        found.append((folder.name, name or DEFAULT_TREE_NAME, db_file.stat().st_mtime))
    found.sort(key=lambda item: item[2], reverse=True)
    return found


def resolve_tree(paths: Paths, settings: Settings) -> None:
    """Retrouve l'arbre de l'utilisatrice, même si ``racines.json`` est perdu.

    Revue v0.1, I8 : ne jamais démarrer en silence sur un arbre vide alors
    qu'une base existe. Si l'arbre des réglages n'est pas sur le disque, on
    reprend l'arbre présent (le plus récemment modifié s'il y en a plusieurs).
    S'il n'y en a aucun alors que les réglages en nommaient un, on s'arrête
    avec un message clair plutôt que d'en créer un vide.
    """
    if settings.tree_id and (paths.trees / settings.tree_id / "sqlite.db").is_file():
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


def migrate_user_db(paths: Paths) -> None:
    """Crée ou met à jour la base des comptes (migrations alembic)."""
    alembic_dir = find_alembic_dir()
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


def create_wsgi_app(
    paths: Paths, settings: Settings, secret: str, static_dir: Path, port: int
):
    """Prépare l'arbre, les comptes et l'application Flask."""
    from gramps_webapi.app import create_app

    resolve_tree(paths, settings)
    ensure_tree(settings)
    migrate_user_db(paths)
    config = build_app_config(paths, settings, secret, static_dir, port)
    override = paths.config / "avance.cfg"
    if override.is_file():
        # réglages avancés posés à la main par l'aidant (format Gramps Web)
        os.environ["GRAMPSWEB_CONFIG_FILE"] = str(override)
    app = create_app(config=config, config_from_env=False)
    ensure_owner(app, settings)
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
        try:
            self._server.close()
        finally:
            self._server.task_dispatcher.shutdown(timeout=timeout)
        self._thread.join(timeout)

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
) -> bool:
    """Appelle POST /api/racines/backup/run ; tolère son absence.

    C'est l'API qui décide si la sauvegarde quotidienne est due
    (``only_if_due``) : elle seule connaît la date de la dernière
    sauvegarde, y compris celles faites avant un import ou une fusion.
    Renvoie True si une sauvegarde a été faite.
    """
    body: dict[str, Any] = {}
    if only_if_due:
        body["only_if_due"] = True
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
    """Sauvegarde quotidienne au démarrage, si l'API la juge due."""
    return run_backup(client, settings, paths, app, only_if_due=True)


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


@dataclass
class UpdateInfo:
    version: str
    asset_name: str
    download_url: str
    api_url: str
    size: int
    # fichier « <installateur>.sha256 » publié à côté, s'il existe
    sha256_download_url: str | None = None
    sha256_api_url: str | None = None


def _github_request(url: str, token: str | None, accept: str) -> urllib.request.Request:
    headers = {"Accept": accept, "User-Agent": "Racines-mise-a-jour"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return urllib.request.Request(url, headers=headers)


def check_for_update(
    repo: str, current: str, token: str | None = None, timeout: float = 8.0
) -> UpdateInfo | None:
    """Dernière release GitHub si elle est plus récente et a un installateur."""
    url = f"https://api.github.com/repos/{repo}/releases/latest"
    req = _github_request(url, token, "application/vnd.github+json")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            release = json.loads(resp.read())
    except (urllib.error.URLError, OSError, ValueError) as exc:
        LOG.info("Vérification des mises à jour impossible : %s", exc)
        return None
    return select_update(release, current)


def select_update(release: dict[str, Any], current: str) -> UpdateInfo | None:
    if release.get("draft") or release.get("prerelease"):
        return None
    version = str(release.get("tag_name", "")).lstrip("vV")
    if not is_newer(version, current):
        return None
    assets = release.get("assets") or []
    sums = {a.get("name"): a for a in assets}
    for asset in assets:
        name = asset.get("name", "")
        if name.startswith(INSTALLER_PREFIX) and name.lower().endswith(".exe"):
            sha = sums.get(name + ".sha256") or {}
            return UpdateInfo(
                version=version,
                asset_name=name,
                download_url=asset.get("browser_download_url", ""),
                api_url=asset.get("url", ""),
                size=int(asset.get("size") or 0),
                sha256_download_url=sha.get("browser_download_url"),
                sha256_api_url=sha.get("url"),
            )
    return None


def _download(url: str, token: str | None, dest: Path, timeout: float = 120.0) -> None:
    # Dépôt privé : l'URL d'API avec Accept: octet-stream ; dépôt public : l'URL
    # de téléchargement directe.
    req = _github_request(url, token, "application/octet-stream")
    with urllib.request.urlopen(req, timeout=timeout) as resp, open(dest, "wb") as out:
        shutil.copyfileobj(resp, out)


def download_update(info: UpdateInfo, token: str | None, dest_dir: Path) -> Path:
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / info.asset_name
    url = info.api_url if token else info.download_url
    LOG.info("Téléchargement de la mise à jour %s", info.version)
    _download(url, token, dest)
    if info.size and dest.stat().st_size != info.size:
        dest.unlink(missing_ok=True)
        raise IOError("Téléchargement incomplet")
    sha_url = info.sha256_api_url if token else info.sha256_download_url
    if sha_url:
        sum_file = dest_dir / (info.asset_name + ".sha256")
        _download(sha_url, token, sum_file, timeout=30)
        expected = sum_file.read_text(encoding="utf-8").split()[0].lower()
        actual = hashlib.sha256(dest.read_bytes()).hexdigest()
        if expected != actual:
            dest.unlink(missing_ok=True)
            raise IOError("Empreinte SHA-256 incorrecte")
    return dest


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


def start_installer(installer: Path, paths: Paths) -> None:
    """Lance l'installateur Inno Setup en silencieux, détaché du lanceur.

    L'installateur attend quelques secondes que le lanceur se ferme, remplace
    les fichiers (jamais les données) puis relance Racines.
    """
    args = [
        str(installer),
        "/VERYSILENT",
        "/SUPPRESSMSGBOXES",
        "/NORESTART",
        "/CLOSEAPPLICATIONS",
        f"/LOG={paths.logs / 'installation.log'}",
    ]
    flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(
        subprocess, "CREATE_NEW_PROCESS_GROUP", 0
    )
    subprocess.Popen(args, creationflags=flags, close_fds=True)


def handle_update(
    client: ApiClient, settings: Settings, paths: Paths, app: Any, current: str
) -> bool:
    """Propose et installe une mise à jour. True si le lanceur doit quitter."""
    if not settings.check_updates:
        return False
    token = settings.update_token or os.environ.get("RACINES_UPDATE_TOKEN") or None
    info = check_for_update(settings.update_repo, current, token)
    if info is None:
        return False
    app.config["RACINES_UPDATE_AVAILABLE"] = info.version
    question = (
        f"Une mise à jour de Racines est disponible (version {info.version}).\n\n"
        "L'installer maintenant ? Votre arbre est sauvegardé avant, "
        "et Racines se rouvrira tout seul."
    )
    if not ask_yes_no(APP_NAME, question):
        return False
    run_backup(client, settings, paths, app, reason="avant-mise-a-jour")
    try:
        installer = download_update(info, token, paths.cache / "mises-a-jour")
    except (urllib.error.URLError, OSError) as exc:
        show_error(
            "La mise à jour n'a pas pu être téléchargée. Racines va s'ouvrir "
            f"normalement.\n\n({exc})"
        )
        return False
    start_installer(installer, paths)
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


def open_window_webview(url: str, paths: Paths) -> bool:
    try:
        import webview
    except ImportError:
        return False
    LOG.info("Ouverture de la fenêtre (pywebview)")
    window = webview.create_window(APP_NAME, url, width=1280, height=860, min_size=(900, 600))

    def bring_to_front() -> None:
        window.restore()
        window.show()
        # passer devant les autres fenêtres, puis redevenir une fenêtre normale
        window.on_top = True
        window.on_top = False

    WINDOW.set(url, bring_to_front)
    kwargs: dict[str, Any] = {
        "private_mode": False,
        "storage_path": str(paths.cache / "fenetre"),
    }
    if sys.platform == "win32":
        kwargs["gui"] = "edgechromium"
    webview.start(**kwargs)
    return True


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


def open_window_app_browser(url: str, paths: Paths) -> bool:
    browser = find_edge()
    if not browser:
        return False
    profile = paths.cache / "fenetre-edge"
    args = edge_app_args(browser, url, profile)
    # Edge, relancé avec le même profil, confie la demande à la fenêtre déjà
    # ouverte : c'est elle qui revient devant
    WINDOW.set(url, lambda: subprocess.Popen(args))
    LOG.info("Ouverture de la fenêtre (%s --app)", Path(browser).name)
    started = time.monotonic()
    proc = subprocess.Popen(args)
    proc.wait()
    if time.monotonic() - started < 3:
        # Edge a confié la fenêtre à une instance déjà ouverte : on attend
        # que le profil de Racines soit libéré.
        wait_profile_closed(profile)
    return True


def wait_profile_closed(profile: Path, poll: float = 2.0) -> None:
    lock = profile / "lockfile"
    while lock.exists():
        try:
            lock.unlink()
            return
        except OSError:
            time.sleep(poll)


def open_window(url: str, paths: Paths) -> None:
    if os.environ.get("RACINES_WINDOW") != "edge" and open_window_webview(url, paths):
        return
    if open_window_app_browser(url, paths):
        return
    LOG.info("Ouverture dans le navigateur par défaut")
    WINDOW.set(url, lambda: webbrowser.open(url))
    webbrowser.open(url)
    print(f"{APP_NAME} est ouvert sur {url} — Ctrl+C pour quitter")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass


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
    if ApiClient(url).wait_ready(timeout=1.5):
        return url
    return None


def write_instance(paths: Paths, url: str) -> None:
    write_json_atomic(paths.instance_file, {"pid": os.getpid(), "url": url})


def clear_run_files(paths: Paths) -> None:
    for path in (paths.instance_file, paths.server_file, paths.stop_file, paths.show_file):
        path.unlink(missing_ok=True)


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
    paths.show_file.write_text(str(os.getpid()), encoding="utf-8")
    ack_deadline = time.monotonic() + ack_timeout
    while time.monotonic() < ack_deadline:
        if not paths.show_file.exists():
            LOG.info("La fenêtre de Racines a été remise au premier plan")
            return 0
        time.sleep(min(poll, 0.2))
    paths.show_file.unlink(missing_ok=True)
    LOG.warning("Le premier lanceur ne répond pas : nouvelle fenêtre sur %s", url)
    open_window(url, paths)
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


def wait_for_operations(timeout: float = OPERATIONS_TIMEOUT, poll: float = 0.5) -> bool:
    """Attend la fin des imports, sauvegardes et restaurations en cours."""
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

    return operations.wait_idle(timeout=timeout, poll=poll, on_wait=tell)


# --------------------------------------------------------------------------
# Programme principal
# --------------------------------------------------------------------------


def racines_version() -> str:
    try:
        from gramps_webapi.racines.version import __version__
    except ImportError:
        return "0.0.0"
    return __version__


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
    LOG.info("Démarrage de %s %s (données : %s)", APP_NAME, racines_version(), paths.root)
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


def run(args: argparse.Namespace, paths: Paths) -> int:
    """Démarre le serveur et la fenêtre (le verrou d'instance est déjà pris)."""
    clear_run_files(paths)
    settings = Settings.load(paths.settings_file)
    port = choose_port(settings.port if args.port is None else args.port)
    secret = generate_secret()
    try:
        static_dir = find_frontend_dir(args.frontend_dir)
        setup_environment(paths)
        app = create_wsgi_app(paths, settings, secret, static_dir, port)
    except TreeMissingError as exc:
        LOG.error("%s", exc)
        show_error(str(exc))
        return 1
    except Exception as exc:
        LOG.exception("Démarrage impossible")
        show_error(
            "Racines n'a pas pu démarrer. Appelez Brice ; le détail est dans "
            f"{paths.logs / 'racines.log'}.\n\n({exc})"
        )
        return 1
    settings.save(paths.settings_file)

    wsgi = IndexInjector(app.wsgi_app, static_dir, {"secret": secret, "version": racines_version()})
    app.wsgi_app = wsgi
    server = Server(app, port)
    server.start()
    client = ApiClient(server.url)
    if not client.wait_ready():
        show_error("Le serveur de Racines ne répond pas.")
        server.stop()
        return 1
    write_instance(paths, server.url)
    LOG.info("Serveur prêt sur %s", server.url)
    WINDOW.url = server.url
    stop_watch = threading.Event()
    watch_show_requests(paths, WINDOW.show, stop_watch)

    exit_code = 0
    try:
        if not client.local_login(secret):
            raise RuntimeError("connexion locale refusée")
        if not args.no_backup:
            maybe_backup(client, settings, paths, app)
        if args.headless:
            info = {"url": server.url, "port": port, "secret": secret, "pid": os.getpid()}
            write_json_atomic(paths.server_file, info)
            LOG.info("Mode sans fenêtre : en attente de %s", paths.stop_file)
            wait_for_stop(paths, server)
        else:
            if not args.no_update_check and handle_update(
                client, settings, paths, app, racines_version()
            ):
                return 0
            open_window(server.url, paths)
    except Exception as exc:
        LOG.exception("Erreur pendant l'exécution")
        show_error(f"Racines a rencontré un problème : {exc}")
        exit_code = 1
    finally:
        stop_watch.set()
        # la fenêtre est fermée : on laisse finir import, sauvegarde ou
        # restauration avant d'arrêter le serveur (revue v0.1, I7)
        wait_for_operations()
        server.stop()
        clear_run_files(paths)
        LOG.info("Racines est fermé")
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
