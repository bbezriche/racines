"""Captures de la fenêtre « Mise à jour de Racines », étape par étape.

    python desktop/e2e/fenetre_mise_a_jour.py --captures docs/captures/mise-a-jour
    python desktop/e2e/fenetre_mise_a_jour.py --lanceur build/Racines/app --captures …  # Windows

Fait défiler les étapes comme une vraie mise à jour (téléchargement simulé)
et enregistre une image à chaque moment clé. Échoue si la fenêtre ne peut
pas s'ouvrir : c'est le contrôle de la CI Windows.
"""

from __future__ import annotations

import argparse
import importlib.util
import sys
import threading
import time
from pathlib import Path

DESKTOP = Path(__file__).resolve().parent.parent


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--lanceur", default=str(DESKTOP))
    parser.add_argument("--captures", required=True)
    parser.add_argument("--version", default="0.3.2")
    args = parser.parse_args(argv)
    spec = importlib.util.spec_from_file_location(
        "racines_launcher", Path(args.lanceur) / "racines_launcher.py"
    )
    rl = importlib.util.module_from_spec(spec)
    sys.modules["racines_launcher"] = rl
    spec.loader.exec_module(rl)
    out = Path(args.captures)
    out.mkdir(parents=True, exist_ok=True)

    view = rl.make_progress_view(args.version)
    if not isinstance(view, rl.GtkProgressView):
        print("ÉCHEC : la fenêtre de progression ne s'ouvre pas")
        return 1
    from gi.repository import Gdk, GLib

    shots: list[str] = []

    def capture(name: str) -> None:
        done = threading.Event()

        def grab() -> bool:
            win = view.window.get_window()
            width, height = win.get_width(), win.get_height()
            pixbuf = Gdk.pixbuf_get_from_window(win, 0, 0, width, height)
            path = out / f"{name}.png"
            pixbuf.savev(str(path), "png", [], [])
            shots.append(path.name)
            done.set()
            return False

        time.sleep(0.6)  # laisser GTK dessiner
        GLib.idle_add(grab)
        done.wait(10)

    p = rl.UpdateProgress(view, args.version)
    total = 148_827_917

    def worker() -> None:
        p.start(rl.STEP_CONNECT)
        p.start(rl.STEP_DOWNLOAD)
        for done in range(0, int(total * 0.62), 4_000_000):
            p.download(done, total)
            time.sleep(0.01)
        p.download(int(total * 0.62), total)
        capture("1-telechargement")
        p.download(total, total)
        p.start(rl.STEP_VERIFY)
        capture("2-verification")
        p.start(rl.STEP_BACKUP)
        capture("3-sauvegarde")
        p.start(rl.STEP_INSTALL)
        capture("4-installation")
        p.fail("Le téléchargement n'a pas abouti.")
        capture("5-exemple-d-echec")

    view.run(worker)
    print("Captures :", ", ".join(shots))
    return 0 if len(shots) == 5 else 1


if __name__ == "__main__":
    sys.exit(main())
