# ADR 0019 : « ‹ », « › » et « 100 % » dans le bandeau

Date : 01/01/2027. Statut : accepté. Complète les ADR 0014 et 0016.

## Contexte
Brice demande deux choses dans le bandeau du haut : des boutons « ‹ » et « › » comme dans un navigateur, et un petit bouton « 100 % » avec un curseur vertical qui agrandit ou réduit toute l'application, aussi par Ctrl + molette.

La fenêtre de Racines est une fenêtre Edge sans barre d'outils. Ctrl + molette y réglait déjà le zoom d'Edge, mais une page ne peut ni lire ni changer ce zoom : un bouton n'aurait pas pu suivre la molette.

## Décision
1. **L'application est dans un cadre, et Racines règle le zoom du cadre.** Le lanceur ouvre `/fenetre` (`desktop/fenetre.html`), qui contient un `<iframe>` sur l'application. La propriété CSS `zoom` posée sur un cadre agit comme le zoom du navigateur : l'application voit une fenêtre plus petite ou plus grande. Ses mises en page, ses menus, ses dessins et la position de la souris suivent sans rien modifier.
2. **`RacinesZoom.js` tient le réglage** : 50 à 200 % par pas de 10, gardé dans les réglages de la fenêtre (`racinesZoom`) et appliqué avant le premier affichage. Ctrl + molette : un cran, un pas. Ctrl + « + », « − » et « 0 » marchent aussi. Ctrl + molette n'atteint plus l'arbre ni la carte, qui zooment avec la molette seule. Seul le graphique des durées de vie garde Ctrl + molette pour lui : c'est son unique zoom à la souris.
3. **Le panneau du curseur ne change ni de taille ni de place** pendant qu'on tire (zoom inverse, position en pixels de l'écran). Sinon le curseur fuirait sous la souris.
4. **« ‹ » et « › » suivent l'historique du navigateur** (`RacinesHistory.js`, API Navigation) et sont grisés quand ils ne mènent nulle part. L'historique s'arrête à l'ouverture d'un autre arbre : la même adresse y montrerait quelqu'un d'autre. Pendant la modification d'une fiche, ils s'effacent, comme « Accueil ».
5. **Le zoom déjà réglé dans Edge est repris une fois** (`take_edge_zoom`) : le lanceur le retire du profil de la fenêtre et le donne à Racines. Sinon les deux s'ajouteraient et le bouton mentirait.
6. **Le bandeau fait de la place.** Sous 1 180 px, la case de recherche devient une loupe qui s'ouvre sur toute la largeur ; sous 1 060 px, « Ajouter » perd son libellé. À fort zoom, la bascule clair / sombre et les notifications, puis « Accueil » et les réglages, quittent le bandeau : tous sont aussi dans les menus.

## Écarté
| Idée | Pourquoi |
|---|---|
| `zoom` sur la page elle-même | les seuils d'écran et `100vh` ne suivent pas, la position des menus et des bulles est à corriger une par une |
| Changer la taille des polices | des centaines de tailles en pixels dans l'amont ; les icônes et les dessins ne suivraient pas |
| Piloter Edge (port de débogage, touches simulées, extension) | fragile, et un port de débogage ouvrirait la fenêtre à d'autres programmes |

## Conséquences
- L'adresse `/` ouvre toujours l'application sans cadre : essais, vidéos et navigateur ordinaire. Le bouton « 100 % » n'y est pas, le navigateur a le sien.
- `X-Frame-Options` passe de `DENY` à `SAMEORIGIN` : Racines peut se mettre dans son cadre, un autre site non.
- F5 recharge l'application et garde l'historique ; « Actualiser » du menu d'Edge recharge le cadre, garde la page, mais oublie l'historique.
- Ctrl + P et « Imprimer » passent à 100 % le temps d'imprimer.
- Dans un essai à un autre zoom que 100 %, `locator.click()` de Playwright vise à côté : il ne compte pas le zoom du cadre. Voir `spot` dans `desktop/e2e/bandeau.mjs`.
- `desktop/e2e/bandeau.mjs` joue tout cela à la souris et au clavier, et vérifie 15 écrans à 50, 150 et 200 %. Il tourne en CI dans Chromium, et sous Windows dans le vrai Edge.
