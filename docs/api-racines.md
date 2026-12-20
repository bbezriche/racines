# Contrat d'API Racines (v0.1)

Tous les endpoints sont sous `/api/racines/`, dans le blueprint `gramps_webapi/racines/` enregistré dans l'app. JSON, messages en français. Authentification : JWT habituel de Gramps Web (en mode local, obtenu automatiquement, voir § Mode local).

## Mode local (agent Plateforme)
- Config : `RACINES_LOCAL_MODE = True` (variable d'env `GRAMPSWEB_RACINES_LOCAL_MODE`), `RACINES_LOCAL_SECRET` (généré par le lanceur à chaque démarrage).
- `POST /api/racines/local-login` corps `{"secret": "..."}` → `{"access_token","refresh_token"}` pour l'utilisatrice propriétaire unique. Refusé (403) si le mode local est off, si la requête ne vient pas de 127.0.0.1/::1, ou si le secret est faux.
- Le frontend (fichier `gramps-web/src/RacinesLocalLogin.js`) lit le secret dans `window.__RACINES__.secret` (injecté par le lanceur dans `index.html` servi) et se connecte sans écran de login.
- `GET /api/racines/status` → `{"version","local_mode","tree_name","people_count","last_backup","update_available"}`.

## GEDCOM et migration (agent Données)
- `POST /api/racines/gedcom/analyze` (multipart `file`) → analyse SANS importer : `{"source_software","gedcom_version","charset_detected","people","families","events","sources","media","date_range":{"min","max"},"unknown_tags":[{"tag","count","example"}],"warnings":[...]}`.
- `POST /api/racines/gedcom/import` (multipart `file`) → sauvegarde automatique préalable, import (avec conservation des balises inconnues), renvoie `{"task_id"}` ou le rapport directement : `{"report_id"}`.
- `GET /api/racines/gedcom/reports/<report_id>` → rapport de migration : `{"summary":{"lines_total","kept","converted","kept_as_note","lost"},"by_tag":[{"tag","total","kept","converted","kept_as_note","lost"}],"people_imported","duration_s","warnings":[{"level","message_fr","line"}]}`.
- `GET /api/racines/gedcom/reports` → liste.
- Implémentation (agent Données, 20/12/2026) : `gramps_webapi/racines/gedcom/`. Champs ajoutés au contrat, sans en retirer : `analyze` renvoie aussi `charset_declared` et `preview` (le `summary` du rapport qu'aurait l'import, calculé dans une base en mémoire) ; `warnings` y est la même liste d'objets `{level, message_fr, line}` que dans le rapport. `import` répond 201 `{"report_id","summary","backup_file"}` (import synchrone). Le rapport ajoute `id`, `file_name`, `created_at`, `source_software`, `gedcom_version`, `charset_declared`, `charset_detected`, `backup_file`, `header` (lignes HEAD d'origine). `level` ∈ `info`, `attention`, `erreur`. Erreurs : 400 fichier absent ou vide, 413 trop gros (`RACINES_GEDCOM_MAX_BYTES`, 200 Mo), 422 pas un GEDCOM ou GEDCOM 7, 403 sans droit d'import. Rapports : `RACINES_DATA_DIR/<arbre>/rapports/<id>.json` si défini, sinon `<dossier de l'arbre>/racines/rapports/`. La sauvegarde avant import est une sauvegarde Racines ordinaire (`backup_now(..., reason="avant-import")`, ZIP restaurable depuis l'écran « Sauvegarde ») ; `backup_file` en donne le chemin. Le rapport donne aussi `suggested_home_person` (identifiant Gramps de la personne de plus petit `_SOSA`, sinon de la première personne du fichier) : l'interface en fait la personne de départ si aucune n'est choisie.
- Import sûr (ADR 0007, revue I2 et I10) : tout l'import tient dans une seule transaction (erreur → 500 `import_failed`, arbre inchangé). Champs de formulaire facultatifs : `if_already_imported` = `replace` | `cancel` ; `source_dir` (dossier du `.ged`, pour retrouver les photos). Si l'arbre n'est pas vide et que le même fichier (SHA-256) a déjà été importé : 409 `{"error":{"type":"already_imported","message","previous_import":{"report_id","file_name","created_at","people_imported"},"choices":["replace","cancel"]}}` ; `cancel` → 200 `{"cancelled": true}` ; `replace` vide l'arbre puis importe. La réponse 201 ajoute `media` : `{"checked","copied","in_place","missing","refused"}` ; le rapport ajoute `file_sha256`, `replaced_previous_import` et `media` (`summary`, `copied`, `missing`, `refused`). En mode local, `POST /api/importers/ged/file` (import amont, sans sauvegarde ni balises inconnues) répond 409 `use_racines_import`.
- L'export GEDCOM 5.5.1 habituel (`/api/exporters/ged/file`) réécrit les balises d'origine conservées (ADR 0004). Les notes de type « Racines : GEDCOM d'origine » sont des données techniques : le frontend doit les replier et les marquer « ne pas modifier ».

## Sauvegarde (agent Fonctions)
- `GET /api/racines/backup/settings` / `PUT` : `{"daily": true, "keep": 30, "local_dir": "...", "external_dir": "E:\\Racines-sauvegardes" | null, "include_media": true}`.
- `POST /api/racines/backup/run` → `{"file","size","created_at","destinations":[...]}` ; format : ZIP contenant Gramps XML (.gramps) + GEDCOM 7 + médias. Corps facultatif : `{"only_if_due": true}` (lanceur, au démarrage : 200 `{"skipped": true, "last_backup"}` si la dernière sauvegarde a moins de 24 h) ; `{"reason": "manuelle" | "avant-fusion" | "avant-mise-a-jour" | "avant-import"}` (422 sinon), reprise dans le nom du fichier et dans `list`. Dossier : `RACINES_BACKUP_DIR` s'il est défini (le lanceur y met `…\Racines\sauvegardes`), sinon `RACINES_DATA_DIR/trees/<arbre>/sauvegardes`.
- Pour les autres modules : `racines.backup.backup_now(tree, user_id, reason=...)` ; `racines.backup.service.last_backup(tree)` fait foi pour `status.last_backup`.
- `GET /api/racines/backup/list` → liste des sauvegardes. `POST /api/racines/backup/restore` `{"file"}` (sauvegarde de sécurité avant restauration).
- `GET /api/racines/backup/drives` → disques amovibles détectés (Windows : lettres de lecteur amovibles ; Linux : /media/*).

## Doublons (agent Fonctions)
- `GET /api/racines/duplicates?threshold=0.7&limit=50` → `{"pairs":[{"handle1","handle2","score","reasons_fr":[...]}]}` (algorithme inspiré de l'outil Gramps « Rechercher les doublons » : nom phonétique, dates, lieux, parents, conjoints).
- `POST /api/racines/duplicates/ignore` `{"handle1","handle2"}`. La fusion utilise l'endpoint de fusion existant de Gramps Web.

## Cohérence
Réutiliser l'existant (`/api/trees/<id>/verify` ou équivalent amont) ; le frontend le présente en français simple.
