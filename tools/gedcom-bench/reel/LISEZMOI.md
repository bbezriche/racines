# Fichiers GEDCOM réels

Contrairement à `corpus/` (personnes fictives), ces fichiers décrivent des
personnes réelles. Ils servent à éprouver Racines sur de vrais exports de
vieux logiciels, en volume.

| Fichier | Origine | Contenu |
|---|---|---|
| `royal92.ged` | Denis R. Reid, 1992, exporté de PAF 2.2. Copie identique (SHA-256 `f67ea3b5…ae81`) de celle publiée par daml.org et par le dépôt public `arbre-app/public-gedcoms`. L'auteur en autorise la diffusion : « You may make this Royal GEDCOM available to whomever. » | 3 010 membres des familles royales européennes (de l'an 534 à 1992), 1 422 familles, encodage ANSEL, 30 682 lignes. Contient des personnes encore vivantes : idéal pour vérifier leur protection à l'export. |

Particularités de PAF 2.2 que ce fichier exerce : noms collés au nom de
famille (`Henry William Frederick/Windsor/`), nom de famille vide
(`Albert Augustus Charles//`), soulignés à la place des espaces
(`Francis_I`, `Louise of_Savoy`), désignations territoriales dans les
prénoms (`Philip of_Yugoslavia`), enfants numérotés (`Son_2`,
`Twin-Boy_1`), `DIV N` (« pas de divorce »), doubles années
(`12 MAR 1637/1638`).

Épreuves : `tools/gedcom-bench/gros_fichier.py` (API) et
`desktop/e2e/gros_arbre.mjs` (interface), résultats dans
`docs/epreuve-royal92.md`.
