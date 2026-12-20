"""Clé et signature des mises à jour de Racines (pour Brice et pour la CI).

Les signatures sont au format minisign (Ed25519, empreinte BLAKE2b-512) :
on peut les vérifier aussi avec ``minisign -Vm SHA256SUMS -p cle-mise-a-jour.pub``.
Voir docs/adr/0008-mises-a-jour-signees.md.

Une seule fois, sur le PC de Brice (pas dans la CI) :

    python desktop/windows/signer_mise_a_jour.py generer --sortie D:/cles-racines

  crée ``cle-mise-a-jour.secret.json`` (clé secrète chiffrée par une phrase de
  passe : à garder hors ligne, en deux exemplaires) et écrit la clé publique
  dans ``desktop/cle-mise-a-jour.pub`` (à committer : elle est livrée avec le
  lanceur, qui refuse toute mise à jour non signée par cette clé).

À chaque version, après la construction de l'installateur :

    python desktop/windows/signer_mise_a_jour.py sommes dist/Racines-Setup-0.2.0.exe
    python desktop/windows/signer_mise_a_jour.py signer dist/SHA256SUMS \\
        --cle D:/cles-racines/cle-mise-a-jour.secret.json --version 0.2.0

  produit ``SHA256SUMS`` puis ``SHA256SUMS.minisig``, à joindre à la release
  GitHub à côté de l'installateur. La phrase de passe est demandée, ou lue
  dans ``RACINES_SIGNING_PASSWORD`` ; la clé peut aussi venir de la variable
  ``RACINES_SIGNING_KEY`` (contenu du fichier .secret.json : c'est ainsi que
  la CI signe, si Brice a choisi d'y mettre la clé).

    python desktop/windows/signer_mise_a_jour.py verifier dist/SHA256SUMS

  vérifie la signature avec ``desktop/cle-mise-a-jour.pub``.
"""

from __future__ import annotations

import argparse
import base64
import getpass
import hashlib
import json
import os
import secrets
import sys
import time
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

DESKTOP = Path(__file__).resolve().parent.parent
PUBLIC_KEY_FILE = DESKTOP / "cle-mise-a-jour.pub"
SECRET_NAME = "cle-mise-a-jour.secret.json"


def public_key_text(key_id: bytes, public: bytes) -> str:
    """Clé publique au format minisign."""
    raw = b"Ed" + key_id + public
    return (
        f"untrusted comment: cle publique des mises a jour de Racines {key_id.hex().upper()}\n"
        f"{base64.b64encode(raw).decode()}\n"
    )


def generate(password: bytes) -> tuple[dict, str]:
    """Nouvelle paire de clés : (fichier secret chiffré, clé publique)."""
    private = Ed25519PrivateKey.generate()
    key_id = secrets.token_bytes(8)
    pem = private.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.BestAvailableEncryption(password),
    )
    public = private.public_key().public_bytes(
        serialization.Encoding.Raw, serialization.PublicFormat.Raw
    )
    secret = {"key_id": key_id.hex(), "pem": pem.decode("ascii")}
    return secret, public_key_text(key_id, public)


def load_secret(secret: dict, password: bytes) -> tuple[bytes, Ed25519PrivateKey]:
    private = serialization.load_pem_private_key(secret["pem"].encode("ascii"), password)
    if not isinstance(private, Ed25519PrivateKey):
        raise ValueError("Ce n'est pas une clé Ed25519")
    return bytes.fromhex(secret["key_id"]), private


def sign(data: bytes, key_id: bytes, private: Ed25519PrivateKey, trusted_comment: str) -> str:
    """Signature minisign (algorithme « ED » : empreinte BLAKE2b-512)."""
    if "\n" in trusted_comment:
        raise ValueError("Commentaire sur une seule ligne")
    digest = hashlib.blake2b(data, digest_size=64).digest()
    signature = private.sign(digest)
    global_sig = private.sign(signature + trusted_comment.encode("utf-8"))
    return (
        "untrusted comment: signature des mises a jour de Racines\n"
        f"{base64.b64encode(b'ED' + key_id + signature).decode()}\n"
        f"trusted comment: {trusted_comment}\n"
        f"{base64.b64encode(global_sig).decode()}\n"
    )


def sums_text(files: list[Path]) -> str:
    lines = []
    for path in files:
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        lines.append(f"{digest}  {path.name}")
    return "\n".join(lines) + "\n"


def _password(confirm: bool = False) -> bytes:
    env = os.environ.get("RACINES_SIGNING_PASSWORD")
    if env:
        return env.encode("utf-8")
    first = getpass.getpass("Phrase de passe de la clé : ")
    if confirm and getpass.getpass("Encore une fois : ") != first:
        sys.exit("Les deux phrases sont différentes.")
    if len(first) < 12:
        sys.exit("Phrase de passe trop courte (12 caractères au moins).")
    return first.encode("utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="commande", required=True)
    gen = sub.add_parser("generer", help="nouvelle paire de clés (une seule fois)")
    gen.add_argument("--sortie", required=True, help="dossier de la clé secrète (hors dépôt)")
    gen.add_argument("--publique", default=str(PUBLIC_KEY_FILE))
    som = sub.add_parser("sommes", help="écrit SHA256SUMS à côté des fichiers")
    som.add_argument("fichiers", nargs="+")
    sig = sub.add_parser("signer", help="signe SHA256SUMS")
    sig.add_argument("sommes")
    sig.add_argument("--cle", help="fichier .secret.json (sinon RACINES_SIGNING_KEY)")
    sig.add_argument("--version", required=True, help="version publiée, ex. 0.2.0")
    ver = sub.add_parser("verifier", help="vérifie SHA256SUMS.minisig")
    ver.add_argument("sommes")
    ver.add_argument("--publique", default=str(PUBLIC_KEY_FILE))
    args = parser.parse_args(argv)

    if args.commande == "generer":
        out = Path(args.sortie)
        out.mkdir(parents=True, exist_ok=True)
        target = out / SECRET_NAME
        if target.exists():
            sys.exit(f"{target} existe déjà : on ne remplace jamais une clé.")
        secret, public = generate(_password(confirm=True))
        target.write_text(json.dumps(secret, indent=2), encoding="ascii")
        Path(args.publique).write_text(public, encoding="ascii")
        print(f"Clé secrète : {target} (à garder hors ligne, en deux exemplaires)")
        print(f"Clé publique : {args.publique} (à committer)")
        return 0
    if args.commande == "sommes":
        files = [Path(f) for f in args.fichiers]
        out = files[0].parent / "SHA256SUMS"
        out.write_text(sums_text(files), encoding="ascii")
        print(out.read_text(encoding="ascii"), end="")
        return 0
    if args.commande == "signer":
        raw = (
            Path(args.cle).read_text(encoding="ascii")
            if args.cle
            else os.environ.get("RACINES_SIGNING_KEY")
        )
        if not raw:
            sys.exit("Clé absente : --cle ou RACINES_SIGNING_KEY.")
        key_id, private = load_secret(json.loads(raw), _password())
        sums = Path(args.sommes)
        version = args.version.lstrip("vV")
        comment = f"timestamp:{int(time.time())} file:{sums.name} version:{version}"
        out = sums.with_name(sums.name + ".minisig")
        out.write_text(sign(sums.read_bytes(), key_id, private, comment), encoding="utf-8")
        print(f"Signature : {out}")
        return 0
    # verifier : même code que le lanceur
    sys.path.insert(0, str(DESKTOP))
    import racines_launcher as rl  # pylint: disable=import-outside-toplevel

    sums = Path(args.sommes)
    keys = [rl.parse_public_key(Path(args.publique).read_text(encoding="ascii"))]
    signature = sums.with_name(sums.name + ".minisig").read_text(encoding="utf-8")
    print("Signature valide :", rl.verify_minisign(sums.read_bytes(), signature, keys))
    return 0


if __name__ == "__main__":
    sys.exit(main())
