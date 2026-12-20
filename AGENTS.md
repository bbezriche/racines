# Racines — consignes pour les agents

Racines est un fork de **Gramps Web** (frontend `gramps-web/`, Lit + Material 3) et **gramps-web-api** (`gramps-web-api/`, Flask), cœur Gramps 6.0.x figé, pensé pour une généalogiste française **débutante en informatique (aisance 1/5)**, sur **un PC Windows, en local**, avec un aidant (Brice) qui assiste à distance et pousse les mises à jour.

Lire avant de coder : `CONSTRAINTS.md`, `docs/adr/`, `docs/v0.1.md`.

## Règles
- Les dossiers `gramps-web/` et `gramps-web-api/` sont des *git subtree* de l'amont (v26.12.1 / v3.27.2). Y modifier le moins possible ; préférer :
  - côté API : le paquet `gramps-web-api/gramps_webapi/racines/` (blueprint et services à nous) ;
  - côté interface : des fichiers nouveaux préfixés `Racines` dans `gramps-web/src/`, et des modifications ciblées commentées `// RACINES:` dans les fichiers amont.
- Chaque modification d'un fichier amont porte le marqueur `RACINES:` (commentaire) pour faciliter les rebases.
- Texte visible : **français**, phrases simples, sans jargon (« Ajouter une personne », pas « Créer un objet Person »). Les chaînes passent par le système de traduction existant.
- Tests obligatoires pour tout ajout (pytest côté API, tests web existants côté frontend). Jamais de test désactivé pour passer au vert.
- Commits atomiques, messages en français, préfixe de domaine : `api:`, `web:`, `desktop:`, `gedcom:`, `docs:`, `ci:`.
