# Banc de fidélité GEDCOM

Mesure, fichier par fichier, ce que devient chaque ligne d'un GEDCOM importé
puis réexporté par Racines. Contrat (`CONSTRAINTS.md`) : **0 ligne perdue
sans trace** et **100 % des balises propriétaires `_xxx` réexportées**.

```sh
PYTHONPATH=gramps-web-api python tools/gedcom-bench/bench.py            # tout le corpus
PYTHONPATH=gramps-web-api python tools/gedcom-bench/bench.py arbre.ged  # un fichier
python tools/gedcom-bench/make_corpus.py [--volume 5000]               # régénérer le corpus
```

Intégré à pytest : `gramps-web-api/tests/test_racines_gedcom_bench.py`
(un test par fichier du corpus, qui échoue à la moindre perte silencieuse).

## Méthode

1. Import Racines (`gramps_webapi/racines/gedcom/importer.py`) dans une base
   SQLite en mémoire : détection de l'encodage réel, lecteur de Gramps,
   comparaison avec un export de contrôle, conservation brute du reste.
2. Export GEDCOM 5.5.1 Racines (export Gramps + réécriture des lignes
   d'origine).
3. Comparaison ligne à ligne normalisée avec le fichier d'origine (chemin de
   balises depuis l'enregistrement + valeur ; espaces, zéros des dates,
   identifiants `@I1@` → `@I0001@`, notes partagées remplacées par leur
   texte).
4. Second tour : l'export est réimporté ; rien ne doit s'y perdre.

Colonnes : *Repris* (identique), *Convertis* (contenu présent sous une autre
forme, ou en-tête du fichier d'origine), *Bruts* (conservés dans une note
« GEDCOM d'origine » et réécrits à l'export), *Perdus* (signalés en erreur
dans le rapport), *Absents export* (introuvables tels quels dans l'export
final), *Silencieux* (absents alors que le rapport les dit présents : doit
valoir 0).

## Corpus (`corpus/`, personnes fictives)

| Fichier | Ce qu'il teste |
|---|---|
| `elie-6.2-ansi-cp1252.ged` | Imitation d'un export ELIE 6.2 (voir `docs/gedcom-elie.md`) : CHAR ANSI, Windows-1252 avec « œ » « ’ », CR+LF, `_UGVN _SOSA _FLAG _SIGN _CRE _GED _MODI _BUBL`, témoins `ASSO` sous les événements (avec et sans fiche), notes `@T..@`, calendrier républicain, XVe siècle, chemins `C:\…`, `RESN`, `REFN/TYPE`, unions multiples, adoption |
| `heredis-utf8-bom.ged` | UTF-8 avec BOM, lieux à 6 niveaux avec virgule finale, remariage, divorce, `_FIL` |
| `ansel-reel.ged` | ANSEL réel (diacritiques combinants, « Œ ») |
| `ansel-annonce-cp1252-reel.ged` | ANSEL annoncé, octets Windows-1252 (erreur classique) |
| `dates-incertaines.ged` | ABT, BEF, AFT, BET…AND, EST, CAL, INT (phrase), FROM…TO, julien, républicain (dont jours complémentaires), date texte, calendriers mêlés, double année 1700/01 |
| `balises-inconnues.ged` | `_xxx` aux niveaux 0 à 4, avec sous-niveaux, dans INDI, FAM, SOUR, NOTE, HEAD, sous un événement, sous un lieu |
| `notes-longues.ged` | CONC/CONT longs, espaces en tête de CONC, note partagée, lignes coupées sans niveau |
| `unions-adoptions.ged` | Trois unions, adoption (`PEDI adopted`, `ADOP`), enfant placé, divorce |
| `sources-medias-sans-char.ged` | Pas de CHAR (Windows-1252 deviné), sources avec PAGE/DATA/TEXT/QUAY, source en ligne, dépôt avec cote, médias en ligne et en enregistrement, chemins `C:\` et `D:\` |
| `torture/TGC551.ged` | Fichier de torture GEDCOM 5.5 public (voir `torture/LISEZMOI.md`) |

## Fichier réel en volume (`reel/`)

`reel/royal92.ged` (PAF 2.2, ANSEL, 3 010 personnes réelles, voir
`reel/LISEZMOI.md`) :

| Fichier | Encodage détecté | Lignes | Repris | Convertis | Bruts | Perdus | Absents export | Silencieux | _xxx réexportées | 2e tour perdus |
|---|---|---|---|---|---|---|---|---|---|---|
| royal92.ged | ASCII (sans accents) | 30682 | 30557 | 6 | 119 | 0 | 0 | 0 | 0/0 | 0 |

Épreuve complète avec le vrai lanceur (import, doublons, cohérence, export
aller-retour, protection des vivants) :

```sh
python tools/gedcom-bench/gros_fichier.py [--gedcom autre.ged] [--rapport mesures.json]
```

## Résultats (20/12/2026, Gramps 6.0.8)

| Fichier | Encodage détecté | Lignes | Repris | Convertis | Bruts | Perdus | Absents export | Silencieux | _xxx réexportées | 2e tour perdus |
|---|---|---|---|---|---|---|---|---|---|---|
| ansel-annonce-cp1252-reel.ged | Windows-1252 (ANSI) | 30 | 23 | 7 | 0 | 0 | 0 | 0 | 0/0 | 0 |
| ansel-reel.ged | ANSEL | 30 | 23 | 7 | 0 | 0 | 0 | 0 | 0/0 | 0 |
| balises-inconnues.ged | UTF-8 | 52 | 26 | 7 | 19 | 0 | 0 | 0 | 22/22 | 0 |
| dates-incertaines.ged | UTF-8 | 50 | 41 | 6 | 3 | 0 | 0 | 0 | 0/0 | 0 |
| elie-6.2-ansi-cp1252.ged | Windows-1252 (ANSI) | 224 | 171 | 18 | 35 | 0 | 0 | 0 | 14/14 | 0 |
| heredis-utf8-bom.ged | UTF-8 avec marque BOM | 68 | 53 | 12 | 3 | 0 | 0 | 0 | 1/1 | 0 |
| notes-longues.ged | UTF-8 | 31 | 23 | 8 | 0 | 0 | 0 | 0 | 0/0 | 0 |
| sources-medias-sans-char.ged | Windows-1252 (ANSI) | 44 | 31 | 12 | 1 | 0 | 0 | 0 | 0/0 | 0 |
| torture/TGC551.ged | ANSEL | 2161 | 1536 | 240 | 385 | 0 | 0 | 0 | 0/0 | 0 |
| unions-adoptions.ged | ASCII (sans accents) | 69 | 63 | 6 | 0 | 0 | 0 | 0 | 0/0 | 0 |
| **TOTAL** | | 2759 | 1990 | 323 | 446 | 0 | 0 | 0 | 37/37 | 0 |

Volume : `make_corpus.py --volume 5000` (60 018 lignes, 5 000 personnes) :
0 perte, 10 000/10 000 balises `_xxx` réexportées, ≈ 22 s import + export
sur le conteneur de développement.

## Limites connues

- Le corpus ELIE est une **imitation** fondée sur la documentation de MCS :
  à rejouer sur le vrai fichier dès qu'il sera disponible
  (`bench.py chemin/vers/arbre.ged`).
- « Converti » repose sur une recherche de la valeur dans l'enregistrement
  exporté et ceux qu'il cite : une valeur courte (< 4 caractères) n'est
  acceptée que sous la même balise. Les lignes converties sont listées par
  `compare.classify` avec leur raison.
- Une ligne conservée dont l'ancre n'est plus retrouvée (structure modifiée
  depuis l'import) est réécrite en fin d'enregistrement.
