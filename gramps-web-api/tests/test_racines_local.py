"""Tests du mode local de Racines : local-login et status."""

import os
from unittest.mock import patch

import pytest
from gramps.cli.clidbman import CLIDbManager
from gramps.gen.dbstate import DbState

from gramps_webapi.app import create_app
from gramps_webapi.auth import add_user, user_db
from gramps_webapi.auth.const import ROLE_EDITOR, ROLE_OWNER
from gramps_webapi.const import ENV_CONFIG_FILE
from gramps_webapi.racines import local as racines_local
from gramps_webapi.racines.version import __version__

TREE_NAME = "Arbre Racines local"
SECRET = "s3cr3t-de-test-tres-long-0123456789"
URL_LOGIN = "/api/racines/local-login"
URL_STATUS = "/api/racines/status"


@pytest.fixture(autouse=True)
def keep_gramps_date_format():
    """Le mode local règle le format de date de Gramps (global au processus) :
    on le remet comme avant pour ne pas changer les autres tests."""
    from gramps.gen.config import config

    previous = config.get("preferences.date-format")
    yield
    config.set("preferences.date-format", previous)


@pytest.fixture(scope="module")
def tree():
    dbman = CLIDbManager(DbState())
    dbman.create_new_db_cli(TREE_NAME, dbid="sqlite")
    yield TREE_NAME
    dbman.remove_database(TREE_NAME)


def make_app(tree_name, **overrides):
    config = {
        "TESTING": True,
        "RATELIMIT_ENABLED": False,
        "TREE": tree_name,
        "SECRET_KEY": "cle-de-test-pour-les-jetons-jwt-0123456789",
        "USER_DB_URI": "sqlite://",
        "RACINES_LOCAL_MODE": True,
        "RACINES_LOCAL_SECRET": SECRET,
    }
    config.update(overrides)
    env = {k: v for k, v in os.environ.items() if k != ENV_CONFIG_FILE}
    with patch.dict("os.environ", env, clear=True):
        app = create_app(config=config, config_from_env=False)
    with app.app_context():
        user_db.create_all()
    return app


@pytest.fixture
def app(tree):
    app = make_app(tree)
    with app.app_context():
        add_user(name="racines", password="inutilise", role=ROLE_OWNER)
    return app


@pytest.fixture
def client(app):
    return app.test_client()


def login(client, secret=SECRET, **kwargs):
    return client.post(URL_LOGIN, json={"secret": secret}, **kwargs)


def test_login_ok_returns_tokens(client):
    resp = login(client)
    assert resp.status_code == 200
    assert set(resp.json) == {"access_token", "refresh_token"}


def test_login_token_gives_full_owner_access(client):
    token = login(client).json["access_token"]
    resp = client.get("/api/metadata/", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    resp = client.get("/api/people/", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200


def test_login_ipv6_loopback_ok(client):
    resp = login(
        client, environ_base={"REMOTE_ADDR": "::1"}, headers={"Host": "[::1]:5000"}
    )
    assert resp.status_code == 200


def test_login_wrong_secret(client):
    resp = login(client, secret="faux")
    assert resp.status_code == 403
    assert resp.json["error"]["type"] == "bad_secret"
    assert "access_token" not in resp.json


@pytest.mark.parametrize("body", [None, {}, {"secret": ""}, {"secret": 123}, []])
def test_login_missing_or_invalid_secret(client, body):
    resp = client.post(URL_LOGIN, json=body)
    assert resp.status_code == 403


def test_login_from_lan_refused(client):
    resp = login(client, environ_base={"REMOTE_ADDR": "192.168.1.20"})
    assert resp.status_code == 403
    assert resp.json["error"]["type"] == "not_local"


def test_login_dns_rebinding_host_refused(client):
    resp = login(client, headers={"Host": "attaquant.example:5000"})
    assert resp.status_code == 403
    assert resp.json["error"]["type"] == "not_local"


def test_login_foreign_origin_refused(client):
    resp = login(client, headers={"Origin": "https://attaquant.example"})
    assert resp.status_code == 403


def test_login_null_origin_refused(client):
    # revue v0.1, M5 : iframe isolée ou page file://
    resp = login(client, headers={"Origin": "null"})
    assert resp.status_code == 403
    assert resp.json["error"]["type"] == "not_local"


def test_login_loopback_origin_ok(client):
    resp = login(client, headers={"Origin": "http://127.0.0.1:47321"})
    assert resp.status_code == 200


def test_login_mode_off_refused(tree):
    app = make_app(tree, RACINES_LOCAL_MODE=False)
    with app.app_context():
        add_user(name="racines", password="x", role=ROLE_OWNER)
    resp = login(app.test_client())
    assert resp.status_code == 403
    assert resp.json["error"]["type"] == "local_mode_off"


def test_login_no_secret_configured_refused(tree):
    app = make_app(tree, RACINES_LOCAL_SECRET="")
    with app.app_context():
        add_user(name="racines", password="x", role=ROLE_OWNER)
    resp = app.test_client().post(URL_LOGIN, json={"secret": ""})
    assert resp.status_code == 403


def test_login_behind_proxyfix_uses_original_address(tree):
    """Avec ProxyFix, un X-Forwarded-For forgé ne suffit pas."""
    app = make_app(tree, PROXY_FIX_X_FOR=1)
    with app.app_context():
        add_user(name="racines", password="x", role=ROLE_OWNER)
    resp = login(
        app.test_client(),
        environ_base={"REMOTE_ADDR": "10.0.0.8"},
        headers={"X-Forwarded-For": "127.0.0.1"},
    )
    assert resp.status_code == 403


def test_login_falls_back_to_single_owner(tree):
    app = make_app(tree, RACINES_LOCAL_USER="absente")
    with app.app_context():
        add_user(name="marie", password="x", role=ROLE_OWNER)
        add_user(name="brice", password="x", role=ROLE_EDITOR)
    assert login(app.test_client()).status_code == 200


def test_login_no_owner(tree):
    app = make_app(tree)
    with app.app_context():
        add_user(name="brice", password="x", role=ROLE_EDITOR)
    resp = login(app.test_client())
    assert resp.status_code == 403
    assert resp.json["error"]["type"] == "no_owner"


def test_login_two_owners_without_named_user(tree):
    app = make_app(tree, RACINES_LOCAL_USER="")
    with app.app_context():
        add_user(name="a", password="x", role=ROLE_OWNER)
        add_user(name="b", password="x", role=ROLE_OWNER)
    assert login(app.test_client()).status_code == 403


def test_secret_compared_in_constant_time():
    with patch.object(
        racines_local.hmac, "compare_digest", wraps=racines_local.hmac.compare_digest
    ) as compare:
        assert racines_local.secret_matches("abc", "abc")
        assert not racines_local.secret_matches("abd", "abc")
    assert compare.call_count == 2


def test_telemetry_disabled_in_local_mode(tree):
    assert make_app(tree).config["DISABLE_TELEMETRY"] is True
    assert make_app(tree, RACINES_LOCAL_MODE=False).config["DISABLE_TELEMETRY"] is False


def test_status_requires_token(client):
    assert client.get(URL_STATUS).status_code == 401


def test_status_content(app, client):
    app.config["RACINES_UPDATE_AVAILABLE"] = "0.2.0"
    app.config["RACINES_LAST_BACKUP"] = "2026-12-20T08:00:00+00:00"
    token = login(client).json["access_token"]
    resp = client.get(URL_STATUS, headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    assert resp.json == {
        "version": __version__,
        "local_mode": True,
        "tree_id": resp.json["tree_id"],
        "tree_name": TREE_NAME,
        "people_count": 0,
        "last_backup": "2026-12-20T08:00:00+00:00",
        "update_available": "0.2.0",
        "busy": False,
        "operations": [],
    }


def test_status_defaults(client):
    token = login(client).json["access_token"]
    resp = client.get(URL_STATUS, headers={"Authorization": f"Bearer {token}"})
    assert resp.json["last_backup"] is None
    assert resp.json["update_available"] is None


def test_status_prefers_backup_module(app, client):
    class FakeBackup:
        @staticmethod
        def last_backup(tree):
            assert tree
            return "2026-12-19T10:00:00"

    token = login(client).json["access_token"]
    with patch.object(
        racines_local.importlib, "import_module", return_value=FakeBackup
    ):
        resp = client.get(URL_STATUS, headers={"Authorization": f"Bearer {token}"})
    assert resp.json["last_backup"] == "2026-12-19T10:00:00"


def test_status_survives_broken_backup_module(app, client):
    class BrokenBackup:
        @staticmethod
        def last_backup(tree):
            raise OSError("disque absent")

    app.config["RACINES_LAST_BACKUP"] = "2026-12-18T10:00:00"
    token = login(client).json["access_token"]
    with patch.object(
        racines_local.importlib, "import_module", return_value=BrokenBackup
    ):
        resp = client.get(URL_STATUS, headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    assert resp.json["last_backup"] == "2026-12-18T10:00:00"


def test_status_reads_real_backup_service(tmp_path, tree):
    """Régression : /status lisait une fonction absente du module de
    sauvegarde et renvoyait toujours la valeur figée du lanceur."""
    app = make_app(tree, RACINES_DATA_DIR=str(tmp_path))
    with app.app_context():
        add_user(name="racines", password="inutilise", role=ROLE_OWNER)
    client = app.test_client()
    token = login(client).json["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    assert client.get(URL_STATUS, headers=headers).json["last_backup"] is None
    resp = client.post("/api/racines/backup/run", json={}, headers=headers)
    assert resp.status_code == 201
    status = client.get(URL_STATUS, headers=headers).json
    assert status["last_backup"] == resp.json["created_at"]


@pytest.mark.parametrize(
    "addr,expected",
    [
        ("127.0.0.1", True),
        ("127.5.0.1", True),
        ("::1", True),
        ("::ffff:127.0.0.1", True),
        ("192.168.0.1", False),
        ("::ffff:10.0.0.1", False),
        ("", False),
        (None, False),
        ("pas-une-ip", False),
    ],
)
def test_is_loopback_address(addr, expected):
    assert racines_local.is_loopback_address(addr) is expected


@pytest.mark.parametrize(
    "host,expected",
    [
        ("localhost", True),
        ("localhost:8000", True),
        ("127.0.0.1:47321", True),
        ("[::1]:47321", True),
        ("127.0.0.1.evil.example", False),
        ("evil.example", False),
        ("", False),
        (None, False),
    ],
)
def test_is_loopback_hostname(host, expected):
    assert racines_local.is_loopback_hostname(host) is expected


def test_local_mode_dates_in_french(tmp_path, tree):
    """En mode local, les dates des fiches sont en français lisible, sans
    réglage (régression : l'API renvoyait « 1987-08-29 »)."""
    app = make_app(tree, RACINES_DATA_DIR=str(tmp_path))
    with app.app_context():
        add_user(name="racines", password="inutilise", role=ROLE_OWNER)
    client = app.test_client()
    token = login(client).json["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    event = {
        "_class": "Event",
        "type": "Birth",
        "date": {"_class": "Date", "dateval": [29, 8, 1987, False]},
    }
    resp = client.post("/api/events/", json=event, headers=headers)
    assert resp.status_code == 201
    handle = resp.json[0]["new"]["handle"]
    resp = client.get(f"/api/events/{handle}?profile=self&locale=fr", headers=headers)
    assert resp.json["profile"]["date"] == "29 août 1987"
    client.delete(f"/api/events/{handle}", headers=headers)


# --------------------------------------------------------------------------
# Opérations en cours (revue v0.1, I7) et import GEDCOM amont (M12)
# --------------------------------------------------------------------------


def test_status_shows_running_operations(client):
    from gramps_webapi.racines import operations

    token = login(client).json["access_token"]
    with operations.track("une sauvegarde"):
        resp = client.get(URL_STATUS, headers={"Authorization": f"Bearer {token}"})
    assert resp.json["busy"] is True
    assert resp.json["operations"] == ["une sauvegarde"]
    resp = client.get(URL_STATUS, headers={"Authorization": f"Bearer {token}"})
    assert resp.json["busy"] is False


def test_write_requests_are_counted_until_they_end(app, client):
    from gramps_webapi.racines import operations

    seen = {}

    @app.route("/api/racines/test-operation", methods=["POST"])
    def _test_operation():
        seen["during"] = operations.active()
        raise RuntimeError("panne au milieu")

    app.config["PROPAGATE_EXCEPTIONS"] = False
    resp = client.post("/api/racines/test-operation")
    assert resp.status_code == 500
    assert seen["during"] == ["un enregistrement"]
    # comptée jusqu'au bout, même quand la requête échoue
    assert operations.active() == []


def test_operation_labels():
    from gramps_webapi.racines import operations

    assert operations.label_for("GET", "/api/racines/status") is None
    assert operations.label_for("POST", "/api/racines/gedcom/import") == "un import"
    assert operations.label_for("POST", "/api/racines/backup/run") == "une sauvegarde"
    assert (
        operations.label_for("post", "/api/racines/backup/restore")
        == "une restauration"
    )
    assert operations.label_for("PUT", "/api/people/abc") == "un enregistrement"


def test_wait_idle(monkeypatch):
    import threading

    from gramps_webapi.racines import operations

    assert operations.wait_idle(timeout=0.1) is True
    calls = []
    op = operations.begin("un import")
    threading.Timer(0.3, operations.end, args=(op,)).start()
    assert operations.wait_idle(timeout=5, poll=0.05, on_wait=calls.append) is True
    assert calls == [["un import"]]
    op = operations.begin("une sauvegarde")
    try:
        assert operations.wait_idle(timeout=0.2, poll=0.05) is False
    finally:
        operations.end(op)


@pytest.mark.parametrize("extension", ["ged", "gramps", "csv", "gw"])
def test_upstream_import_refused_in_local_mode(client, extension):
    token = login(client).json["access_token"]
    resp = client.post(
        f"/api/importers/{extension}/file",
        data=b"0 HEAD\n0 TRLR\n",
        headers={"Authorization": f"Bearer {token}"},
        content_type="application/octet-stream",
    )
    assert resp.status_code == 409
    assert "menu « Fichier »" in resp.json["error"]["message"]


def test_upstream_gedcom_import_untouched_outside_local_mode(tree):
    app = make_app(tree, RACINES_LOCAL_MODE=False)
    resp = app.test_client().post("/api/importers/ged/file", data=b"x")
    # refusé par l'authentification amont, pas par Racines
    assert resp.status_code == 401
