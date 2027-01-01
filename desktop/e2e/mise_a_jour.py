"""Mise à jour proposée au démarrage : épreuve de bout en bout.

Le vrai lanceur démarre (serveur, connexion locale), interroge un faux GitHub
local qui publie une version 9.9.9 signée par une clé d'essai, pose la
question, télécharge, vérifie la signature et l'empreinte, sauvegarde l'arbre,
puis lance l'installateur. Seuls trois gestes sont remplacés :

- la boîte de dialogue Oui/Non (on note la question et on répond) ;
- le lancement de l'installateur (on note la commande, sans l'exécuter) ;
- l'ouverture de la fenêtre (on la note).

Tout le reste est le code livré : requêtes HTTP, minisign, SHA-256, sauvegarde
« avant mise à jour » par l'API, revérification juste avant le lancement.

    python desktop/e2e/mise_a_jour.py
    python desktop/e2e/mise_a_jour.py --lanceur build/Racines/app   # Windows (CI)

Scénarios : dépôt public, dépôt privé (jeton), signature d'une autre clé,
installateur modifié après signature, réponse « Non », version déjà à jour,
version plus ancienne, pas de clé publique, pas d'Internet.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import types
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
DESKTOP = HERE.parent
SIGNER = DESKTOP / "windows" / "signer_mise_a_jour.py"
REPO = "bbezriche/racines"
TOKEN = "jeton-d-essai-lecture-seule"
PASSWORD = b"phrase de passe d'essai"


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


# --------------------------------------------------------------------------
# Faux GitHub
# --------------------------------------------------------------------------


class FakeGitHub:
    """Sert ``/repos/<dépôt>/releases/latest`` et les fichiers de la release.

    ``private`` : les URL d'API exigent le jeton, les liens directs sont
    refusés (comme GitHub pour un dépôt privé).
    """

    def __init__(self, release_dir: Path, version: str, private: bool, offline: bool = False):
        self.release_dir = release_dir
        self.version = version
        self.private = private
        self.offline = offline
        self.requests: list[tuple[str, str | None]] = []
        handler = self._handler()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.base = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def close(self) -> None:
        self.httpd.shutdown()

    def _release(self) -> dict:
        assets = []
        for i, path in enumerate(sorted(self.release_dir.iterdir())):
            assets.append(
                {
                    "id": i,
                    "name": path.name,
                    "size": path.stat().st_size,
                    "url": f"{self.base}/api/assets/{path.name}",
                    "browser_download_url": f"{self.base}/telecharger/{path.name}",
                }
            )
        return {"tag_name": f"v{self.version}", "draft": False, "prerelease": False, "assets": assets}

    def _handler(self):
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):  # silence
                pass

            def _send(self, code: int, body: bytes, kind: str = "application/json"):
                self.send_response(code)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                auth = self.headers.get("Authorization")
                fake.requests.append((self.path, auth))
                if fake.offline:
                    self.close_connection = True
                    return self._send(503, b"{}")
                authorised = auth == f"Bearer {TOKEN}"
                if self.path == f"/repos/{REPO}/releases/latest":
                    if fake.private and not authorised:
                        return self._send(404, b'{"message": "Not Found"}')
                    return self._send(200, json.dumps(fake._release()).encode())
                for prefix, needs_token in (("/api/assets/", True), ("/telecharger/", False)):
                    if self.path.startswith(prefix):
                        if fake.private and (not needs_token or not authorised):
                            return self._send(404, b"Not Found", "text/plain")
                        if needs_token and self.headers.get("Accept") != "application/octet-stream":
                            return self._send(415, b"Accept", "text/plain")
                        path = fake.release_dir / self.path[len(prefix):]
                        if not path.is_file():
                            return self._send(404, b"Not Found", "text/plain")
                        return self._send(200, path.read_bytes(), "application/octet-stream")
                return self._send(404, b"Not Found", "text/plain")

        return Handler


# --------------------------------------------------------------------------
# Release signée
# --------------------------------------------------------------------------


def make_keys(folder: Path, signer) -> tuple[Path, dict]:
    secret, public = signer.generate(PASSWORD)
    pub = folder / "cle-mise-a-jour.pub"
    pub.write_text(public, encoding="ascii")
    return pub, secret


def make_release(folder: Path, version: str, secret: dict, signer, installer: Path | None) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    exe = folder / f"Racines-Setup-{version}.exe"
    if installer:
        exe.write_bytes(installer.read_bytes())
    else:
        exe.write_bytes(b"MZ installateur d'essai " + os.urandom(4096))
    sums = folder / "SHA256SUMS"
    sums.write_text(signer.sums_text([exe]), encoding="ascii")
    key_id, private = signer.load_secret(secret, PASSWORD)
    comment = f"timestamp:{int(time.time())} file:SHA256SUMS version:{version}"
    (folder / "SHA256SUMS.minisig").write_text(
        signer.sign(sums.read_bytes(), key_id, private, comment), encoding="utf-8"
    )
    return exe


# --------------------------------------------------------------------------
# Un démarrage du lanceur (processus à part, pour repartir de zéro)
# --------------------------------------------------------------------------


def run_child(args: argparse.Namespace) -> int:
    """Démarre le vrai lanceur avec les trois gestes remplacés ; écrit le bilan."""
    import faulthandler  # noqa: PLC0415

    # en cas de blocage, l'état de chaque fil est écrit avant le délai du parent
    faulthandler.dump_traceback_later(float(os.environ.get("RACINES_E2E_BLOCAGE", "240")), exit=True)
    rl = _load("racines_launcher", Path(args.lanceur) / "racines_launcher.py")
    rl.GITHUB_API = args.api
    rl.PUBLIC_KEY_FILE = Path(args.cle) if args.cle else Path(args.data) / "pas-de-cle.pub"
    report: dict = {"questions": [], "erreurs": [], "installateur": None, "fenetre": False}

    def ask_yes_no(title, message):
        report["questions"].append(message)
        return args.reponse == "oui"

    def show_error(message):
        report["erreurs"].append(message)
        rl.LOG.error(message)

    class Popen:
        def __init__(self, cmd, **kwargs):
            exe = Path(cmd[0])
            report["installateur"] = {
                "commande": [str(c) for c in cmd],
                "sha256": hashlib.sha256(exe.read_bytes()).hexdigest(),
            }

    class AppWindow:
        """Fenêtre jouée : reste ouverte jusqu'à la réponse de « GitHub »."""

        def __init__(self, url, paths):
            pass

        def open(self):
            report["fenetre"] = True

        def close(self):
            report["fenetre"] = False

        def closed(self):
            return False

        def wait(self, tick):
            report["fenetre_avant_question"] = report["fenetre"] and not report["questions"]
            while True:
                searching = any(t.name == "recherche-maj" for t in threading.enumerate())
                if tick() or not searching:
                    report["fenetre_a_la_fin"] = report["fenetre"]
                    return
                time.sleep(0.05)

    real_make_view = rl.make_progress_view
    report["etapes"] = []

    def make_progress_view(version):
        # la vraie vue (fenêtre GTK sous Windows), dont on note les étapes
        view = real_make_view(version)
        real_set_step = view.set_step

        def set_step(index, state):
            report["etapes"].append([index, state])
            real_set_step(index, state)

        view.set_step = set_step
        report["fenetre_progression"] = type(view).__name__
        return view

    rl.make_progress_view = make_progress_view
    rl.ask_yes_no = ask_yes_no
    rl.show_error = show_error
    rl.AppWindow = AppWindow
    fake_subprocess = types.SimpleNamespace(**vars(subprocess))
    fake_subprocess.Popen = Popen
    rl.subprocess = fake_subprocess
    if args.alterer:
        # l'installateur est modifié entre sa vérification et son lancement
        real_start = rl.start_installer

        def start_installer(update, paths):
            with open(update.installer, "ab") as handle:
                handle.write(b"code ajoute")
            return real_start(update, paths)

        rl.start_installer = start_installer
    code = rl.main(["--data-dir", args.data, "--port", "0", "--no-backup"])
    report["code"] = code
    sauvegardes = sorted(p.name for p in (Path(args.data) / "sauvegardes").rglob("*.zip"))
    report["sauvegardes"] = sauvegardes
    Path(args.bilan).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return 0


# --------------------------------------------------------------------------
# Scénarios
# --------------------------------------------------------------------------


class Epreuve:
    def __init__(self, lanceur: Path, work: Path, installer: Path | None):
        self.lanceur = lanceur
        self.work = work
        self.installer = installer
        self.signer = _load("signer_mise_a_jour", SIGNER)
        self.cle, self.secret = make_keys(work, self.signer)
        autre = work / "autre"
        autre.mkdir()
        _, self.autre_secret = make_keys(autre, self.signer)
        self.failures: list[str] = []
        self.n = 0

    def check(self, ok: bool, label: str) -> None:
        print(f"  {'OK' if ok else 'ÉCHEC'}  {label}")
        if not ok:
            self.failures.append(label)

    def start(self, *, version="9.9.9", private=False, token=None, reponse="oui",
              cle=True, signer_secret=None, offline=False, alterer=False) -> tuple[dict, FakeGitHub, Path]:
        self.n += 1
        case = self.work / f"cas-{self.n}"
        release = case / "release"
        exe = make_release(release, version, signer_secret or self.secret, self.signer, self.installer)
        data = case / "donnees"
        (data / "config").mkdir(parents=True)
        if token:
            (data / "config" / "racines.json").write_text(
                json.dumps({"update_token": token}), encoding="utf-8"
            )
        fake = FakeGitHub(release, version, private, offline)
        bilan = case / "bilan.json"
        cmd = [
            sys.executable, str(Path(__file__).resolve()), "--enfant",
            "--lanceur", str(self.lanceur), "--api", fake.base, "--data", str(data),
            "--bilan", str(bilan), "--reponse", reponse,
        ]
        if cle:
            cmd += ["--cle", str(self.cle)]
        if alterer:
            cmd.append("--alterer")
        env = dict(os.environ, RACINES_UPDATE_TOKEN="")
        proc = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=300)
        fake.close()
        if proc.returncode != 0 or not bilan.is_file():
            print(proc.stdout[-3000:], proc.stderr[-3000:])
            raise SystemExit(f"Le lanceur n'a pas démarré (cas {self.n})")
        report = json.loads(bilan.read_text(encoding="utf-8"))
        report["_sha256"] = hashlib.sha256(exe.read_bytes()).hexdigest()
        return report, fake, data

    def run(self) -> int:
        print("1. Dépôt public : la version 9.9.9 est proposée au démarrage, puis installée")
        r, fake, data = self.start()
        q = r["questions"]
        self.check(len(q) == 1 and "version 9.9.9" in q[0], f"question posée : {q[:1]}")
        inst = r["installateur"]
        self.check(inst is not None, "installateur lancé après « Oui »")
        if inst:
            self.check(inst["sha256"] == r["_sha256"], "c'est bien l'installateur signé (même empreinte)")
            self.check("/SILENT" in inst["commande"], "installation sans question, avec sa barre")
        en_cours = [i for i, state in r["etapes"] if state == "en-cours"]
        self.check(en_cours == [0, 1, 2, 3, 4],
                   f"les 5 étapes s'affichent dans l'ordre ({r.get('fenetre_progression')})")
        self.check(any("avant-mise-a-jour" in s for s in r["sauvegardes"]),
                   f"arbre sauvegardé avant : {r['sauvegardes']}")
        self.check(r["fenetre_avant_question"], "la fenêtre de Racines s'ouvre sans attendre la question")
        self.check(not r["fenetre_a_la_fin"] and r["code"] == 0, "Racines se ferme pour laisser l'installateur travailler")
        self.check(not r["erreurs"], f"aucun message d'erreur {r['erreurs']}")
        self.check(all(a is None for _, a in fake.requests), "aucun jeton envoyé (dépôt public)")

        print("2. Dépôt privé avec jeton en lecture seule")
        r, fake, _ = self.start(private=True, token=TOKEN)
        self.check(len(r["questions"]) == 1, "question posée")
        self.check(r["installateur"] is not None and r["installateur"]["sha256"] == r["_sha256"],
                   "installateur téléchargé par l'API avec le jeton et lancé")
        self.check(all(a == f"Bearer {TOKEN}" for _, a in fake.requests), "jeton envoyé à chaque requête")

        print("3. Dépôt privé sans jeton : rien n'est proposé, Racines s'ouvre")
        r, _, _ = self.start(private=True)
        self.check(not r["questions"] and r["fenetre_a_la_fin"] and not r["erreurs"],
                   "pas de question, pas d'erreur, fenêtre ouverte")

        print("4. Signature faite avec une autre clé : refusée")
        r, _, _ = self.start(signer_secret=self.autre_secret)
        self.check(r["installateur"] is None, "rien n'est installé")
        self.check(any("pas pu être vérifiée" in e for e in r["erreurs"]), "message clair à l'utilisatrice")
        self.check([2, "echec"] in r["etapes"] or [1, "echec"] in r["etapes"],
                   "l'étape en cours passe en échec dans la fenêtre")
        self.check(r["fenetre_a_la_fin"], "Racines s'ouvre normalement")

        print("5. Installateur modifié après sa vérification : refusé")
        r, _, _ = self.start(alterer=True)
        self.check(r["installateur"] is None, "rien n'est lancé")
        self.check(any("pas pu être lancée" in e for e in r["erreurs"]) and r["fenetre_a_la_fin"],
                   "message clair, Racines s'ouvre")

        print("6. Réponse « Non »")
        r, fake, _ = self.start(reponse="non")
        self.check(len(r["questions"]) == 1 and r["installateur"] is None and r["fenetre_a_la_fin"],
                   "rien n'est téléchargé, Racines s'ouvre")
        self.check(not any("Racines-Setup" in p for p, _ in fake.requests), "installateur pas téléchargé")

        current = _load("version_racines", self.version_file()).__version__
        print(f"7. Même version que celle installée ({current})")
        r, _, _ = self.start(version=current)
        self.check(not r["questions"] and r["fenetre_a_la_fin"], "pas de question")

        print("8. Version plus ancienne (0.0.1) : jamais de retour en arrière")
        r, _, _ = self.start(version="0.0.1")
        self.check(not r["questions"] and r["fenetre_a_la_fin"], "pas de question")

        print("9. Pas de clé publique dans l'installation : rien n'est proposé")
        r, fake, _ = self.start(cle=False)
        self.check(not r["questions"] and r["fenetre_a_la_fin"] and not fake.requests,
                   "pas de question, GitHub même pas interrogé")

        print("10. Pas d'Internet (GitHub injoignable)")
        r, _, _ = self.start(offline=True)
        self.check(not r["questions"] and r["fenetre_a_la_fin"] and not r["erreurs"],
                   "pas de question, pas d'erreur, Racines s'ouvre")

        if self.failures:
            print(f"\n{len(self.failures)} échec(s) :")
            for f in self.failures:
                print("  -", f)
            return 1
        print("\nMise à jour au démarrage : tout est bon.")
        return 0

    def version_file(self) -> Path:
        import gramps_webapi.racines.version as v  # noqa: PLC0415

        return Path(v.__file__)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--lanceur", default=str(DESKTOP), help="dossier de racines_launcher.py")
    parser.add_argument("--installateur", help="vrai installateur à publier (facultatif)")
    parser.add_argument("--enfant", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--api", help=argparse.SUPPRESS)
    parser.add_argument("--data", help=argparse.SUPPRESS)
    parser.add_argument("--bilan", help=argparse.SUPPRESS)
    parser.add_argument("--cle", help=argparse.SUPPRESS)
    parser.add_argument("--reponse", default="oui", help=argparse.SUPPRESS)
    parser.add_argument("--alterer", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    if args.enfant:
        return run_child(args)
    with tempfile.TemporaryDirectory(prefix="racines-maj-") as tmp:
        installer = Path(args.installateur) if args.installateur else None
        return Epreuve(Path(args.lanceur).resolve(), Path(tmp), installer).run()


if __name__ == "__main__":
    sys.exit(main())
