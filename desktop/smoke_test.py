"""Test de fumée de bout en bout du lanceur, en mode sans fenêtre.

Démarre le lanceur dans un dossier de données neuf, puis vérifie :
la page d'accueil (secret injecté), local-login (et son refus avec un faux
secret), status, le refus d'un second lanceur sur le même dossier, l'import
Racines du GEDCOM qui imite ELIE (et le refus de l'importer une seconde
fois), la sauvegarde (run + list), la restauration, et l'arrêt propre.
Utilisé sous Linux en développement et sur le runner Windows de
l'intégration continue (avec le Python embarqué) : c'est là que se voient
les défauts propres à Windows (fsync, verrous, chemins).

    python smoke_test.py [--python EXE] [--launcher FICHIER] [--frontend-dir DIR]
                         [--gedcom FICHIER.ged] [--data-dir DOSSIER]
"""

from __future__ import annotations

import argparse
import json
import uuid
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ELIE = HERE.parent / "tools" / "gedcom-bench" / "corpus" / "elie-6.2-ansi-cp1252.ged"
PETIT = HERE / "tests" / "data" / "petit.ged"
if not ELIE.is_file():  # dossier installé : le corpus est livré à côté
    ELIE = HERE / "tests" / "data" / "elie-6.2-ansi-cp1252.ged"


def multipart(fields: dict, file_name: str, content: bytes) -> tuple[bytes, str]:
    """Corps multipart/form-data (champ « file » et champs texte)."""
    boundary = uuid.uuid4().hex
    parts = []
    for key, value in fields.items():
        parts.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n'
            f"{value}\r\n".encode()
        )
    parts.append(
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; '
        f'filename="{file_name}"\r\nContent-Type: application/octet-stream\r\n\r\n'.encode()
        + content
        + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode())
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


def call(method, url, token=None, body=None, data=None, ctype=None, timeout=120):
    """Requête HTTP ; renvoie (code, corps JSON ou texte)."""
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
    parser.add_argument("--gedcom", default=str(ELIE if ELIE.is_file() else PETIT))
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
        status, tokens = call(
            "POST", base + "/api/racines/local-login", body={"secret": info["secret"]}
        )
        check(status == 200 and "access_token" in tokens, "local-login accepte le bon secret")
        token = tokens["access_token"]

        auth = {"token": token}
        status, state = call("GET", base + "/api/racines/status", **auth)
        check(status == 200 and state["local_mode"] is True, f"status : {state}")
        # textes de Gramps en français : sans le catalogue de Gramps, le
        # serveur répond en anglais et toute l'interface bascule en anglais
        status, meta = call("GET", base + "/api/metadata/", **auth)
        print(f"  ..  langue du serveur : {meta.get('locale') if status == 200 else status}")
        wanted = {
            "Relationships": "Relations",
            "Siblings": "Frères et sœurs",
            "Partner": "Conjoint",
            "Birth": "Naissance",
        }
        status, translated = call(
            "POST", base + "/api/translations/fr", body={"strings": list(wanted)}, **auth
        )
        got = {t["original"]: t["translation"] for t in translated} if status == 200 else {}
        check(got == wanted, f"textes de Gramps traduits en français : {got or translated}")
        # la sauvegarde de démarrage tourne en tâche de fond : on attend sa fin
        deadline = time.monotonic() + 300
        while True:
            status, bstate = call("GET", base + "/api/racines/backup/status", **auth)
            if status != 200 or not bstate.get("running") or time.monotonic() > deadline:
                break
            time.sleep(0.5)
        check(
            status == 200 and bstate["running"] is False,
            f"sauvegarde de démarrage finie ({bstate})",
        )
        check(bstate["error"] is None, "sauvegarde de démarrage sans erreur")
        status, state = call("GET", base + "/api/racines/status", **auth)
        check(state["busy"] is False, "status : aucune opération en cours")
        check(
            bool(state["last_backup"]), f"sauvegarde du premier lancement ({state['last_backup']})"
        )

        # un second lanceur sur le même dossier ne démarre pas de serveur
        second = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        check(second.returncode == 3, f"second lanceur refusé (code {second.returncode})")

        ged_path = Path(args.gedcom)
        body, ctype = multipart({}, ged_path.name, ged_path.read_bytes())
        status, result = call(
            "POST", base + "/api/racines/gedcom/import", data=body, ctype=ctype, timeout=600, **auth
        )
        check(status == 201, f"import Racines du GEDCOM {ged_path.name} ({status} {result})")
        check(result["summary"]["lost"] == 0, "aucune ligne perdue à l'import")
        check(result["backup_file"].endswith("-avant-import.zip"), "sauvegarde avant import")
        status, report = call(
            "GET", base + f"/api/racines/gedcom/reports/{result['report_id']}", **auth
        )
        people = report["people_imported"]
        status, state = call("GET", base + "/api/racines/status", **auth)
        check(people > 0 and state["people_count"] == people, f"{people} personnes après import")
        status, again = call(
            "POST", base + "/api/racines/gedcom/import", data=body, ctype=ctype, timeout=600, **auth
        )
        check(
            status == 409 and again["error"]["type"] == "already_imported",
            "second import du même fichier refusé (pas de doublons)",
        )

        status, persons = call("GET", base + "/api/people/?keys=primary_name", **auth)
        surnames = {p["primary_name"]["surname_list"][0]["surname"] for p in persons}
        check(
            any(ch in "".join(surnames) for ch in "éèÈÉ"), f"accents conservés : {sorted(surnames)}"
        )

        # impression d'une branche : la police et fpdf2 sont bien livrés
        status, everyone = call("GET", base + "/api/people/?keys=gramps_id", **auth)
        query = f"person={everyone[0]['gramps_id']}&direction=les-deux"
        status, preview = call("GET", base + f"/api/racines/print/preview?{query}", **auth)
        check(
            status == 200 and preview["summary"]["pages"] >= 2,
            f"aperçu avant impression ({status})",
        )
        status, pdf = call("GET", base + f"/api/racines/print/pdf?{query}", **auth)
        check(status == 200 and pdf.startswith("%PDF-"), f"branche en PDF ({status})")

        status, made = call(
            "POST",
            base + "/api/racines/backup/run",
            body={"reason": "manuelle"},
            timeout=600,
            **auth,
        )
        check(status == 201 and made.get("file"), f"sauvegarde à la demande ({status} {made})")
        status, listed = call("GET", base + "/api/racines/backup/list", **auth)
        names = [b["file"] for b in listed]
        check(status == 200 and made["file"] in names, f"sauvegarde listée ({len(names)} au total)")

        status, _ = call("POST", base + "/api/objects/delete/", timeout=600, **auth)
        status, state = call("GET", base + "/api/racines/status", **auth)
        check(state["people_count"] == 0, "arbre vidé avant la restauration")
        status, restored = call(
            "POST",
            base + "/api/racines/backup/restore",
            body={"file": made["file"]},
            timeout=600,
            **auth,
        )
        check(status == 200, f"restauration ({status} {restored})")
        status, state = call("GET", base + "/api/racines/status", **auth)
        check(state["people_count"] == people, f"{people} personnes après restauration")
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
