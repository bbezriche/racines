"""Catalogue français des textes de Gramps utilisés par l'interface.

L'interface demande au serveur la traduction de ~1 100 textes de Gramps
(gramps-web/src/strings.js) : « Relationships », « Siblings », « Partner »…
Si le serveur ne trouve pas le catalogue français de Gramps (empaquetage,
langue du PC), il renvoie l'anglais et toute l'interface bascule en anglais.
Ce script fige ces traductions dans gramps-web/src/RacinesGrampsFr.js,
que l'interface applique quand le serveur renvoie un texte non traduit.

    python tools/traductions/catalogue_gramps_fr.py   (à relancer après une
    mise à jour de Gramps ou de strings.js)
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "gramps-web"
OUT = WEB / "src" / "RacinesGrampsFr.js"


def gramps_strings() -> list[str]:
    script = (
        "const {grampsStrings} = await import(process.argv[1]);"
        "console.log(JSON.stringify(grampsStrings))"
    )
    out = subprocess.run(
        ["node", "--input-type=module", "-e", script, (WEB / "src" / "strings.js").as_uri()],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(out.stdout)


def main() -> None:
    import gramps_webapi  # noqa: F401  (même réglage de langue que le serveur)
    from gramps.gen.const import GRAMPS_LOCALE  # noqa: F401  (première instance)
    from gramps.gen.utils.grampslocale import GrampsLocale

    locale = GrampsLocale(lang="fr_FR.UTF-8")
    translate = locale.translation.sgettext
    if translate("Relationships") == "Relationships":
        raise SystemExit("Catalogue français de Gramps introuvable")
    catalog = {}
    for text in gramps_strings():
        french = translate(text)
        if french != text:
            catalog[text] = french
    body = json.dumps(catalog, ensure_ascii=False, indent=1, sort_keys=True)
    OUT.write_text(
        "// Fichier produit par tools/traductions/catalogue_gramps_fr.py :\n"
        "// ne pas modifier à la main.\n"
        "/* eslint-disable */\n"
        "// prettier-ignore\n"
        f"export default {body}\n",
        "utf-8",
    )
    print(f"{len(catalog)} textes -> {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
