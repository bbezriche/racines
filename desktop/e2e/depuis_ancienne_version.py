"""L'arbre d'une ancienne version de Racines s'ouvre-t-il intact dans celle-ci ?

L'ancienne version, prise à son étiquette git, démarre sur un dossier de
données neuf : import du GEDCOM qui imite ELIE et d'une photo, ajout d'une
personne, sauvegarde. Elle s'arrête, puis la version actuelle démarre sur le
même dossier, comme après une mise à jour. Tout doit être là, et le rester
quand un deuxième arbre est ouvert, puis supprimé.

    git worktree add /tmp/racines-0.2.0 v0.2.0
    python desktop/e2e/depuis_ancienne_version.py --ancienne /tmp/racines-0.2.0 \\
        --frontend-dir gramps-web/dist
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(HERE.parent))

from smoke_test import ELIE, call, check, multipart  # noqa: E402

PHOTO = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
)


class Racines:
    """Un lanceur, d'une version ou d'une autre, sur un dossier de données."""

    def __init__(self, source: Path, data_dir: Path, frontend: str, python: str):
        env = {**os.environ, "PYTHONPATH": str(source / "gramps-web-api")}
        self.data_dir = data_dir
        self.proc = subprocess.Popen(
            [
                python,
                str(source / "desktop" / "racines_launcher.py"),
                "--headless",
                "--no-update-check",
                "--data-dir",
                str(data_dir),
                "--frontend-dir",
                frontend,
                "--port",
                "0",
            ],
            env=env,
            cwd=data_dir,
        )
        server = data_dir / "cache" / "run" / "serveur.json"
        deadline = time.monotonic() + 180
        while not server.exists():
            if self.proc.poll() is not None or time.monotonic() > deadline:
                raise AssertionError("le lanceur n'a pas démarré")
            time.sleep(0.3)
        info = json.loads(server.read_text(encoding="utf-8"))
        self.base = info["url"].rstrip("/")
        _, tokens = call(
            "POST", self.base + "/api/racines/local-login", body={"secret": info["secret"]}
        )
        self.token = tokens["access_token"]

    def call(self, method: str, path: str, **kwargs):
        return call(method, self.base + path, token=self.token, timeout=600, **kwargs)

    def get(self, path: str):
        status, data = self.call("GET", path)
        if status != 200:
            raise AssertionError(f"{path} : {status} {data}")
        return data

    def upload(self, path: str, name: str, content: bytes):
        body, ctype = multipart({}, name, content)
        return self.call("POST", path, data=body, ctype=ctype)

    def everything(self) -> dict:
        """Toutes les fiches de l'arbre ouvert, telles quelles."""
        kinds = ("people", "families", "events", "places", "sources", "notes", "media")
        return {
            kind: sorted(self.get(f"/api/{kind}/"), key=lambda o: o["handle"]) for kind in kinds
        }

    def stop(self) -> None:
        stop = self.data_dir / "cache" / "run" / "arreter"
        stop.parent.mkdir(parents=True, exist_ok=True)
        stop.write_text("1")
        try:
            check(self.proc.wait(timeout=90) == 0, "arrêt propre")
        finally:
            if self.proc.poll() is None:
                self.proc.kill()


def photos(data_dir: Path) -> dict[str, bytes]:
    medias = data_dir / "medias"
    return {
        str(p.relative_to(medias)): p.read_bytes() for p in medias.rglob("*") if p.is_file()
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--ancienne", required=True, type=Path)
    parser.add_argument("--python", default=sys.executable)
    parser.add_argument("--frontend-dir", default=str(ROOT / "gramps-web" / "dist"))
    args = parser.parse_args()
    frontend = str(Path(args.frontend_dir).resolve())
    tmp = Path(tempfile.mkdtemp(prefix="racines-ancienne-"))
    data_dir = tmp / "donnees"
    data_dir.mkdir()
    photo = tmp / "portrait.png"
    photo.write_bytes(PHOTO)
    running = None
    try:
        running = old = Racines(args.ancienne.resolve(), data_dir, frontend, args.python)
        state = old.get("/api/racines/status")
        print("Ancienne version :", state["version"])
        text = ELIE.read_bytes().rstrip().removesuffix(b"0 TRLR")
        text += (
            f"0 @IPHOTO@ INDI\r\n1 NAME Rose /Portrait/\r\n1 OBJE\r\n2 FILE {photo}\r\n"
            "2 FORM png\r\n0 TRLR\r\n"
        ).encode("cp1252")
        status, result = old.upload("/api/racines/gedcom/import", "elie.ged", text)
        check(status == 201, f"import dans l'ancienne version ({status})")
        check(result["media"]["copied"] == 1, "photo copiée")
        status, _ = old.call(
            "POST",
            "/api/people/",
            body={
                "_class": "Person",
                "gender": 0,
                "primary_name": {
                    "_class": "Name",
                    "first_name": "Ajoutée",
                    "surname_list": [{"_class": "Surname", "surname": "Après"}],
                },
            },
        )
        check(status == 201, "personne ajoutée à la main")
        status, saved = old.call("POST", "/api/racines/backup/run", body={"reason": "manuelle"})
        check(status == 201, "sauvegarde de l'ancienne version")
        before, tree = old.everything(), old.get("/api/racines/status")
        files = photos(data_dir)
        old.stop()

        running = new = Racines(ROOT, data_dir, frontend, args.python)
        state = new.get("/api/racines/status")
        print("Version actuelle :", state["version"])
        check(state["people_count"] == tree["people_count"], f"{state['people_count']} personnes")
        trees = new.get("/api/racines/trees")
        check(
            [(t["name"], t["current"]) for t in trees] == [(tree["tree_name"], True)],
            f"l'arbre existant est le premier de la liste : {trees[0]['name']}",
        )
        home = trees[0]["id"]
        check(new.everything() == before, "toutes les fiches sont identiques")
        check(photos(data_dir) == files, "les photos n'ont pas bougé")

        other = b"0 HEAD\n1 GEDC\n2 VERS 5.5.1\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Lucie /Autre/\n0 TRLR\n"
        status, opened = new.upload("/api/racines/trees/open-file", "autre.ged", other)
        check(status == 201 and opened["tree"]["id"] != home, "deuxième arbre ouvert à part")
        new.token = opened["tokens"]["access_token"]
        check(len(new.get("/api/people/")) == 1, "il ne contient que sa personne")
        status, back = new.call("DELETE", f"/api/racines/trees/{opened['tree']['id']}")
        check(status == 200, "deuxième arbre supprimé")
        new.token = back["tokens"]["access_token"]
        check(new.everything() == before, "le premier arbre est toujours identique")
        check(photos(data_dir) == files, "ses photos aussi")

        status, _ = new.call("POST", "/api/objects/delete/")
        check(new.get("/api/racines/status")["people_count"] == 0, "arbre vidé pour l'essai")
        status, _ = new.call("POST", "/api/racines/backup/restore", body={"file": saved["file"]})
        check(status == 200, "sauvegarde de l'ancienne version restaurée")
        people = {p["handle"] for p in new.get("/api/people/")}
        check(people == {p["handle"] for p in before["people"]}, "toutes les personnes reviennent")
        new.stop()
        print("Passage de l'ancienne version à celle-ci : tout est conservé.")
        return 0
    finally:
        if running is not None and running.proc.poll() is None:
            running.proc.kill()
            running.proc.wait()
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
