# ADR 0009 : « Afficher tout », l'arbre entier sur une page

Date : 30/12/2026. Statut : accepté.

## Contexte
Brice demande un bouton « Afficher tout » : la totalité des personnes sur une seule et même page, avec zoom. Les six graphiques de Gramps Web partent d'une personne et n'affichent que sa parenté, sur quelques générations. L'arbre d'essai (royal92.ged) a 3 010 personnes, 80 générations, des remariages en chaîne et des mariages entre cousins.

## Décision
1. **Un écran à part** (`/arbre-complet`, `RacinesViewFullTree.js`), ouvert par le bouton « Afficher tout » de l'écran Arbre. L'écran amont n'est modifié que pour ce bouton.
2. **Une requête dédiée** (`GET /api/racines/full-tree`) : la liste des personnes de l'amont renverrait des fiches complètes, bien plus lourdes.
3. **Notre propre disposition** (`RacinesFullTreeLayout.js`, sans dépendance ni accès à la page, donc testable) : chaque personne une seule fois, une rangée par génération, conjoints côte à côte, parents au-dessus de leurs enfants. Les rangées sont calculées par le simplexe de réseau, l'ordre par balayages qui réduisent les croisements, les positions par moindres carrés. Graphviz, déjà embarqué pour le graphique relationnel, n'a pas été retenu : il ne sait ni empiler les fratries ni ranger les familles séparées, ce qui donnerait une page bien plus large que haute.
4. **Dessin dans un canvas** (`RacinesFullTreeCanvas.js`) et non en SVG : une image se redessine en moins de 2 ms avec 3 010 personnes. Le contenu des cartes dépend du zoom (couleur, nom, nom et prénom, puis dates et photo), pour ne jamais afficher de texte illisible.
5. **Fratries empilées** quand une rangée dépasserait 16 personnes : les frères et sœurs sans conjoint ni enfant sont rangés par colonnes de 5 au plus. La page de royal92 a ainsi des proportions proches d'un écran (2,3 pour 1).

## Conséquences
- Un canvas n'est pas lisible par un lecteur d'écran : le champ « Trouver une personne » et le panneau (parents, conjoints, enfants, sous forme de boutons) donnent accès à tout l'arbre au clavier.
- Un conjoint peut être plus bas que ses frères et sœurs si son mariage le relie à une génération plus jeune. Quand deux conjoints ne peuvent pas être sur la même rangée (un homme marié à une veuve puis à la fille de celle-ci), un trait en pointillés les relie.
- Dans un très grand arbre, des lignes se croisent forcément ; elles ont des couleurs différentes d'une famille à l'autre, et un clic sur une personne ne garde en couleur que sa lignée.
