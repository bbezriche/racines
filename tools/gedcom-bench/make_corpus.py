"""Génère le corpus synthétique du banc GEDCOM (tools/gedcom-bench/corpus/).

Toutes les personnes sont fictives. Les textes sont écrits ici en UTF-8 puis
encodés dans le jeu de caractères voulu (Windows-1252, ANSEL, UTF-8 avec
BOM…), avec les fins de ligne voulues. Relancer après modification :

    python tools/gedcom-bench/make_corpus.py

Option ``--volume N`` : écrit en plus ``corpus-volume/elie-volume.ged`` (N
personnes, hors dépôt) pour mesurer les performances.
"""

from __future__ import annotations

import argparse
import random
import unicodedata
from pathlib import Path

HERE = Path(__file__).resolve().parent
CORPUS = HERE / "corpus"

# --------------------------------------------------------------------------
# Encodage ANSEL (ANSI Z39.47) : le diacritique précède la lettre
# --------------------------------------------------------------------------
_ANSEL_COMBINING = {
    "\u0300": 0xE1,  # grave
    "\u0301": 0xE2,  # aigu
    "\u0302": 0xE3,  # circonflexe
    "\u0303": 0xE4,  # tilde
    "\u0308": 0xE8,  # tréma
    "\u0327": 0xF0,  # cédille
}
_ANSEL_SINGLE = {"œ": 0xB6, "Œ": 0xA6, "æ": 0xB5, "Æ": 0xA5, "°": 0xC0}


def encode_ansel(text: str) -> bytes:
    """Encode un texte français en ANSEL."""
    out = bytearray()
    for char in text:
        if ord(char) < 128:
            out.append(ord(char))
            continue
        if char in _ANSEL_SINGLE:
            out.append(_ANSEL_SINGLE[char])
            continue
        decomposed = unicodedata.normalize("NFD", char)
        base, marks = decomposed[0], decomposed[1:]
        if ord(base) >= 128 or any(m not in _ANSEL_COMBINING for m in marks):
            raise ValueError(f"caractère non prévu en ANSEL : {char!r}")
        for mark in marks:
            out.append(_ANSEL_COMBINING[mark])
        out.append(ord(base))
    return bytes(out)


def write(name: str, text: str, encoding: str, newline: str = "\r\n") -> None:
    """Écrit un fichier du corpus."""
    body = text.strip("\n").replace("\n", newline) + newline
    if encoding == "ansel":
        data = encode_ansel(body)
    elif encoding == "utf-8-sig":
        data = b"\xef\xbb\xbf" + body.encode("utf-8")
    else:
        data = body.encode(encoding)
    (CORPUS / name).write_bytes(data)


# --------------------------------------------------------------------------
# 1. Imitation au plus près d'un export ELIE 6.2 (avec, comme dans tout arbre
#    saisi pendant des années, une même personne saisie deux fois : @I9@ est
#    @I1@ sans accent ni famille, pour l'écran « Doublons possibles »)
#    (d'après « Spécificités GedCom propres à ELIE », MCS, déc. 2016, et la
#    page « ELIE et GedCom » : témoins en ASSO sous l'événement, notes
#    @T..@, _UGVN, _SOSA, _FLAG, _SIGN, _CRE, _GED, OBJE avec _MODI et _BUBL)
# --------------------------------------------------------------------------
ELIE = """
0 HEAD
1 SOUR ELIE
2 VERS 6.2
2 NAME ELIE
2 CORP MCS - Michel Carré
1 DEST ANY
1 DATE 15 DEC 2026
2 TIME 18:42:10
1 SUBM @SUB1@
1 FILE Famille_Lefèvre.ged
1 GEDC
2 VERS 5.5.1
2 FORM LINEAGE-LINKED
1 CHAR ANSI
1 LANG French
1 PLAC
2 FORM Commune, Code INSEE, Département, Région, Pays
0 @SUB1@ SUBM
1 NAME Marie-Thérèse Lefèvre
1 ADDR 12 rue des Tisserands
2 CONT 42000 Saint-Étienne
0 @I1@ INDI
1 NAME Jean Baptiste /LEFÈVRE/
2 GIVN Jean Baptiste
2 SURN LEFÈVRE
2 _UGVN Baptiste
1 SEX M
1 _SOSA 8
1 _FLAG 1
1 _SIGN YES
1 _CRE 12 MAR 2004
1 _GED 3 JAN 2010
1 BIRT
2 DATE 14 FEB 1752
2 PLAC Saint-Étienne, 42218, Loire, Auvergne-Rhône-Alpes, France
2 ASSO @I5@
3 RELA Parrain
3 NOTE Parrain de l'enfant
2 ASSO
3 RELA Oncle
3 NOTE Witn : Claude /BŒUF/, laboureur, marraine absente
3 NOTE @T3@
2 SOUR @S1@
3 PAGE Vue 12, acte n° 34
3 QUAY 3
1 OCCU Tisserand
2 CONT de 1775 à 1790
1 OCCU Maître tisserand
2 DATE FROM 1790 TO 1800
2 NOTE @T1@
1 DEAT
2 DATE @#DFRENCH R@ 3 PLUV 0007
2 PLAC Saint-Étienne, 42218, Loire, Auvergne-Rhône-Alpes, France
2 ASSO @I2@
3 RELA Épouse
3 NOTE Déclarante
1 BURI
2 DATE @#DFRENCH R@ 5 PLUV 0007
1 FAMS @F1@
1 FAMC @F2@
1 OBJE @O1@
1 NOTE @T2@
1 CHAN
2 DATE 12 MAR 2004
3 TIME 10:22:01
0 @I2@ INDI
1 NAME Anne /CHAPUIS/
2 GIVN Anne
2 SURN CHAPUIS
1 SEX F
1 _SOSA 9
1 _SIGN NO
1 BIRT
2 DATE ABT 1755
2 PLAC Firminy, 42095, Loire, Auvergne-Rhône-Alpes, France
1 DEAT
2 DATE AFT 1810
1 RESN confidential
1 FAMS @F1@
0 @I3@ INDI
1 NAME Pierre /LEFÈVRE/
1 SEX M
1 _SOSA 4
1 BIRT
2 DATE @#DFRENCH R@ 18 BRUM 0004
2 PLAC Saint-Étienne, 42218, Loire, Auvergne-Rhône-Alpes, France
1 DEAT
2 DATE 2 JUN 1871
1 FAMC @F1@
1 FAMS @F3@
1 FAMS @F4@
0 @I4@ INDI
1 NAME Jeanne /MOULIN/
1 SEX F
1 _SOSA 5
1 BIRT
2 DATE BET 1798 AND 1800
1 DEAT
2 DATE 11 NOV 1832
2 CAUS En couches
1 FAMS @F3@
0 @I5@ INDI
1 NAME Mathieu /LEFÈVRE/
1 SEX M
1 BIRT
2 DATE EST 1725
1 DEAT
2 DATE BEF 1790
1 FAMS @F2@
0 @I6@ INDI
1 NAME Benoîte /FAURE/
1 SEX F
1 BIRT
2 DATE CAL 1798
1 FAMS @F4@
0 @I7@ INDI
1 NAME Joseph /LEFÈVRE/
1 SEX M
1 BIRT
2 DATE 3 MAR 1835
1 FAMC @F4@
1 ADOP
2 DATE 1840
2 FAMC @F4@
3 ADOP WIFE
0 @I8@ INDI
1 NAME Guillaume /DU PONT/
2 NPFX Messire
2 GIVN Guillaume
2 SURN DU PONT
1 SEX M
1 TITL Seigneur de la Bâtie
1 BIRT
2 DATE ABT 1470
1 DEAT
2 DATE INT 1532 (d'après son testament)
1 FAMS @F2@
0 @I9@ INDI
1 NAME Jean-Baptiste /LEFEVRE/
1 SEX M
1 BIRT
2 DATE 14 FEB 1752
2 PLAC Saint-Étienne, 42218, Loire, Auvergne-Rhône-Alpes, France
1 CHAN
2 DATE 2 OCT 2011
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I3@
1 MARC
2 DATE 2 JAN 1774
2 ASSO
3 NOTE Witn : Maître Antoine /GIRAUD/, notaire royal
1 MARR
2 TYPE Mariage religieux
2 DATE 12 JAN 1774
2 PLAC Firminy, 42095, Loire, Auvergne-Rhône-Alpes, France
2 ASSO @I5@
3 RELA Père du marié
3 NOTE Témoin
2 SOUR @S1@
3 PAGE Vue 48
3 QUAY 2
0 @F2@ FAM
1 HUSB @I5@
1 CHIL @I1@
1 MARR
2 TYPE Mariage religieux
2 DATE ABT 1748
0 @F3@ FAM
1 HUSB @I3@
1 WIFE @I4@
1 MARR
2 TYPE Mariage civil
2 DATE 4 MAY 1820
2 PLAC Saint-Étienne, 42218, Loire, Auvergne-Rhône-Alpes, France
0 @F4@ FAM
1 HUSB @I3@
1 WIFE @I6@
1 CHIL @I7@
2 _FREL Adopted
2 _MREL Natural
1 EVEN
2 TYPE Concubinage
2 DATE FROM 1833 TO 1836
1 MARR
2 TYPE Mariage civil
2 DATE 9 APR 1836
0 @S1@ SOUR
1 TITL Registres paroissiaux de Saint-Étienne
1 AUTH Archives départementales de la Loire
1 PUBL 3 E 218/12
1 REFN 3E218
2 TYPE Index de classement
1 REPO @R1@
2 CALN 3 E 218/12
3 MEDI Microfilm
1 NOTE @T4@
0 @R1@ REPO
1 NAME Archives départementales de la Loire
1 ADDR 6 rue Barrouin
2 CONT 42000 Saint-Étienne
2 CITY Saint-Étienne
2 POST 42000
1 PHON 04 77 93 58 78
0 @O1@ OBJE
1 FILE C:\\Users\\Mamie\\Documents\\ELIE\\Photos\\Jean_Baptiste_Lefèvre.jpg
2 FORM jpg
3 TYPE Photo
4 _MODI 8
1 REFN 12
2 TYPE Identité
1 CHAN
2 DATE 12 MAR 2004
1 _BUBL Portrait peint vers 1790,
2 CONC  collection familiale
1 RESN confidential
1 NOTE @T2@
0 @T1@ NOTE Maître tisserand à la manufacture Neyron ; compagnon dès 1775.
1 CONT Reçu maître en 1790 « après chef-d’œuvre ».
0 @T2@ NOTE Portrait conservé chez l’oncle Œillet.
0 @T3@ NOTE Témoin cité dans l'acte : Claude Bœuf, présent « par hazard ».
0 @T4@ NOTE Collection communale, lacunes 1793-1795.
0 TRLR
"""

# --------------------------------------------------------------------------
# 2. Heredis-like en UTF-8 avec BOM (familles XIXe-XXe, unions multiples)
# --------------------------------------------------------------------------
UTF8_BOM = """
0 HEAD
1 SOUR HEREDIS 2024 PC
2 VERS 2024
2 NAME HEREDIS 2024
2 CORP BSD Concept
1 DATE 2 DEC 2026
1 GEDC
2 VERS 5.5.1
2 FORM LINEAGE-LINKED
1 CHAR UTF-8
1 PLAC
2 FORM Town, Area code, County, Region, Country, Subdivision
0 @I1@ INDI
1 NAME Émile /GARNIER/
2 GIVN Émile
2 SURN GARNIER
1 SEX M
1 BIRT
2 DATE 7 JUL 1889
2 PLAC Besançon, 25056, Doubs, Bourgogne-Franche-Comté, France,
1 DEAT
2 DATE 30 SEP 1916
2 PLAC Verdun, 55545, Meuse, Grand Est, France,
2 NOTE Mort pour la France.
1 EVEN
2 TYPE Mobilisation
2 DATE 2 AUG 1914
1 _FIL LEGITIMATE_CHILD
1 FAMS @F1@
0 @I2@ INDI
1 NAME Louise /PERRET/
1 SEX F
1 BIRT
2 DATE 12 DEC 1891
1 FAMS @F1@
1 FAMS @F2@
0 @I3@ INDI
1 NAME Auguste /VUILLEMIN/
1 SEX M
1 FAMS @F2@
0 @I4@ INDI
1 NAME Marcelle /GARNIER/
1 SEX F
1 BIRT
2 DATE 1 JAN 1913
1 FAMC @F1@
0 @I5@ INDI
1 NAME René /VUILLEMIN/
1 SEX M
1 BIRT
2 DATE 15 AUG 1920
1 FAMC @F2@
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I4@
1 MARR
2 DATE 20 APR 1912
2 PLAC Besançon, 25056, Doubs, Bourgogne-Franche-Comté, France,
0 @F2@ FAM
1 HUSB @I3@
1 WIFE @I2@
1 CHIL @I5@
1 MARR
2 DATE 3 JUN 1919
1 DIV
2 DATE 1931
0 TRLR
"""

# --------------------------------------------------------------------------
# 3. ANSEL déclaré et réel
# --------------------------------------------------------------------------
ANSEL = """
0 HEAD
1 SOUR GENEATIQUE
2 VERS 2010
1 GEDC
2 VERS 5.5
2 FORM LINEAGE-LINKED
1 CHAR ANSEL
0 @I1@ INDI
1 NAME François /BÉRAUD/
1 SEX M
1 BIRT
2 DATE 2 FEB 1602
2 PLAC Châlons-en-Champagne
1 OCCU Maître d'école
1 FAMS @F1@
0 @I2@ INDI
1 NAME Hélène /LŒUILLET/
1 SEX F
1 BIRT
2 DATE ABT 1605
2 PLAC Reims
1 NOTE Fille de Noël Lœuillet, marchand drapier ; sœur de Zoë.
1 FAMS @F1@
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 MARR
2 DATE 25 NOV 1627
2 PLAC Sainte-Ménehould
0 TRLR
"""

# 4. ANSEL annoncé mais octets Windows-1252 (erreur classique)
ANSEL_FAUX = ANSEL.replace("1 SOUR GENEATIQUE", "1 SOUR VIEUXLOGICIEL")

# --------------------------------------------------------------------------
# 5. Dates : incertaines, calendriers, textes libres, XVe siècle
# --------------------------------------------------------------------------
DATES = """
0 HEAD
1 SOUR TEST
1 GEDC
2 VERS 5.5.1
2 FORM LINEAGE-LINKED
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Pons /DE MONTFERRAND/
1 SEX M
1 BIRT
2 DATE ABT 1450
1 CHR
2 DATE @#DJULIAN@ 12 MAR 1451
1 DEAT
2 DATE BET 1498 AND 1502
1 BURI
2 DATE AFT 1500
0 @I2@ INDI
1 NAME Catherine /D'ALBON/
1 SEX F
1 BIRT
2 DATE EST 1462
1 DEAT
2 DATE CAL 1530
1 EVEN
2 TYPE Testament
2 DATE INT 1528 (dicté au notaire en mars)
1 RESI
2 DATE FROM 1480 TO 1490
2 PLAC Grenoble
0 @I3@ INDI
1 NAME Claude /BRUN/
1 SEX M
1 BIRT
2 DATE @#DFRENCH R@ 1 VEND 0002
1 DEAT
2 DATE @#DFRENCH R@ COMP 0011
1 CENS
2 DATE BEF 1846
0 @I4@ INDI
1 NAME Marguerite /ROUX/
1 SEX F
1 BIRT
2 DATE (vers la Saint-Jean 1652)
1 DEAT
2 DATE BET @#DJULIAN@ 1570 AND @#DGREGORIAN@ 1590
1 EVEN
2 TYPE Fiançailles
2 DATE 1 JAN 1700/01
0 TRLR
"""

# --------------------------------------------------------------------------
# 6. Balises inconnues à tous les niveaux
# --------------------------------------------------------------------------
UNKNOWN = """
0 HEAD
1 SOUR TEST
1 GEDC
2 VERS 5.5.1
2 FORM LINEAGE-LINKED
1 CHAR UTF-8
1 _ROOT @I1@
0 @I1@ INDI
1 NAME Étienne /CHARVET/
2 _AKA Le Grand
2 SURN CHARVET
1 SEX M
1 _MILT Garde nationale
2 DATE 1848
2 _GRADE Caporal
3 _UNITE 3e compagnie
4 _NOTE2 détail au quatrième niveau
1 BIRT
2 DATE 4 APR 1820
2 _HEURE 4 heures du matin
2 PLAC Vienne
3 _INSEE 38544
1 _COLOR rouge
1 FAMS @F1@
1 NOTE Une note simple
2 _PRIV Y
0 @I2@ INDI
1 NAME Rose /PELLET/
1 SEX F
1 FAMS @F1@
1 _ALIVE N
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 _STAT Married
1 MARR
2 DATE 1845
2 _WITN Pierre Charvet
3 _ROLE frère
1 _UNION Contrat chez Maître Bon
0 @S1@ SOUR
1 TITL Registre matricule
1 _ARCHIVE Archives de l'Isère
2 _COTE 1 R 1234
0 @N1@ NOTE Note partagée avec balise
1 _ORIG import 1998
0 @X1@ _TODO Vérifier la date du mariage
1 _PRIORITY haute
1 _CONC Texte
0 @P1@ _PLAC Vienne
1 _GPS 45.52,4.87
0 TRLR
"""

# --------------------------------------------------------------------------
# 7. Notes longues : CONC/CONT, espaces en tête de CONC, lignes coupées
# --------------------------------------------------------------------------
_LONG = (
    "Extrait du registre : « L'an mil sept cent quatre-vingt-neuf et le "
    "vingt-deuxième jour du mois de juillet, a été baptisé par nous curé "
    "soussigné Jean-Pierre, fils légitime de Benoît Rivoire, laboureur, et de "
    "Claudine Chalaye, son épouse. »"
)
NOTES = f"""
0 HEAD
1 SOUR TEST
1 GEDC
2 VERS 5.5.1
2 FORM LINEAGE-LINKED
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Jean-Pierre /RIVOIRE/
1 SEX M
1 BIRT
2 DATE 22 JUL 1789
2 NOTE {_LONG[:70]}
3 CONC {_LONG[70:140]}
3 CONC {_LONG[140:]}
3 CONT
3 CONT Signé : Rivoire, Chalaye, et le curé.
1 NOTE @N1@
1 NOTE Première ligne d'une note en ligne
2 CONT deuxième ligne
2 CONC  suite avec espace en tête
0 @I2@ INDI
1 NAME Claudine /CHALAYE/
1 SEX F
1 NOTE @N1@
1 NOTE Ligne de note très longue coupée par un vieux logiciel
la suite est sur une ligne sans niveau ni CONT
et encore une ligne
0 @N1@ NOTE Note partagée par deux personnes.
1 CONT Elle doit rester une seule note.
1 CONC  Fin.
0 TRLR
"""

# --------------------------------------------------------------------------
# 8. Unions multiples, adoptions, filiations
# --------------------------------------------------------------------------
UNIONS = """
0 HEAD
1 SOUR TEST
1 GEDC
2 VERS 5.5.1
2 FORM LINEAGE-LINKED
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Louis /MARCHAND/
1 SEX M
1 FAMS @F1@
1 FAMS @F2@
1 FAMS @F3@
0 @I2@ INDI
1 NAME Agathe /SIMON/
1 SEX F
1 DEAT
2 DATE 1801
1 FAMS @F1@
0 @I3@ INDI
1 NAME Victoire /LAURENT/
1 SEX F
1 FAMS @F2@
0 @I4@ INDI
1 NAME Sophie /GIRARD/
1 SEX F
1 FAMS @F3@
0 @I5@ INDI
1 NAME Jacques /MARCHAND/
1 SEX M
1 FAMC @F1@
2 PEDI birth
0 @I6@ INDI
1 NAME Marie /MARCHAND/
1 SEX F
1 FAMC @F2@
2 PEDI adopted
1 ADOP
2 DATE 1810
2 FAMC @F2@
3 ADOP BOTH
0 @I7@ INDI
1 NAME Paul /INCONNU/
1 SEX M
1 FAMC @F3@
2 PEDI foster
1 FAMC @F1@
2 PEDI birth
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I5@
1 CHIL @I7@
1 MARR
2 DATE 1795
0 @F2@ FAM
1 HUSB @I1@
1 WIFE @I3@
1 CHIL @I6@
1 MARR
2 DATE 1803
1 DIV
2 DATE 1809
0 @F3@ FAM
1 HUSB @I1@
1 WIFE @I4@
1 CHIL @I7@
1 MARR
2 DATE 1812
0 TRLR
"""

# --------------------------------------------------------------------------
# 9. Sources, citations, dépôts, médias (CP1252 sans BOM, CHAR absent)
# --------------------------------------------------------------------------
SOURCES = """
0 HEAD
1 SOUR TEST
1 GEDC
2 VERS 5.5
2 FORM LINEAGE-LINKED
0 @I1@ INDI
1 NAME Honoré /BLANC/
1 SEX M
1 BIRT
2 DATE 5 MAY 1801
2 SOUR @S1@
3 PAGE Vue 7/120, acte 14
3 DATA
4 DATE 5 MAY 1801
4 TEXT Le cinq mai mil huit cent un, est né Honoré Blanc…
3 QUAY 3
2 SOUR Témoignage oral de la grand-mère, 1985
1 DEAT
2 DATE 1870
2 SOUR @S2@
3 PAGE f° 23 v°
1 OBJE
2 FILE C:\\Généalogie\\Actes\\naissance_blanc.jpg
2 FORM jpg
2 TITL Acte de naissance
1 OBJE @O1@
0 @S1@ SOUR
1 TITL État civil de Marseille, naissances 1801
1 ABBR EC Marseille N 1801
1 AUTH Archives départementales des Bouches-du-Rhône
1 REPO @R1@
2 CALN 201 E 123
0 @S2@ SOUR
1 TITL Registre des décès de Marseille, 1870
1 REPO @R1@
0 @R1@ REPO
1 NAME Archives départementales des Bouches-du-Rhône
1 ADDR 18-20 rue Mirès
2 CITY Marseille
0 @O1@ OBJE
1 FILE D:\\Photos famille\\Honoré à 60 ans.png
2 FORM png
1 TITL Honoré vers 1860
0 TRLR
"""


def volume(count: int) -> str:
    """Arbre ELIE synthétique de ``count`` personnes (mesures de temps)."""
    rng = random.Random(42)
    surnames = [
        "MARTIN",
        "BERNARD",
        "DUBOIS",
        "THOMAS",
        "ROBERT",
        "RICHARD",
        "PETIT",
        "DURAND",
        "LEROY",
        "MOREAU",
        "FAURE",
        "LEFÈVRE",
    ]
    given_m = ["Jean", "Pierre", "Claude", "Antoine", "Benoît", "François"]
    given_f = ["Marie", "Jeanne", "Anne", "Claudine", "Benoîte", "Françoise"]
    lines = ELIE.strip().split("\n")[:17]
    fam = 0
    for i in range(1, count + 1):
        sex = "M" if i % 2 else "F"
        given = rng.choice(given_m if sex == "M" else given_f)
        year = 1450 + (i * 450) // count
        lines += [
            f"0 @I{i}@ INDI",
            f"1 NAME {given} /{rng.choice(surnames)}/",
            f"2 _UGVN {given}",
            f"1 SEX {sex}",
            f"1 _SOSA {i}",
            "1 BIRT",
            f"2 DATE ABT {year}",
            "2 ASSO",
            f"3 NOTE Witn : {rng.choice(given_m)} /{rng.choice(surnames)}/",
        ]
        if i % 2 == 0:
            fam += 1
            lines.append(f"1 FAMS @F{fam}@")
    for f in range(1, fam + 1):
        lines += [
            f"0 @F{f}@ FAM",
            f"1 HUSB @I{2 * f - 1}@",
            f"1 WIFE @I{2 * f}@",
            "1 MARR",
            "2 TYPE Mariage religieux",
        ]
    lines.append("0 TRLR")
    return "\n".join(lines)


def main() -> None:
    """Écrit tous les fichiers du corpus."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--volume", type=int, default=0)
    args = parser.parse_args()
    CORPUS.mkdir(exist_ok=True)
    write("elie-6.2-ansi-cp1252.ged", ELIE, "cp1252")
    write("heredis-utf8-bom.ged", UTF8_BOM, "utf-8-sig")
    write("ansel-reel.ged", ANSEL, "ansel")
    write("ansel-annonce-cp1252-reel.ged", ANSEL_FAUX, "cp1252")
    write("dates-incertaines.ged", DATES, "utf-8", newline="\n")
    write("balises-inconnues.ged", UNKNOWN, "utf-8", newline="\n")
    write("notes-longues.ged", NOTES, "utf-8")
    write("unions-adoptions.ged", UNIONS, "utf-8", newline="\n")
    write("sources-medias-sans-char.ged", SOURCES, "cp1252")
    if args.volume:
        out = HERE / "corpus-volume"
        out.mkdir(exist_ok=True)
        (out / "elie-volume.ged").write_bytes(
            volume(args.volume).replace("\n", "\r\n").encode("cp1252")
        )


if __name__ == "__main__":
    main()
