"""Test de fumée de bout en bout du lanceur, en mode sans fenêtre.

Démarre le lanceur dans un dossier de données neuf, puis vérifie :
la page d'accueil (secret injecté), local-login (et son refus avec un faux
secret), status, l'import d'un petit GEDCOM par l'endpoint existant, et
l'arrêt propre. Utilisé sous Linux en développement et sur le runner Windows
de l'intégration continue (avec le Python embarqué).

    python smoke_test.py [--python EXE] [--launcher FICHIER] [--frontend-dir DIR]
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent


def call(method, url, token=None, body=None, data=None, ctype=None, timeout=120):
    headers = {"Accept": "application/json"}
    if body is not None:
        data = json.dumps(body).encode()
        ctype = "application/json"
    if ctype:
        headers["Content-Type"] = ctype
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw, status = resp.read(), resp.status
    except urllib.error.HTTPError as err:
        raw, status = err.read(), err.code
    try:
        return status, json.loads(raw)
    except ValueError:
        return status, raw.decode("utf-8", "replace")


def check(condition, message):
    if not condition:
        raise AssertionError(message)
    print(f"  OK  {message}")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--python", default=sys.executable)
    parser.add_argument("--launcher", default=str(HERE / "racines_launcher.py"))
    parser.add_argument("--frontend-dir")
    parser.add_argument("--gedcom", default=str(HERE / "tests" / "data" / "petit.ged"))
    parser.add_argument("--data-dir")
    parser.add_argument("--timeout", type=float, default=180)
    args = parser.parse_args()

    data_dir = Path(args.data_dir or tempfile.mkdtemp(prefix="racines-fumee-"))
    cmd = [
        args.python,
        args.launcher,
        "--headless",
        "--no-update-check",
        "--data-dir",
        str(data_dir),
        "--port",
        "0",
    ]
    if args.frontend_dir:
        cmd += ["--frontend-dir", args.frontend_dir]
    print("Lancement :", " ".join(cmd))
    proc = subprocess.Popen(cmd)
    server_file = data_dir / "cache" / "run" / "serveur.json"
    stop_file = data_dir / "cache" / "run" / "arreter"
    try:
        deadline = time.monotonic() + args.timeout
        while not server_file.exists():
            if proc.poll() is not None:
                raise AssertionError(f"le lanceur s'est arrêté (code {proc.returncode})")
            if time.monotonic() > deadline:
                raise AssertionError("le lanceur n'a pas démarré à temps")
            time.sleep(0.5)
        info = json.loads(server_file.read_text(encoding="utf-8"))
        base = info["url"].rstrip("/")
        print("Serveur :", base)

        status, page = call("GET", base + "/")
        check(status == 200 and "window.__RACINES__" in page, "page d'accueil avec secret injecté")
        check(info["secret"] in page, "secret de la page = secret du lanceur")

        status, _ = call("POST", base + "/api/racines/local-login", body={"secret": "faux"})
        check(status == 403, "local-login refuse un faux secret")
        status, tokens = call("POST", base + "/api/racines/local-login", body={"secret": info["secret"]})
        check(status == 200 and "access_token" in tokens, "local-login accepte le bon secret")
        token = tokens["access_token"]

        status, state = call("GET", base + "/api/racines/status", token=token)
        check(status == 200 and state["local_mode"] is True, f"status : {state}")
        zips = sorted((data_dir / "sauvegardes").glob("racines-*.zip"))
        check(len(zips) == 1, f"sauvegarde du premier lancement dans sauvegardes/ ({zips})")
        check(bool(state["last_backup"]), f"status donne la dernière sauvegarde ({state['last_backup']})")

        ged = Path(args.gedcom).read_bytes()
        status, result = call(
            "POST",
            base + "/api/importers/ged/file",
            token=token,
            data=ged,
            ctype="application/octet-stream",
            timeout=600,
        )
        check(status in (200, 201, 202), f"import GEDCOM ({status})")
        status, state = call("GET", base + "/api/racines/status", token=token)
        check(state["people_count"] == 3, f"3 personnes après import ({state['people_count']})")

        status, people = call("GET", base + "/api/people/?keys=primary_name", token=token)
        surnames = sorted(
            p["primary_name"]["surname_list"][0]["surname"] for p in people
        )
        check(surnames == ["Dupré", "Dupré", "Lefèvre"], f"accents conservés : {surnames}")
    finally:
        stop_file.parent.mkdir(parents=True, exist_ok=True)
        stop_file.write_text("1")
        try:
            proc.wait(timeout=60)
        except subprocess.TimeoutExpired:
            proc.kill()
            raise AssertionError("le lanceur ne s'est pas arrêté proprement")
    check(proc.returncode == 0, "arrêt propre du lanceur")
    check(not server_file.exists(), "fichiers d'exécution nettoyés")
    print("Test de fumée réussi.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
