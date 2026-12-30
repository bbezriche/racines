"""Assistant de Brice : créer la clé de signature des mises à jour, une fois.

Lancé par « Créer la clé de mise à jour.cmd » (dossier ``outils`` de
Racines installé), avec le Python livré avec Racines : rien à installer.

Il crée, dans « Documents\\Clé de mise à jour Racines » :

- ``cle-mise-a-jour.secret.json`` : la clé secrète, chiffrée par une phrase de
  passe. Elle reste chez Brice (clé USB + second exemplaire). Elle ne va
  jamais dans le dépôt ;
- ``cle-mise-a-jour.pub`` : la clé publique, à déposer dans le dépôt
  (dossier ``desktop``) ;
- ``LISEZ-MOI.txt`` : la suite, pas à pas.

Puis il ouvre le dossier et la page GitHub où déposer la clé publique.
Voir docs/installation.md, « Clé de signature ».
"""

from __future__ import annotations

import getpass
import json
import os
import subprocess
import sys
import webbrowser
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import signer_mise_a_jour as signer  # noqa: E402

REPO = os.environ.get("RACINES_DEPOT", "bbezriche/racines")
FOLDER_NAME = "Clé de mise à jour Racines"
MIN_LENGTH = 12


def default_folder() -> Path:
    return Path.home() / "Documents" / FOLDER_NAME


def ask_password(ask=getpass.getpass, say=print) -> bytes:
    """Phrase de passe demandée deux fois ; recommence tant qu'elle ne va pas."""
    while True:
        first = ask("Choisissez une phrase de passe (12 caractères au moins) : ")
        if len(first) < MIN_LENGTH:
            say(f"Trop courte ({len(first)} caractères). Recommencez.\n")
            continue
        if ask("Tapez-la encore une fois : ") != first:
            say("Les deux phrases sont différentes. Recommencez.\n")
            continue
        return first.encode("utf-8")


def readme(folder: Path, repo: str) -> str:
    return f"""CLÉ DE MISE À JOUR DE RACINES
==============================

Ce dossier : {folder}

1. GARDER LA CLÉ SECRÈTE
   Copiez « cle-mise-a-jour.secret.json » sur une clé USB, et gardez un second
   exemplaire ailleurs (coffre, autre disque). Notez la phrase de passe dans
   votre gestionnaire de mots de passe.
   Sans ce fichier ou sans la phrase, plus aucune mise à jour automatique ne
   pourra être publiée. Ne l'envoyez jamais par courriel.

2. DÉPOSER LA CLÉ PUBLIQUE DANS LE DÉPÔT
   Page : https://github.com/{repo}/upload/main/desktop
   Glissez-y « cle-mise-a-jour.pub » (ce nom exact), puis « Commit changes ».

3. LAISSER GITHUB SIGNER CHAQUE VERSION (le plus simple)
   Page : https://github.com/{repo}/settings/secrets/actions/new
   - Name : RACINES_SIGNING_KEY
     Secret : tout le contenu de « cle-mise-a-jour.secret.json »
     (ouvrez-le avec le Bloc-notes, Ctrl+A, Ctrl+C, puis collez)
   - Name : RACINES_SIGNING_PASSWORD
     Secret : la phrase de passe
   Sans ces deux secrets, il faudra signer chaque version à la main
   (docs/installation.md, « Publier une mise à jour », étape 4).

4. INSTALLER UNE DERNIÈRE FOIS À LA MAIN
   La prochaine version construite contiendra la clé publique. Installez-la
   à la main chez votre belle-mère : ce sera la dernière fois. Ensuite,
   Racines proposera tout seul chaque nouvelle version au démarrage.
"""


def create(folder: Path, password: bytes, repo: str = REPO) -> tuple[Path, Path]:
    """Crée la paire de clés ; refuse de remplacer une clé existante."""
    folder.mkdir(parents=True, exist_ok=True)
    secret_file = folder / signer.SECRET_NAME
    public_file = folder / "cle-mise-a-jour.pub"
    if secret_file.exists():
        raise FileExistsError(
            f"Une clé existe déjà dans {folder}. On ne remplace jamais une clé : "
            "les versions installées ne reconnaîtraient plus les mises à jour."
        )
    secret, public = signer.generate(password)
    secret_file.write_text(json.dumps(secret, indent=2), encoding="ascii")
    public_file.write_text(public, encoding="ascii")
    (folder / "LISEZ-MOI.txt").write_text(readme(folder, repo), encoding="utf-8-sig")
    return secret_file, public_file


def open_folder(folder: Path) -> None:
    if sys.platform == "win32":
        os.startfile(folder)  # noqa: S606 # pylint: disable=no-member
    else:
        subprocess.run(["xdg-open", str(folder)], check=False)


def main(argv: list[str] | None = None) -> int:
    folder = Path(argv[0]) if argv else default_folder()
    print("Création de la clé de mise à jour de Racines")
    print("=============================================\n")
    print("Cette clé prouve que les mises à jour viennent bien de vous.")
    print("À faire une seule fois.\n")
    try:
        password = ask_password()
        secret_file, public_file = create(folder, password)
    except FileExistsError as exc:
        print(f"\n{exc}")
        return 1
    except KeyboardInterrupt:
        print("\nAnnulé : rien n'a été créé.")
        return 1
    print("\nC'est fait.")
    print(f"  Clé secrète  : {secret_file}  (à garder, jamais dans le dépôt)")
    print(f"  Clé publique : {public_file}  (à déposer sur GitHub)")
    print("\nLa suite est dans LISEZ-MOI.txt. J'ouvre le dossier et la page GitHub.")
    open_folder(folder)
    webbrowser.open(f"https://github.com/{REPO}/upload/main/desktop")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
