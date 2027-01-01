# ADR 0017 : les vidéos tutoriels dans « Aide »

Date : 01/01/2027. Statut : accepté.

## Contexte
Les 20 vidéos tutoriels existaient dans un dossier à part, à copier à la main. Brice veut un lien dans « Aide ». Sa belle-mère travaille seule, parfois sans Internet, et ne sait pas installer un dossier.

## Décision
1. **Les vidéos sont livrées avec Racines**, dans `gramps-web/videos/`, copié dans `dist/videos`. Elles suivent la version installée et se lisent sans Internet. Brice a accepté qu'elles soient publiques avec le dépôt : la famille est inventée.
2. **« Aide » propose d'abord les vidéos de l'écran affiché** (trois au plus), puis « Toutes les vidéos ». La liste est dans `RacinesVideos.js`. « Plus d'outils » a aussi sa tuile.
3. **Elles s'ouvrent dans Racines**, à l'adresse `/apprendre/<vidéo>`. L'écran affiche dans un cadre la page fabriquée par `tools/videos`, la même que celle du dossier à part : une seule page à tenir à jour. Le menu et « ← Accueil » restent visibles ; quitter l'écran arrête la vidéo.
4. **H.264, réglé pour l'écran** (`crf 30`, `veryslow`) : lu par tous les Edge et Chrome sans module à ajouter.

## Écarté
- **YouTube ou un site** : il faut Internet, et de la publicité ou des vidéos sans rapport s'affichent à côté.
- **Télécharger les vidéos au premier clic** : une attente et une panne possible de plus, pour économiser une fois la taille.
- **Une release GitHub à part pour les vidéos** : la recherche de mise à jour lit la dernière release, une release de vidéos l'aurait trompée.
- **Les refaire à chaque construction** : 25 minutes de calcul et un modèle de voix à télécharger.

## Conséquences
- L'installateur grossit de la taille des vidéos (environ 55 Mo).
- Le dépôt garde chaque version d'une vidéo : ne remplacer que celles qui changent.
- `videos.yml` signale une vidéo qui ne correspond plus à l'interface, `racinesVideos.test.js` un titre ou un fichier manquant, `desktop/e2e/videos.mjs` une vidéo qui ne se lit pas.
