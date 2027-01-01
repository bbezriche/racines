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


def test_window_page_holds_the_application(frontend):
    """La fenêtre est un cadre dont Racines règle le zoom (ADR 0019)."""
    app = rl.IndexInjector(_inner, frontend, {"secret": "s"})
    status, body = _call(app, "/fenetre")
    assert status == "200 OK"
    assert b"racines-cadre" in body
    # le secret n'est que dans la page de l'application
    assert b"__RACINES__" not in body
    assert _call(app, "/fenetre", method="HEAD") == ("200 OK", b"")
    assert _call(app, "/fenetre", host="evil.example")[0].startswith("403")
    assert rl.window_url("http://127.0.0.1:5000/") == "http://127.0.0.1:5000/fenetre"


@pytest.mark.parametrize("path", ["/", "/fenetre"])
def test_pages_refuse_the_frames_of_other_sites(frontend, path):
    app = rl.IndexInjector(_inner, frontend, {"secret": "s"})
    sent = {}
    environ = {"REQUEST_METHOD": "GET", "PATH_INFO": path, "HTTP_HOST": "127.0.0.1"}
    app(environ, lambda status, headers: sent.update(headers))
    assert sent["X-Frame-Options"] == "SAMEORIGIN"


def _edge_preferences(profile, data):
    path = profile / "Default" / "Preferences"
    path.parent.mkdir(parents=True)
    path.write_text(data if isinstance(data, str) else json.dumps(data), encoding="utf-8")
    return path


@pytest.mark.parametrize(
    ("level", "percent"), [(1.2239, 120), (-1.2239, 80), (0.5227, 110), (9, 200), (-9, 50)]
)
def test_edge_zoom_is_taken_over_once(tmp_path, level, percent):
    zooms = {"127.0.0.1": {"last_modified": "1", "zoom_level": level}, "autre": {"zoom_level": 1}}
    path = _edge_preferences(
        tmp_path, {"garde": "é", "partition": {"per_host_zoom_levels": {"x": zooms}}}
    )
    assert rl.take_edge_zoom(tmp_path) == percent
    left = json.loads(path.read_text(encoding="utf-8"))
    assert left["garde"] == "é"
    assert left["partition"]["per_host_zoom_levels"]["x"] == {"autre": {"zoom_level": 1}}
    assert rl.take_edge_zoom(tmp_path) is None


@pytest.mark.parametrize(
    "data",
    [
        "pas du json",
        "[]",
        {},
        {"partition": {"per_host_zoom_levels": {"x": {"127.0.0.1": {"zoom_level": "?"}}}}},
        {"partition": {"per_host_zoom_levels": {"x": {"autre": {"zoom_level": 1}}}}},
    ],
)
def test_edge_preferences_are_left_alone_in_doubt(tmp_path, data):
    path = _edge_preferences(tmp_path, data)
    before = path.read_bytes()
    assert rl.take_edge_zoom(tmp_path) is None
    assert path.read_bytes() == before


def test_no_edge_profile_yet(tmp_path):
    assert rl.take_edge_zoom(tmp_path) is None


def test_window_opens_with_the_zoom_of_edge(monkeypatch, tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    opened = []
    monkeypatch.setattr(rl, "find_edge", lambda: "edge")
    monkeypatch.setattr(rl, "take_edge_zoom", lambda profile: 130)
    monkeypatch.setattr(
        rl, "edge_app_args", lambda b, url, p: opened.append(url) or [sys.executable, "-c", ""]
    )
    rl.AppWindow("http://127.0.0.1:1/fenetre", paths).open()
    assert opened == ["http://127.0.0.1:1/fenetre?zoom=130"]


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
    assert client.bodies == [{"all_trees": True, "only_if_due": True, "background": True}]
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
    assert client.bodies == [{"all_trees": True, "reason": "avant-mise-a-jour"}]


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
    version = tag.lstrip("v")
    data = {
        "tag_name": tag,
        "draft": False,
        "prerelease": False,
        "assets": [
            {"name": "notes.txt", "url": "api/1", "browser_download_url": "dl/1", "size": 3},
            {
                "name": f"Racines-Setup-{version}.exe",
                "url": "api/2",
                "browser_download_url": "dl/2",
                "size": 10,
            },
            {"name": "SHA256SUMS", "url": "api/3", "browser_download_url": "dl/3", "size": 90},
            {
                "name": "SHA256SUMS.minisig",
                "url": "api/4",
                "browser_download_url": "dl/4",
                "size": 300,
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
    assert (info.sums_download_url, info.sums_api_url) == ("dl/3", "api/3")
    assert (info.signature_download_url, info.signature_api_url) == ("dl/4", "api/4")


def test_select_update_ignores_old_and_prereleases():
    assert rl.select_update(release("v0.1.0"), "0.1.0") is None
    assert rl.select_update(release(prerelease=True), "0.1.0") is None


def test_update_never_goes_back_to_an_older_version():
    # une sauvegarde v0.2 ne se relit pas en v0.1
    assert rl.select_update(release("v0.1.9"), "0.2.0") is None
    assert rl.select_update(release("v0.2.0"), "0.2.0") is None


def test_installer_must_carry_the_release_version():
    data = release("v0.3.0")
    data["assets"][1]["name"] = "Racines-Setup-0.1.0.exe"  # ancien installateur
    assert rl.select_update(data, "0.2.0") is None


# --- signature des mises à jour (revue v0.1, I5) --------------------------------

sys.path.insert(0, str(HERE.parent / "windows"))
import signer_mise_a_jour as signer  # noqa: E402


class Signer:
    """Clé de test au format minisign, comme le script de Brice."""

    def __init__(self):
        secret, public = signer.generate(b"phrase de passe de test")
        self.key_id, self.private = signer.load_secret(secret, b"phrase de passe de test")
        self.public_text = public
        self.keys = [rl.parse_public_key(public)]

    def sign(self, data: bytes, version="0.2.0") -> str:
        return signer.sign(data, self.key_id, self.private, f"timestamp:1 version:{version}")


@pytest.fixture(scope="module")
def key():
    return Signer()


def test_minisign_roundtrip(key):
    data = b"contenu"
    trusted = rl.verify_minisign(data, key.sign(data), key.keys)
    assert trusted == "timestamp:1 version:0.2.0"


def test_minisign_rejects_tampering(key):
    sig = key.sign(b"contenu")
    with pytest.raises(rl.UpdateRejected, match="invalide"):
        rl.verify_minisign(b"contenu modifie", sig, key.keys)
    lines = sig.splitlines()
    lines[2] = "trusted comment: timestamp:1 version:9.9.9"
    with pytest.raises(rl.UpdateRejected, match="invalide"):
        rl.verify_minisign(b"contenu", "\n".join(lines), key.keys)
    with pytest.raises(rl.UpdateRejected, match="illisible"):
        rl.verify_minisign(b"contenu", "n'importe quoi", key.keys)


def test_minisign_rejects_unknown_key(key):
    other = Signer()
    with pytest.raises(rl.UpdateRejected, match="inconnue"):
        rl.verify_minisign(b"x", other.sign(b"x"), key.keys)


def test_minisign_accepts_legacy_ed_signatures(key):
    # minisign -l (signature du fichier lui-même, sans empreinte)
    signature = key.private.sign(b"x")
    comment = "timestamp:1"
    text = (
        "untrusted comment: x\n"
        + rl.base64.b64encode(b"Ed" + key.key_id + signature).decode()
        + f"\ntrusted comment: {comment}\n"
        + rl.base64.b64encode(key.private.sign(signature + comment.encode())).decode()
        + "\n"
    )
    assert rl.verify_minisign(b"x", text, key.keys) == comment


def test_public_key_parsing():
    with pytest.raises(rl.UpdateRejected):
        rl.parse_public_key("untrusted comment: x\n")
    with pytest.raises(rl.UpdateRejected):
        rl.parse_public_key(rl.base64.b64encode(b"RW" + b"0" * 40).decode())


def test_load_public_keys(monkeypatch, tmp_path, key):
    monkeypatch.setattr(rl, "PUBLIC_KEY_FILE", tmp_path / "absente.pub")
    assert rl.load_public_keys() == []
    (tmp_path / "cle.pub").write_text(key.public_text, encoding="ascii")
    monkeypatch.setattr(rl, "PUBLIC_KEY_FILE", tmp_path / "cle.pub")
    assert rl.load_public_keys() == key.keys
    (tmp_path / "cle.pub").write_text("abîmée", encoding="utf-8")
    assert rl.load_public_keys() == []


def test_signer_script_end_to_end(monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("RACINES_SIGNING_PASSWORD", "phrase de passe longue")
    pub = tmp_path / "cle.pub"
    assert signer.main(["generer", "--sortie", str(tmp_path / "cles"), "--publique", str(pub)]) == 0
    with pytest.raises(SystemExit):  # jamais deux fois la même clé
        signer.main(["generer", "--sortie", str(tmp_path / "cles"), "--publique", str(pub)])
    exe = tmp_path / "Racines-Setup-0.2.0.exe"
    exe.write_bytes(b"installateur")
    signer.main(["sommes", str(exe)])
    sums = tmp_path / "SHA256SUMS"
    assert rl.parse_sums(sums.read_text())[exe.name] == hashlib.sha256(b"installateur").hexdigest()
    monkeypatch.setenv(
        "RACINES_SIGNING_KEY", (tmp_path / "cles" / signer.SECRET_NAME).read_text()
    )
    assert signer.main(["signer", str(sums), "--version", "v0.2.0"]) == 0
    assert signer.main(["verifier", str(sums), "--publique", str(pub)]) == 0
    assert "version:0.2.0" in capsys.readouterr().out
    # la clé secrète est chiffrée
    assert "ENCRYPTED" in (tmp_path / "cles" / signer.SECRET_NAME).read_text()


def _fake_download(files):
    def download(url, token, dest, timeout=0, on_progress=None, expected_size=0):
        dest.write_bytes(files[url])
        if on_progress:
            on_progress(len(files[url]), len(files[url]))
        download.calls.append((url, token))

    download.calls = []
    return download


def _signed_files(key, payload=b"0123456789", version="0.2.0", name=None, prefix="dl"):
    name = name or f"Racines-Setup-{version}.exe"
    sums = f"{hashlib.sha256(payload).hexdigest()}  {name}\n".encode()
    return {
        f"{prefix}/2": payload,
        f"{prefix}/3": sums,
        f"{prefix}/4": key.sign(sums, version).encode(),
    }


def test_download_update_public(monkeypatch, tmp_path, key):
    fake = _fake_download(_signed_files(key))
    monkeypatch.setattr(rl, "_download", fake)
    update = rl.download_update(rl.select_update(release(), "0.1.0"), None, tmp_path, key.keys)
    assert update.installer.read_bytes() == b"0123456789"
    assert update.sha256 == hashlib.sha256(b"0123456789").hexdigest()
    # dossier neuf, dans le dossier de l'utilisatrice
    assert update.installer.parent.parent == tmp_path
    assert [c[0] for c in fake.calls] == ["dl/3", "dl/4", "dl/2"]


def test_download_update_private_uses_api_urls(monkeypatch, tmp_path, key):
    fake = _fake_download(_signed_files(key, prefix="api"))
    monkeypatch.setattr(rl, "_download", fake)
    rl.download_update(rl.select_update(release(), "0.1.0"), "jeton", tmp_path, key.keys)
    assert fake.calls == [("api/3", "jeton"), ("api/4", "jeton"), ("api/2", "jeton")]


def test_download_update_requires_a_key_and_a_signature(monkeypatch, tmp_path, key):
    monkeypatch.setattr(rl, "_download", _fake_download(_signed_files(key)))
    info = rl.select_update(release(), "0.1.0")
    with pytest.raises(rl.UpdateRejected, match="Aucune clé"):
        rl.download_update(info, None, tmp_path, [])
    info.signature_download_url = None
    with pytest.raises(rl.UpdateRejected, match="sans empreintes signées"):
        rl.download_update(info, None, tmp_path, key.keys)


def test_download_update_rejects_unsigned_change(monkeypatch, tmp_path, key):
    files = _signed_files(key)
    files["dl/2"] = b"9876543210"  # installateur remplacé, sommes signées intactes
    monkeypatch.setattr(rl, "_download", _fake_download(files))
    with pytest.raises(rl.UpdateRejected, match="SHA-256"):
        rl.download_update(rl.select_update(release(), "0.1.0"), None, tmp_path, key.keys)
    assert not list(tmp_path.rglob("*.exe"))


def test_download_update_rejects_forged_sums(monkeypatch, tmp_path, key):
    files = _signed_files(key)
    files["dl/3"] = f"{hashlib.sha256(b'x').hexdigest()}  Racines-Setup-0.2.0.exe\n".encode()
    monkeypatch.setattr(rl, "_download", _fake_download(files))
    with pytest.raises(rl.UpdateRejected, match="invalide"):
        rl.download_update(rl.select_update(release(), "0.1.0"), None, tmp_path, key.keys)


def test_download_update_rejects_replayed_old_release(monkeypatch, tmp_path, key):
    # sommes et signature authentiques de la 0.1.0, publiées sous le tag v0.2.0
    files = _signed_files(key, version="0.1.0", name="Racines-Setup-0.2.0.exe")
    monkeypatch.setattr(rl, "_download", _fake_download(files))
    with pytest.raises(rl.UpdateRejected, match="autre version"):
        rl.download_update(rl.select_update(release(), "0.1.0"), None, tmp_path, key.keys)
    files = _signed_files(key, name="Racines-Setup-0.1.0.exe")
    monkeypatch.setattr(rl, "_download", _fake_download(files))
    with pytest.raises(rl.UpdateRejected, match="absent des empreintes"):
        rl.download_update(rl.select_update(release(), "0.1.0"), None, tmp_path, key.keys)


def test_download_update_rejects_truncated_file(monkeypatch, tmp_path, key):
    files = _signed_files(key)
    files["dl/2"] = b"court"
    monkeypatch.setattr(rl, "_download", _fake_download(files))
    with pytest.raises(rl.UpdateRejected, match="incomplet"):
        rl.download_update(rl.select_update(release(), "0.1.0"), None, tmp_path, key.keys)


def test_start_installer_rechecks_just_before_running(monkeypatch, tmp_path):
    exe = tmp_path / "Racines-Setup-0.2.0.exe"
    exe.write_bytes(b"bon")
    update = rl.VerifiedUpdate(exe, hashlib.sha256(b"bon").hexdigest(), "0.2.0")
    paths = rl.Paths(tmp_path)
    launched = []
    opened = []
    real_open = rl._open_for_exec

    def spy_open(path):
        handle = real_open(path)
        opened.append(handle)
        return handle

    def fake_popen(args, **kwargs):
        # le fichier vérifié est encore tenu ouvert au moment du lancement
        launched.append((args[0], opened[-1].closed))

    monkeypatch.setattr(rl, "_open_for_exec", spy_open)
    monkeypatch.setattr(rl.subprocess, "Popen", fake_popen)
    rl.start_installer(update, paths)
    assert launched == [(str(exe), False)]
    assert opened[-1].closed
    # remplacé entre le téléchargement et le lancement : refusé
    exe.write_bytes(b"malveillant")
    with pytest.raises(rl.UpdateRejected, match="a changé"):
        rl.start_installer(update, paths)
    assert len(launched) == 1


def test_github_token_not_sent_to_another_host():
    handler = rl._NoAuthOnRedirect()
    req = rl._github_request("https://api.github.com/x", "jeton", "application/octet-stream")
    new = handler.redirect_request(
        req, None, 302, "Found", {}, "https://objects.githubusercontent.com/y"
    )
    assert new.get_header("Authorization") is None
    same = handler.redirect_request(req, None, 302, "Found", {}, "https://api.github.com/z")
    assert same.get_header("Authorization") == "Bearer jeton"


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


def _update_env(monkeypatch, tmp_path, answer, backup=(201, {"file": "f.zip"})):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    info = rl.select_update(release(), "0.1.0")
    events = []
    monkeypatch.setattr(rl, "load_public_keys", lambda: [(b"k" * 8, b"p" * 32)])
    monkeypatch.setattr(rl, "check_for_update", lambda *a, **k: info)
    monkeypatch.setattr(rl, "ask_yes_no", lambda *a: events.append("question") or answer)
    monkeypatch.setattr(
        rl,
        "download_update",
        lambda *a: events.append("telechargement")
        or rl.VerifiedUpdate(tmp_path / "x.exe", "0" * 64, "0.2.0"),
    )
    monkeypatch.setattr(rl, "start_installer", lambda *a: events.append("installation"))
    monkeypatch.setattr(rl, "show_error", lambda m: events.append(("erreur", m)))
    monkeypatch.setattr(rl, "INSTALL_NOTICE_SECONDS", 0)
    monkeypatch.setattr(rl, "make_progress_view", lambda version: rl.LogProgressView())
    client = FakeClient(*backup)
    return paths, events, client


def test_update_refused(monkeypatch, tmp_path):
    paths, events, client = _update_env(monkeypatch, tmp_path, answer=False)
    app = FakeApp()
    assert rl.handle_update(client, rl.Settings(), paths, app, "0.1.0") is False
    assert events == ["question"]
    assert app.config["RACINES_UPDATE_AVAILABLE"] == "0.2.0"


def test_update_accepted_verifies_then_backs_up_then_installs(monkeypatch, tmp_path):
    paths, events, client = _update_env(monkeypatch, tmp_path, answer=True)
    assert rl.handle_update(client, rl.Settings(), paths, FakeApp(), "0.1.0") is True
    assert events == ["question", "telechargement", "installation"]
    # sauvegarde synchrone, avec sa raison
    assert client.calls == [("POST", "/api/racines/backup/run")]
    assert client.bodies == [{"all_trees": True, "reason": "avant-mise-a-jour"}]


def test_update_with_reused_backup_installs(monkeypatch, tmp_path):
    paths, events, client = _update_env(
        monkeypatch, tmp_path, answer=True, backup=(200, {"reused": True, "file": "f.zip"})
    )
    assert rl.handle_update(client, rl.Settings(), paths, FakeApp(), "0.1.0") is True
    assert events[-1] == "installation"


@pytest.mark.parametrize(
    "status,payload,words",
    [
        (507, {"error": {"message": "disque plein"}}, "disque est presque plein"),
        (500, {"error": {"message": "x"}}, "n'a pas pu être sauvegardé"),
        (200, {"skipped": True}, "n'a pas pu être sauvegardé"),
        (202, {"started": True}, "n'a pas pu être sauvegardé"),
    ],
)
def test_update_cancelled_when_backup_fails(monkeypatch, tmp_path, status, payload, words):
    paths, events, client = _update_env(
        monkeypatch, tmp_path, answer=True, backup=(status, payload)
    )
    assert rl.handle_update(client, rl.Settings(), paths, FakeApp(), "0.1.0") is False
    assert "installation" not in events
    assert words in events[-1][1]


def test_update_cancelled_when_backup_unreachable(monkeypatch, tmp_path):
    paths, events, _client = _update_env(monkeypatch, tmp_path, answer=True)

    class Down:
        def request(self, *a, **k):
            raise rl.urllib.error.URLError("serveur arrêté")

    assert rl.handle_update(Down(), rl.Settings(), paths, FakeApp(), "0.1.0") is False
    assert "installation" not in events


def test_update_rejected_signature_is_not_installed(monkeypatch, tmp_path):
    paths, events, client = _update_env(monkeypatch, tmp_path, answer=True)

    def rejected(*a):
        raise rl.UpdateRejected("Signature invalide")

    monkeypatch.setattr(rl, "download_update", rejected)
    assert rl.handle_update(client, rl.Settings(), paths, FakeApp(), "0.1.0") is False
    assert client.calls == []  # pas de sauvegarde inutile
    assert "n'a pas pu être vérifiée" in events[-1][1]


def test_update_not_offered_without_public_key(monkeypatch, tmp_path):
    paths, events, client = _update_env(monkeypatch, tmp_path, answer=True)
    monkeypatch.setattr(rl, "load_public_keys", lambda: [])
    assert rl.handle_update(client, rl.Settings(), paths, FakeApp(), "0.1.0") is False
    assert events == []


def test_update_check_disabled(monkeypatch, tmp_path):
    paths, events, client = _update_env(monkeypatch, tmp_path, answer=True)
    settings = rl.Settings(check_updates=False)
    assert rl.handle_update(client, settings, paths, FakeApp(), "0.1.0") is False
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


# --- instance unique (revue v0.1, I1) ----------------------------------------


def test_instance_lock_is_exclusive(tmp_path):
    first = rl.InstanceLock(tmp_path / "racines.lock")
    second = rl.InstanceLock(tmp_path / "racines.lock")
    assert first.acquire() is True
    assert second.acquire() is False
    assert first.holder()["pid"] == rl.os.getpid()
    first.release()
    assert second.acquire() is True
    second.release()


HOLD_LOCK = """
import sys, time
sys.path.insert(0, sys.argv[1])
import racines_launcher as rl
from pathlib import Path
lock = rl.InstanceLock(Path(sys.argv[2]))
print("pris" if lock.acquire() else "refuse", flush=True)
time.sleep(float(sys.argv[3]))
"""


def test_instance_lock_held_by_another_process_and_freed_at_death(tmp_path):
    lock_path = tmp_path / "racines.lock"
    proc = subprocess.Popen(
        [sys.executable, "-c", HOLD_LOCK, str(HERE.parent), str(lock_path), "30"],
        stdout=subprocess.PIPE,
        text=True,
    )
    try:
        assert proc.stdout.readline().strip() == "pris"
        mine = rl.InstanceLock(lock_path)
        assert mine.acquire() is False
        assert mine.holder()["pid"] == proc.pid
    finally:
        proc.kill()  # comme une coupure : pas de nettoyage
        proc.wait()
    # le système a libéré le verrou : pas de verrou périmé
    assert mine.acquire() is True
    mine.release()


def test_second_headless_launch_refused(tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    lock = rl.InstanceLock(paths.lock_file)
    assert rl.hand_over_to_running_instance(paths, lock, headless=True) == 3


def test_second_launch_brings_first_window_to_front(monkeypatch, tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    monkeypatch.setattr(rl, "running_instance_url", lambda p: "http://127.0.0.1:1/")
    opened = []
    monkeypatch.setattr(rl, "open_window", lambda url, p: opened.append(url))
    shown = []
    stop = rl.threading.Event()
    rl.watch_show_requests(paths, lambda: shown.append(1), stop, poll=0.05)
    try:
        code = rl.hand_over_to_running_instance(
            paths, rl.InstanceLock(paths.lock_file), headless=False, poll=0.05
        )
    finally:
        stop.set()
    assert code == 0
    assert shown == [1]
    # pas de second serveur, pas de seconde fenêtre
    assert opened == []
    assert not paths.show_file.exists()


def test_second_launch_opens_window_if_first_does_not_answer(monkeypatch, tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    monkeypatch.setattr(rl, "running_instance_url", lambda p: "http://127.0.0.1:1/")
    opened = []
    monkeypatch.setattr(rl, "open_window", lambda url, p: opened.append(url))
    code = rl.hand_over_to_running_instance(
        paths, rl.InstanceLock(paths.lock_file), False, ack_timeout=0.2, poll=0.05
    )
    assert code == 0
    assert opened == ["http://127.0.0.1:1/fenetre"]
    assert not paths.show_file.exists()


def test_second_launch_waits_for_a_starting_first(monkeypatch, tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    answers = iter([None, None, "http://127.0.0.1:1/"])
    monkeypatch.setattr(rl, "running_instance_url", lambda p: next(answers))
    monkeypatch.setattr(rl, "open_window", lambda url, p: None)
    code = rl.hand_over_to_running_instance(
        paths, rl.InstanceLock(paths.lock_file), False, ack_timeout=0.1, poll=0.01
    )
    assert code == 0


def test_second_launch_while_first_never_ready(monkeypatch, tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    monkeypatch.setattr(rl, "running_instance_url", lambda p: None)
    told = []
    monkeypatch.setattr(rl, "show_info", told.append)
    code = rl.hand_over_to_running_instance(
        paths, rl.InstanceLock(paths.lock_file), False, wait=0.1, poll=0.02
    )
    assert code == 0
    assert "déjà en train de s'ouvrir" in told[0]


def test_main_with_lock_taken_starts_no_server(monkeypatch, tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    held = rl.InstanceLock(paths.lock_file)
    assert held.acquire()
    monkeypatch.setattr(rl, "run", lambda *a: pytest.fail("second serveur démarré"))
    try:
        assert rl.main(["--headless", "--data-dir", str(tmp_path)]) == 3
    finally:
        held.release()


def test_window_focus_falls_back_to_browser(monkeypatch):
    opened = []
    monkeypatch.setattr(rl.webbrowser, "open", opened.append)
    focus = rl.WindowFocus()
    focus.url = "http://127.0.0.1:1/"
    focus.show()
    assert opened == ["http://127.0.0.1:1/"]
    focus.set("http://x/", lambda: opened.append("devant"))
    focus.show()
    assert opened[-1] == "devant"


def test_instance_file_written_atomically(tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    rl.write_instance(paths, "http://127.0.0.1:2/")
    assert json.loads(paths.instance_file.read_text())["url"] == "http://127.0.0.1:2/"
    assert [p.name for p in paths.run.iterdir()] == ["instance.json"]


# --- fermeture pendant une opération (revue v0.1, I7) -------------------------


def test_close_waits_for_running_operations(monkeypatch):
    from gramps_webapi.racines import operations

    told = []
    monkeypatch.setattr(rl, "show_info", told.append)
    op = operations.begin("une sauvegarde")
    rl.threading.Timer(0.3, operations.end, args=(op,)).start()
    started = rl.time.monotonic()
    assert rl.wait_for_operations(timeout=10, poll=0.05) is True
    assert rl.time.monotonic() - started >= 0.25
    rl.time.sleep(0.05)  # le message part dans un fil
    assert told and "termine une sauvegarde" in told[0]


def test_close_gives_up_after_the_maximum_delay(monkeypatch):
    from gramps_webapi.racines import operations

    monkeypatch.setattr(rl, "show_info", lambda m: None)
    op = operations.begin("un import")
    try:
        assert rl.wait_for_operations(timeout=0.2, poll=0.05) is False
    finally:
        operations.end(op)


# --- réglages perdus ou abîmés (revue v0.1, I8 et M3) --------------------------


def test_settings_save_keeps_a_copy_and_recovers_from_it(tmp_path):
    path = tmp_path / "racines.json"
    settings = rl.Settings.load(path)
    assert settings.status == "absent"
    settings.tree_id = "arbre1"
    settings.save(path)
    settings.save(path)
    assert json.loads((tmp_path / "racines.json.bak").read_text())["tree_id"] == "arbre1"
    # coupure de courant : fichier de 0 octet
    path.write_bytes(b"")
    again = rl.Settings.load(path)
    assert again.status == "copie"
    assert again.tree_id == "arbre1"
    assert again.secret_key == settings.secret_key


def test_settings_with_wrong_types_are_ignored(tmp_path):
    path = tmp_path / "racines.json"
    path.write_text(
        json.dumps({"port": "abc", "check_updates": "oui", "tree_id": 12, "user": "racines"}),
        encoding="utf-8",
    )
    settings = rl.Settings.load(path)
    assert settings.port == rl.DEFAULT_PORT
    assert settings.check_updates is True
    assert settings.tree_id is None
    path.write_text(json.dumps({"port": True}), encoding="utf-8")
    assert rl.Settings.load(path).port == rl.DEFAULT_PORT
    path.write_text(json.dumps({"port": 99999}), encoding="utf-8")
    assert rl.Settings.load(path).port == rl.DEFAULT_PORT
    path.write_text("[1, 2]", encoding="utf-8")
    assert rl.Settings.load(path).status == "illisible"


def _fake_tree(paths, dirname, name, mtime):
    folder = paths.trees / dirname
    folder.mkdir(parents=True)
    (folder / "sqlite.db").write_bytes(b"x")
    (folder / "name.txt").write_text(name, encoding="utf-8")
    rl.os.utime(folder / "sqlite.db", (mtime, mtime))


def test_lost_settings_reuse_the_tree_on_disk(tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    _fake_tree(paths, "ancien", "Essai", 1_000_000)
    _fake_tree(paths, "vrai", "Famille Dupré", 2_000_000)
    settings = rl.Settings.load(paths.settings_file)  # fichier perdu
    rl.resolve_tree(paths, settings)
    assert settings.tree_id == "vrai"
    assert settings.tree_name == "Famille Dupré"
    assert "arbre_retrouve_le" in settings.extra


def test_settings_tree_kept_when_present(tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    _fake_tree(paths, "a", "A", 2_000_000)
    _fake_tree(paths, "b", "B", 1_000_000)
    settings = rl.Settings(tree_id="b")
    rl.resolve_tree(paths, settings)
    assert settings.tree_id == "b"


def test_missing_tree_is_never_replaced_by_an_empty_one(tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    settings = rl.Settings(tree_id="disparu")
    with pytest.raises(rl.TreeMissingError, match="ne crée pas un arbre vide"):
        rl.resolve_tree(paths, settings)


def test_deleted_tree_is_never_reopened(tmp_path):
    """Windows n'a pas pu effacer sqlite.db : l'arbre reste supprimé."""
    paths = rl.Paths(tmp_path)
    paths.ensure()
    _fake_tree(paths, "supprime", "Supprimé", 2_000_000)
    (paths.trees / "supprime" / rl.DELETED_TREE_FILE).write_text("x", encoding="utf-8")
    _fake_tree(paths, "garde", "Gardé", 1_000_000)
    assert [t[0] for t in rl.existing_trees(paths)] == ["garde"]
    settings = rl.Settings(tree_id="supprime")
    rl.resolve_tree(paths, settings)
    assert settings.tree_id == "garde"


OPEN_ANOTHER = """
import json, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import racines_launcher as rl
paths = rl.Paths(Path(sys.argv[2])); paths.ensure()
settings = rl.Settings.load(paths.settings_file)
rl.setup_environment(paths)
app = rl.create_wsgi_app(paths, settings, "s", Path(sys.argv[3]), 0)
settings.save(paths.settings_file)
client = app.test_client()
def call(method, path, body=None):
    token = client.post("/api/racines/local-login", json={"secret": "s"}).json["access_token"]
    rv = client.open("/api/racines" + path, method=method, json=body,
                     headers={"Authorization": "Bearer " + token})
    assert rv.status_code < 300, rv.json
    return rv.json
opened = call("GET", "/status")
if sys.argv[4]:
    call("POST", "/trees", {"name": sys.argv[4]})
print(json.dumps({"opened": opened["tree_name"], "tree_id": settings.tree_id,
                  "tree_name": settings.tree_name}))
"""


def _launch(data, frontend, create=""):
    out = subprocess.run(
        [sys.executable, "-c", OPEN_ANOTHER, str(HERE.parent), str(data), str(frontend), create],
        capture_output=True,
        text=True,
        timeout=300,
    )
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout.strip().splitlines()[-1])


def test_last_opened_tree_comes_back_at_next_launch(tmp_path, frontend):
    data = tmp_path / "donnees"
    first = _launch(data, frontend, "Côté Maman")
    assert first["opened"] == "Mon arbre"
    assert first["tree_name"] == "Côté Maman"  # noté dès l'ouverture
    settings_file = rl.Paths(data).settings_file
    assert json.loads(settings_file.read_text(encoding="utf-8"))["tree_id"] == first["tree_id"]
    # réglages perdus : le compte se souvient de l'arbre ouvert
    settings_file.unlink()
    rl.Settings.backup_path(settings_file).unlink(missing_ok=True)
    again = _launch(data, frontend)
    assert again == {
        "opened": "Côté Maman",
        "tree_id": first["tree_id"],
        "tree_name": "Côté Maman",
    }


def test_first_launch_has_no_tree_to_resolve(tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    settings = rl.Settings.load(paths.settings_file)
    rl.resolve_tree(paths, settings)
    assert settings.tree_id is None


def test_main_shows_unexpected_errors(monkeypatch, tmp_path):
    errors = []
    monkeypatch.setattr(rl, "show_error", errors.append)

    def boom(*a):
        raise ValueError("réglage inattendu")

    monkeypatch.setattr(rl, "run", boom)
    assert rl.main(["--headless", "--data-dir", str(tmp_path)]) == 1
    assert "réglage inattendu" in errors[0]
    # le verrou est rendu
    lock = rl.InstanceLock(rl.Paths(tmp_path).lock_file)
    assert lock.acquire()
    lock.release()


LOST_SETTINGS = FIRST_LAUNCH.replace(
    'settings = rl.Settings.load(paths.settings_file)',
    'paths.settings_file.write_bytes(b""); '
    'rl.Settings.backup_path(paths.settings_file).unlink(missing_ok=True); '
    'settings = rl.Settings.load(paths.settings_file)',
)


def test_lost_settings_file_restart_on_the_same_tree(tmp_path, frontend):
    data = tmp_path / "donnees"
    first = _first_launch(data, frontend)
    out = subprocess.run(
        [sys.executable, "-c", LOST_SETTINGS, str(HERE.parent), str(data), str(frontend)],
        capture_output=True,
        text=True,
        check=True,
        timeout=300,
    )
    again = json.loads(out.stdout.strip().splitlines()[-1])
    assert again["tree_id"] == first["tree_id"]
    assert [p.name for p in (data / "arbre").iterdir()] == [first["tree_id"]]


# --- sauvegarde de démarrage en tâche de fond, après la fenêtre --------------


def test_startup_backup_runs_in_background(tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    client = FakeClient(202, {"started": True, "running": True})
    assert rl.maybe_backup(client, rl.Settings(), paths) is True
    assert client.bodies == [{"all_trees": True, "only_if_due": True, "background": True}]


def test_startup_backup_starts_after_the_window(monkeypatch, tmp_path):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    events = []
    client = FakeClient(202, {"started": True})
    original = client.request
    client.request = lambda *a, **k: events.append("sauvegarde") or original(*a, **k)
    thread = rl.start_backup_after_window(client, rl.Settings(), paths, None, delay=0.2)
    events.append("fenetre")  # open_window est appelé juste après, sans attendre
    thread.join(5)
    assert events == ["fenetre", "sauvegarde"]


def test_run_opens_window_before_the_backup(monkeypatch, tmp_path, frontend):
    """Ordre dans run() (ADR 0014) : serveur et fenêtre, puis l'API, puis la
    sauvegarde en fond (différée), et la mise à jour quand elle est connue."""
    order = []

    class FakeServer:
        url = "http://127.0.0.1:1/"

        def __init__(self, *a):
            pass

        def start(self):
            order.append("serveur")

        def stop(self):
            order.append("arret")

    class Client(FakeClient):
        def local_login(self, secret):
            return True

    class Window:
        def __init__(self, url, paths):
            pass

        def open(self):
            order.append("fenetre")

        def closed(self):
            return False

        def wait(self, tick):
            assert tick() is False

        def close(self):
            order.append("fenetre-fermee")

    class Updates:
        def __init__(self, settings, version):
            order.append("recherche-maj")

        def take(self):
            return "maj"

    monkeypatch.setattr(rl, "create_wsgi_app", lambda *a: order.append("api"))
    monkeypatch.setattr(rl, "setup_environment", lambda paths: None)
    monkeypatch.setattr(rl.demarrage, "load_secondary", lambda *a, **k: order.append("secondaires"))
    monkeypatch.setattr(rl, "Server", FakeServer)
    monkeypatch.setattr(rl, "AppWindow", Window)
    monkeypatch.setattr(rl, "UpdateCheck", Updates)
    monkeypatch.setattr(rl, "ApiClient", lambda url: Client(200, {"running": False}))
    monkeypatch.setattr(rl, "handle_update", lambda *a: order.append("maj") or False)
    monkeypatch.setattr(
        rl, "start_backup_after_window", lambda *a, **k: order.append("sauvegarde-differee")
    )
    monkeypatch.setattr(rl, "maybe_backup", lambda *a: order.append("sauvegarde-immediate"))
    monkeypatch.setattr(rl, "wait_for_operations", lambda c: order.append("attente"))
    args = rl.parse_args(["--data-dir", str(tmp_path), "--frontend-dir", str(frontend)])
    paths = rl.Paths(tmp_path)
    paths.ensure()
    assert rl.run(args, paths) == 0
    assert order == [
        "serveur", "fenetre", "recherche-maj", "api", "secondaires",
        "sauvegarde-differee", "maj", "attente", "fenetre-fermee", "arret",
    ]


def test_close_waits_for_background_backup(monkeypatch):
    statuses = iter([True, True, False])

    class Client:
        def request(self, method, path, **kwargs):
            assert (method, path) == ("GET", "/api/racines/backup/status")
            return 200, {"running": next(statuses)}

    told = []
    monkeypatch.setattr(rl, "show_info", told.append)
    assert rl.wait_for_operations(Client(), timeout=10, poll=0.01) is True
    rl.time.sleep(0.05)
    assert "termine une sauvegarde" in told[0]


def test_backup_status_unreachable_does_not_block():
    class Down:
        def request(self, *a, **k):
            raise rl.urllib.error.URLError("arrêté")

    assert rl.backup_running(Down()) == []
