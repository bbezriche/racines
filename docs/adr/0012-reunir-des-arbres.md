# ADR 0012 : réunir deux arbres

Date : 30/12/2026. Statut : accepté.

## Contexte
Brice demande de réunir plusieurs arbres : l'utilisatrice en a un pour chacun de ses parents. Les deux ont au moins une personne en commun (elle), souvent aussi ses parents, ses frères et sœurs.

| Solution | Défaut |
|---|---|
| Importer le second fichier dans le premier arbre, puis traiter les doublons | chaque personne commune est en double, les familles aussi ; tout est à refaire à la main, et le premier arbre est modifié |
| Relier les arbres sans les réunir | aucun écran de Gramps ne sait suivre un lien d'une base à l'autre |
| **Créer un troisième arbre** | un peu de place sur le disque |

## Décision
1. **Un troisième arbre.** Les deux premiers sont seulement lus. Si le résultat ne plaît pas, on le supprime et on recommence.
2. **Reconnaître avant de réunir** (`racines/reunion/matching.py`). La comparaison des noms, dates, lieux et parents est celle des doublons. La famille sert ensuite : si une personne est reconnue des deux côtés, son père de l'un et son père de l'autre le sont aussi, même quand une fiche est presque vide.
3. **Elle décide.** Les personnes sûres sont réunies sauf avis contraire ; les hésitations sont montrées en premier et, sans réponse, restent séparées. Elle peut indiquer elle-même une personne commune. Dans le doute, Racines préfère laisser un doublon, qui se corrige en deux clics, à une réunion de trop, pénible à défaire.
4. **Compléter sans rien jeter** (`racines/reunion/union.py`). La fiche du premier arbre est complétée par celle du second. Quand elles se contredisent, les deux valeurs restent sur la fiche et le bilan le dit. Lieux, sources, dépôts et photos identiques ne sont pas répétés.
5. **Tout ou rien.** L'écriture tient dans une seule transaction. Au moindre problème, le nouvel arbre est effacé.
6. **Refus des impossibilités.** Une personne ne peut pas être réunie à deux autres, ni devenir son propre ancêtre.
7. **Deux arbres à la fois.** Pour trois, on réunit le résultat avec le troisième.
8. **Les habitudes de saisie ne sont pas des différences.** « MOREL OK », « GALYS OU GALIS », une commune à une lettre près ou sans son département, une date républicaine et sa date grégorienne : même personne, même lieu, même jour. Une autre écriture du lieu est signalée une seule fois.
9. **« ? ? » n'est personne.** Une fiche sans nom et sans rien d'autre cède la place au parent que l'autre arbre nomme, famille par famille. La même fiche « ? ? » sert souvent à plusieurs couples : la réunir à une seule femme ferait d'elle la mère de tous.

## Vérification
royal92.ged ouvert deux fois (3 010 personnes chacun) : 2 915 personnes retrouvées, 2 747 sûres, aucune fausse réunion. Recherche : 10 à 17 s ; réunion : 6 s environ. Le parcours à l'écran est dans `desktop/e2e/fichier.mjs`, avec deux arbres inventés (`desktop/e2e/arbres/`) où deux femmes portent le même nom.

## Conséquences
- Une modification faite ensuite dans un des arbres de départ n'arrive pas dans l'arbre réuni. Le bilan et la notice disent de continuer dans le nouvel arbre.
- L'arbre réuni s'ouvre sur la personne commune qui a le plus d'ancêtres : on voit les deux branches du premier coup d'œil.
