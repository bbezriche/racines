# Vidéos tutoriels de Racines

Chaque vidéo est un petit scénario joué **dans la vraie application**, sur l'arbre d'une famille inventée (les Valombre). L'outil filme les écrans, dit le texte avec une voix de synthèse, ajoute les zooms, les cadres et les sous-titres, puis range le tout dans une page. Quand l'interface change, on relance la commande et les vidéos sont à jour.

```sh
node tools/videos/fabriquer.mjs             # toutes les vidéos et la page
node tools/videos/fabriquer.mjs 04 16       # seulement celles-ci
node tools/videos/fabriquer.mjs 04 --apercu # une planche d'images, sans vidéo (1 min)
node tools/videos/fabriquer.mjs --page      # seulement la page
```

## Mettre en ligne

```sh
rsync -a --delete --exclude '*.vtt' tools/videos/sortie/ videos/
node tools/videos/verifier.mjs              # la page et chaque vidéo se lisent
```

Le dossier `videos/` est mis en ligne par `page-videos.yml` à chaque changement sur `main` : <https://bbezriche.github.io/racines/>. Le bouton « Aide » de Racines y mène ([ADR 0018](../../docs/adr/0018-videos-en-ligne.md)) ; la liste des titres et des écrans est dans `gramps-web/src/RacinesVideos.js`. Ne remplacez une vidéo que si elle a vraiment changé : le dépôt garde toutes les anciennes.

Résultat dans `sortie/` : `index.html` (à ouvrir d'un double-clic, sans Internet), une vidéo `.mp4` et ses sous-titres `.vtt` par scénario. `sortie/` et `travail/` ne sont pas versionnés. Comptez environ 15 minutes pour tout refaire sur 4 cœurs.

## Préparer la machine

1. L'interface construite : `cd gramps-web && npm ci && npm run build`.
2. Un Python où `gramps_webapi` fonctionne, donné par `RACINES_PYTHON`.
3. `ffmpeg`, et Playwright avec son Chromium.
4. La voix : un autre Python avec `pip install kokoro-onnx soundfile`, donné par `RACINES_PYTHON_VOIX`. Au premier lancement, `lib/voix.py` télécharge le modèle (environ 300 Mo) dans `~/voix`, ou dans le dossier `RACINES_VOIX`. Ensuite tout est calculé sur la machine : aucun texte n'est envoyé à un service.

`RACINES_APPLICATION=/autre/copie` filme une autre copie du dépôt, par exemple une branche pas encore fusionnée.

## Écrire ou corriger un scénario

Un fichier par vidéo dans `scenarios/`, dont le numéro donne l'ordre. Le plus court à lire est `07-chercher-une-personne.mjs`.

```js
await v.etape('Cliquez sur « Arbre »', 'Dans le menu de gauche, cliquez sur Arbre.', () =>
  v.clic(menu(page, 'tree')))
```

Le premier texte s'affiche sous l'écran, le second est dit et sous-titré. Le geste dure autant que la phrase.

- `v.clic`, `v.taper`, `v.survoler`, `v.entourer`, `v.attendre`, `v.defilerVers` : les gestes (`lib/tournage.mjs`).
- `v.schema` : un arbre dessiné et animé, pour expliquer une idée sans l'écran.
- `v.retenir` : la carte finale. Ses lignes sont reprises sous la vidéo dans la page.
- `arbre` : `{vide}`, `{doublon}`, `{sansPhotos}`… choisit l'arbre de départ.
- `exige` : un fichier de l'application sans lequel la vidéo est sautée (fonction pas encore fusionnée).
- `vignette` : le numéro (à partir de 0, sans compter le titre) de la scène montrée dans la liste. Par défaut, la dernière où l'on clique. `cadrage` change la découpe (largeur:hauteur:x:y).

Une nouvelle vidéo se range dans la page par la liste `PARTIES` de `lib/page.mjs`.

Règles : des personnes inventées seulement (`lib/famille.mjs`), des phrases courtes, un seul geste par étape, et les mots exacts des boutons. Si un bouton change de nom, le scénario s'arrête sur l'étape concernée et laisse une image `travail/<vidéo>/ECHEC.png`.

## Vérifier

```sh
node --test tools/videos/test/*.test.mjs
```

Les tests ne demandent ni application ni voix. Sur GitHub, `videos.yml` rejoue en plus tous les scénarios à chaque demande de fusion qui touche l'interface : une vidéo périmée s'y voit tout de suite. Ensuite, `--planche` donne une image de chaque scène à relire.

## Licences

Voix : modèle Kokoro-82M (Apache 2.0), voix `ff_siwis` issue du corpus SIWIS (CC BY 4.0, Honnet, Lazaridis, Garner et Yamagishi, université d'Édimbourg). Police Inter (OFL). Les portraits sont dessinés par le code.
