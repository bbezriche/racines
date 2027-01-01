# ADR 0020 : certifier une fiche

Date : 01/01/2027. Statut : accepté.

## Contexte
L'utilisatrice veut marquer les personnes dont toutes les informations sont sûres à 100 %, et les reconnaître d'un coup d'œil. Parmi les propositions, Brice a choisi le sceau doré à coche et la carte dorée claire. La bande verte ou orange de chaque carte reste, pour que l'on distingue toujours les hommes des femmes.

Une certification n'a de valeur que si elle reste vraie : si la date de naissance change ensuite, la fiche ne doit pas rester dorée en silence.

## Décision
1. **La certification est un attribut « Certifié » de la personne, et rien d'autre.** Pas de fichier à côté ni de table : elle suit donc la fiche dans les sauvegardes, les exports `.gramps` et GEDCOM (`1 FACT` / `2 TYPE Certifié`), la réunion d'arbres, la fusion de doublons et l'historique.
2. **Sa valeur est une date et six empreintes courtes**, une par rubrique (nom, naissance, décès, parents, unions, autres événements) : `2027-01-01 [v1 3fa2b1 90c1de e3b0c4 45707a 016b09 e3b0c4]`. Elle tient sur une ligne de GEDCOM. Comparer les empreintes à la fiche du jour dit quelle rubrique a changé, sans surveiller les modifications ni garder une copie de la fiche.
3. **Racines ne retire jamais le badge tout seul.** Quand une rubrique a changé, la carte redevient blanche avec un sceau creux « ? », et la fiche demande : « Tout est sûr » ou « Retirer le badge ». Revenir à l'ancienne valeur rend la certification.
4. **Ce qui ne change pas le sens ne compte pas** : accents, majuscules, ponctuation, le « OK » ajouté après un nom dans ELIE, un lieu complété (« Blois » devenu « Blois, Loir-et-Cher »), une photo, une note, une source, un enfant ajouté.
5. **Parents et conjoints sont comparés par leur nom**, pas par leur identifiant : réunir deux arbres ou renuméroter ne provoque pas de fausse alerte.
6. **Un attribut écrit autrement** (« Certifié : oui », à la main ou par un autre logiciel) vaut certification, sans suivi. Une version d'empreinte inconnue aussi.
7. **L'attribut est caché dans la fiche** : le bandeau doré dit la même chose en français.
8. **Les certifications ont leur propre requête** (`GET /api/racines/certifications`), gardée en mémoire par la page et relue quand l'arbre change. Les vues existantes n'ont rien de plus à charger.
9. **Le sceau a une forme, pas seulement une couleur** : plein avec une coche, ou creux avec un point d'interrogation. Il se lit donc sans distinguer les couleurs, et les lecteurs d'écran le disent.
10. **La couleur des cartes certifiées se choisit** parmi huit (or par défaut), dans « Personnaliser » et dans « Fiches certifiées ». Ce n'est pas une roue de couleurs : chaque choix a une version claire et une sombre, dont les contrastes sont testés. La palette (`RacinesBubbleColors.js`) est commune avec les couleurs données à la main à une carte. On enregistre le nom de la couleur, jamais son code.
11. **Les fiches notées « OK » dans ELIE se certifient d'un coup**, dans « Plus d'outils », « Fiches certifiées ». Racines montre d'abord la liste, demande confirmation, et permet d'annuler. Il ne le fait pas tout seul à l'import : certifier reste un choix de l'utilisatrice. Le « OK » reste dans le nom.

## Conséquences
- Corriger le nom d'un parent ou d'un conjoint fait revérifier ses enfants et son conjoint : c'est voulu.
- Deux communes de même nom court ne sont pas distinguées par l'empreinte.
- Un export qui masque les personnes vivantes ne dit pas qu'elles sont certifiées.
- Mesures : les 3 010 personnes de royal92.ged certifiées, exportées en GEDCOM puis rouvertes, n'ont aucune fiche à revérifier. La requête prend alors 1,2 s ; elle ne calcule que pour les fiches certifiées.
- La couleur choisie est un réglage de l'appareil, comme les autres couleurs : elle n'est pas dans les sauvegardes.
- Un changement du calcul de l'empreinte demande une nouvelle version (`v2`), sinon toutes les fiches seraient à revérifier.
- L'impression d'une branche ne montre pas le sceau.
- Essais : `tests/test_racines/test_certification.py`, `test/unit/racinesCertification.test.js`, `test/unit/racinesBubbleColors.test.js`, `desktop/e2e/certification.mjs` (en CI).
