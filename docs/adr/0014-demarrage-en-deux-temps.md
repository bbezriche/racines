# ADR 0014 : démarrage en deux temps, avec écran de chargement

Date : 01/01/2027. Statut : accepté. Complète les ADR 0002, 0003 et 0008.

## Contexte
Brice trouve l'ouverture de Racines « incroyablement lente » et demande une barre de chargement qui détaille les étapes, l'interface principale d'abord, le reste ensuite en temps masqué.

Mesures sur son PC (journaux du 22/12/2026 au 01/01/2027) :

| Situation | Durée | Ce que montre l'écran |
|---|---|---|
| Premier lancement de la journée | 16 à 17 s, plus un temps non mesuré avant la première ligne du journal | rien |
| Lancements suivants | 1,4 à 3 s, plus ce même temps | rien |
| Mise à jour 0.3.1 → 0.3.2 | dont 1 min 42 avant de copier le premier fichier | rien (corrigé en 0.3.2) |

Causes trouvées :
- la fenêtre ne s'ouvrait qu'une fois tout prêt ;
- 2 816 modules Python lus un par un, soit plus de 5 000 ouvertures de fichiers, que l'antivirus de Windows examine toutes après un redémarrage ;
- `racines_version()` chargeait toute l'API avant même la première ligne du journal ;
- alembic relancé à chaque fois dans un second Python, qui rechargeait toute l'API pour constater qu'il n'y avait rien à faire ;
- recherche de mise à jour faite avant d'ouvrir la fenêtre ;
- après chaque installation, la page se chargeait deux fois (le « service worker » de Gramps Web recharge la page quand il change) ;
- l'installateur écrit les fichiers en heure locale : hors du fuseau UTC, chaque `.pyc` était jugé périmé et recompilé au premier lancement ;
- l'installateur demandait à Windows qui utilise chacun des 1 135 `.exe` et `.dll`.

Trois défauts vus dans les mêmes journaux : plantage `WinError 32` sur `instance.json` avec deux clics rapprochés ; Racines qui se ferme aussitôt quand Edge confie sa fenêtre à un autre de ses processus ; 10 s d'attente à la fermeture.

## Décision
1. **Le serveur et la fenêtre d'abord, l'API derrière** (`run()`, `racines_demarrage.BootApp`). Le serveur répond avant que Gramps soit chargé : la page, les fichiers de l'interface et `GET /racines/demarrage` (avancement). Le reste reçoit 503 jusqu'au passage de relais à l'API, sur le même port.
2. **L'écran de chargement est dans la page d'accueil** (`desktop/chargement.html`, mis en place par `build_page`) : un seul chargement, aucun fichier à attendre. La barre compte les modules réellement chargés, rapportés au nombre du lancement précédent. Elle ne recule jamais. Il laisse la place à l'accueil sur l'événement `racines:affiche`, envoyé par `GrampsJs.js`, et au plus tard au bout de 20 s. Il n'apparaît pas quand on recharge la page.
3. **Les écrans en deux temps** (`RacinesPageLoader.js`) : l'accueil vient avec l'application ; l'arbre et les fiches (`RacinesMainPages.js`), puis tous les autres (`RacinesSecondaryPages.js`), se chargent quand la page ne fait rien. Un écran demandé avant est chargé aussitôt. Côté serveur, l'impression PDF, l'ADN et 28 langues de dates suivent trois secondes après (`load_secondary`).
4. **Un seul fichier pour les modules du démarrage** (`racines_paquet.py`, construit par `windows/faire_paquet.py` après un vrai démarrage). Les modules gardent leur vrai chemin ; un paquet absent, abîmé ou d'une autre version de Python est ignoré. `RACINES_SANS_PAQUET=1` le désactive.
5. **Alembic seulement s'il a quelque chose à faire** : la migration inscrite dans la base est comparée à la dernière livrée. Au moindre doute, alembic tranche.
6. **La recherche de mise à jour se fait pendant la préparation.** La question arrive quand l'arbre est prêt ; après « Oui », la fenêtre se ferme, et se rouvre si la mise à jour est abandonnée.
7. **Plus de service worker en mode local.** Il sert à un site distant et consulté hors ligne ; ici le serveur est sur le même PC. La page retire l'ancien et son cache. Les fichiers au nom unique sont gardés par Edge sans être redemandés.
8. **Installation** : `.pyc` sans contrôle de date (`unchecked-hash`), et recherche des programmes ouverts limitée à Python (`CloseApplicationsFilter`).
9. **pywebview retiré** du lanceur : jamais livré (ADR 0003), il attendait la fin de la préparation.

## Résultats
Même machine Linux, même arbre (royal92, 3 010 personnes), du lancement à l'écran, deux séries de trois :

| | Avant | Après |
|---|---|---|
| Première image | 2,2 à 2,5 s | 0,13 à 0,20 s |
| Accueil affiché | 2,2 à 2,5 s | 1,1 à 1,2 s |
| Interface à lire avant l'accueil | 4,2 Mo | 2,1 Mo |
| Fichiers ouverts au démarrage | 5 321 | 1 278 avec le paquet |

Sous Windows (machine de GitHub, Python livré, arbre vide), du lancement à l'écran :

| | Écran de chargement | Accueil |
|---|---|---|
| Sans paquet, premier lancement puis suivant | 0,95 s puis 0,36 s | 7,5 s puis 2,5 s |
| Avec paquet | 0,51 s puis 0,39 s | 5,1 s puis 2,1 s |
| Avec la vraie fenêtre Edge, profil neuf puis suivants | 4,1 s puis 0,6 s | 8,4 s puis 2,3 s |

La mesure « sans paquet » passe en premier, fichiers moins présents en mémoire : elle grossit un peu l'écart du premier lancement. Après installation dans le fuseau de Paris, 0 module recompilé ; la recherche des programmes ouverts porte sur 2 fichiers et prend 6 millisecondes (1 min 42 pour 1 135 fichiers chez Brice).

Ces bancs ne reproduisent pas le premier lancement de la journée sous Windows. Le journal dit désormais « Écran de chargement affiché » et « Accueil affiché », en secondes après le clic : c'est la mesure à suivre chez l'utilisatrice.

### Essais, gardés ou non
| Idée | Mesure | Verdict |
|---|---|---|
| Imports tardifs (OAuth, webpush, requests, yclade, fpdf, fontTools) | 2 816 → 1 937 modules | gardé |
| Langues de dates différées | environ 0,2 s | gardé |
| Alembic évité | 0,46 s (second Python compris) | gardé |
| Paquet de modules | 5 321 → 1 278 ouvertures ; temps inchangé sous Linux, disque en mémoire (0,94 à 1,04 s dans les deux cas) | gardé pour Windows, comparé en CI avec et sans |
| Séparer les écrans sans toucher à l'aperçu des fiches | 4,2 → 3,0 Mo seulement : l'aperçu ramenait la carte et toutes les fiches | complété : aperçu chargé avec les écrans principaux, 2,1 Mo |
| Compiler le lanceur à part | 0,012 s à gagner | abandonné |
| Dates des fichiers en UTC dans l'installateur | inutile avec `unchecked-hash` | abandonné |

## Conséquences
- Modifier un `.py` de l'installation à la main n'a plus d'effet tant que son `.pyc` est là : supprimer le `.pyc` et lancer avec `RACINES_SANS_PAQUET=1`.
- Un nouvel écran s'importe dans `RacinesMainPages.js` ou `RacinesSecondaryPages.js` ; `racinesPageLoader.test.js` le vérifie, et refuse que l'accueil ramène la carte ou les fiches.
- `test_run_opens_window_before_the_backup` et `mise_a_jour.py` attendent le nouvel ordre : fenêtre d'abord, mise à jour ensuite. Ce qu'ils protègent n'a pas changé (la sauvegarde ne retarde rien, rien ne s'installe sans « Oui » ni signature).
- Garde-fous en CI : `desktop/e2e/demarrage.mjs` (un seul chargement, barre qui avance, budgets) sous Linux et Windows, `demarrage_edge.py` avec la vraie fenêtre Edge, et aucun module recompilé après l'installation dans le fuseau de Paris.
