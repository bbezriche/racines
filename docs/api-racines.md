# Contrat d'API Racines (v0.1)

Tous les endpoints sont sous `/api/racines/`, dans le blueprint `gramps_webapi/racines/` enregistré dans l'app. JSON, messages en français. Authentification : JWT habituel de Gramps Web (en mode local, obtenu automatiquement, voir § Mode local).

## Mode local (agent Plateforme)
- Config : `RACINES_LOCAL_MODE = True` (variable d'env `GRAMPSWEB_RACINES_LOCAL_MODE`), `RACINES_LOCAL_SECRET` (généré par le lanceur à chaque démarrage).
- `POST /api/racines/local-login` corps `{"secret": "..."}` → `{"access_token","refresh_token"}` pour l'utilisatrice propriétaire unique. Refusé (403) si le mode local est off, si la requête ne vient pas de 127.0.0.1/::1 (adresse, `Host`, et `Origin` s'il est présent ; `Origin: null` est refusé), ou si le secret est faux.
- Le frontend (fichier `gramps-web/src/RacinesLocalLogin.js`) lit le secret dans `window.__RACINES__.secret` (injecté par le lanceur dans `index.html` servi) et se connecte sans écran de login.
- `GET /api/racines/status` → `{"version","local_mode","tree_name","people_count","last_backup","update_available","busy","operations"}`. `busy` : une requête qui écrit est en cours ; `operations` : leurs libellés (« un import », « une sauvegarde », « une restauration », « une fusion », « un enregistrement »). Le lanceur, dans le même processus, attend leur fin (et celle de la sauvegarde en tâche de fond, `/backup/status`) avant de s'arrêter, 30 min au plus (`racines.operations`).
- `GET /racines/demarrage` (servi par le lanceur, avant l'API ; ADR 0014) → `{"etapes":[{"texte","etat":"attente"|"en-cours"|"fait"|"echec"}],"detail","avancement":0..1,"pret","echec"}`. Tant que `pret` est faux, `/api/…` répond 503. Avec `?affiche=1`, note au journal que l'accueil est à l'écran. Réservé à la boucle locale.

## GEDCOM et migration (agent Données)
- `POST /api/racines/gedcom/analyze` (multipart `file`) → analyse SANS importer : `{"source_software","gedcom_version","charset_detected","people","families","events","sources","media","date_range":{"min","max"},"unknown_tags":[{"tag","count","example"}],"warnings":[...]}`.
- `POST /api/racines/gedcom/import` (multipart `file`) → sauvegarde automatique préalable, import (avec conservation des balises inconnues), renvoie `{"task_id"}` ou le rapport directement : `{"report_id"}`.
- `GET /api/racines/gedcom/reports/<report_id>` → rapport de migration : `{"summary":{"lines_total","kept","converted","kept_as_note","lost"},"by_tag":[{"tag","total","kept","converted","kept_as_note","lost"}],"people_imported","duration_s","warnings":[{"level","message_fr","line"}]}`.
- `GET /api/racines/gedcom/reports` → liste.
- Implémentation (agent Données, 20/12/2026) : `gramps_webapi/racines/gedcom/`. Champs ajoutés au contrat, sans en retirer : `analyze` renvoie aussi `charset_declared` et `preview` (le `summary` du rapport qu'aurait l'import, calculé dans une base en mémoire) ; `warnings` y est la même liste d'objets `{level, message_fr, line}` que dans le rapport. `import` répond 201 `{"report_id","summary","backup_file"}` (import synchrone). Le rapport ajoute `id`, `file_name`, `created_at`, `source_software`, `gedcom_version`, `charset_declared`, `charset_detected`, `backup_file`, `header` (lignes HEAD d'origine). `level` ∈ `info`, `attention`, `erreur`. Erreurs : 400 fichier absent ou vide, 413 trop gros (`RACINES_GEDCOM_MAX_BYTES`, 200 Mo), 422 pas un GEDCOM ou GEDCOM 7, 403 sans droit d'import. Rapports : `RACINES_DATA_DIR/<arbre>/rapports/<id>.json` si défini, sinon `<dossier de l'arbre>/racines/rapports/`. La sauvegarde avant import est une sauvegarde Racines ordinaire (`backup_now(..., reason="avant-import")`, ZIP restaurable depuis l'écran « Sauvegarde ») ; `backup_file` en donne le chemin. Le rapport donne aussi `suggested_home_person` (identifiant Gramps de la personne de plus petit `_SOSA`, sinon de la première personne du fichier) : l'interface en fait la personne de départ si aucune n'est choisie.
- Mise au propre avant l'import (`gedcom/tidy.py`) : les textes RTF d'ELIE deviennent du texte simple et « An VI » devient l'an 6. Ces lignes comptent comme `converted` et le rapport le dit dans `warnings`.
- Import sûr (ADR 0007, revue I2 et I10) : tout l'import tient dans une seule transaction (erreur → 500 `import_failed`, arbre inchangé). Champs de formulaire facultatifs : `if_already_imported` = `replace` | `cancel` ; `source_dir` (dossier du `.ged`, pour retrouver les photos). Si l'arbre n'est pas vide et que le même fichier (SHA-256) a déjà été importé : 409 `{"error":{"type":"already_imported","message","previous_import":{"report_id","file_name","created_at","people_imported"},"choices":["replace","cancel"]}}` ; `cancel` → 200 `{"cancelled": true}` ; `replace` vide l'arbre puis importe. La réponse 201 ajoute `media` : `{"checked","copied","in_place","missing","refused"}` ; le rapport ajoute `file_sha256`, `replaced_previous_import` et `media` (`summary`, `copied`, `missing`, `refused`). En mode local, `POST /api/importers/ged/file` (import amont, sans sauvegarde ni balises inconnues) répond 409 `use_racines_import`.
- L'export GEDCOM 5.5.1 habituel (`/api/exporters/ged/file`) réécrit les balises d'origine conservées (ADR 0004). Les notes de type « Racines : GEDCOM d'origine » sont des données techniques : le frontend doit les replier et les marquer « ne pas modifier ».

## Sauvegarde (agent Fonctions)
Voir `docs/adr/0006-sauvegardes.md` (médias partagés, conservation, restauration).
- `GET /api/racines/backup/settings` / `PUT` : `{"daily": true, "keep": 30, "local_dir": "...", "external_dir": "E:\\" | "E:\\Racines-sauvegardes" | null, "include_media": true}`. Dossiers : chemin absolu, sans `..`, hors dossiers système (422 sinon). Sur le disque externe, Racines écrit dans `<external_dir>\Racines-sauvegardes` (sauf si le dossier s'appelle déjà ainsi). `keep` ne vaut que pour les sauvegardes quotidiennes.
- `POST /api/racines/backup/run` → 201 `{"file","size","created_at","reason","destinations":[...],"counts","warnings"}` ; format 2 : ZIP (`manifeste.json`, `arbre.gramps`, `arbre-gedcom7.ged`) + médias rangés par empreinte dans `racines-medias/` à côté. Corps facultatif :
  - `{"only_if_due": true}` (lanceur, au démarrage) : 200 `{"skipped": true, "last_backup"}` si la dernière sauvegarde a moins de 24 h ou si `daily` est faux ;
  - `{"background": true}` : 202 `{"started", "running": true}`, la sauvegarde se fait en tâche de fond (combinable avec `only_if_due`) ;
  - `{"reason": "manuelle" | "avant-fusion" | "avant-mise-a-jour" | "avant-import"}` (422 sinon), reprise dans le nom du fichier et dans `list`. Une sauvegarde `avant-fusion` de moins de 15 min est réutilisée : 200 avec `"reused": true`.
  - Erreurs : 507 disque presque plein (message en français), 500 autre échec.
- `GET /api/racines/backup/status` → `{"running", "last_backup", "error"}` (sauvegarde en tâche de fond).
- Dossier sur le PC : `RACINES_BACKUP_DIR` s'il est défini (le lanceur y met `…\Racines\sauvegardes`), sinon `RACINES_DATA_DIR/trees/<arbre>/sauvegardes`.
- Pour les autres modules : `racines.backup.backup_now(tree, user_id, reason=...)` (l'import GEDCOM l'appelle avec `avant-import`, l'écran Doublons avec `avant-fusion`) ; `racines.backup.service.last_backup(tree)` fait foi pour `status.last_backup`.
- `GET /api/racines/backup/list` → `[{"file","location": "local"|"external","path","size","valid","created_at","reason","counts","other_tree","tree_name","media_included"}]`, de la plus récente à la plus ancienne (date du manifeste). Toutes les raisons y figurent, dont `avant-import` et `avant-restauration`.
- `POST /api/racines/backup/restore` `{"file": "<nom listé>", "location": "local"|"external"}` → `{"restored","safety_backup","changes","counts","media": {"restored","unchanged","kept_current","missing","refused"},"warnings"}`. 404 nom inconnu ou chemin, 422 sauvegarde abîmée ou incohérente (arbre non modifié), 507/500 si la sauvegarde de sécurité échoue (arbre non modifié).
- `GET /api/racines/backup/drives` → disques amovibles détectés (Windows : lettres de lecteur amovibles ; Linux : /media/*).

## Impression d'une branche
Voir `docs/adr/0010-impression-pdf.md`. Code : `gramps_webapi/racines/printing/`.
- `GET /api/racines/print/preview` → `{"title","file_name","width","height","pages":[...],"images":{clé: "data:image/jpeg;base64,…"},"summary":{"pages","people","generations","living_masked","private_masked","shortened","more"},"per_page","max_per_page"}`. Chaque page a `number`, `title`, `shortened` et `items`, des éléments `rect`, `line`, `text` ou `image` placés en millimètres.
- `GET /api/racines/print/pdf` → les mêmes pages en PDF (`application/pdf`, nom de fichier sans accent).
- Paramètres facultatifs des deux : `certified_color` et `plain_color`, la couleur des cartes certifiées et celle des autres (clé de la palette, vide = blanc). La couleur donnée à une personne passe devant.
- Paramètres, identiques pour les deux routes :
  - `person` : identifiant Gramps de la personne de départ (obligatoire) ;
  - `direction` = `ancetres` (défaut) | `descendants` | `les-deux` ; `side` = `tous` (défaut) | `pere` | `mere`, pour les ancêtres ;
  - `generations` : 0 (défaut, toute la branche) à 100 ; `per_page` : 2 à 20 (défaut 4), ramené à `max_per_page` si les noms devenaient illisibles ;
  - `paper` = `a4` (défaut) | `a3` ; `orientation` = `paysage` (défaut) | `portrait` ;
  - `living` = `masquer` (défaut) | `nom` | `tout` ; `private` = `0` (défaut) | `1` ;
  - `details`, `photos`, `numbers` (Sosa) = `1` (défaut) | `0` ; `title` : 100 caractères au plus.
- Erreurs : 404 personne inconnue, 422 paramètre refusé, 422 `too_many_pages` (plus de 400 pages ou de 20 000 cases). Messages en français.

## Doublons (agent Fonctions)
- `GET /api/racines/duplicates?threshold=0.7&limit=50` → `{"pairs":[{"handle1","handle2","score","reasons_fr":[...]}]}` (algorithme inspiré de l'outil Gramps « Rechercher les doublons » : nom phonétique, dates, lieux, parents, conjoints).
- `POST /api/racines/duplicates/ignore` `{"handle1","handle2"}`. La fusion utilise l'endpoint de fusion existant de Gramps Web.

## Cohérence
Réutiliser l'existant (`/api/trees/<id>/verify` ou équivalent amont) ; le frontend le présente en français simple.

## Arbre complet (« Afficher tout »)
- `GET /api/racines/full-tree?locale=fr` → `{"people":[{"handle","gramps_id","sex","name_given","name_surname","name_suffix"?,"birth"?:{"date"?,"year"?,"place"?,"type"?},"death"?:{…,"age"?,"about"?},"occupation"?,"media"?:{"ref","rect"?}}],"families":[{"handle","father","mother","children":[{"handle","birth"?:false}],"marriage"?:{"date"?,"year"?,"place"?,"type"?}}]}`. Toutes les personnes et tous les liens en une requête (royal92.ged : 0,8 Mo, 0,5 s). `type` n'est là que si un autre événement remplace celui qu'on attend (`Baptism` pour la naissance, `Burial` pour le décès), en anglais comme dans Gramps ; l'interface le traduit. `age` : âge au décès, `about` si les dates sont incomplètes ou incertaines ; absent s'il est impossible (négatif ou plus de 120 ans). `birth: false` : l'enfant n'est l'enfant par la naissance d'aucun des deux parents (adoption…). Si l'arbre vient d'une réunion, la réponse contient aussi `"trees":[{"name"}]` (les arbres de départ, dans l'ordre) et chaque personne `"trees":[0,1]`, les numéros de ceux dont elle vient (absent si rien ne permet de le dire) : ADR 0019. Les fiches privées et leurs liens sont absents pour un compte qui n'a pas le droit de les voir. Module `racines/arbre_complet.py`, écran `/arbre-complet` ; choix techniques : ADR 0009 et 0013.

## Certification des fiches
Voir `docs/adr/0020-certification.md`. Module `racines/certification.py`. La certification est l'attribut « Certifié » de la personne.
- `GET /api/racines/certifications` → `{"people":{"<handle>":{"date","changed":[…]}}}` : seulement les personnes certifiées. `date` : `AAAA-MM-JJ`, ou `null` si l'attribut n'a pas été écrit par Racines. `changed` : ce qui a changé depuis, parmi `nom`, `naissance`, `deces`, `parents`, `unions`, `evenements` ; vide tant que la certification est bonne. Réservé aux comptes qui voient les fiches privées.
- `PUT /api/racines/people/<handle>/certification` → `{"certification":{"date","changed":[]}}` : certifie la fiche telle qu'elle est, pour la première fois ou de nouveau.
- `DELETE /api/racines/people/<handle>/certification` → `{"certification":null}`. Ces deux requêtes demandent le droit de modifier ; 404 si la personne n'existe pas.
- `GET /api/racines/certifications/review` → `{"certified","to_check":[…],"marked_ok":[…]}` : le nombre de fiches certifiées sans rien à revoir, celles à revérifier (avec `changed`), et celles dont le nom finit par « OK » et qui n'ont pas encore de certification. Une personne : `{"handle","gramps_id","name","sex","birth":{"year"?},"death":{"year"?}}`, par nom de famille.
- `POST /api/racines/certifications` `{"handles":[…],"certified":true}` → `{"count"}` : certifie plusieurs fiches en une seule modification, ou retire leur badge avec `"certified": false`. Une personne qui n'est plus dans l'arbre est ignorée ; 422 si `handles` est vide ou mal formé.

## Bulles de l'arbre et suppression d'une personne
Voir `docs/adr/0023-bulles-au-clic-droit.md`. Modules `racines/bulles.py`, `racines/bulles_couleurs.py` et `racines/suppression.py`. La couleur et le petit texte sont les attributs « Couleur de la bulle » et « Texte de la bulle » de la personne.
- `GET /api/racines/bubbles` → `{"people":{"<handle>":{"color"?,"text"?,"occupation"?}}}` : seulement les personnes qui ont l'un des trois. `color` : `or`, `corail`, `rose`, `violet`, `bleu`, `turquoise`, `vert` ou `gris`.
- `PUT /api/racines/people/<handle>/bubble` `{"color"?,"text"?}` → `{"bubble":{…}}`. Une valeur vide retire ; 422 pour une couleur inconnue ou un texte de plus de 60 caractères.
- `GET /api/racines/people/<handle>/essentials` → `{"given","surname","text","birth":{"date","place","place_name"},"death":{…}}`. `date` est une date Gramps, `place` un handle ou `""`.
- `PUT /api/racines/people/<handle>/essentials` : les mêmes champs, seulement ceux qui changent, enregistrés en une seule opération ou pas du tout. Ajoute la naissance ou le décès s'il manquait. 422 pour une date impossible ou un lieu inconnu.
- `GET /api/racines/people/<handle>/deletion?home=<gramps_id>` → `{"name","gramps_id","parents":[…],"partners":[…],"children":[…],"events","media","notes","cut_off","is_home","next"}` : ce qu'entraîne la suppression. `cut_off` : les personnes qui ne seront plus reliées au reste de l'arbre (du côté de la personne de départ, sinon au plus grand morceau). `next` : le proche à montrer ensuite (`{"gramps_id","name"}`), ou `null`.
- `DELETE /api/racines/people/<handle>` → `{"name","transaction"}`. Sauvegarde `avant-suppression-fiche` d'abord (celle de moins de 15 minutes ressert) ; 500 si elle échoue, et rien n'est supprimé. Efface la personne et les événements qui n'appartiennent qu'à elle. `POST /api/transactions/?undo=1` avec `transaction` remet tout.

## Plusieurs arbres (menu « Fichier »)
Voir `docs/adr/0011-plusieurs-arbres.md`. Code : `gramps_webapi/racines/trees/`. Mode local seulement (403 `local_mode_off` sinon), rôle propriétaire. Un arbre : `{"id","name","people","current","opened_at","changed_at","source_file","merged_from"}`. Une réponse avec `tokens` (`access_token`, `refresh_token`) veut dire que l'arbre ouvert a changé : la page garde ces jetons et se recharge.
- `GET /api/racines/trees` → les arbres, l'arbre ouvert en premier.
- `POST /api/racines/trees` `{"name"}` → 201 `{"tree","tokens"}` : arbre vide, ouvert.
- `POST /api/racines/trees/<id>/open` → `{"tree","tokens"}`.
- `PUT /api/racines/trees/<id>` `{"name"}` → l'arbre renommé.
- `DELETE /api/racines/trees/<id>` → `{"deleted","backup"}`, plus `tree` et `tokens` si c'était l'arbre ouvert. Sauvegarde `avant-suppression` d'abord (507/500 si elle échoue : rien n'est supprimé) ; 409 `last_tree` pour le dernier.
- `POST /api/racines/trees/open-file` (multipart `file`, `name` facultatif) → 201 `{"tree","tokens","report_id","summary","people_imported","media"}`. `summary` est `null` hors GEDCOM. 409 `already_open` (`tree`, `choices: ["copy"]`) si ce fichier a déjà son arbre ; `if_already_open=copy` en fait un second.
- Erreurs : 404 arbre inconnu, 422 `tree_refused` (nom vide, trop long ou déjà pris).
- `POST /api/racines/gedcom/import` dans un arbre qui a déjà du monde : 409 `tree_not_empty` (`tree_name`), sauf avec `if_not_empty=add`. Formats acceptés : `.ged`, `.gramps`, `.gpkg`, `.gw`.
- `POST /api/racines/backup/restore` avec la sauvegarde d'un autre arbre : 409 `other_tree` si l'arbre ouvert n'est pas vide ; `"as_new_tree": true` la rouvre à part et renvoie `tree` et `tokens`.
- Le fichier d'un export (`/api/exporters/…/file/processed/…`) porte le nom de l'arbre.

## Lieux sur la carte
Voir l'ADR 0022. Permissions : modifier les fiches et voir les fiches privées. Les positions viennent d'une liste embarquée, rien ne part sur Internet.
- `POST /api/racines/places/locate` : place tous les lieux sûrs. → `{"placed": 12, "to_check": 2}`. Sans effet ni écriture si l'arbre n'a pas changé. Appelé par l'écran de la carte et, côté serveur, après un import, une ouverture ou une réunion.
- `GET /api/racines/places/location` → `{"check": […], "placed": […], "left": […], "areas": […], "own": 3}`. Chaque lieu : `{"handle", "gramps_id", "name", "events", "people": ["Jean MOREL"], "people_total"}`. Dans `check` s'ajoute `options: [{"label", "lat", "long"}]` (vide si le nom est inconnu) ; dans `placed`, `lat`, `long`, `label` et `how` (`name`, `family`, `spelling`, `parent`, `chosen`). `areas` : régions et pays ; `own` : nombre de positions venues du fichier ou saisies à la main.
- `PUT /api/racines/places/location/<handle>` `{"lat", "long", "label"}` : pose le lieu à l'endroit choisi.
- `DELETE /api/racines/places/location/<handle>` : retire le lieu de la carte, et ne plus le demander.
- `POST /api/racines/places/location/<handle>/again` : redemander où est un lieu laissé de côté.
- `GET /api/racines/places/directory?q=wormh` → `[{"label": "Wormhout (Nord)", "lat", "long"}]`, les plus proches de l'arbre d'abord à nom égal.

## Réunir deux arbres
Voir `docs/adr/0012-reunir-des-arbres.md`. Code : `gramps_webapi/racines/reunion/`.
- `POST /api/racines/trees/merge/preview` `{"first","second"}` → `{"first","second","suggested_name","pairs":[{"first","second","score","sure","reasons_fr":[…]}]}`. Une personne : `{"handle","gramps_id","name","sex","birth","death","parents","partners"}` (un parent ou conjoint sans nom, « ? ? », n'est pas listé). Rien n'est écrit.
- `GET /api/racines/trees/<id>/people?q=` → les personnes de ce nom dans un arbre, ouvert ou non.
- `POST /api/racines/trees/merge` `{"first","second","name","pairs":[[handle1, handle2],…]}` → 201 `{"tree","tokens","report"}`. 422 `merge_refused` (réunion impossible, message en français) ou `tree_refused` (nom) ; 500 `merge_failed` : rien n'a changé.
- `GET /api/racines/trees/merge/report` → le bilan de l'arbre ouvert, s'il vient d'une réunion : `{"name","created_at","first","second","people","people_merged","people_added","families_merged","photos_missing","home_person","differences":[{"person","gramps_id","name","what","first","second","kept"}]}`. `kept: null` : les deux valeurs sont gardées.
