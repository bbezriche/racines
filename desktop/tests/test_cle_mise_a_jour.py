"""Assistant de création de la clé de mise à jour (Brice, une seule fois)."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

import racines_launcher as rl

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "windows"))
import creer_cle_mise_a_jour as assistant  # noqa: E402
import signer_mise_a_jour as signer  # noqa: E402

PHRASE = "une phrase de passe assez longue"


def test_la_cle_creee_signe_des_mises_a_jour_que_le_lanceur_accepte(tmp_path):
    secret_file, public_file = assistant.create(tmp_path / "cle", PHRASE.encode())
    keys = [rl.parse_public_key(public_file.read_text(encoding="ascii"))]
    key_id, private = signer.load_secret(
        json.loads(secret_file.read_text(encoding="ascii")), PHRASE.encode()
    )
    data = b"abc  Racines-Setup-0.2.1.exe\n"
    sig = signer.sign(data, key_id, private, "timestamp:1 file:SHA256SUMS version:0.2.1")
    assert "version:0.2.1" in rl.verify_minisign(data, sig, keys)


def test_la_cle_secrete_est_chiffree(tmp_path):
    secret_file, _ = assistant.create(tmp_path, PHRASE.encode())
    secret = json.loads(secret_file.read_text(encoding="ascii"))
    assert "ENCRYPTED PRIVATE KEY" in secret["pem"]
    with pytest.raises(ValueError):
        signer.load_secret(secret, b"mauvaise phrase de passe")


def test_jamais_de_remplacement_d_une_cle(tmp_path):
    _, public_file = assistant.create(tmp_path, PHRASE.encode())
    before = public_file.read_text(encoding="ascii")
    with pytest.raises(FileExistsError):
        assistant.create(tmp_path, b"autre phrase de passe")
    assert public_file.read_text(encoding="ascii") == before


def test_lisez_moi_donne_la_suite(tmp_path):
    assistant.create(tmp_path, PHRASE.encode(), repo="exemple/racines")
    text = (tmp_path / "LISEZ-MOI.txt").read_text(encoding="utf-8-sig")
    assert "https://github.com/exemple/racines/upload/main/desktop" in text
    assert "RACINES_SIGNING_KEY" in text and "RACINES_SIGNING_PASSWORD" in text
    assert "cle-mise-a-jour.pub" in text


def test_phrase_trop_courte_ou_differente_redemandee():
    answers = iter(["court", "assez longue phrase", "autre chose", PHRASE, PHRASE])
    said = []
    got = assistant.ask_password(ask=lambda _: next(answers), say=said.append)
    assert got == PHRASE.encode()
    assert len(said) == 2 and "Trop courte" in said[0] and "différentes" in said[1]


def test_le_cmd_appelle_le_python_de_racines():
    cmd = (HERE.parent / "windows" / "Créer la clé de mise à jour.cmd").read_bytes()
    assert b"\r\n" in cmd  # fins de ligne Windows
    text = cmd.decode("utf-8")
    assert r'"%~dp0..\runtime\bin\python.exe" "%~dp0creer_cle_mise_a_jour.py"' in text
    assert "pause" in text


def test_build_livre_les_outils():
    build = (HERE.parent / "windows" / "build.sh").read_text(encoding="utf-8")
    for name in ("signer_mise_a_jour.py", "creer_cle_mise_a_jour.py", "Créer la clé de mise à jour.cmd"):
        assert name in build


def test_assistant_de_bout_en_bout(tmp_path):
    """Le script lancé comme par le .cmd (phrase tapée, navigateur remplacé)."""
    code = f"""
import getpass, sys, webbrowser, subprocess
answers = iter([{PHRASE!r}, {PHRASE!r}])
getpass.getpass = lambda prompt='': next(answers)
opened = []
webbrowser.open = opened.append
subprocess.run = lambda *a, **k: None
sys.path.insert(0, {str(HERE.parent / 'windows')!r})
import creer_cle_mise_a_jour as a
a.os.startfile = lambda p: None
code = a.main([{str(tmp_path / 'cle')!r}])
print('OUVERT', opened)
sys.exit(code)
"""
    proc = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=60)
    assert proc.returncode == 0, proc.stderr
    assert "C'est fait." in proc.stdout
    assert "upload/main/desktop" in proc.stdout
    assert (tmp_path / "cle" / "cle-mise-a-jour.pub").is_file()
