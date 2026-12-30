"""Liste des mots qui n'existent qu'en anglais, pour le parcours français.

Un mot des textes anglais de Gramps (msgid du catalogue français) ou de
l'interface (clés de gramps-web/lang/fr.json) qui n'apparaît dans aucune de
leurs traductions françaises est un mot anglais : « gender », « surname »,
« quality »… desktop/e2e/francais.mjs signale tout texte affiché qui en
contient un.

    python desktop/e2e/mots_anglais.py   # réécrit desktop/e2e/mots-anglais.json
"""

from __future__ import annotations

import gettext
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
WORD = re.compile(r"[a-zA-Zàâäçéèêëîïôöùûüÿœæ]+")


def gramps_catalog() -> dict:
    from gramps.gen.utils.resourcepath import ResourcePath

    mo = Path(ResourcePath().locale_dir) / "fr" / "LC_MESSAGES" / "gramps.mo"
    with mo.open("rb") as handle:
        return gettext.GNUTranslations(handle)._catalog


def pairs():
    for key, value in gramps_catalog().items():
        if isinstance(key, tuple):
            key = key[0]
        if key:
            yield key.split("\x04")[-1], value
    frontend = json.loads((ROOT / "gramps-web" / "lang" / "fr.json").read_text("utf-8"))
    yield from frontend.items()


def english_only_words() -> list[str]:
    english: set[str] = set()
    french: set[str] = set()
    for key, value in pairs():
        english.update(w.lower() for w in WORD.findall(key))
        french.update(w.lower() for w in WORD.findall(value))
    return sorted(w for w in english - french if len(w) >= 3)


if __name__ == "__main__":
    words = english_only_words()
    out = HERE / "mots-anglais.json"
    out.write_text(json.dumps(words, indent=0, ensure_ascii=False) + "\n", "utf-8")
    print(f"{len(words)} mots anglais -> {out}")
