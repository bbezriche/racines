"""Tests du lanceur Racines (exécutables sous Linux comme sous Windows)."""

from __future__ import annotations

import hashlib
import json
import socket
import subprocess
import sys
import urllib.request
from pathlib import Path

import pytest

import racines_launcher as rl

HERE = Path(__file__).resolve().parent

INDEX = """<!doctype html>
<html lang="en">
<head>
  <title>Gramps Web</title>
</head>
<body><gramps-js></gramps-js></body>
</html>
"""


@pytest.fixture
def frontend(tmp_path):
    static = tmp_path / "frontend"
    static.mkdir()
    (static / "index.html").write_text(INDEX, encoding="utf-8")
    (static / "app.js").write_text("console.log(1)", encoding="utf-8")
    (static / "lang").mkdir()
    (static / "lang" / "fr.json").write_text("{}", encoding="utf-8")
    return static


# --- port et secret ---------------------------------------------------------


def test_choose_port_keeps_free_preferred_port():
    port = rl.choose_port(0)
    assert rl.port_is_free(port)
    assert rl.choose_port(port) == port


def test_choose_port_avoids_busy_port():
    with socket.socket() as busy:
        busy.bind((rl.HOST, 0))
        busy.listen()
        taken = busy.getsockname()[1]
        assert not rl.port_is_free(taken)
        chosen = rl.choose_port(taken)
        assert chosen != taken
        assert rl.port_is_free(chosen)


def test_secret_is_random_and_long():
    secrets_ = {rl.generate_secret() for _ in range(50)}
    assert len(secrets_) == 50
    assert all(len(s) >= 40 for s in secrets_)


# --- injection dans la page -------------------------------------------------


def test_inject_before_head_end():
    out = rl.inject_racines(INDEX, {"secret": "abc"})
    assert '<script>window.__RACINES__ = {"secret": "abc"};</script></head>' in out


def test_inject_cannot_break_out_of_script():
    out = rl.inject_racines(INDEX, {"secret": "</script><script>alert(1)"})
    assert out.count("</script>") == 1
    assert "\\u003c/script\\u003e" in out


def test_inject_without_head():
    assert rl.inject_racines("<p>x</p>", {"a": 1}).startswith("<script>")


def test_brand_index():
    out = rl.brand_index(INDEX)
    assert "<title>Racines</title>" in out and '<html lang="fr">' in out


def _call(app, path, host="127.0.0.1:47321", method="GET"):
    captured = {}

    def start_response(status, headers):
        captured["status"] = status
        captured["headers"] = dict(headers)

    environ = {"REQUEST_METHOD": method, "PATH_INFO": path, "HTTP_HOST": host}
    body = b"".join(app(environ, start_response))
    return captured["status"], body


def _inner(environ, start_response):
    start_response("200 OK", [])
    return [b"inner:" + environ["PATH_INFO"].encode()]


@pytest.mark.parametrize("path", ["/", "/index.html", "/person/I0001", "/settings"])
def test_injector_serves_index_for_navigation(frontend, path):
    app = rl.IndexInjector(_inner, frontend, {"secret": "s"})
    status, body = _call(app, path)
    assert status == "200 OK"
    assert b"window.__RACINES__" in body


@pytest.mark.parametrize(
    "path", ["/api/racines/status", "/api", "/ready", "/app.js", "/lang/fr.json", "/x.png"]
)
def test_injector_passes_other_requests(frontend, path):
    app = rl.IndexInjector(_inner, frontend, {"secret": "s"})
    assert _call(app, path)[1] == b"inner:" + path.encode()


def test_injector_passes_post(frontend):
    app = rl.IndexInjector(_inner, frontend, {"secret": "s"})
    assert _call(app, "/", method="POST")[1] == b"inner:/"


def test_injector_head_has_no_body(frontend):
    app = rl.IndexInjector(_inner, frontend, {"secret": "s"})
    assert _call(app, "/", method="HEAD") == ("200 OK", b"")


@pytest.mark.parametrize("host", ["evil.example", "127.0.0.1.evil.example:80", ""])
def test_injector_refuses_foreign_host(frontend, host):
    app = rl.IndexInjector(_inner, frontend, {"secret": "s"})
    status, body = _call(app, "/", host=host)
    assert status.startswith("403")
    assert b"__RACINES__" not in body


@pytest.mark.parametrize("host", ["localhost", "localhost:8000", "[::1]:47321", "127.0.0.1"])
def test_loopback_hosts(host):
    assert rl._is_loopback_host(host)


# --- dossiers et réglages ---------------------------------------------------


def test_default_data_dir_windows(monkeypatch, tmp_path):
    monkeypatch.delenv("RACINES_DATA_DIR", raising=False)
    monkeypatch.setattr(rl.sys, "platform", "win32")
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    assert rl.default_data_dir() == tmp_path / "Racines"


def test_default_data_dir_env_override(monkeypatch, tmp_path):
    monkeypatch.setenv("RACINES_DATA_DIR", str(tmp_path / "x"))
    assert rl.default_data_dir() == tmp_path / "x"


def test_default_data_dir_linux(monkeypatch, tmp_path):
    monkeypatch.delenv("RACINES_DATA_DIR", raising=False)
    monkeypatch.setattr(rl.sys, "platform", "linux")
    monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path))
    assert rl.default_data_dir() == tmp_path / "racines"


def test_paths_ensure(tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    for name in ("arbre", "medias", "config", "journaux", "sauvegardes", "cache/run"):
        assert (tmp_path / name).is_dir()


def test_settings_roundtrip(tmp_path):
    path = tmp_path / "racines.json"
    settings = rl.Settings.load(path)
    assert len(settings.secret_key) >= 40
    settings.tree_id = "abc"
    settings.extra["note_brice"] = "garder"
    settings.save(path)
    again = rl.Settings.load(path)
    assert again.secret_key == settings.secret_key
    assert again.tree_id == "abc"
    assert json.loads(path.read_text())["note_brice"] == "garder"


def test_settings_broken_file_is_kept_aside(tmp_path):
    path = tmp_path / "racines.json"
    path.write_text("{pas du json", encoding="utf-8")
    settings = rl.Settings.load(path)
    assert settings.update_repo == rl.DEFAULT_UPDATE_REPO
    assert (tmp_path / "racines.json.illisible").exists()


def test_build_app_config(tmp_path, frontend):
    paths = rl.Paths(tmp_path)
    settings = rl.Settings(secret_key="k", tree_id="t1")
    cfg = rl.build_app_config(paths, settings, "secret", frontend, 47321)
    assert cfg["RACINES_LOCAL_MODE"] is True
    assert cfg["RACINES_LOCAL_SECRET"] == "secret"
    assert cfg["DISABLE_TELEMETRY"] is True
    assert cfg["TREE_ID"] == "t1"
    assert cfg["USER_DB_URI"].endswith("config/utilisateurs.sqlite")
    assert cfg["MEDIA_BASE_DIR"] == str(tmp_path / "medias")


def test_find_frontend_dir_is_absolute(monkeypatch, tmp_path):
    """Régression : --frontend-dir relatif donnait une page blanche (Flask
    cherchait les scripts depuis son propre dossier)."""
    (tmp_path / "dist").mkdir()
    (tmp_path / "dist" / "index.html").write_text("<html></html>")
    monkeypatch.chdir(tmp_path)
    found = rl.find_frontend_dir("dist")
    assert found.is_absolute()
    assert found == (tmp_path / "dist").resolve()


def test_python_console_exe(monkeypatch, tmp_path):
    (tmp_path / "pythonw.exe").write_text("")
    (tmp_path / "python.exe").write_text("")
    monkeypatch.setattr(rl.sys, "executable", str(tmp_path / "pythonw.exe"))
    assert rl.python_console_exe() == str(tmp_path / "python.exe")


# --- sauvegarde automatique -------------------------------------------------


class FakeClient:
    def __init__(self, status, payload=None):
        self.status, self.payload, self.calls, self.bodies = status, payload, [], []

    def request(self, method, path, **kwargs):
        self.calls.append((method, path))
        self.bodies.append(kwargs.get("body"))
        return self.status, self.payload


class FakeApp:
    def __init__(self):
        self.config = {}


def test_backup_tolerates_missing_endpoint(tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    settings = rl.Settings()
    assert rl.maybe_backup(FakeClient(404), settings, paths) is False
    assert settings.last_backup is None


def test_backup_runs_and_is_remembered(tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    settings = rl.Settings()
    app = FakeApp()
    client = FakeClient(201, {"file": "f.zip", "created_at": "2026-12-20T20:00:00+00:00"})
    assert rl.maybe_backup(client, settings, paths, app) is True
    # régression : le lanceur décidait seul à partir de sa propre date et
    # ignorait les sauvegardes faites avant un import ou une fusion
    assert client.calls == [("POST", "/api/racines/backup/run")]
    assert client.bodies == [{"only_if_due": True}]
    assert app.config["RACINES_LAST_BACKUP"] == "2026-12-20T20:00:00+00:00"
    assert rl.Settings.load(paths.settings_file).last_backup == settings.last_backup


def test_backup_skipped_by_api(tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    settings = rl.Settings()
    app = FakeApp()
    client = FakeClient(200, {"skipped": True, "last_backup": "2026-12-20T09:00:00+01:00"})
    assert rl.maybe_backup(client, settings, paths, app) is False
    assert settings.last_backup == "2026-12-20T09:00:00+01:00"
    assert app.config["RACINES_LAST_BACKUP"] == "2026-12-20T09:00:00+01:00"


def test_backup_before_update_has_reason(tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    client = FakeClient(201, {"created_at": "2026-12-20T20:00:00+00:00"})
    assert rl.run_backup(client, rl.Settings(), paths, reason="avant-mise-a-jour")
    assert client.bodies == [{"reason": "avant-mise-a-jour"}]


def test_backup_error_is_not_fatal(tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    assert rl.run_backup(FakeClient(500, {"error": "x"}), rl.Settings(), paths) is False


# --- mises à jour -----------------------------------------------------------


@pytest.mark.parametrize(
    "cand,cur,newer",
    [
        ("0.2.0", "0.1.0", True),
        ("v0.1.1", "0.1.0", True),
        ("0.1.0", "0.1.0", False),
        ("0.0.9", "0.1.0", False),
        ("0.10.0", "0.9.0", True),
        ("1.0.0-rc1", "0.9.0", True),
        ("n'importe", "0.1.0", False),
    ],
)
def test_is_newer(cand, cur, newer):
    assert rl.is_newer(cand, cur) is newer


def release(tag="v0.2.0", **extra):
    data = {
        "tag_name": tag,
        "draft": False,
        "prerelease": False,
        "assets": [
            {"name": "notes.txt", "url": "api/1", "browser_download_url": "dl/1", "size": 3},
            {
                "name": f"Racines-Setup-{tag.lstrip('v')}.exe",
                "url": "api/2",
                "browser_download_url": "dl/2",
                "size": 10,
            },
            {
                "name": f"Racines-Setup-{tag.lstrip('v')}.exe.sha256",
                "url": "api/3",
                "browser_download_url": "dl/3",
                "size": 64,
            },
        ],
    }
    data.update(extra)
    return data


def test_select_update():
    info = rl.select_update(release(), "0.1.0")
    assert info.version == "0.2.0"
    assert info.asset_name == "Racines-Setup-0.2.0.exe"
    assert (info.download_url, info.api_url) == ("dl/2", "api/2")
    assert (info.sha256_download_url, info.sha256_api_url) == ("dl/3", "api/3")


def test_select_update_ignores_old_and_prereleases():
    assert rl.select_update(release("v0.1.0"), "0.1.0") is None
    assert rl.select_update(release(prerelease=True), "0.1.0") is None
    assert rl.select_update(release(assets=[]), "0.1.0") is None


def _fake_download(files):
    def download(url, token, dest, timeout=0):
        dest.write_bytes(files[url])
        download.calls.append((url, token))

    download.calls = []
    return download


def test_download_update_public(monkeypatch, tmp_path):
    payload = b"0123456789"
    digest = hashlib.sha256(payload).hexdigest()
    fake = _fake_download({"dl/2": payload, "dl/3": f"{digest}  x.exe\n".encode()})
    monkeypatch.setattr(rl, "_download", fake)
    path = rl.download_update(rl.select_update(release(), "0.1.0"), None, tmp_path)
    assert path.read_bytes() == payload
    assert fake.calls == [("dl/2", None), ("dl/3", None)]


def test_download_update_private_uses_api_urls(monkeypatch, tmp_path):
    payload = b"0123456789"
    digest = hashlib.sha256(payload).hexdigest()
    fake = _fake_download({"api/2": payload, "api/3": digest.encode()})
    monkeypatch.setattr(rl, "_download", fake)
    rl.download_update(rl.select_update(release(), "0.1.0"), "jeton", tmp_path)
    assert fake.calls == [("api/2", "jeton"), ("api/3", "jeton")]


def test_download_update_rejects_bad_checksum(monkeypatch, tmp_path):
    fake = _fake_download({"dl/2": b"0123456789", "dl/3": b"0" * 64})
    monkeypatch.setattr(rl, "_download", fake)
    with pytest.raises(IOError):
        rl.download_update(rl.select_update(release(), "0.1.0"), None, tmp_path)
    assert not (tmp_path / "Racines-Setup-0.2.0.exe").exists()


def test_download_update_rejects_truncated_file(monkeypatch, tmp_path):
    monkeypatch.setattr(rl, "_download", _fake_download({"dl/2": b"court"}))
    with pytest.raises(IOError):
        rl.download_update(rl.select_update(release(), "0.1.0"), None, tmp_path)


def test_check_for_update_offline(monkeypatch):
    def boom(*args, **kwargs):
        raise rl.urllib.error.URLError("hors ligne")

    monkeypatch.setattr(rl.urllib.request, "urlopen", boom)
    assert rl.check_for_update("bbezriche/racines", "0.1.0") is None


def test_check_for_update_sends_token(monkeypatch):
    seen = {}

    class Resp:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return json.dumps(release()).encode()

    def fake_urlopen(req, timeout=0):
        seen["auth"] = req.get_header("Authorization")
        seen["url"] = req.full_url
        return Resp()

    monkeypatch.setattr(rl.urllib.request, "urlopen", fake_urlopen)
    info = rl.check_for_update("bbezriche/racines", "0.1.0", token="t")
    assert info.version == "0.2.0"
    assert seen == {
        "auth": "Bearer t",
        "url": "https://api.github.com/repos/bbezriche/racines/releases/latest",
    }


def _update_env(monkeypatch, tmp_path, answer):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    info = rl.select_update(release(), "0.1.0")
    events = []
    monkeypatch.setattr(rl, "check_for_update", lambda *a, **k: info)
    monkeypatch.setattr(rl, "ask_yes_no", lambda *a: events.append("question") or answer)
    monkeypatch.setattr(
        rl, "run_backup", lambda *a, **k: events.append("sauvegarde") or True
    )
    monkeypatch.setattr(
        rl, "download_update", lambda *a: events.append("telechargement") or tmp_path / "x.exe"
    )
    monkeypatch.setattr(rl, "start_installer", lambda *a: events.append("installation"))
    return paths, events


def test_update_refused(monkeypatch, tmp_path):
    paths, events = _update_env(monkeypatch, tmp_path, answer=False)
    app = FakeApp()
    assert rl.handle_update(None, rl.Settings(), paths, app, "0.1.0") is False
    assert events == ["question"]
    assert app.config["RACINES_UPDATE_AVAILABLE"] == "0.2.0"


def test_update_accepted_backs_up_first(monkeypatch, tmp_path):
    paths, events = _update_env(monkeypatch, tmp_path, answer=True)
    assert rl.handle_update(None, rl.Settings(), paths, FakeApp(), "0.1.0") is True
    assert events == ["question", "sauvegarde", "telechargement", "installation"]


def test_update_check_disabled(monkeypatch, tmp_path):
    paths, events = _update_env(monkeypatch, tmp_path, answer=True)
    settings = rl.Settings(check_updates=False)
    assert rl.handle_update(None, settings, paths, FakeApp(), "0.1.0") is False
    assert events == []


def test_ask_yes_no_without_windows_says_no(monkeypatch):
    monkeypatch.setattr(rl.sys, "platform", "linux")
    assert rl.ask_yes_no("Racines", "?") is False


# --- serveur ----------------------------------------------------------------


def test_server_start_and_stop():
    port = rl.choose_port(0)

    def app(environ, start_response):
        start_response("200 OK", [("Content-Type", "application/json")])
        return [b'{"status": "ready"}']

    server = rl.Server(app, port)
    server.start()
    client = rl.ApiClient(server.url)
    assert client.wait_ready(timeout=10)
    assert server.is_alive()
    server.stop()
    assert not server.is_alive()
    assert rl.port_is_free(port)


# --- premier lancement et bout en bout ---------------------------------------


FIRST_LAUNCH = """
import json, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import racines_launcher as rl
paths = rl.Paths(Path(sys.argv[2])); paths.ensure()
rl.setup_environment(paths)
settings = rl.Settings.load(paths.settings_file)
app = rl.create_wsgi_app(paths, settings, "s", Path(sys.argv[3]), 47321)
settings.save(paths.settings_file)
from gramps_webapi.auth import User, user_db
with app.app_context():
    users = [(u.name, u.role) for u in user_db.session.query(User).all()]
print(json.dumps({"tree_id": settings.tree_id, "users": users,
                  "created_again": rl.ensure_owner(app, settings)}))
"""


def _first_launch(data_dir, frontend):
    out = subprocess.run(
        [sys.executable, "-c", FIRST_LAUNCH, str(HERE.parent), str(data_dir), str(frontend)],
        capture_output=True,
        text=True,
        check=True,
        timeout=300,
    )
    return json.loads(out.stdout.strip().splitlines()[-1])


def test_first_launch_creates_tree_and_owner_once(tmp_path, frontend):
    data = tmp_path / "donnees"
    first = _first_launch(data, frontend)
    assert first["tree_id"]
    assert first["users"] == [["racines", 4]]
    assert first["created_again"] is False
    assert (data / "arbre" / first["tree_id"]).is_dir()
    assert (data / "config" / "utilisateurs.sqlite").is_file()
    second = _first_launch(data, frontend)
    assert second["tree_id"] == first["tree_id"]
    assert second["users"] == [["racines", 4]]


def test_end_to_end_headless(tmp_path, frontend):
    """Démarrage, local-login, status, import GEDCOM, arrêt propre."""
    proc = subprocess.run(
        [
            sys.executable,
            str(HERE.parent / "smoke_test.py"),
            "--frontend-dir",
            str(frontend),
            "--data-dir",
            str(tmp_path / "donnees"),
        ],
        capture_output=True,
        text=True,
        timeout=600,
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert "Test de fumée réussi." in proc.stdout


def test_setup_runtime_env_bundle(monkeypatch, tmp_path):
    (tmp_path / "bin").mkdir()
    (tmp_path / "lib" / "girepository-1.0").mkdir(parents=True)
    (tmp_path / "share" / "glib-2.0").mkdir(parents=True)
    monkeypatch.delenv("GI_TYPELIB_PATH", raising=False)
    monkeypatch.delenv("XDG_DATA_DIRS", raising=False)
    monkeypatch.setattr(rl.sys, "platform", "linux")
    rl.setup_runtime_env(str(tmp_path / "bin" / "python.exe"))
    assert rl.os.environ["GI_TYPELIB_PATH"] == str(tmp_path / "lib" / "girepository-1.0")
    assert rl.os.environ["XDG_DATA_DIRS"] == str(tmp_path / "share")


def test_setup_runtime_env_dev_is_noop(monkeypatch, tmp_path):
    (tmp_path / "bin").mkdir()
    monkeypatch.delenv("GI_TYPELIB_PATH", raising=False)
    rl.setup_runtime_env(str(tmp_path / "bin" / "python"))
    assert "GI_TYPELIB_PATH" not in rl.os.environ
