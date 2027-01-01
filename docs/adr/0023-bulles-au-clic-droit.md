# ADR 0023 : les bulles au clic droit et la suppression d'une personne

Date : 01/01/2027. Statut : accepté.

## Contexte
Brice demande de pouvoir changer par un clic droit la couleur et le contenu des bulles de l'arbre, puis de supprimer une personne de la même façon, ou par un bouton de sa fiche, avec une fenêtre qui annonce les conséquences. « Contenu » peut vouloir dire les informations de la personne ou ce que les bulles montrent : le menu propose les deux.

Jusque-là, supprimer passait par le crayon puis la corbeille, et la question était « Supprimer cet objet ? ».

## Décision
1. **La couleur et le petit texte sont deux attributs de la personne**, comme la certification (ADR 0020) : ils suivent la fiche dans les sauvegardes, les exports, la réunion d'arbres et l'historique. L'attribut contient la clé d'une couleur (« bleu »), jamais sa valeur : elle suit le thème clair ou sombre. Les deux sont cachés dans la fiche.
2. **Les huit couleurs sont celles de la certification.** Celle des fiches certifiées n'est pas proposée. Une couleur choisie à la main passe devant elle sur la carte, mais le sceau et le bord restent : une fiche certifiée se reconnaît toujours. Une carte grisée par le filtre des arbres réunis n'est pas colorée.
   **Chaque groupe a aussi sa couleur commune** : les certifiées (le réglage `racinesCertifiedColor` de l'ADR 0020, doré au départ) et les autres (`racinesPlainColor`, sans couleur au départ). Chaque groupe se voit proposer toutes les couleurs sauf celle de l'autre : un badge ne doit jamais devenir invisible de loin. Une fiche « à revérifier » est dans le second groupe. Ce sont des réglages de l'appareil, pas des données de l'arbre. L'ordre est : la couleur de la personne, puis celle de son groupe.
3. **Ce que les bulles affichent est un réglage commun à toutes.** Des bulles de contenus différents se compareraient mal. Toutes ont la hauteur de la plus remplie, pour que les générations restent alignées. Un lieu est réduit à sa commune.
4. **Un clic droit demande, l'écran répond.** La bulle envoie l'événement `racines:bubble-menu` ; un écran qui a le menu le prend, ailleurs le clic droit du navigateur reste. Le même menu s'ouvre au clavier (`Maj + F10` ou la touche Menu) sur la personne choisie, et par un bouton dans « Tout l'arbre ».
5. **Modifier se fait en une seule opération** (`/essentials`) : nom, petit texte, naissance et décès, tout ou rien. Seul ce qui a changé est envoyé ; un baptême qui remplace une naissance inconnue n'est pas pris pour elle.
6. **Une seule fenêtre de suppression**, pour le clic droit, le bouton de la fiche et la corbeille. Le serveur calcule les conséquences sur l'arbre réel : proches nommés, événements effacés, personnes coupées du reste, nouvelle personne de départ. Le bouton prêt à servir est « Annuler ».
7. **La suppression se rattrape deux fois** : « Annuler » pendant trente secondes, qui remet aussi la personne de départ, et une sauvegarde faite juste avant. Sans sauvegarde, pas de suppression. Celle de moins de 15 minutes ressert, comme pour les réunions de fiches.
8. **Les événements qui n'appartiennent qu'à la personne partent avec elle.** Gramps les laisserait seuls dans la base. Un mariage appartient au couple et reste ; les photos et les notes aussi.
9. **Une seule requête à la fois écrit dans un arbre** (`api/write_lock.py`). Colorier deux bulles coup sur coup envoyait deux enregistrements en même temps, et SQLite en refusait un (« database is locked »). Le second attend maintenant la fin du premier, et relit la fiche après lui. Le verrou vaut pour tous les enregistrements de Racines et de Gramps Web, dans un seul processus : c'est le cas sur le PC.

## Conséquences
- L'impression reprend aussi les couleurs des deux groupes dès que l'une des deux a été choisie ; sinon le papier reste blanc.
- L'impression d'une branche reprend les couleurs, sauf pour une « Personne vivante » masquée.
- Un export qui masque les personnes vivantes ne contient pas leur couleur ni leur petit texte.
- La Roue et les Durées de vie n'ont pas de bulles : pas de clic droit.
- Dans « Tout l'arbre », les cartes sont trop petites pour des lignes au choix : le petit texte y est dans l'encart et dans la fiche de droite.
- Les couleurs sont écrites deux fois, dans `RacinesBubbleColors.js` et `bulles_couleurs.py` (pour le papier) ; un essai vérifie qu'elles sont les mêmes.
- Essais : `tests/test_racines/test_bulles.py`, `test_suppression.py`, `test_ecritures_simultanees.py`, `test_printing.py`, `test/unit/racinesBubbles.test.js`, `desktop/e2e/bulles.mjs` (en CI).
