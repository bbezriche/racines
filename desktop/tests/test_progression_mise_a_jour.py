"""Fenêtre de progression de la mise à jour (demande de Brice, 31/12/2026)."""

from __future__ import annotations

import hashlib
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
import racines_launcher as rl


class RecordingView:
    def __init__(self):
        self.steps = []
        self.progress = []

    def set_step(self, index, state):
        self.steps.append((index, state))

    def set_progress(self, fraction, text):
        self.progress.append((fraction, text))

    def run(self, worker):
        worker()


def test_megaoctets_en_francais():
    assert rl.format_megabytes(400_000) == "0,4 Mo"
    assert rl.format_megabytes(12_300_000) == "12 Mo"
    assert rl.format_megabytes(148_827_917) == "149 Mo"
    assert rl.download_text(74_000_000, 148_000_000) == "74 Mo sur 148 Mo (50 %)"
    assert rl.download_text(5_000_000, 0) == "5,0 Mo téléchargés"


def test_les_etapes_se_cochent_dans_l_ordre():
    view = RecordingView()
    p = rl.UpdateProgress(view, "0.3.2")
    p.start(rl.STEP_CONNECT)
    p.start(rl.STEP_DOWNLOAD)
    p.start(rl.STEP_BACKUP)  # la vérification, sautée, est cochée aussi
    assert p.states == [rl.DONE, rl.DONE, rl.DONE, rl.RUNNING, rl.WAITING]
    assert view.steps[:3] == [(0, rl.RUNNING), (0, rl.DONE), (1, rl.RUNNING)]


def test_la_barre_avance_sans_inonder_la_fenetre():
    view = RecordingView()
    p = rl.UpdateProgress(view, "0.3.2")
    total = 1_000_000
    for done in range(0, total + 1, 1000):  # 1 001 appels
        p.download(done, total)
    fractions = [f for f, _ in view.progress]
    assert len(fractions) == 101  # une mise à jour par pour cent
    assert fractions[-1] == 1.0
    assert view.progress[-1][1] == "1,0 Mo sur 1,0 Mo (100 %)"


def test_un_echec_est_marque_en_rouge():
    view = RecordingView()
    p = rl.UpdateProgress(view, "0.3.2")
    p.start(rl.STEP_DOWNLOAD)
    p.fail("Le téléchargement n'a pas abouti.")
    assert p.states[rl.STEP_DOWNLOAD] == rl.FAILED
    assert view.progress[-1] == (None, "Le téléchargement n'a pas abouti.")


def test_le_telechargement_signale_sa_progression(tmp_path):
    payload = os.urandom(1_000_000)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    calls = []
    dest = tmp_path / "f.exe"
    try:
        rl._download(
            f"http://127.0.0.1:{httpd.server_address[1]}/f",
            None,
            dest,
            on_progress=lambda d, t: calls.append((d, t)),
        )
    finally:
        httpd.shutdown()
    assert dest.read_bytes() == payload
    assert calls[-1] == (len(payload), len(payload))
    assert len(calls) == -(-len(payload) // rl.DOWNLOAD_CHUNK)


def test_installateur_avec_sa_barre_mais_sans_question(monkeypatch, tmp_path):
    exe = tmp_path / "Racines-Setup-0.3.2.exe"
    exe.write_bytes(b"MZ")
    seen = {}
    monkeypatch.setattr(
        rl.subprocess, "Popen", lambda args, **k: seen.setdefault("args", args)
    )
    update = rl.VerifiedUpdate(exe, hashlib.sha256(b"MZ").hexdigest(), "0.3.2")
    rl.start_installer(update, rl.Paths(tmp_path))
    assert "/SILENT" in seen["args"] and "/VERYSILENT" not in seen["args"]
    assert "/SUPPRESSMSGBOXES" in seen["args"]


def _flow(
    monkeypatch, tmp_path, *, download_error=None, backup=(201, {"file": "f.zip"})
):
    paths = rl.Paths(tmp_path)
    paths.ensure()
    view = RecordingView()
    errors, events = [], []
    info = rl.UpdateInfo("0.3.2", "Racines-Setup-0.3.2.exe", "u", "a", 10)
    monkeypatch.setattr(rl, "load_public_keys", lambda: [(b"k" * 8, b"p" * 32)])
    monkeypatch.setattr(rl, "check_for_update", lambda *a, **k: info)
    monkeypatch.setattr(rl, "ask_yes_no", lambda *a: True)
    monkeypatch.setattr(rl, "make_progress_view", lambda version: view)
    monkeypatch.setattr(rl, "INSTALL_NOTICE_SECONDS", 0)
    monkeypatch.setattr(rl, "show_error", errors.append)

    def download_update(info, token, dest, keys, progress):
        if download_error:
            raise download_error
        progress.download(5, 10)
        progress.download(10, 10)
        progress.start(rl.STEP_VERIFY)
        return rl.VerifiedUpdate(tmp_path / "x.exe", "0" * 64, "0.3.2")

    monkeypatch.setattr(rl, "download_update", download_update)
    monkeypatch.setattr(rl, "start_installer", lambda *a: events.append("installateur"))

    class Client:
        def request(self, *a, **k):
            return backup

    result = rl.handle_update(
        Client(), rl.Settings(), paths, type("A", (), {"config": {}})(), "0.3.1"
    )
    return result, view, errors, events


def test_toutes_les_etapes_jusqu_a_l_installation(monkeypatch, tmp_path):
    result, view, errors, events = _flow(monkeypatch, tmp_path)
    assert result is True and events == ["installateur"] and not errors
    running = [i for i, state in view.steps if state == rl.RUNNING]
    assert running == [0, 1, 2, 3, 4]
    assert (0.5, "0,0 Mo sur 0,0 Mo (50 %)") in view.progress
    assert "Racines se rouvrira" in view.progress[-1][1]


def test_echec_du_telechargement(monkeypatch, tmp_path):
    result, view, errors, events = _flow(
        monkeypatch, tmp_path, download_error=OSError("coupure")
    )
    assert result is False and events == []
    assert (1, rl.FAILED) in view.steps
    assert "n'a pas pu être téléchargée" in errors[0]


def test_signature_refusee(monkeypatch, tmp_path):
    result, view, errors, _ = _flow(
        monkeypatch,
        tmp_path,
        download_error=rl.UpdateRejected("Empreinte SHA-256 incorrecte"),
    )
    assert result is False and "pas pu être vérifiée" in errors[0]


def test_sauvegarde_impossible(monkeypatch, tmp_path):
    result, view, errors, events = _flow(monkeypatch, tmp_path, backup=(507, {}))
    assert result is False and events == []
    assert (3, rl.FAILED) in view.steps
    assert errors == [rl.MSG_DISK_FULL_UPDATE]


def test_erreur_imprevue(monkeypatch, tmp_path):
    result, _, errors, _ = _flow(
        monkeypatch, tmp_path, download_error=ValueError("bug")
    )
    assert result is False and "interrompue" in errors[0]


def _gtk_display():
    try:
        import gi

        gi.require_version("Gtk", "3.0")
        from gi.repository import Gtk

        return Gtk.init_check(None)[0]
    except Exception:
        return False


@pytest.mark.skipif(not _gtk_display(), reason="pas d'écran pour GTK")
def test_vraie_fenetre_gtk(tmp_path):
    view = rl.make_progress_view("0.3.2")
    assert isinstance(view, rl.GtkProgressView)
    p = rl.UpdateProgress(view, "0.3.2")

    def worker():
        p.start(rl.STEP_CONNECT)
        p.start(rl.STEP_DOWNLOAD)
        for done in range(0, 101, 10):
            p.download(done, 100)
        p.start(rl.STEP_VERIFY)
        p.start(rl.STEP_BACKUP)
        p.start(rl.STEP_INSTALL)

    view.run(worker)  # rend la main quand le travail est fini
    assert p.states[:4] == [rl.DONE] * 4
