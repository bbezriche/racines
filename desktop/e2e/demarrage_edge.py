"""Le démarrage avec la vraie fenêtre (ADR 0014) : Edge, comme chez l'utilisatrice.

    python desktop/e2e/demarrage_edge.py [--lanceur DOSSIER] [--essais 3]

Lance Racines sans ``--headless``, attend dans le journal que l'accueil soit
affiché, clique une seconde fois sur l'icône (le second lancement doit rendre la
main sans erreur), puis ferme la fenêtre : Racines doit s'arrêter de lui-même.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

DESKTOP = Path(__file__).resolve().parent.parent
SHOWN = re.compile(r"(Écran de chargement affiché|Accueil affiché) : ([\d.]+) s")


def wait_for(condition, seconds: float, label: str):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        value = condition()
        if value:
            return value
        time.sleep(0.1)
    raise SystemExit(f"ÉCHEC : {label} (après {seconds:.0f} s)")


def one_start(command: list[str], data: Path, launcher) -> dict[str, float]:
    log = data / "journaux" / "racines.log"
    log.unlink(missing_ok=True)

    def read() -> str:
        return log.read_text(encoding="utf-8") if log.exists() else ""

    proc = subprocess.Popen(command)
    try:
        wait_for(lambda: "Accueil affiché" in read(), 120, "accueil affiché")
        times = {name: float(value) for name, value in SHOWN.findall(read())}
        second = subprocess.run(command, timeout=60, check=False)
        if second.returncode != 0:
            raise SystemExit(f"ÉCHEC : second clic, code {second.returncode}\n{read()}")
        if proc.poll() is not None:
            raise SystemExit(f"ÉCHEC : Racines s'est fermé tout seul\n{read()}")
        close_window(data, launcher)
        try:
            code = proc.wait(60)
        except subprocess.TimeoutExpired:
            raise SystemExit(f"ÉCHEC : Racines tourne encore, fenêtre fermée\n{read()}") from None
        if code != 0 or "ERROR" in read():
            raise SystemExit(f"ÉCHEC : code {code}\n{read()}")
        return times
    except SystemExit:
        print(read())
        raise
    finally:
        if proc.poll() is None:
            proc.kill()


def close_window(data: Path, launcher) -> None:
    """Ferme la fenêtre comme le ferait un clic sur la croix."""
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.WinDLL("user32")
    profile = str(data / "cache" / "fenetre-edge")
    query = (
        "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | "
        f"Where-Object {{ $_.CommandLine -like '*{profile}*' -and $_.CommandLine -notlike '*--type=*' }} | "
        "ForEach-Object { $_.ProcessId }"
    )
    out = subprocess.run(
        ["powershell", "-NoProfile", "-Command", query], capture_output=True, text=True, check=True
    )
    closed = 0
    for pid in out.stdout.split():
        for hwnd in launcher.process_windows(int(pid)):
            user32.PostMessageW(wintypes.HWND(hwnd), 0x10, 0, 0)  # WM_CLOSE
            closed += 1
    if not closed:
        raise SystemExit("ÉCHEC : aucune fenêtre de Racines à l'écran")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--lanceur", default=str(DESKTOP))
    parser.add_argument("--essais", type=int, default=3)
    args = parser.parse_args()
    if sys.platform != "win32":
        raise SystemExit("Essai réservé à Windows (fenêtre Edge)")
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    sys.path.insert(0, args.lanceur)
    import racines_launcher as launcher

    command = [sys.executable, str(Path(args.lanceur) / "racines_launcher.py"), "--no-update-check"]
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        data = Path(folder).resolve() / "donnees"
        for i in range(args.essais):
            times = one_start([*command, "--data-dir", str(data)], data, launcher)
            print(f"Lancement {i + 1} :", ", ".join(f"{k} {v:.1f} s" for k, v in times.items()), flush=True)
    print("OK : démarrage avec Edge vérifié")
    return 0


if __name__ == "__main__":
    sys.exit(main())
