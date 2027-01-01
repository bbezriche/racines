"""Tests du démarrage en deux temps (ADR 0014)."""

from __future__ import annotations

import html
import importlib
import json
import marshal
import re
import sqlite3
import sys
import threading
import time
import types
from pathlib import Path

import pytest

import racines_demarrage as dem
import racines_launcher as rl
import racines_paquet as paquet

DESKTOP = Path(__file__).resolve().parent.parent
INDEX = """<!doctype html>
<html lang="en">
<head>
<title>Gramps Web</title>
<link rel="stylesheet" href="fonts/fonts.css"><link rel="stylesheet" href="global.css">
<link rel="preload" href="./AbCd_123.js" as="script" crossorigin="anonymous">
</head>
<body><gramps-js></gramps-js>
<script type="module" src="./AbCd_123.js"></script>
<script>if('serviceWorker'in navigator){navigator.serviceWorker.register('./sw.js')}</script>
</body>
</html>
"""


@pytest.fixture
def frontend(tmp_path):
    static = tmp_path / "frontend"
    (static / "lang").mkdir(parents=True)
    (static / "index.html").write_text(INDEX, encoding="utf-8")
    (static / "AbCd_123.js").write_text("console.log(1)", encoding="utf-8")
    (static / "sw.js").write_text("// ancien", encoding="utf-8")
    (static / "global.css").write_text("body{}", encoding="utf-8")
    (static / "lang" / "fr.json").write_text("{}", encoding="utf-8")
    (tmp_path / "secret.json").write_text("{}", encoding="utf-8")
    return static


def call(app, path, method="GET", query="", **extra):
    seen = {}

    def start_response(status, headers):
        seen.update(status=int(status.split()[0]), headers=dict(headers))

    environ = {
        "REQUEST_METHOD": method,
        "PATH_INFO": path,
        "QUERY_STRING": query,
        "HTTP_HOST": "127.0.0.1:1",
        **extra,
    }
    body = b"".join(app(environ, start_response))
    return seen["status"], seen["headers"], body


# --- avancement --------------------------------------------------------------


def test_progress_names_its_steps_and_never_goes_back(monkeypatch):
    startup = dem.Startup(expected_modules=100)
    loaded = iter([0, 50, 20, 500])
    now = {"n": 0}
    monkeypatch.setattr(startup, "modules_loaded", lambda: now["n"])
    monkeypatch.setattr(
        startup, "_step_fraction", lambda step: min(0.98, now["n"] / 100) if step == 0 else 0.0
    )
    startup.begin(dem.STEP_ENGINE)
    seen = []
    for now["n"] in loaded:
        seen.append(startup.as_dict()["avancement"])
    assert seen == sorted(seen) and 0 < seen[-1] < dem.WEIGHTS[dem.STEP_ENGINE]
    startup.begin(dem.STEP_TREE, "« Famille Martin »")
    state = startup.as_dict()
    assert [e["etat"] for e in state["etapes"]] == ["fait", "fait", "en-cours", "attente"]
    assert state["detail"] == "« Famille Martin »" and state["pret"] is False
    startup.finish()
    state = startup.as_dict()
    assert state["pret"] is True and state["etapes"][3]["etat"] == "en-cours"
    assert state["avancement"] == pytest.approx(1 - dem.WEIGHTS[dem.STEP_HOME])
    assert "Ouverture de votre arbre" in startup.summary()


def test_engine_detail_counts_what_is_loaded(monkeypatch):
    startup = dem.Startup(expected_modules=1930)
    assert startup.as_dict()["detail"] == ""
    startup.begin(dem.STEP_ENGINE)
    monkeypatch.setattr(startup, "modules_loaded", lambda: 812)
    assert startup.as_dict()["detail"] == "812 éléments sur 1\u202f930"
    monkeypatch.setattr(startup, "modules_loaded", lambda: 2100)
    assert startup.as_dict()["detail"] == "2\u202f100 éléments chargés"


def test_weights_cover_the_whole_bar():
    assert len(dem.WEIGHTS) == len(dem.STEPS)
    assert sum(dem.WEIGHTS) == pytest.approx(1)


def test_failure_marks_the_running_step():
    startup = dem.Startup()
    startup.begin(dem.STEP_TREE)
    startup.fail("Votre arbre est introuvable sur cet ordinateur.")
    state = startup.as_dict()
    assert state["etapes"][2]["etat"] == "echec"
    assert state["echec"].startswith("Votre arbre") and state["pret"] is False


def test_process_age_is_plausible():
    age = dem.process_age()
    assert age is not None and 0 <= age < 24 * 3600


# --- page --------------------------------------------------------------------


def test_page_shows_the_loading_screen_before_the_interface():
    page = dem.build_page(INDEX, "1.2.3")
    assert "<gramps-js></gramps-js>" not in page
    assert 'role="progressbar"' in page
    for step in dem.STEPS:
        assert html.escape(step) in page
    # rien ne retarde le premier affichage
    assert not re.search(r'<link[^>]*rel="stylesheet"', page)
    assert '"fonts/fonts.css?r=1.2.3"' in page and '"global.css?r=1.2.3"' in page
    assert 'rel="modulepreload"' in page
    assert "serviceWorker.register" not in page
    # tous les emplacements sont remplis
    for placeholder in ("<!--ETAPES-->", "/*STYLES*/", "/*ADRESSE*/", "/*POIDS*/"):
        assert placeholder not in page


def test_loading_screen_is_self_contained():
    source = (DESKTOP / "chargement.html").read_text(encoding="utf-8")
    assert "http://" not in source and "https://" not in source
    assert "prefers-reduced-motion" in source and "prefers-color-scheme" in source


def test_built_page_tells_if_the_engine_is_ready(frontend):
    ready = {"value": False}
    app = rl.IndexInjector(None, frontend, {"secret": "x", "version": "1"}, lambda: ready["value"])
    assert b'"pret": false' in call(app, "/")[2].replace(b'":f', b'": f')
    ready["value"] = True
    assert b'"pret": true' in call(app, "/")[2].replace(b'":t', b'": t')


# --- fichiers et passage de relais --------------------------------------------


def test_static_files_types_and_cache(frontend):
    boot = dem.BootApp(frontend, dem.Startup())
    status, headers, body = call(boot, "/AbCd_123.js")
    assert (status, body) == (200, b"console.log(1)")
    assert headers["Content-Type"].startswith("text/javascript")
    assert headers["Cache-Control"] == dem.FOREVER
    assert call(boot, "/global.css")[1]["Cache-Control"] == "no-cache"
    assert call(boot, "/global.css", query="r=1")[1]["Cache-Control"] == dem.FOREVER
    etag = call(boot, "/lang/fr.json")[1]["ETag"]
    assert call(boot, "/lang/fr.json", HTTP_IF_NONE_MATCH=etag)[0] == 304
    assert call(boot, "/lang/fr.json", method="HEAD")[2] == b""


@pytest.mark.parametrize(
    "path",
    [
        "/../secret.json",
        "/lang/../../secret.json",
        "/..\\secret.json",
        "/C:/secret.json",
        "//secret.json",
        "/lang\0.json",
        "/lang",
        "/",
        "/absent.js",
        "/index.html",
    ],
)
def test_static_files_never_leave_their_folder(frontend, path):
    assert dem.StaticFiles(frontend).find(path) is None


def test_boot_app_answers_first_then_hands_over(frontend):
    startup = dem.Startup()
    boot = dem.BootApp(frontend, startup)
    app = rl.IndexInjector(boot, frontend, {"secret": "x", "version": "1"}, lambda: startup.ready)
    assert call(app, "/api/metadata/")[0] == 503
    status, headers, body = call(app, dem.STATUS_PATH)
    assert status == 200 and headers["Cache-Control"] == "no-store"
    assert json.loads(body)["pret"] is False
    assert call(app, "/sw.js")[0] == 404

    def api(environ, start_response):
        start_response("200 OK", [])
        return [b"api"]

    boot.hand_over(api)
    assert call(app, "/api/metadata/")[2] == b"api"
    assert call(app, "/api/x", method="POST")[2] == b"api"
    # l'avancement répond toujours : un second lancement s'en sert
    assert json.loads(call(app, dem.STATUS_PATH)[2])["pret"] is True


def test_log_tells_when_the_screens_appear(frontend, caplog):
    boot = dem.BootApp(frontend, dem.Startup())
    with caplog.at_level("INFO"):
        for query in ("", "", "affiche=1", "affiche=1"):
            call(boot, dem.STATUS_PATH, query=query)
    lines = [r.getMessage().split(" : ")[0] for r in caplog.records]
    assert lines == ["Écran de chargement affiché", "Accueil affiché"]
    assert "s après le clic" in caplog.records[1].getMessage()


def test_status_refuses_a_foreign_host(frontend):
    startup = dem.Startup()
    app = rl.IndexInjector(
        dem.BootApp(frontend, startup), frontend, {"secret": "x", "version": "1"}
    )
    assert call(app, dem.STATUS_PATH, HTTP_HOST="evil.example")[0] == 403


# --- chargements différés -----------------------------------------------------


def test_deferred_modules_are_empty_then_real(tmp_path, monkeypatch):
    (tmp_path / "module_lent.py").write_text("VALEUR = 42\n", encoding="utf-8")
    monkeypatch.syspath_prepend(str(tmp_path))
    deferred = dem.DeferredModules({"module_lent", "jamais_importe"}).install()
    try:
        assert not hasattr(importlib.import_module("module_lent"), "VALEUR")
        assert deferred.load() == 1
        assert importlib.import_module("module_lent").VALEUR == 42
        assert deferred not in sys.meta_path
        assert "jamais_importe" not in sys.modules
    finally:
        sys.modules.pop("module_lent", None)


def test_every_deferred_date_language_exists():
    spec = importlib.util.find_spec("gramps")
    folder = Path(spec.submodule_search_locations[0]) / "gen" / "datehandler"
    shipped = {p.stem.removeprefix("_date_") for p in folder.glob("_date_*.py")}
    assert set(dem.DATE_LANGUAGES) <= shipped


def test_secondary_loading_survives_a_missing_module(monkeypatch):
    monkeypatch.setattr(dem, "SECONDARY_MODULES", ("module_qui_n_existe_pas", "json"))
    loaded = []
    deferred = types.SimpleNamespace(load=lambda: loaded.append(True))
    dem.load_secondary(deferred, delay=0, pause=0).join(5)
    assert loaded == [True]


def test_secondary_loading_stops_with_racines(monkeypatch):
    stop = threading.Event()
    stop.set()
    deferred = types.SimpleNamespace(load=lambda: pytest.fail("chargé après la fermeture"))
    dem.load_secondary(deferred, delay=5, stop=stop).join(2)


# --- paquet de modules ---------------------------------------------------------


@pytest.fixture
def packed(tmp_path):
    """Un dossier d'installation miniature, et son paquet."""
    root = tmp_path / "installation"
    (root / "lot").mkdir(parents=True)
    sources = {
        "lot_essai": ("lot/__init__.py", True, "NOM = __name__\n"),
        "lot_essai.partie": ("lot/partie.py", False, "def rate():\n    raise ValueError('non')\n"),
    }
    modules = {}
    for name, (relative, is_package, source) in sources.items():
        (root / relative).write_text(source, encoding="utf-8")
        code = compile(source, "/machine/de/construction.py", "exec")
        modules[name] = (relative, is_package, marshal.dumps(code))
    target = tmp_path / paquet.PACKAGE_FILE
    assert paquet.write_package(target, modules) == target.stat().st_size
    finders = []

    def install():
        finder = paquet.install(target, root)
        if finder is not None:
            finders.append(finder)
        return finder

    yield types.SimpleNamespace(root=root, target=target, install=install)
    for finder in finders:
        sys.meta_path.remove(finder)
    for name in sources:
        sys.modules.pop(name, None)


def test_package_loads_modules_with_their_real_paths(packed):
    assert packed.install() is not None
    (packed.root / "lot" / "ailleurs.py").write_text("X = 1\n", encoding="utf-8")
    package = importlib.import_module("lot_essai")
    part = importlib.import_module("lot_essai.partie")
    assert package.NOM == "lot_essai"
    assert Path(part.__file__) == packed.root / "lot" / "partie.py"
    with pytest.raises(ValueError) as error:
        part.rate()
    # les journaux d'erreur citent le vrai fichier, pas la machine de construction
    assert error.traceback[-1].path == packed.root / "lot" / "partie.py"
    # un module absent du paquet se lit comme d'habitude
    assert importlib.import_module("lot_essai.ailleurs").X == 1
    sys.modules.pop("lot_essai.ailleurs")


@pytest.mark.parametrize("damage", ["vide", "coupe", "signature", "python"])
def test_damaged_package_is_ignored(packed, damage):
    data = packed.target.read_bytes()
    start = len(paquet.SIGNATURE)
    packed.target.write_bytes(
        {
            "vide": b"",
            "coupe": data[:-10],
            "signature": b"AUTRE" + data[5:],
            "python": data[:start] + b"\0\0\0\0" + data[start + 4 :],
        }[damage]
    )
    assert packed.install() is None


def test_package_can_be_disabled(packed, monkeypatch):
    monkeypatch.setenv("RACINES_SANS_PAQUET", "1")
    assert packed.install() is None


def test_package_absent(tmp_path):
    assert paquet.install(tmp_path / "absent.paquet") is None


# --- base des comptes : alembic seulement s'il a quelque chose à faire ---------


def _accounts(paths, revision):
    paths.ensure()
    connection = sqlite3.connect(paths.user_db)
    connection.execute("CREATE TABLE alembic_version (version_num TEXT)")
    connection.execute("INSERT INTO alembic_version VALUES (?)", (revision,))
    connection.commit()
    connection.close()


def test_shipped_migrations_have_one_known_head():
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    folder = rl.find_alembic_dir()
    config = Config(str(folder / "alembic.ini"))
    config.set_main_option("script_location", str(folder / "alembic_users"))
    assert rl.latest_user_db_revision(folder) == ScriptDirectory.from_config(
        config
    ).get_current_head()


@pytest.mark.parametrize("up_to_date", [True, False])
def test_alembic_runs_only_when_needed(monkeypatch, tmp_path, up_to_date):
    paths = rl.Paths(tmp_path)
    head = rl.latest_user_db_revision(rl.find_alembic_dir())
    _accounts(paths, head if up_to_date else "ancienne")
    runs = []
    monkeypatch.setattr(
        rl.subprocess,
        "run",
        lambda cmd, **k: runs.append(cmd) or types.SimpleNamespace(returncode=0),
    )
    rl.migrate_user_db(paths)
    assert len(runs) == (0 if up_to_date else 1)


def test_unreadable_accounts_go_to_alembic(tmp_path):
    broken = tmp_path / "comptes.sqlite"
    assert rl.user_db_revision(broken) is None
    broken.write_text("pas une base", encoding="utf-8")
    assert rl.user_db_revision(broken) is None


def test_two_heads_are_left_to_alembic(tmp_path):
    versions = tmp_path / "alembic_users" / "versions"
    versions.mkdir(parents=True)
    for name in ("a", "b"):
        (versions / f"{name}.py").write_text(
            f'revision = "{name}"\ndown_revision = None\n', encoding="utf-8"
        )
    assert rl.latest_user_db_revision(tmp_path) is None


# --- recherche de mise à jour en parallèle -------------------------------------


def test_slow_update_check_never_blocks(monkeypatch):
    answer = threading.Event()
    monkeypatch.setattr(rl, "find_update", lambda *a: answer.wait(5) and "maj")
    started = time.monotonic()
    check = rl.UpdateCheck(rl.Settings(), "0.1.0")
    assert check.take() is None
    assert time.monotonic() - started < 1
    answer.set()
    check._thread.join(5)
    assert check.take() == "maj"
    assert check.take() is None  # la question n'est posée qu'une fois


def test_failing_update_check_is_silent(monkeypatch):
    def broken(*_):
        raise RuntimeError("réponse inattendue")

    monkeypatch.setattr(rl, "find_update", broken)
    check = rl.UpdateCheck(rl.Settings(), "0.1.0")
    check._thread.join(5)
    assert check.take() is None


# --- fenêtre ---------------------------------------------------------------------


@pytest.fixture
def window(monkeypatch, tmp_path):
    """Une AppWindow dont « Edge » est un petit programme Python."""
    monkeypatch.setattr(rl, "find_edge", lambda: "edge")
    commands = {"code": "import time; time.sleep(30)"}
    monkeypatch.setattr(
        rl, "edge_app_args", lambda *a: [sys.executable, "-c", commands["code"]]
    )
    paths = rl.Paths(tmp_path)
    paths.ensure()
    win = rl.AppWindow("http://127.0.0.1:1/", paths)
    win.commands = commands
    yield win
    if win.proc is not None and win.proc.poll() is None:
        win.proc.kill()
        win.proc.wait(5)


def test_window_opens_without_waiting_and_closes(window):
    started = time.monotonic()
    window.open()
    assert time.monotonic() - started < 2 and not window.closed()
    window.close()
    assert window.proc.poll() is not None


def test_window_closed_by_the_user_ends_the_wait(window, monkeypatch):
    monkeypatch.setattr(rl, "HANDED_OVER_SECONDS", 0.0)
    window.commands["code"] = "pass"
    window.open()
    window.wait(poll=0.01)
    assert window.closed()


def test_wait_stops_when_an_update_is_accepted(window):
    window.open()
    window.wait(lambda: True, poll=0.01)
    assert not window.closed()


def test_edge_handing_the_window_over_does_not_close_racines(window, monkeypatch):
    """Journaux des 22, 30 et 31/12/2026 : Edge rend la main en 0,1 s et son
    verrou n'apparaît qu'ensuite ; Racines se fermait aussitôt."""
    window.commands["code"] = "pass"
    waited = []
    monkeypatch.setattr(rl, "wait_profile_closed", lambda profile: waited.append(profile))
    window.open()
    window.wait(poll=0.01)
    assert waited == [window.profile]
    assert not window.closed()


def test_profile_lock_may_appear_late(tmp_path):
    lock = tmp_path / "lockfile"
    threading.Timer(0.3, lock.write_text, args=("",)).start()
    started = time.monotonic()
    rl.wait_profile_closed(tmp_path, poll=0.05, appear=5)
    assert 0.25 < time.monotonic() - started < 4
    assert not lock.exists()


def test_profile_lock_that_never_appears(tmp_path):
    started = time.monotonic()
    rl.wait_profile_closed(tmp_path, poll=0.05, appear=0.2)
    assert time.monotonic() - started < 2


# --- double lancement --------------------------------------------------------------


def test_run_file_read_by_a_second_launch_is_removed_later(monkeypatch, tmp_path):
    """31/12/2026, 21 h 35 : WinError 32 sur instance.json au double clic."""
    target = tmp_path / "instance.json"
    target.write_text("{}", encoding="utf-8")
    real, tries = Path.unlink, []

    def busy(self, missing_ok=False):
        tries.append(self)
        if len(tries) < 3:
            raise PermissionError(13, "utilisé par un autre processus")
        real(self, missing_ok=missing_ok)

    monkeypatch.setattr(Path, "unlink", busy)
    rl.unlink_when_free(target)
    assert len(tries) == 3 and not target.exists()


def test_run_file_held_for_good_does_not_stop_racines(monkeypatch, tmp_path):
    def busy(self, missing_ok=False):
        raise PermissionError(13, "utilisé par un autre processus")

    monkeypatch.setattr(Path, "unlink", busy)
    rl.unlink_when_free(tmp_path / "instance.json", timeout=0.1)


def test_version_is_read_without_loading_the_api():
    import subprocess

    code = (
        f"import sys; sys.path.insert(0, {str(DESKTOP)!r}); import racines_launcher as r; "
        "print(r.racines_version(), 'gramps_webapi' in sys.modules, 'flask' in sys.modules)"
    )
    out = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, text=True, check=True, timeout=60
    )
    version, api, flask = out.stdout.split()
    from gramps_webapi.racines.version import __version__

    assert (version, api, flask) == (__version__, "False", "False")


# --- arrêt ---------------------------------------------------------------------------


def test_server_stops_at_once_despite_an_idle_connection():
    """Une connexion gardée ouverte par la fenêtre retardait l'arrêt de 10 s."""
    import http.client

    def app(environ, start_response):
        start_response("200 OK", [("Content-Length", "2")])
        return [b"ok"]

    server = rl.Server(app, rl.choose_port(0))
    server.start()
    connection = http.client.HTTPConnection("127.0.0.1", server.port, timeout=5)
    connection.request("GET", "/")
    assert connection.getresponse().read() == b"ok"  # et la connexion reste ouverte
    started = time.monotonic()
    server.stop()
    assert time.monotonic() - started < 3
    assert not server.is_alive()
    assert rl.port_is_free(server.port)
    connection.close()
