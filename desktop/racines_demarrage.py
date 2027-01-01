"""Démarrage de Racines, visible et rapide (ADR 0014).

Tout ce que voit l'utilisatrice avant que l'API soit prête :

- ``Startup`` : les étapes du démarrage et leur avancement ;
- ``BootApp`` : l'application WSGI servie dès la première seconde. Elle donne
  la page, l'interface et l'avancement (``GET /racines/demarrage``), puis passe
  la main à l'API dès que celle-ci est prête, sur le même port ;
- ``build_page`` : la page d'accueil avec l'écran de chargement en tête ;
- ``defer_date_languages`` et ``load_secondary`` : ce qui ne sert pas au
  premier écran est chargé après, en temps masqué.

Aucun module de Gramps ni de Flask n'est importé ici : ce fichier doit se
charger en quelques millisecondes.
"""

from __future__ import annotations

import html
import importlib
import importlib.abc
import importlib.machinery
import json
import logging
import os
import re
import sys
import threading
import time
from pathlib import Path
from typing import Any, Callable, Iterable

LOG = logging.getLogger("racines.demarrage")

HERE = Path(__file__).resolve().parent
LOADING_PAGE = HERE / "chargement.html"
# la fenêtre : un cadre dont Racines règle le zoom (ADR 0021)
WINDOW_PAGE = HERE / "fenetre.html"
WINDOW_PATH = "/fenetre"
STATUS_PATH = "/racines/demarrage"
# la page l'ajoute à l'adresse, une fois, quand l'accueil a remplacé l'écran
SHOWN_QUERY = "affiche=1"

# --------------------------------------------------------------------------
# Étapes
# --------------------------------------------------------------------------

WAITING, RUNNING, DONE, FAILED = "attente", "en-cours", "fait", "echec"

STEP_ENGINE, STEP_ACCOUNT, STEP_TREE, STEP_HOME = range(4)
STEPS = (
    "Préparation du moteur de généalogie",
    "Vérification de vos réglages",
    "Ouverture de votre arbre",
    "Affichage de l'accueil",
)
# part de chaque étape dans la barre (mesurée : le moteur domine largement)
WEIGHTS = (0.70, 0.05, 0.10, 0.15)
# modules Python chargés à la fin de la première étape, si aucun démarrage n'a
# encore été mesuré sur ce PC
DEFAULT_MODULES = 2000


class Startup:
    """Avancement du démarrage, lu par la page pendant que l'API se charge."""

    def __init__(self, expected_modules: int | None = None) -> None:
        self.expected_modules = max(1, expected_modules or DEFAULT_MODULES)
        self.states = [WAITING] * len(STEPS)
        self.detail = ""
        self.ready = False
        self.failure = ""
        self.started = time.monotonic()
        self.durations: dict[str, float] = {}
        self._base_modules = len(sys.modules)
        self._step_started = self.started
        self._best = 0.0
        self._lock = threading.Lock()

    def elapsed(self) -> float:
        return time.monotonic() - self.started

    def _close_running(self, state: str) -> None:
        now = time.monotonic()
        for i, current in enumerate(self.states):
            if current == RUNNING:
                self.states[i] = state
                self.durations[STEPS[i]] = round(now - self._step_started, 2)

    def begin(self, step: int, detail: str = "") -> None:
        """Commence une étape ; les précédentes sont finies."""
        with self._lock:
            self._close_running(DONE)
            for i in range(step):
                self.states[i] = DONE
            self.states[step] = RUNNING
            self.detail = detail
            self._step_started = time.monotonic()

    def finish(self) -> None:
        """L'API répond : il ne reste que l'affichage, fait par la page."""
        self.begin(STEP_HOME)
        self.ready = True

    def fail(self, message: str) -> None:
        with self._lock:
            self._close_running(FAILED)
            self.failure = message or "Racines n'a pas pu démarrer."

    def _step_fraction(self, step: int) -> float:
        if step != STEP_ENGINE:
            return 0.3
        loaded = len(sys.modules) - self._base_modules
        return min(0.98, loaded / self.expected_modules)

    def modules_loaded(self) -> int:
        return len(sys.modules) - self._base_modules

    def _engine_detail(self) -> str:
        if self.states[STEP_ENGINE] != RUNNING:
            return ""
        loaded = f"{self.modules_loaded():,}".replace(",", "\u202f")
        total = f"{self.expected_modules:,}".replace(",", "\u202f")
        if self.modules_loaded() > self.expected_modules:
            return f"{loaded} éléments chargés"
        return f"{loaded} éléments sur {total}"

    def fraction(self) -> float:
        """Entre 0 et 1, sans jamais reculer."""
        total = 0.0
        for i, state in enumerate(self.states):
            if state == DONE:
                total += WEIGHTS[i]
            elif state in (RUNNING, FAILED):
                total += WEIGHTS[i] * self._step_fraction(i)
        self._best = max(self._best, min(1.0, total))
        return self._best

    def as_dict(self) -> dict[str, Any]:
        with self._lock:
            return {
                "etapes": [
                    {"texte": text, "etat": state} for text, state in zip(STEPS, self.states)
                ],
                "detail": self.detail or self._engine_detail(),
                "avancement": round(self.fraction(), 3),
                "pret": self.ready,
                "echec": self.failure,
            }

    def summary(self) -> str:
        """Une ligne pour le journal : la durée de chaque étape."""
        parts = [f"{text} {seconds:.1f} s" for text, seconds in self.durations.items()]
        return ", ".join(parts)


def process_age() -> float | None:
    """Secondes depuis la création du processus (le clic sur l'icône, à peu
    près) : ce que le journal ne voyait pas avant l'ADR 0014."""
    try:
        if sys.platform == "win32":
            import ctypes
            from ctypes import wintypes

            kernel32 = ctypes.WinDLL("kernel32")
            kernel32.GetCurrentProcess.restype = wintypes.HANDLE
            kernel32.GetProcessTimes.argtypes = [wintypes.HANDLE] + [
                ctypes.POINTER(wintypes.FILETIME)
            ] * 4
            times = [wintypes.FILETIME() for _ in range(4)]
            if not kernel32.GetProcessTimes(
                kernel32.GetCurrentProcess(), *(ctypes.byref(t) for t in times)
            ):
                return None
            created = (times[0].dwHighDateTime << 32 | times[0].dwLowDateTime) / 1e7
            return max(0.0, time.time() - (created - 11644473600))
        with open("/proc/self/stat", encoding="ascii") as handle:
            ticks = int(handle.read().rsplit(")", 1)[1].split()[19])
        with open("/proc/uptime", encoding="ascii") as handle:
            uptime = float(handle.read().split()[0])
        return max(0.0, uptime - ticks / os.sysconf("SC_CLK_TCK"))
    except (OSError, ValueError, IndexError, AttributeError):
        return None


# --------------------------------------------------------------------------
# Page d'accueil avec son écran de chargement
# --------------------------------------------------------------------------

_STYLESHEET = re.compile(r'<link\b[^>]*\brel="stylesheet"[^>]*>', re.I)
_PRELOAD = re.compile(r'<link\b[^>]*\brel="preload"[^>]*\bas="script"[^>]*>', re.I)
_MODULE = re.compile(r'<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"[^>]*>\s*</script>', re.I)
_SW_SCRIPT = re.compile(r"<script>(?:(?!</script>).)*serviceWorker(?:(?!</script>).)*</script>", re.S)
_HREF = re.compile(r'\bhref="([^"]+)"', re.I)
_APP_TAG = "<gramps-js></gramps-js>"


def build_page(index_html: str, version: str, loading_html: str | None = None) -> str:
    """Met l'écran de chargement dans la page, et l'interface derrière lui.

    - les feuilles de style ne bloquent plus le premier affichage : l'écran de
      chargement les demande lui-même, pendant que le moteur se prépare ;
    - le programme de l'interface se charge en même temps, mais l'élément
      ``<gramps-js>`` n'est posé que lorsque l'API répond ;
    - le « service worker » (cache pour sites en ligne) n'est plus installé :
      sur ce PC il recopiait 6 Mo à chaque version et rechargeait la page.

    Une page sans ``<gramps-js>`` (essais) est rendue telle quelle.
    """
    if _APP_TAG not in index_html:
        return index_html
    if loading_html is None:
        loading_html = LOADING_PAGE.read_text(encoding="utf-8")
    styles = []
    for tag in _STYLESHEET.findall(index_html):
        href = _HREF.search(tag)
        if href:
            # adresse propre à la version : gardée en cache sans risque
            styles.append(f"{html.unescape(href.group(1))}?r={version}")
    page = _STYLESHEET.sub("", index_html)
    page = _PRELOAD.sub("", page)
    page = _SW_SCRIPT.sub("", page)
    modules = "".join(
        f'<link rel="modulepreload" href="{src}">' for src in _MODULE.findall(page)
    )
    page = page.replace("</head>", f"{modules}</head>", 1)
    steps = "".join(
        f'<li data-etat="{WAITING}"><span aria-hidden="true"></span>{html.escape(text)}</li>'
        for text in STEPS
    )
    loading = (
        loading_html.replace("<!--ETAPES-->", steps)
        .replace("/*STYLES*/[]", json.dumps(styles).replace("<", "\\u003c"))
        .replace("/*ADRESSE*/''", json.dumps(STATUS_PATH))
        .replace("/*POIDS*/0", str(1 - WEIGHTS[STEP_HOME]))
    )
    return page.replace(_APP_TAG, loading, 1)


# --------------------------------------------------------------------------
# Fichiers de l'interface
# --------------------------------------------------------------------------

# types fixés ici : sous Windows, ``mimetypes`` lit la base de registre, où un
# autre logiciel a pu déclarer « .js » comme du texte simple
CONTENT_TYPES = {
    ".css": "text/css; charset=utf-8",
    ".ico": "image/x-icon",
    ".jpg": "image/jpeg",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json",
    ".map": "application/json",
    ".mjs": "text/javascript; charset=utf-8",
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".ttf": "font/ttf",
    ".txt": "text/plain; charset=utf-8",
    ".wasm": "application/wasm",
    ".webmanifest": "application/manifest+json",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
}
_HASHED = re.compile(r"^[A-Za-z0-9_-]{8}\.(?:js|css|woff2?|svg|png)$")
FOREVER = "public, max-age=31536000, immutable"


class StaticFiles:
    """Sert ``frontend/`` sans passer par Flask, donc avant qu'il soit chargé."""

    def __init__(self, root: Path):
        self.root = root.resolve()

    def find(self, path: str) -> Path | None:
        relative = path.lstrip("/")
        if not relative or "\\" in relative or "\0" in relative or ":" in relative:
            return None
        if os.path.splitext(relative)[1].lower() not in CONTENT_TYPES:
            return None
        target = (self.root / relative).resolve()
        if not target.is_relative_to(self.root) or not target.is_file():
            return None
        return target

    def serve(
        self, target: Path, environ: dict, start_response: Callable
    ) -> Iterable[bytes]:
        stat = target.stat()
        etag = f'"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
        # le nom (empreinte) ou l'adresse (?r=version) change avec le contenu
        versioned = (
            target.parent == self.root and _HASHED.match(target.name)
        ) or environ.get("QUERY_STRING", "").startswith("r=")
        headers = [
            ("Cache-Control", FOREVER if versioned else "no-cache"),
            ("ETag", etag),
            ("X-Content-Type-Options", "nosniff"),
        ]
        if environ.get("HTTP_IF_NONE_MATCH") == etag:
            start_response("304 Not Modified", headers)
            return []
        headers += [
            ("Content-Type", CONTENT_TYPES[target.suffix.lower()]),
            ("Content-Length", str(stat.st_size)),
        ]
        start_response("200 OK", headers)
        if environ.get("REQUEST_METHOD") == "HEAD":
            return []
        return [target.read_bytes()]


# --------------------------------------------------------------------------
# Application servie dès la première seconde
# --------------------------------------------------------------------------


def json_response(start_response: Callable, status: str, data: Any) -> list[bytes]:
    body = json.dumps(data, ensure_ascii=False).encode("utf-8")
    start_response(
        status,
        [
            ("Content-Type", "application/json"),
            ("Content-Length", str(len(body))),
            ("Cache-Control", "no-store"),
        ],
    )
    return [body]


class BootApp:
    """Page, interface et avancement d'abord ; l'API dès qu'elle est prête."""

    def __init__(self, static_dir: Path, startup: Startup):
        self.static = StaticFiles(static_dir)
        self.startup = startup
        self.app: Callable | None = None
        self._noted: set[str] = set()

    def _note(self, event: str) -> None:
        """Une fois par lancement : ce que voit vraiment l'utilisatrice, et
        quand. Ces deux lignes du journal disent si le démarrage ralentit."""
        if event in self._noted:
            return
        self._noted.add(event)
        age = process_age()
        since = f"{age:.1f} s après le clic" if age is not None else "durée inconnue"
        LOG.info("%s : %s", event, since)

    def hand_over(self, app: Callable) -> None:
        """L'API est prête : elle répond à tout le reste à partir de maintenant."""
        self.app = app
        self.startup.finish()

    def __call__(self, environ: dict, start_response: Callable) -> Iterable[bytes]:
        path = environ.get("PATH_INFO") or "/"
        if environ.get("REQUEST_METHOD") in ("GET", "HEAD"):
            if path == STATUS_PATH:
                home = environ.get("QUERY_STRING") == SHOWN_QUERY
                self._note("Accueil affiché" if home else "Écran de chargement affiché")
                return json_response(start_response, "200 OK", self.startup.as_dict())
            if path == "/sw.js":
                # l'ancien « service worker » ne doit plus se mettre à jour : la
                # page le retire (voir chargement.html)
                start_response("404 Not Found", [("Content-Length", "0")])
                return []
            if not path.startswith("/api/"):
                target = self.static.find(path)
                if target is not None:
                    return self.static.serve(target, environ, start_response)
        if self.app is None:
            return json_response(
                start_response, "503 Service Unavailable", {"status": "demarrage"}
            )
        return self.app(environ, start_response)


# --------------------------------------------------------------------------
# Chargements secondaires, en temps masqué
# --------------------------------------------------------------------------

DATE_PACKAGE = "gramps.gen.datehandler"
DATE_LANGUAGES = (
    "ar bg ca cs da de el es fi fr he hr hu is it ja lt nb nl pl pt ru sk sl sr sv uk zh_CN zh_TW"
).split()


def system_language() -> str:
    """Langue de Windows (ou de l'environnement), en deux lettres."""
    name = ""
    if sys.platform == "win32":
        import ctypes
        import locale

        lcid = ctypes.windll.kernel32.GetUserDefaultLCID()
        name = locale.windows_locale.get(lcid, "")
    for variable in ("LC_ALL", "LC_TIME", "LANG"):
        name = name or os.environ.get(variable, "")
    return name[:2].lower()


class _EmptyLoader(importlib.abc.Loader):
    """Module vide, à la place d'un module chargé plus tard."""

    def create_module(self, spec):
        return None

    def exec_module(self, module) -> None:
        module.__racines_differe__ = True


class DeferredModules(importlib.abc.MetaPathFinder):
    """Remplace quelques modules par des modules vides jusqu'à ``load()``."""

    def __init__(self, names: Iterable[str]):
        self.names = set(names)

    def find_spec(self, fullname, path=None, target=None):
        if fullname in self.names:
            return importlib.machinery.ModuleSpec(fullname, _EmptyLoader())
        return None

    def install(self) -> "DeferredModules":
        sys.meta_path.insert(0, self)
        return self

    def load(self) -> int:
        """Charge pour de bon les modules remplacés ; renvoie leur nombre."""
        names, self.names = sorted(self.names), set()
        if self in sys.meta_path:
            sys.meta_path.remove(self)
        loaded = 0
        for name in names:
            if not hasattr(sys.modules.get(name), "__racines_differe__"):
                continue
            del sys.modules[name]
            importlib.import_module(name)
            loaded += 1
        return loaded


def defer_date_languages() -> DeferredModules | None:
    """Gramps lit les dates en 29 langues et charge tout (un catalogue de
    traduction par langue) à l'import. Le français, et la langue de Windows si
    elle est différente, suffisent pour ouvrir la fenêtre ; les autres suivent.
    """
    if DATE_PACKAGE in sys.modules:
        return None
    keep = {"fr", system_language()}
    return DeferredModules(
        f"{DATE_PACKAGE}._date_{code}" for code in DATE_LANGUAGES if code[:2] not in keep
    ).install()


# modules longs à charger dont le premier écran n'a pas besoin : impression en
# PDF, téléchargements, ADN
SECONDARY_MODULES = ("fpdf", "fontTools.ttLib", "requests", "yclade")


def load_secondary(
    deferred: DeferredModules | None,
    delay: float = 3.0,
    pause: float = 0.05,
    stop: threading.Event | None = None,
) -> threading.Thread:
    """Charge le reste dans un fil, une fois l'accueil affiché."""
    stop = stop or threading.Event()

    def work() -> None:
        if stop.wait(delay):
            return
        started = time.monotonic()
        for name in SECONDARY_MODULES:
            try:
                importlib.import_module(name)
            except ImportError:
                LOG.warning("Module secondaire absent : %s", name)
            # laisser passer les demandes de la fenêtre entre deux modules
            if stop.wait(pause):
                return
        if deferred is not None:
            deferred.load()
        LOG.info("Chargements secondaires finis en %.1f s", time.monotonic() - started)

    thread = threading.Thread(target=work, name="chargements-secondaires", daemon=True)
    thread.start()
    return thread
