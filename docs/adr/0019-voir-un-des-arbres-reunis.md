# ADR 0019 : voir un seul des arbres réunis, replier la fiche

Date : 01/01/2027. Statut : accepté. Complète les ADR 0009, 0012 et 0013.

## Contexte
Brice demande deux choses pour « Tout l'arbre » :
1. après la réunion de deux arbres, des cases en bas de la page : une seule cochée grise l'autre arbre, les deux cochées montrent tout ;
2. une flèche pour replier la fiche de la personne choisie, sans perdre le choix.

Jusqu'ici, rien ne disait de quel arbre venait une personne une fois la réunion faite.

## Décision
1. **Les origines sont notées à la réunion**, dans `origines.json`, à côté du bilan (`racines/reunion/origins.py`). Une étiquette Gramps sur chaque fiche a été écartée : elle apparaîtrait sur les fiches et dans les exports, et pourrait être effacée par erreur.
2. **Une personne commune vient des deux arbres** : elle reste en couleur dans les deux cas.
3. **Gris, pas caché.** Les personnes gardent leur place ; on voit où un arbre s'attache à l'autre. La recherche, le survol et le clic marchent aussi sur les personnes en gris.
4. **Jamais une page toute grise.** Décocher la dernière case coche l'autre.
5. **Ce qui change ensuite suit.** Une personne ajoutée prend l'origine de ses proches. Deux doublons fusionnés réunissent leurs origines ; seul le renvoi est noté, donc une fusion annulée les rend. La sauvegarde contient le fichier.
6. **Les arbres déjà réunis sont reconnus.** L'arbre réuni garde les identifiants des fiches de départ, et les fiches communes portent la date de la réunion : la comparaison avec les deux arbres de départ suffit. Elle est faite une fois, à la première ouverture de la page.
7. **Trois arbres réunis en deux fois restent trois** : une case pour chacun.
8. **Fiche repliée** : il reste le nom, et l'arbre reprend la place libérée. Elle reste repliée d'une personne à l'autre. « Choisir plusieurs personnes » la rouvre, car c'est elle qui dit quoi faire.

## Vérification
royal92.ged coupé en deux arbres qui se recouvrent (1 700 et 1 811 personnes), puis réunis : 379 personnes communes. Les origines retrouvées sans le fichier sont les mêmes que les origines notées. Parcours à l'écran : `desktop/e2e/fichier.mjs`.

## Conséquences
- Pour un arbre réuni avant cette version, il faut que les deux arbres de départ soient encore sur l'ordinateur. Sinon les cases n'apparaissent pas ; refaire la réunion les donne.
- Un fichier ajouté avec « Importer dans cet arbre » n'est pas une réunion : pas de cases.
- L'export GEDCOM ne contient pas les origines.
