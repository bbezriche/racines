# ADR 0016 : un léger relief sur chaque bouton

Date : 01/01/2027. Statut : accepté.

## Contexte
Brice demande que les boutons soient « un peu en relief », d'après un bouton rouge brillant, mais avec les couleurs d'origine. Pour une débutante, le relief montre aussi ce qui se clique : jusque-là, les entrées du menu et les boutons à icône n'avaient aucun contour.

## Décision
1. **Du blanc et du noir très transparents, rien d'autre.** Un trait clair en haut, un trait sombre en bas, un voile dégradé et une petite ombre. Le milieu du voile est transparent : la couleur du bouton ne change pas. Les valeurs sont des variables de `RacinesTheme.js`, en clair et en sombre, avec un jeu pour les boutons clairs ou sans fond et un pour les boutons remplis de la couleur principale.
2. **Le relief est ajouté aux classes des boutons Material** (`RacinesRelief.js`), une fois, avant le premier affichage. Leur surface est dans leur shadow root, hors de portée des styles des écrans ; les reprendre un par un aurait touché une centaine de fichiers de l'amont et en aurait oublié.
3. **Nos boutons à nous** (tuiles, menu de gauche, pastilles, etc.) prennent `relief` ou `reliefSolid` dans leur règle.
4. **Un bouton appuyé s'enfonce ; un bouton désactivé reste plat.**
5. **Restent plats** : les lignes des listes et des menus déroulants, les onglets, les titres de colonnes, les vignettes de photos et la croix au bout des champs. Ce ne sont pas des boutons aux yeux de l'utilisatrice, et tout mettre en relief ne distinguerait plus rien.

## Conséquences
- Un nouveau bouton Material est en relief sans rien faire. Un `<button>` à nous doit prendre `relief`, écrit après tout raccourci `background`, qui effacerait le voile.
- `desktop/e2e/relief.mjs` parcourt 22 écrans en clair et en sombre et refuse un bouton plat. `test/unit/racinesRelief.test.js` vérifie que le texte garde un contraste d'au moins 4,5 sur tout le voile.
- Le relief se sert de `elementStyles` de Lit : à vérifier à chaque montée de version de Lit ou de `@material/web` (le robot le dira).
- En contraste élevé de Windows, le relief disparaît et les contours du système restent.
