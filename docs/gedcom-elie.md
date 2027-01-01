# Le GEDCOM produit par ELIE (MCS-Logiciels)

Recherche du 20/12/2026 dans la documentation de l'éditeur, complétée le
30/12/2026 par l'examen de deux vrais exports d'ELIE 6.3.d3. Ces fichiers sont
privés : ni eux, ni un nom, ni un chiffre qui en vient n'entrent dans le dépôt.
Les exemples ci-dessous sont inventés.

## Ce que montrent de vrais exports (certitude : constatée, ELIE 6.3.d3)

| Sujet | Ce qu'ELIE écrit | Ce qu'en fait Racines |
|---|---|---|
| En-tête | `1 SOUR ELIE (R)`, `2 VERS 6.3.d3`, `GEDC.VERS 5.5`, `1 CHAR ANSI` (octets Windows-1252), `1 LANG FRENCH`, CR+LF | Lu correctement |
| Lieux | `1 PLAC` / `2 FORM Town, Area code, Subdivision, County, Region, Country` dans l'en-tête, et les cases vides écrites : `2 PLAC Blois, , , , ,` | Les cases vides ne s'affichent pas |
| Notes | Selon l'export, texte simple ou code RTF entier (`{\rtf1\ansi…`), découpé en `CONC` et `CONT`, aussi dans `OCCU` | Le RTF redevient du texte ; le rapport d'import dit combien de textes sont concernés |
| Dates républicaines | `@#DFRENCH R@ 29 FRIM An VI`, l'année en chiffres romains, hors norme | Lue comme l'an 6 |
| Parents inconnus | Une fiche `? /?/`, `.. /../` ou `; /,/`, parfois une seule pour plusieurs couples | Gardée, affichée « Nom inconnu » (de même `N /,/`) ; à la réunion de deux arbres, elle cède la place au parent que l'autre arbre nomme, couple par couple |
| Noms annotés | `MOREL OK` (fiche vérifiée par l'utilisatrice), `GALYS OU GALIS` | Gardés tels quels ; la recherche des doublons ignore « OK » et essaie chaque écriture ; la certification aussi (ADR 0020) |
| Prénoms | Séparés par des virgules : `Jean, Baptiste` | Gardés tels quels |
| Âges | `2 HUSB` / `3 AGE` et `2 WIFE` / `3 AGE` sous le mariage | Repris |

## Le logiciel

- ELIE, freeware Windows de MCS (Michel Carré, association de bénévoles),
  créé en 1998. Version de l'utilisatrice : **6.2** (18/05/2020). Version
  courante : 6.3 (depuis le 18/12/2023, mise à jour 6.3.d6 en 2026).
  Sources : [Geneawiki](https://fr.geneawiki.com/wiki/ELIE),
  [site MCS](https://www.mcs-gen.com/index.htm),
  [notes de version 6.3](https://www.mcs-gen.com/evolutions_v63.pdf).

## Ce que dit l'éditeur (certitude : bonne, document officiel)

Source principale : « Spécificités GedCom propres à ELIE » (MCS, décembre
2016, ELIE 6), <https://www.mcs-gen.com/V6/Spécificités_GedCom_propres_à_ELIE.pdf>,
et les pages [ELIE et GedCom](https://www.mcs-gen.com/V6/gedcom_texte.html) et
[gestion des témoins](https://www.mcs-gen.com/V6/gedcom_temoins.html).

| Sujet | Ce qu'ELIE écrit | Ce qu'en fait Racines |
|---|---|---|
| Norme | Le document se réfère à GEDCOM **5.5.1** ; l'import d'ELIE accepte 5.1 à 5.5 | Lecteur 5.5.1 de Gramps |
| Prénom usuel | `2 _UGVN Maurice` sous `NAME`, seulement si ce n'est pas le premier prénom | Ignoré par Gramps → conservé brut, réécrit à l'export |
| Sosa | `_SOSA` (0 à n), numéro Sosa permanent | Événement personnalisé « _SOSA » dans Gramps, réécrit `1 _SOSA n` à l'export |
| Marqueur | `_FLAG` (0 à 3) | idem |
| Sait signer | `_SIGN YES/NO` | idem |
| Dates de fiche | `_CRE` (création), `_GED` (import GEDCOM), seulement en « sauvegarde intégrale » | idem |
| Témoins | `2 ASSO @I1@` **sous l'événement** (niveau 2), `3 RELA`, `3 NOTE` (rôle) ; témoin sans fiche : `2 ASSO` **vide** + `3 NOTE` qui donne son nom | Gramps ne lit `ASSO` qu'au niveau 1 : les témoins sont conservés bruts sous leur événement et réécrits à l'identique. Pas encore transformés en vrais « témoins » Gramps (voir limites) |
| Notes | Notes partagées en fin de fichier, identifiants `@T..@` (`0 @T28@ NOTE`) ; option d'export avec ou sans mise en forme RTF | Repris (notes Gramps). Si la mise en forme RTF est exportée, Racines la retire et garde le texte |
| Professions | `1 OCCU texte` + `2 CONT` (forme note) ou `1 OCCU` + `2 DATE FROM … TO …` + `2 NOTE @T..@` | Repris |
| Unions | `MARR` + `2 TYPE Mariage civil / Mariage religieux` ; `EVEN` + `2 TYPE Concubinage / Hors mariage / Situation inconnue / PACS / Relation incestueuse` ; `2 NOTE HOMO : …` pour une union homosexuelle | Repris (événements typés, note) |
| Médias | `0 @O1@ OBJE` / `1 FILE` / `2 FORM jpg` / `3 TYPE Photo` / `4 _MODI 8` (mode d'affichage 1 à 8), `1 REFN` + `2 TYPE`, `1 _BUBL` (texte des bulles, avec `CONC`), `1 RESN confidential`, `1 NOTE @T..@` | `FILE` repris (chemin adapté, chemin Windows d'origine gardé dans l'attribut « Chemin d'origine du fichier ») ; `TYPE`, `_MODI`, `_BUBL`, `RESN`, `REFN.TYPE` conservés bruts |
| Sources | `SOUR` enregistrement + citation, `QUAY` 0 à 3 ; rubriques « Index de classement » et « Référence de publication » (contournement propre à Geneanet ajouté en 6.3.a2, retiré en 6.3.d5 : **ne concerne pas la 6.2**) | Repris |
| Dépôts | `REPO` avec nom, adresse, téléphone, courriel | Repris |
| Photos et textes | « La norme ne permet pas d'exporter les images ni les biographies texte » : il faut **copier le dossier des photos à part** | À prévoir le jour de l'installation |

## Ce que l'on ne savait pas le 20/12 (en partie réglé par les vrais exports)

- **Jeu de caractères.** Aucune source ne dit ce qu'ELIE 6.2 écrit dans
  `1 CHAR`. Hypothèse la plus probable pour un logiciel Windows de cette
  génération : `ANSI` (Windows-1252). Racines ne fait de toute façon pas
  confiance à la déclaration : il regarde les octets (UTF-8 valide ? sinon
  Windows-1252, ANSEL ou IBM 850 selon les lettres françaises obtenues).
  Sans cette détection, Gramps lirait `ANSI` en Latin-1 et perdrait les
  « œ », « Œ », « ’ » et « € », fréquents dans un arbre français.
- **En-tête.** Valeur exacte de `HEAD.SOUR` (on suppose `ELIE`), de
  `HEAD.GEDC.VERS` (5.5 ou 5.5.1) et présence de `HEAD.PLAC.FORM`.
- **Lieux.** ELIE gère les communes INSEE ; on ignore si le code INSEE est
  écrit dans `PLAC` (sous forme de subdivision) ou ailleurs.
- **Dates.** ELIE affiche le calendrier républicain et connaît « Avant,
  Après, Environ, Entre 2 dates, Période » ; on suppose qu'il écrit les
  formes standard (`@#DFRENCH R@`, `BEF`, `AFT`, `ABT`, `BET … AND`,
  `FROM … TO`). Une date en texte libre serait gardée en date texte.
- **Niveau exact** de `_FLAG`, `_SIGN`, `_SOSA`, `_CRE`, `_GED` (le document
  ne le précise pas ; supposé niveau 1 sous `INDI`). Sans conséquence pour
  Racines : toute balise inconnue est conservée où qu'elle soit.
- **Fins de ligne.** La 6.3.d4b corrige l'*import* de fichiers en LF :
  l'export écrit sans doute CR+LF. Racines accepte CR, LF et CR+LF.
- **Retours d'expérience.** Les fils Geneanet sur ELIE et GEDCOM
  (par ex. <https://www.geneanet.org/forum/viewtopic.php?t=822487>) n'ont pas
  pu être lus (accès refusé au robot). Aucun exemple de fichier ELIE public
  trouvé.

## Conseils pour l'export depuis ELIE (le 27/12)

1. Dans ELIE : export GEDCOM, **toutes les données** (« Copie intégrale »
   si proposée, pour avoir `_CRE`/`_GED`), notes de préférence **sans mise en forme RTF**,
   individus vivants **inclus** (c'est un transfert privé, pas une
   publication).
2. Copier aussi le dossier des photos et documents d'ELIE (les chemins
   `C:\…` du fichier y renvoient).
3. Garder le fichier `.ged` et le dossier ELIE intacts : Racines ne les
   modifie jamais, et une sauvegarde de l'arbre Racines est faite avant
   chaque import.
4. Lancer d'abord l'**analyse** (rien n'est importé) et lire le rapport
   avec l'utilisatrice, puis importer.

## Comment Racines est testé contre ces hypothèses

Fichier `tools/gedcom-bench/corpus/elie-6.2-ansi-cp1252.ged` : imitation au
plus près de ce qui précède (CHAR ANSI, octets Windows-1252 avec « œ » et
« ’ », CR+LF, toutes les balises propres listées, témoins avec et sans
fiche, notes `@T..@`, dates républicaines et du XVe siècle, chemins
Windows). Résultats : voir `tools/gedcom-bench/README.md`.
