"""Fabrique la liste des communes et villages embarquée dans Racines.

    python tools/lieux/fabriquer.py --dossier /chemin/des/sources

Le dossier contient (voir README.md pour les télécharger) :
- ``allCountries.zip`` et ``alternateNamesV2.zip`` : GeoNames, CC BY 4.0 ;
- ``communes.json`` et ``departements.json`` : découpage administratif
  d'Etalab, d'après le Code officiel géographique de l'INSEE, Licence Ouverte.

Le résultat, ``gramps_webapi/racines/lieux/communes.tsv.gz``, a une ligne par
endroit, colonnes séparées par des tabulations (voir ``COLUMNS``). Mêmes
sources, même fichier à l'octet près.
"""

from __future__ import annotations

import argparse
import gzip
import io
import json
import re
import sys
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path

RACINE = Path(__file__).resolve().parents[2]
SORTIE = RACINE / "gramps-web-api/gramps_webapi/racines/lieux/communes.tsv.gz"

# genre : C commune, A ancienne commune, V village ou hameau, W ville du monde
COLUMNS = "genre pays region nom lat lon habitants postal autres commune".split()

# pays dont on garde tous les villages ; ailleurs, les villes seulement
COMPLETS = {"FR", "BE", "LU", "CH", "MC"}
OUTRE_MER = {"GP", "MQ", "GF", "RE", "YT", "NC", "PF", "PM"}
EUROPE = set(
    "AD AL AT BA BG BY CY CZ DE DK EE ES FI GB GG GI GR HR HU IE IM IS IT JE LI LT "
    "LV MD ME MK MT NL NO PL PT RO RS SE SI SK SM UA VA XK DZ MA TN".split()
)
SEUIL_EUROPE = 5_000
SEUIL_MONDE = 50_000
# niveau de commune de chaque pays
NIVEAU_COMMUNE = {"FR": "ADM4", "BE": "ADM4", "LU": "ADM2", "CH": "ADM3", "MC": "PCLI"}
ANCIENNES = {"ADM4H", "ADM3H"}
# quartiers, lieux détruits ou abandonnés, fermes : hors liste
VILLAGES = {"PPL", "PPLA", "PPLA2", "PPLA3", "PPLA4", "PPLA5", "PPLC", "PPLG"}
LANGUES = {"fr", "nl", "de", "vls", "la", ""}
LATIN = re.compile(r"^[A-Za-zÀ-ÖØ-öø-ÿŒœŸĀ-ž'’ ./()-]+$")


def cle(nom: str) -> str:
    """Nom sans accent, majuscule ni séparateur : pour comparer deux noms."""
    nom = nom.replace("œ", "oe").replace("Œ", "oe").replace("ß", "ss")
    nom = unicodedata.normalize("NFKD", nom.casefold())
    return "".join(c for c in nom if c.isalnum())


def lire_geonames(chemin: Path):
    """Les lignes utiles de GeoNames."""
    with zipfile.ZipFile(chemin) as archive, archive.open("allCountries.txt") as flux:
        for brut in io.BufferedReader(flux, 1 << 20):
            if b"\tP\t" not in brut and b"\tA\t" not in brut:
                continue
            c = brut.decode("utf-8").rstrip("\n").split("\t")
            c[1] = re.sub(r"\s*-\s+", "-", c[1].strip())
            pays, classe, code = c[8], c[6], c[7]
            if classe == "A":
                if (
                    code in ("PCLI", "PCL", "PCLD", "PCLF", "PCLS")
                    or (pays in COMPLETS and code.startswith("ADM"))
                    or (pays in OUTRE_MER and code == "ADM4")
                ):
                    yield c
            elif classe == "P":
                habitants = int(c[14] or 0)
                if (
                    pays in COMPLETS
                    or (pays in OUTRE_MER and code in VILLAGES)
                    or (pays in EUROPE and habitants >= SEUIL_EUROPE)
                    or habitants >= SEUIL_MONDE
                ) and (code in VILLAGES or habitants >= SEUIL_EUROPE):
                    yield c


def lire_noms(chemin: Path, voulus: dict[str, str]):
    """Pour ces endroits {identifiant: nom local} : (autres noms, noms anglais, nom français, codes postaux)."""
    autres: dict[str, set[str]] = defaultdict(set)
    anglais: dict[str, set[str]] = defaultdict(set)  # des pays seulement
    francais: dict[str, tuple[int, str]] = {}
    postal: dict[str, set[str]] = defaultdict(set)
    with zipfile.ZipFile(chemin) as archive, archive.open(
        "alternateNamesV2.txt"
    ) as flux:
        for brut in io.BufferedReader(flux, 1 << 20):
            c = brut.decode("utf-8").rstrip("\n").split("\t")
            if c[1] not in voulus:
                continue
            langue, nom = c[2], c[3].strip()
            if langue == "post":
                if re.fullmatch(r"\d{4,5}", nom):
                    postal[c[1]].add(nom)
                continue
            if langue == "en" and LATIN.match(nom):
                anglais[c[1]].add(nom)
            if langue not in LANGUES or not LATIN.match(nom) or len(nom) < 2:
                continue
            autres[c[1]].add(nom)
            if langue == "fr":
                rang = 2 * (c[4] == "1") - (c[5] == "1") - (c[6] == "1") - 3 * (
                    c[7] == "1"
                )
                # « Brugge » est parfois donné comme nom français de Bruges
                rang -= 4 * (nom == voulus[c[1]])
                if c[1] not in francais or rang > francais[c[1]][0]:
                    francais[c[1]] = (rang, nom)
    return autres, anglais, {k: v[1] for k, v in francais.items()}, postal


def proche(a: tuple[float, float], b: tuple[float, float], degres: float) -> bool:
    return abs(a[0] - b[0]) < degres and abs(a[1] - b[1]) < degres * 1.5


def fabriquer(dossier: Path) -> list[tuple]:
    geo = list(lire_geonames(dossier / "allCountries.zip"))
    print(f"GeoNames : {len(geo)} endroits lus", file=sys.stderr)
    autres, anglais, francais, postal = lire_noms(
        dossier / "alternateNamesV2.zip", {c[0]: c[1] for c in geo}
    )
    with open(dossier / "communes.json", encoding="utf-8") as f:
        insee = json.load(f)
    with open(dossier / "departements.json", encoding="utf-8") as f:
        departements = {d["code"]: d["nom"] for d in json.load(f)}

    pays_fr = {}
    for c in geo:
        if c[7].startswith("PCL"):
            nom = francais.get(c[0], c[1])
            tous = sorted(n for n in {c[1]} | autres[c[0]] | anglais[c[0]] if n != nom)
            pays_fr[c[8]] = "|".join([nom, *tous])
    regions: dict[tuple[str, str], str] = {}
    for c in geo:
        if c[6] == "A" and c[7] in ("ADM1", "ADM2") and c[8] in ("BE", "CH", "LU"):
            code = c[11] if (c[8] == "BE" and c[7] == "ADM2") else c[10]
            if (c[8] == "BE") == (c[7] == "ADM2"):
                nom = francais.get(c[0], c[1])
                nom = re.sub(
                    r"^(Province|Canton) (des |de la |de |d['’]|du )?",
                    "", nom,
                ).strip()
                regions[c[8], code] = nom[:1].upper() + nom[1:]

    def region(c: list[str]) -> str:
        pays = c[8]
        if pays == "FR":
            return departements.get(c[11], "")
        if pays == "BE":
            return regions.get((pays, c[11]), regions.get((pays, c[10]), "Bruxelles"))
        if pays in ("CH", "LU"):
            return regions.get((pays, c[10]), "") if pays == "CH" else ""
        return ""

    def commune_de(c: list[str]) -> str:
        """Code de la commune qui contient l'endroit."""
        rang = {"FR": 13, "BE": 13, "LU": 11, "CH": 12}.get(c[8])
        return f"{c[8]}{c[rang]}" if rang and c[rang] else ""

    def point(c: list[str]) -> tuple[float, float]:
        return round(float(c[4]), 4), round(float(c[5]), 4)

    villages = [c for c in geo if c[6] == "P"]
    par_commune: dict[str, list[list[str]]] = defaultdict(list)
    for c in villages:
        if commune_de(c):
            par_commune[commune_de(c)].append(c)

    lignes: list[tuple] = []
    utilises: set[str] = set()
    noms_communes: dict[str, str] = {}

    def ajouter(genre, c, nom, xy, habitants=0, cp=(), alias=(), parent=""):
        mien = cle(nom)
        vus, garde = {mien}, []
        for a in sorted(alias, key=lambda n: (cle(n), n)):
            if cle(a) not in vus and 2 < len(cle(a)) < 40:
                vus.add(cle(a))
                garde.append(a)
        lignes.append(
            (genre, c[8], region(c), nom, xy[0], xy[1], habitants or 0,
             ",".join(sorted(cp)), "|".join(garde), parent)
        )

    # 1. communes d'aujourd'hui, au centre du bourg quand il est connu
    officiel = {c["code"]: c for c in insee if c["type"] == "commune-actuelle"}
    traites: set[str] = set()
    for c in geo:
        if c[6] != "A" or c[8] not in NIVEAU_COMMUNE | dict.fromkeys(OUTRE_MER, "ADM4"):
            continue
        if c[7] != NIVEAU_COMMUNE.get(c[8], "ADM4"):
            continue
        code = commune_de(c)
        fiche = officiel.get(c[13]) if c[8] == "FR" or c[8] in OUTRE_MER else None
        if c[8] == "FR" and (fiche is None or c[13] in traites):
            continue
        nom = fiche["nom"] if fiche else francais.get(c[0], c[1])
        alias = {c[1]} | autres[c[0]]
        xy = point(c)
        bourgs = [
            v for v in par_commune.get(code, [])
            if ({cle(v[1])} | {cle(a) for a in autres[v[0]]})
            & ({cle(nom), cle(c[1])} | {cle(a) for a in alias})
        ]
        if bourgs:
            bourg = max(bourgs, key=lambda v: (int(v[14] or 0), v[7] != "PPL", -int(v[0])))
            xy = point(bourg)
            for v in bourgs:
                if cle(v[1]) == cle(bourg[1]):
                    utilises.add(v[0])
                    alias |= {v[1]} | autres[v[0]]
        traites.add(c[13] if fiche else c[0])
        if code:
            noms_communes[code] = nom
        habitants = (fiche or {}).get("population") or int(c[14] or 0)
        cps = set((fiche or {}).get("codesPostaux") or postal[c[0]])
        ajouter("C", c, nom, xy, habitants, cps, alias)

    # 2. anciennes communes : liste officielle (rattachées à une commune
    #    d'aujourd'hui), puis celles que GeoNames dit historiques
    historiques = [c for c in geo if c[7] in ANCIENNES and c[8] in COMPLETS]
    par_nom: dict[tuple[str, str], list[list[str]]] = defaultdict(list)
    for c in historiques + [v for v in villages if v[8] == "FR"]:
        par_nom[c[11], cle(c[1])].append(c)
    sans_position, deja = [], set()
    for fiche in insee:
        if fiche["type"] not in ("commune-deleguee", "commune-associee"):
            continue
        chef = officiel.get(fiche["chefLieu"])
        nom = fiche["nom"]
        if chef and cle(chef["nom"]) == cle(nom):
            continue
        trouves = par_nom.get((fiche["departement"], cle(nom)), [])
        dedans = [
            c for c in trouves if c[13] in (fiche["chefLieu"], fiche["code"])
        ] or [c for c in trouves if c[7] in ANCIENNES]
        if not dedans:
            sans_position.append(f"{nom} ({fiche['departement']})")
            continue
        c = max(dedans, key=lambda v: (v[6] == "P", int(v[14] or 0), -int(v[0])))
        alias = {c[1]}.union(*(autres[v[0]] for v in dedans))
        utilises.update(v[0] for v in dedans)
        deja.add((fiche["departement"], cle(nom)))
        ajouter("A", c, nom, point(c), 0, (), alias, chef["nom"] if chef else "")
    print(
        f"Anciennes communes sans position : {len(sans_position)} "
        f"{sans_position[:8]}", file=sys.stderr,
    )
    for c in historiques:
        if c[0] in utilises or (c[11], cle(c[1])) in deja:
            continue
        nom = francais.get(c[0], c[1])
        jumeaux = [
            v for v in villages
            if v[8] == c[8] and cle(v[1]) == cle(c[1]) and proche(point(v), point(c), 0.06)
        ] if c[8] != "FR" else [
            v for v in par_nom[c[11], cle(c[1])]
            if v[6] == "P" and proche(point(v), point(c), 0.06)
        ]
        if any(v[0] in utilises for v in jumeaux):
            continue  # le bourg porte déjà une commune de ce nom
        utilises.update(v[0] for v in jumeaux)
        deja.add((c[11], cle(c[1])))
        source = jumeaux[0] if jumeaux else c
        parent = noms_communes.get(commune_de(source), "")
        ajouter("A", c, nom, point(source), 0, postal[c[0]], {c[1]} | autres[c[0]], parent)

    # 3. villages et hameaux, puis villes des autres pays
    for c in villages:
        if c[0] in utilises:
            continue
        nom = francais.get(c[0], c[1]) if c[8] != "FR" else c[1]
        alias = {c[1]} | autres[c[0]]
        if c[8] in COMPLETS:
            parent = noms_communes.get(commune_de(c), "")
            ajouter("V", c, nom, point(c), int(c[14] or 0), (), alias, parent)
        else:
            if c[8] in OUTRE_MER and int(c[14] or 0) < 1000:
                continue
            ajouter("W", c, nom, point(c), int(c[14] or 0), (), alias)

    lignes = sorted(set(lignes), key=lambda l: (l[0], l[1], l[2], cle(l[3]), l))
    pays = sorted({l[1] for l in lignes})
    entete = [("#pays", code, pays_fr.get(code, code)) for code in pays]
    return entete + lignes


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dossier", type=Path, required=True)
    parser.add_argument("--sortie", type=Path, default=SORTIE)
    args = parser.parse_args()
    lignes = fabriquer(args.dossier)
    texte = "".join("\t".join(map(str, l)) + "\n" for l in lignes)
    args.sortie.parent.mkdir(parents=True, exist_ok=True)
    with open(args.sortie, "wb") as f, gzip.GzipFile(
        "", "wb", compresslevel=9, fileobj=f, mtime=0
    ) as z:
        z.write(texte.encode("utf-8"))
    genres = defaultdict(int)
    for l in lignes:
        genres[l[0]] += 1
    print(dict(genres), f"{args.sortie.stat().st_size / 1e6:.2f} Mo", file=sys.stderr)


if __name__ == "__main__":
    main()
