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

## Sauvegarde (agent Fonctions)
- `GET /api/racines/backup/settings` / `PUT` : `{"daily": true, "keep": 30, "local_dir": "...", "external_dir": "E:\\Racines-sauvegardes" | null, "include_media": true}`.
- `POST /api/racines/backup/run` → `{"file","size","created_at","destinations":[...]}` ; format : ZIP contenant Gramps XML (.gramps) + GEDCOM 7 + médias.
- `GET /api/racines/backup/list` → liste des sauvegardes. `POST /api/racines/backup/restore` `{"file"}` (sauvegarde de sécurité avant restauration).
- `GET /api/racines/backup/drives` → disques amovibles détectés (Windows : lettres de lecteur amovibles ; Linux : /media/*).

## Doublons (agent Fonctions)
- `GET /api/racines/duplicates?threshold=0.7&limit=50` → `{"pairs":[{"handle1","handle2","score","reasons_fr":[...]}]}` (algorithme inspiré de l'outil Gramps « Rechercher les doublons » : nom phonétique, dates, lieux, parents, conjoints).
- `POST /api/racines/duplicates/ignore` `{"handle1","handle2"}`. La fusion utilise l'endpoint de fusion existant de Gramps Web.

## Cohérence
Réutiliser l'existant (`/api/trees/<id>/verify` ou équivalent amont) ; le frontend le présente en français simple.
