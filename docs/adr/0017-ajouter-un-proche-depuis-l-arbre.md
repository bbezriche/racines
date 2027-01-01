# ADR 0017 : modifier une fiche et ajouter un proche depuis l'arbre

Date : 01/01/2027. Statut : accepté.

## Contexte
En modification, chaque personne de l'arbre avait un seul « + », qui proposait père, mère, enfant et conjoint. Brice demande d'y ajouter « modifier la fiche » et « frère ou sœur », et trois petits « + » sur la carte : à gauche un descendant, à droite un ascendant, en haut un frère, une sœur ou un conjoint.

## Décision
1. **Les petits « + » suivent le dessin de l'arbre.** En colonnes, les enfants sont à gauche et les parents à droite. Quand l'arbre est en rangées (graphique relationnel, ou « Sens de l'arbre » vertical), les parents sont en haut, les enfants en bas, et frère, sœur ou conjoint à droite. Un « + » reste ainsi toujours du côté où la personne ajoutée apparaîtra.
2. **Un côté est une ligne de `SIDES`** (`RacinesAddRelative.js`) : changer ce que propose un « + » revient à changer sa liste.
3. **Un seul choix possible ouvre la fiche à remplir**, sans fenêtre intermédiaire : c'est le cas à gauche, et à droite quand il ne manque qu'un parent. Le « + » des parents disparaît quand les deux sont connus.
4. **Un frère ou une sœur est un enfant de la même famille** : Gramps n'a pas d'autre lien. Si les parents sont inconnus, une famille sans parents est créée ; le père ou la mère ajoutés ensuite y entrent et valent pour tous. Le GEDCOM l'exprime très bien (une `FAM` avec seulement des `CHIL`).
5. **Relier une personne déjà présente ne la change jamais de parents.** Si elle seule en a, c'est l'autre qui la rejoint ; si les deux ont des parents différents, Racines refuse et l'explique. Les demi-frères passent par le « + » du parent commun.
6. **Le genre est déjà choisi** pour un père, une mère, un frère ou une sœur. Il ne l'est pas pour un conjoint ou un enfant. Le nom de famille n'est jamais deviné.
7. **Un message confirme chaque ajout**, avec « Voir dans l'arbre » : l'arbre des ascendants ne montre ni les frères et sœurs ni les conjoints, et l'ajout semblerait perdu.

## Conséquences
- Les petits « + » mesurent 16 px et réagissent sur 28 px, moins que les 44 px de `CONSTRAINTS.md` : plus grands, ils se toucheraient d'une carte à l'autre. Le zoom les agrandit, et la fenêtre du « + » du coin donne les mêmes choix avec de grands boutons. Ils marchent au clavier et disent ce qu'ils font au survol.
- « Modifier la fiche » quitte l'arbre pour la fiche, en modification. « Afficher dans l'arbre » y ramène.
- Essai : `desktop/e2e/proches.mjs` (en CI), qui relit chaque famille enregistrée.
