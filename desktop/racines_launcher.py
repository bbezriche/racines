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

    @classmethod
    def load(cls, path: Path) -> "Settings":
        data: dict[str, Any] = {}
        if path.exists():
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError) as exc:
                LOG.error("Réglages illisibles (%s), valeurs par défaut", exc)
                broken = path.with_suffix(".json.illisible")
                shutil.copyfile(path, broken)
        settings = cls(**{k: data[k] for k in cls.KNOWN if k in data})
        settings.extra = {k: v for k, v in data.items() if k not in cls.KNOWN}
        if not settings.secret_key:
            settings.secret_key = secrets.token_urlsafe(48)
        return settings

    def save(self, path: Path) -> None:
        data = {k: getattr(self, k) for k in self.KNOWN}
        data.update(self.extra)
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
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
        # un seul lanceur à la fois (verrou à nous) : le verrou Gramps
        # laissé par un arrêt brutal ne doit pas bloquer le démarrage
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


def open_window_webview(url: str, paths: Paths) -> bool:
    try:
        import webview
    except ImportError:
        return False
    LOG.info("Ouverture de la fenêtre (pywebview)")
    webview.create_window(APP_NAME, url, width=1280, height=860, min_size=(900, 600))
    kwargs: dict[str, Any] = {
        "private_mode": False,
        "storage_path": str(paths.cache / "fenetre"),
    }
    if sys.platform == "win32":
        kwargs["gui"] = "edgechromium"
    webview.start(**kwargs)
    return True


def open_window_app_browser(url: str, paths: Paths) -> bool:
    browser = find_edge()
    if not browser:
        return False
    profile = paths.cache / "fenetre-edge"
    args = [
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


def running_instance_url(paths: Paths) -> str | None:
    """URL d'une instance déjà lancée qui répond, sinon None."""
    lock = paths.run / "instance.json"
    try:
        data = json.loads(lock.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    url = data.get("url")
    if not url:
        return None
    if ApiClient(url).wait_ready(timeout=1.5):
        return url
    return None


def write_instance(paths: Paths, url: str) -> None:
    (paths.run / "instance.json").write_text(
        json.dumps({"pid": os.getpid(), "url": url}), encoding="utf-8"
    )


def clear_run_files(paths: Paths) -> None:
    for name in ("instance.json", "serveur.json", "arreter"):
        (paths.run / name).unlink(missing_ok=True)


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
    paths.ensure()
    setup_logging(paths, args.verbose)
    LOG.info("Démarrage de %s %s (données : %s)", APP_NAME, racines_version(), paths.root)

    if not args.headless and (url := running_instance_url(paths)):
        LOG.info("Racines est déjà ouvert : nouvelle fenêtre seulement")
        open_window(url, paths)
        return 0

    clear_run_files(paths)
    settings = Settings.load(paths.settings_file)
    port = choose_port(settings.port if args.port is None else args.port)
    secret = generate_secret()
    try:
        static_dir = find_frontend_dir(args.frontend_dir)
        setup_environment(paths)
        app = create_wsgi_app(paths, settings, secret, static_dir, port)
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

    exit_code = 0
    try:
        if not client.local_login(secret):
            raise RuntimeError("connexion locale refusée")
        if not args.no_backup:
            maybe_backup(client, settings, paths, app)
        if args.headless:
            info = {"url": server.url, "port": port, "secret": secret, "pid": os.getpid()}
            paths.server_file.write_text(json.dumps(info), encoding="utf-8")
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
        server.stop()
        clear_run_files(paths)
        LOG.info("Racines est fermé")
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
