# Liste des communes et villages

`fabriquer.py` produit `gramps-web-api/gramps_webapi/racines/lieux/communes.tsv.gz`, la liste qui place les lieux de l'arbre sur la carte (ADR 0022). À refaire une fois par an au plus, ou pour ajouter un pays. Environ une minute, sans dépendance.

## Sources
Dans un même dossier :

| Fichier | Où | Licence |
|---|---|---|
| `allCountries.zip`, `alternateNamesV2.zip` | <https://download.geonames.org/export/dump/> | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.fr), citer GeoNames |
| `communes.json`, `departements.json` | paquet npm `@etalab/decoupage-administratif`, dossier `data/` | [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/), d'après l'INSEE |

Version embarquée : GeoNames du 01/10/2026 (SHA-256 `feb2ac2a61e9a242e76df4dccfea8708bbe5665d523a9b372ddc946372b4e892` et `e10545b77cbbfa44f9961ff337cd391f731e26c26b50b43862d865f65aaab177`) et `@etalab/decoupage-administratif` 6.1.0.

La mention de GeoNames est affichée en bas de l'écran « Lieux sur la carte » : ne pas la retirer.

## Commande
```
python tools/lieux/fabriquer.py --dossier /chemin/des/sources
cd gramps-web-api && python -m pytest tests/test_racines/test_lieux_moteur.py
```
