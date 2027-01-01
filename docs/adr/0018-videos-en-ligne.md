# ADR 0018 : les vidéos tutoriels en ligne, un lien dans « Aide »

Date : 01/01/2027. Statut : accepté.

## Contexte
Brice veut un lien vers les vidéos tutoriels dans « Aide », sans alourdir le programme. Il accepte qu'elles soient publiques : la famille montrée est inventée.

## Décision
1. **Les vidéos ne sont ni dans l'installateur ni dans les mises à jour.** Elles sont dans le dossier `videos/` du dépôt, que GitHub Pages met en ligne (`.github/workflows/page-videos.yml`) : <https://bbezriche.github.io/racines/>.
2. **« Aide » mène d'abord aux vidéos de l'écran affiché** (deux au plus), puis à « Toutes les vidéos ». La liste est dans `RacinesVideos.js`. La page s'ouvre dans une autre fenêtre : Racines reste où il était.
3. **Une vidéo ouverte depuis « Aide » démarre seule** si le navigateur le permet ; sinon elle attend un clic.

## Écarté
- **Livrer les vidéos avec Racines** : elles se liraient sans Internet, mais chaque mise à jour pèserait environ 60 Mo de plus.
- **YouTube** : des publicités et des vidéos sans rapport s'affichent autour.
- **Une release GitHub à part** : la recherche de mise à jour lit la dernière release, une release de vidéos l'aurait trompée.

## Conséquences
- Il faut Internet. « Aide » le dit sous les liens.
- Une seule page en ligne, celle de `main` : une vidéo peut montrer un bouton que la version installée n'a pas encore. Mettre à jour les vidéos en même temps qu'une version.
- Changer de nom de compte ou de dépôt change l'adresse : elle est dans `RacinesVideos.js`, et les anciennes versions installées garderaient l'ancienne.
- Un fork doit activer Pages (Settings, Pages, Source : « GitHub Actions »).
- Le dépôt garde chaque version d'une vidéo : ne remplacer que celles qui changent.
