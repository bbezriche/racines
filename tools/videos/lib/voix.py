"""Lit des phrases en français avec Kokoro (voix ff_siwis), sur le PC même.

    python voix.py textes.json dossier

textes.json : {"empreinte": "phrase", ...}. Écrit dossier/<empreinte>.wav ;
les phrases déjà lues ne sont pas refaites.
Modèle : hexgrad/Kokoro-82M (Apache 2.0) ; voix tirée du corpus SIWIS (CC-BY 4.0).
"""

import json
import os
import sys
import urllib.request
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

BASE = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/"
MODELE = Path(os.environ.get("RACINES_VOIX", Path.home() / "voix"))
DEBIT = 0.92  # un peu plus lent que la parole ordinaire


def charger():
    MODELE.mkdir(parents=True, exist_ok=True)
    for distant, local in (
        ("onnx/model.onnx", "model.onnx"),
        ("voices/ff_siwis.bin", "ff_siwis.bin"),
    ):
        if not (MODELE / local).exists():
            print("Téléchargement", local, flush=True)
            urllib.request.urlretrieve(BASE + distant, MODELE / local)
    style = np.fromfile(MODELE / "ff_siwis.bin", dtype=np.float32).reshape(-1, 1, 256)
    np.savez(MODELE / "voices.npz", ff_siwis=style)
    return Kokoro(str(MODELE / "model.onnx"), str(MODELE / "voices.npz"))


def main():
    textes = json.loads(Path(sys.argv[1]).read_text("utf-8"))
    sortie = Path(sys.argv[2])
    sortie.mkdir(parents=True, exist_ok=True)
    reste = {k: t for k, t in textes.items() if not (sortie / f"{k}.wav").exists()}
    if not reste:
        return
    voix = charger()
    for cle, texte in reste.items():
        son, hz = voix.create(texte, voice="ff_siwis", speed=DEBIT, lang="fr-fr")
        utile = np.flatnonzero(np.abs(son) > 0.01)
        son = son[max(0, utile[0] - 1200) : utile[-1] + 3600]
        sf.write(sortie / f"{cle}.wav", son, hz, subtype="PCM_16")


main()
