# ADR 0004 — Conservation et réexport des balises GEDCOM inconnues

Date : 20/12/2026. Statut : accepté.

## Contexte

Le lecteur GEDCOM de Gramps 6.0 (`gramps/plugins/lib/libgedcom.py`) ignore
toute ligne qu'il ne sait pas classer (`__not_recognized`, `__ignore`,
`__skip_subordinate_levels`, l. 3476-3530) et en recopie le texte dans une
note « GEDCOM import » : rien n'est perdu en silence, mais la structure l'est
et l'export ne réécrit jamais la balise d'origine. D'autres lignes sont
transformées sans message (date réécrite, deuxième `PLAC`, `ADDR` d'un
dépôt…). L'arbre ELIE de l'utilisatrice contient des balises propres
(`_UGVN`, `_SOSA`, `_MODI`…) et des témoins `ASSO` sous les événements, que
Gramps ne lit pas (voir `docs/gedcom-elie.md`). Contrainte : ne pas modifier
le paquet `gramps` installé.

## Décision

1. **Sous-classe, pas de patch** : `RacinesGedcomParser(GedcomParser)`
   (`gramps_webapi/racines/gedcom/importer.py`) redéfinit seulement la
   méthode privée `_GedcomParser__add_msg` pour relever chaque message avec
   son numéro de ligne, sans le recopier dans une note « GEDCOM import ».
   Un test (`test_parser_still_intercepts_gramps_messages`) échoue si une
   montée de version de Gramps renomme la méthode.
2. **Comparaison aller-retour à l'import** : après l'import, un export de
   contrôle est comparé ligne à ligne au fichier d'origine (chemin de
   balises + valeur normalisée). Chaque ligne est classée *reprise*,
   *convertie* (contenu présent sous une autre forme) ou *à conserver*.
3. **Conservation** : les lignes à conserver, avec leur sous-arbre exact,
   vont dans une note de type « Racines : GEDCOM d'origine » rattachée à
   l'objet de leur enregistrement (personne, famille, source, média,
   dépôt ; sans objet pour un enregistrement inconnu de niveau 0). La note
   indique l'emplacement (« ancre ») et, pour une ligne à valeur unique que
   Gramps a réécrite (date, lieu…), la valeur réécrite qu'elle remplace.
4. **Réexport** : l'export GEDCOM 5.5.1 de l'API (accroche `RACINES:` dans
   `api/export.py`) passe par `racines/gedcom/exporter.py` qui retire ces
   notes, remet `1 _TAG x` à la place de `1 EVEN x / 2 TYPE _TAG`, et
   regreffe chaque bloc à son ancre. Une ligne qui remplaçait une valeur
   réécrite par Gramps n'est réécrite que si l'utilisatrice n'a pas modifié
   cette valeur depuis : sa saisie gagne toujours.
5. **Vérification** : un second export compte comme *perdue* toute ligne
   conservée qui ne revient pas ; le rapport le dit en français.

## Conséquences

- Coût : deux exports pendant l'import (≈ 20 s pour 5 000 personnes).
- Les notes « GEDCOM d'origine » sont visibles dans l'interface : le
  frontend doit les replier sous « Données d'origine (ne pas modifier) ».
- Une note modifiée à la main ou endommagée est ignorée à l'export (pas
  d'erreur) ; une personne fusionnée garde ses notes.
- Les témoins ELIE restent des données brutes : leur conversion en vrais
  témoins Gramps (référence d'événement avec rôle) est un chantier séparé.
- Les exports GEDCOM 7 (`gramps-gedcom7`) ne réécrivent pas encore ces
  balises.
