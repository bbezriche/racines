# ADR 0015 : fond de l'écran au choix (couleur, image, photo)

Date : 01/01/2027. Statut : accepté.

## Contexte
Brice demande de pouvoir choisir la couleur du fond dans les réglages, avec plusieurs fonds d'écran proposés et la possibilité d'importer le sien. L'utilisatrice est peu à l'aise avec l'informatique : aucun choix ne doit rendre un texte difficile à lire, et elle ne doit rien avoir à régler pour cela.

## Décision
1. **Deux façons de poser un fond** (`RacinesBackground.js`). Une couleur sur laquelle les textes gardent un contraste de 4,5 devient la couleur de surface de toute l'application. Tout le reste (image, photo, couleur vive) se place derrière l'application, et les textes reçoivent leur propre surface : une feuille sous les pages, des cartes sur l'accueil, un voile sous les arbres.
2. **Le voile est calculé**, pas réglé à la main. Chaque image a un ton le plus sombre et un ton le plus clair (2 % et 98 %). Le voile est le plus léger qui rend les textes lisibles sur les deux. Une image douce reste donc bien visible, une photo très contrastée s'estompe davantage.
3. **Chaque fond proposé a deux versions**, claire et sombre, qui suivent la bascule du thème.
4. **Les images sont dessinées par programme** (`tools/fonds-ecran/`), avec un hasard fixe. Il n'y a aucun droit à demander, et on peut les refaire. Les 24 images et leurs vignettes pèsent 1,5 Mo. Seule celle qui est choisie est chargée, et elles ne sont pas dans le cache du service worker : le démarrage ne change pas.
5. **Les photos restent dans la fenêtre** (IndexedDB, `RacinesPhotos.js`), comme les autres réglages de l'appareil. Racines garde une copie JPEG de 2 560 points au plus, sans la position ni la date écrites par l'appareil photo. Les envoyer au serveur aurait demandé une route de plus et mêlé la décoration aux sauvegardes de l'arbre.
6. **Un seul point d'application** : `applyColors()` dans `theme.js`, déjà appelé au démarrage et à chaque changement de thème. Les écrans ne lisent que des variables CSS, sans effet quand elles ne sont pas posées.

## Conséquences
- Les photos du fond ne sont pas dans les sauvegardes de l'arbre. Sur un nouveau PC, il faut les choisir de nouveau.
- Si la photo choisie a disparu, Racines montre le fond d'origine.
- Rien ne s'imprime, et le fond disparaît dans les thèmes à contraste élevé de Windows.
- Les photos HEIC des iPhone ne sont pas lues par Edge : un message l'explique.
- Un nouvel écran posé dans `grampsjs-pages` reçoit la feuille sans rien faire. `desktop/e2e/fonds.mjs` mesure le contraste de chaque texte sur les pixels affichés derrière lui.
