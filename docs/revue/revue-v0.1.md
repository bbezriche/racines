# Revue de code Racines v0.1

Relecture indépendante en lecture seule du diff `f8504585..HEAD` (commit `4162dda7`) : modules `gramps_webapi/racines/`, accroches `RACINES:`, `gramps-web/src/Racines*.js` et vues associées, `desktop/racines_launcher.py`, `desktop/windows/`, `.github/workflows/build-windows.yml`. Les captures et le corpus GEDCOM n'ont pas été relus. Aucun test n'a été exécuté. Chaque constat a été vérifié dans le code. Ceux qui dépendent du comportement de Windows ou d'une bibliothèque, sans test possible ici, portent la mention « plausible » ou « très probable ».

**Verdict : DEMANDE DE CORRECTIONS.** 2 bloquants, 11 importants, 13 mineurs.

---

## Bloquants

### B1. Toute sauvegarde échoue probablement sous Windows (`os.fsync` sur un fichier ouvert en lecture seule)

- `gramps-web-api/gramps_webapi/racines/backup/service.py:323-324`
  ```python
  with open(partial, "rb") as f:
      os.fsync(f.fileno())
  ```
- **Défaillance (très probable, à confirmer sur Windows) :** sous Windows, `os.fsync` appelle `_commit()`, donc `FlushFileBuffers`. Cette fonction exige un handle ouvert en écriture ; sur un fichier ouvert en `"rb"`, elle échoue (`OSError [Errno 9] Bad file descriptor`). `_write_zip` supprime alors le `.part` et relève l'erreur. En cascade :
  - pas de sauvegarde quotidienne (`launcher:1064-1065` se contente de journaliser) ;
  - toute fusion de doublons est annulée (« La sauvegarde de sécurité a échoué », `RacinesViewDuplicates.js:371-384`) ;
  - toute restauration est refusée, car la sauvegarde de sécurité `run_backup` (`service.py:559`) lève `OSError`. L'utilisatrice ne peut plus revenir en arrière ;
  - la mise à jour s'installe quand même, sans sauvegarde (voir I5).
- **Pourquoi la CI ne le voit pas :** sous Windows, la CI ne lance que `smoke_test.py`. Ce test ne vérifie pas que la sauvegarde de démarrage a réussi, et il est lancé sans appeler `/backup/run`. Les tests de sauvegarde ne tournent que sous Linux, et la CI ne les lance même pas (voir I11).
- **Correction :** faire le `fsync` sur le handle d'écriture avant sa fermeture. Ouvrir le fichier avec `open(partial, "wb")` puis `zipfile.ZipFile(f, "w")`, et appeler `f.flush(); os.fsync(f.fileno())` avant `close`. À défaut, rouvrir en `"r+b"`. Ajouter à `smoke_test.py` un `POST /api/racines/backup/run` suivi d'une restauration, avec contrôle du code 201/200. Ce test tourne sur `windows-latest`.

### B2. La rotation « garder 30 » mélange toutes les sauvegardes et efface les points de retour utiles, y compris sur le disque externe

- `service.py:366-384` (`rotate`), `service.py:450` et `456` (rotation locale puis externe après chaque sauvegarde), `RacinesViewDuplicates.js:371-376` (une sauvegarde complète, sans raison, avant **chaque** fusion), `service.py:559` (avant chaque restauration).
- **Défaillance :** les sauvegardes quotidiennes, celles d'avant fusion, celles d'avant restauration et les sauvegardes manuelles forment une seule file de `keep` = 30 fichiers. Scénario : après un import qui a créé des doublons, l'utilisatrice fusionne 35 paires dans l'après-midi (la page en propose 50). La 31e fusion supprime la dernière sauvegarde quotidienne d'avant les fusions. Le soir, elle s'aperçoit que deux personnes distinctes ont été réunies (la fusion de familles peut aussi supprimer des personnes) : l'état d'avant la session n'existe plus nulle part. La même rotation s'applique sur le disque externe (`service.py:456`), qui sert justement de copie de secours. Les sauvegardes de fusion n'ont pas de raison (`{}` envoyé), donc on ne peut pas les distinguer dans la liste.
- **Correction :**
  1. Envoyer `reason: "avant-fusion"` et faire la sauvegarde côté serveur, dans une route de fusion Racines, plutôt que de la confier au client.
  2. Rotation par catégorie et par âge plutôt que par nombre : par exemple 30 sauvegardes quotidiennes, 12 mensuelles et 20 sauvegardes d'événement, et ne jamais supprimer la plus ancienne sauvegarde de la journée en cours ni la dernière sauvegarde quotidienne.
  3. Ne pas faire tourner le disque externe dans la même opération, ou lui appliquer une politique plus conservatrice.
  4. Pour les fusions en série, ne faire qu'une sauvegarde par session de fusion, ou une toutes les N minutes.

---

## Importants

### I1. Deux lanceurs peuvent tourner en même temps sur la même base, avec le verrou Gramps désactivé

- `desktop/racines_launcher.py:1026-1031` (détection par `instance.json`), `1057` (`instance.json` écrit seulement **après** `create_app`, la migration alembic et `wait_ready`, soit plusieurs secondes), `426` (`IGNORE_DB_LOCK: True`, justifié en commentaire par « un seul lanceur à la fois (verrou à nous) », alors qu'aucun verrou n'existe), `1031` (`clear_run_files` efface le fichier de l'autre instance).
- **Défaillance :** une utilisatrice de niveau 1/5 double-clique deux fois, ou relance parce que « rien ne s'ouvre ». Deux serveurs démarrent : le second prend un autre port, ou plante sans message si le port est pris entre `choose_port` et `Server()` (M3). Les deux migrations alembic tournent en parallèle sur `utilisateurs.sqlite`, et les deux sauvegardes de démarrage aussi (le `LOCK` ne vaut que pour un processus). Ensuite, deux processus Gramps écrivent dans la même base SQLite, chacun avec ses caches et ses compteurs d'identifiants : risque d'identifiants Gramps en double (`I0042` attribué deux fois) et d'écritures concurrentes. Plausible : non reproduit.
- **Correction :** prendre un verrou exclusif de fichier dès le début de `main()` (`msvcrt.locking` ou `CreateMutexW` nommé sous Windows, `fcntl.flock` ailleurs), avant `clear_run_files`. Si le verrou est pris, attendre `instance.json` puis ouvrir une fenêtre. Supprimer `IGNORE_DB_LOCK`, ou ne lever le verrou Gramps qu'après avoir obtenu le verrou du lanceur.

### I2. L'import GEDCOM n'est pas atomique, et une nouvelle tentative duplique tout l'arbre

- `racines/gedcom/importer.py:303` (transaction de l'importeur Gramps, validée), `307-315` (deux exports complets et la comparaison, hors transaction), `310-312` (deuxième transaction pour les notes « GEDCOM d'origine ») ; `routes.py:156-175` ; `RacinesViewImport.js:564-590` (aucun avertissement si l'arbre n'est pas vide).
- **Défaillance :** si `export_gedcom_text`, `compare.classify` ou `store_raw_entries` lève une exception (fichier exotique, mémoire saturée sur un GEDCOM de 200 Mo qui est décodé, parsé et exporté deux fois en mémoire), ou si la fenêtre est fermée pendant ces étapes (I7), les personnes sont déjà validées dans l'arbre. Les balises inconnues ne sont pas conservées : c'est une perte silencieuse, contraire à l'ADR 0004. Aucun rapport n'est écrit et l'interface affiche « L'import n'a pas pu se faire ». L'utilisatrice réessaie et tout l'arbre est importé une seconde fois.
- **Correction :** faire l'import complet (lecture Gramps et notes) dans une base temporaire, comme le fait déjà `analyze`, puis copier le résultat dans l'arbre en une seule transaction. Sinon, en cas d'échec après la première transaction, restaurer automatiquement la sauvegarde d'avant import. Côté interface, avertir si `people_count > 0` (« Votre arbre contient déjà N personnes ; l'import va les ajouter ») et bloquer un second import du même fichier (empreinte SHA-256 enregistrée dans le rapport).

### I3. La sauvegarde d'avant import échappe au système de sauvegarde : invisible et impossible à restaurer depuis l'interface

- `routes.py:48-57` et `111-119` : fichier `.gramps` nu, dans `RACINES_DATA_DIR/<arbre>/sauvegardes/` ; le lanceur fixe `RACINES_DATA_DIR = %LOCALAPPDATA%\Racines` (`launcher:433`). Le service de sauvegarde, lui, écrit dans `RACINES_DATA_DIR/trees/<arbre>/sauvegardes/` (`common.py:265`, `service.py:87-89`) et ne liste que `racines-*.zip` (`service.py:57`, `495-527`).
- **Défaillance :** la sauvegarde exigée par `CONSTRAINTS.md` (« sauvegarde automatique avant tout import ») existe, mais l'écran « Sauvegardes » ne la montre pas et la route `restore` la refuse. Pour annuler un import raté, il faut un aidant qui retrouve le fichier dans un dossier caché. Ces fichiers ne sont jamais supprimés par la rotation, ce qui fait gonfler le disque, et deux imports dans la même seconde écrasent le même nom (`routes.py:115-116`).
- **Correction :** appeler `backup.backup_now(tree, user_id, reason="avant-import")`, qui produit un ZIP vérifié, listé et restaurable, et annuler l'import si cet appel échoue. Supprimer `backup_before_import`. Mettre `docs/api-racines.md` à jour.

### I4. Les sauvegardes ne sont pas là où la documentation l'indique (réglage du lanceur ignoré, régression de fusion)

- `launcher:434` passe `RACINES_BACKUP_DIR = %LOCALAPPDATA%\Racines\sauvegardes`, mais aucun code de `HEAD` ne lit cette clé (vérifié par recherche). La version de `service.py` restée dans `.claude/worktrees/agent-aa404bb03b81a6a96/` la lisait ; elle s'est perdue à la fusion. `docs/installation.md:30` et `:40` indiquent `…\Racines\sauvegardes`.
- **Défaillance :** l'aidant ouvre `…\Racines\sauvegardes`, n'y trouve que `gramps-web\` (vide) et conclut qu'il n'y a aucune sauvegarde, ou copie le mauvais dossier lors d'un changement de PC. Les vraies sauvegardes sont dans `…\Racines\trees\<uuid>\sauvegardes`.
- **Correction :** rétablir la lecture de `RACINES_BACKUP_DIR` dans `default_local_dir`, avec un test. Sinon, corriger la documentation et retirer la clé.

### I5. Mise à jour automatique : aucune preuve d'authenticité, et l'installation part même si la sauvegarde a échoué

- `launcher:778-786` : la vérification SHA-256 n'a lieu **que si** un fichier `.sha256` est publié. Ce fichier vient de la même release, donc il protège contre la troncature, pas contre un binaire malveillant. Aucune signature Authenticode ni signature détachée (minisign/ed25519) n'est vérifiée. `launcher:850` : le résultat de `run_backup` est ignoré, alors que la question affichée promet « Votre arbre est sauvegardé avant ».
- **Défaillance :** si le compte GitHub ou un jeton `contents: write` est compromis (le workflow a `permissions: contents: write` au niveau global, `build-windows.yml:17-18`, y compris pour les `pull_request`), une release `vX.Y.Z` suffit : l'installateur s'exécute sur le PC au prochain démarrage, après un seul « Oui ». Avec B1, chaque mise à jour, y compris une éventuelle migration de schéma, s'installe sans sauvegarde.
- **Correction :**
  1. Signer l'installateur, ou au moins le fichier d'empreinte, avec une clé ed25519 hors CI dont la clé publique est intégrée au lanceur. Refuser l'installation si la signature est absente ou invalide.
  2. Rendre le `.sha256` obligatoire.
  3. Annuler la mise à jour si `run_backup` renvoie `False`.
  4. Limiter `contents: write` au seul job de publication sur tag.

  Le risque TOCTOU entre la vérification et `Popen` (dossier `%LOCALAPPDATA%`, installation par utilisateur sans élévation) ne franchit pas de frontière de privilèges : mineur.

### I6. Restauration : médias non restaurés, arbre d'origine non vérifié, dossier externe partagé

- `service.py:543-572` : seul `arbre.gramps` est extrait ; les `medias/` du ZIP sont ignorés. `service.py:530-540` et `553` : aucune comparaison de `manifest["tree"]["id"]` avec l'arbre courant. `service.py:366-384` : la rotation du dossier externe supprime tout fichier `racines-*.zip`, quel que soit l'arbre ou le PC d'origine.
- **Défaillance :**
  1. Une photo supprimée du disque, ou un disque changé, n'est pas récupérée par « Restaurer », alors que l'écran laisse croire que la sauvegarde contient les photos.
  2. Si la belle-mère et une autre personne de la famille utilisent la même clé USB (`E:\Racines-sauvegardes`), la liste mélange les deux arbres. Restaurer le mauvais fichier remplace tout l'arbre (la sauvegarde de sécurité permet de revenir en arrière), et la rotation de l'un efface les sauvegardes de l'autre.
- **Correction :** restaurer aussi les médias, en extrayant seulement les membres `medias/` dont le chemin normalisé reste dans `MEDIA_BASE_DIR` (contrôle anti zip slip), sans écraser un fichier existant différent. Filtrer `list_backups` et `find_backup` sur l'identifiant d'arbre du manifeste, et ranger le disque externe dans un sous-dossier par arbre.
- **Note positive :** aujourd'hui, aucun zip slip n'est possible. La restauration n'écrit qu'un fichier de nom fixe (`service.py:560-564`), `find_backup` valide le nom par expression régulière (`service.py:532`) et les noms d'archive des médias viennent de `path_rel`, déjà contrôlé par `LocalFileHandler._check_path` (`api/file.py:250-266`).

### I7. Fermer la fenêtre pendant une opération longue l'interrompt au bout de 10 secondes

- `launcher:552-558`, `1081-1082` : `task_dispatcher.shutdown(timeout=10)`, puis fin du processus ; les fils sont `daemon`.
- **Défaillance :** un import, une sauvegarde avec médias ou une restauration (vérification CRC de tout le ZIP, puis sauvegarde de sécurité avec médias) dure plusieurs minutes. L'utilisatrice ferme la fenêtre, qui « ne répond plus », et le travail est tué :
  - la restauration est sûre, car appliquée en une seule `DbTxn` (`api/resources/restore.py:177`) ;
  - l'import peut rester à moitié fait (I2) ;
  - des fichiers `.racines-*.part` de plusieurs Go restent sur le disque (`service.py:306` ; rien ne les nettoie au démarrage).
- **Correction :** tenir un compteur des opérations longues côté API (`/api/racines/status` → `busy`). À la fermeture, afficher « Racines termine une sauvegarde, patientez » et attendre la fin. Nettoyer les `.part` au démarrage.

### I8. Si `racines.json` est perdu ou abîmé, Racines démarre sur un arbre vide (plausible)

- `launcher:167-187` : en cas de JSON illisible, retour aux valeurs par défaut. `save()` écrit le fichier temporaire sans `fsync` avant `os.replace`, et une coupure de courant sur NTFS peut laisser un fichier de 0 octet. `launcher:447-452` : avec `tree_id` vide, `WebDbManager(name="Mon arbre", create_if_missing=True)`.
- **Défaillance :** si l'arbre a été renommé dans l'interface, il n'est pas retrouvé par son nom : un nouvel arbre vide est créé et enregistré comme arbre courant, et `secret_key` change. L'utilisatrice voit « 0 personne ». Les données existent encore sur le disque, mais elle risque de recommencer à saisir, ou de réimporter un ancien GEDCOM. Le comportement exact de la connexion quand l'arbre du compte diffère de `TREE_ID` n'a pas été vérifié.
- **Correction :**
  1. Ajouter `flush` et `os.fsync` dans `Settings.save`.
  2. Si `tree_id` manque mais qu'un seul arbre existe dans `paths.trees`, le reprendre au lieu d'en créer un nouveau.
  3. Garder une copie `racines.json.bak`.
  4. Ne jamais créer un arbre quand le dossier `arbre/` n'est pas vide sans afficher un message clair.

### I9. Trente copies complètes des médias sur C:, et démarrage bloqué par la sauvegarde

- `service.py:62-68` (`keep: 30`, `include_media: True`) ; `launcher:1064-1065` et `652` (sauvegarde synchrone, jusqu'à 600 s, **avant** l'ouverture de la fenêtre).
- **Défaillance :** avec 5 Go de photos numérisées en plusieurs décennies, cela fait jusqu'à 150 Go sur le disque système. Un disque C: plein fait échouer les écritures SQLite de Gramps et l'enregistrement des réglages : c'est un vrai risque pour les données. Chaque premier lancement de la journée laisse aussi l'utilisatrice plusieurs minutes devant rien, et elle relance (I1).
- **Correction :** sauvegarde incrémentale des médias (dossier `medias/` partagé et dédupliqué par empreinte, que le ZIP référence), ou médias inclus seulement une fois par semaine. Vérifier l'espace libre avant d'écrire (`shutil.disk_usage`) et prévenir. Lancer la sauvegarde de démarrage en tâche de fond après l'ouverture de la fenêtre.

### I10. Les photos d'un GEDCOM importé sont hors du dossier des médias : invisibles et absentes des sauvegardes (plausible)

- `api/file.py:242-266` : un chemin absolu hors de `MEDIA_BASE_DIR` donne `file_exists() == False`. `service.py:206-220` : ces médias sont seulement comptés comme « introuvables ». Rien dans `racines/` ne copie les fichiers référencés par `OBJE/FILE` dans `%LOCALAPPDATA%\Racines\medias` (vérifié par recherche).
- **Défaillance :** un GEDCOM Heredis ou Généatique référence `C:\Users\…\Mes images\…`. Après l'import, aucune photo ne s'affiche et aucune n'est sauvegardée. Seul un avertissement le signale, que l'utilisatrice ne lira pas. À confirmer avec un vrai export de son logiciel.
- **Correction :** à l'import, proposer de copier les fichiers trouvés dans `medias/` (en lecture seule sur les originaux, conformément à `CONSTRAINTS.md`), et donner le nombre de photos copiées ou manquantes dans le rapport de migration.

### I11. La CI ne lance pas les tests de sauvegarde, de GEDCOM et de doublons, et le test de fumée Windows ne couvre pas les fonctions Racines

- `build-windows.yml:46` : seul `tests/test_racines_local.py` est lancé. `tests/test_racines/` (sauvegarde, doublons, cohérence), `test_racines_gedcom_*.py` et le banc de fidélité ne tournent jamais. Le seuil `--cov-fail-under=85` porte sur tout `gramps_webapi/racines` alors qu'un seul fichier de tests s'exécute : soit le job échoue (plausible), soit la mesure ne veut rien dire. `desktop/smoke_test.py:105-112` passe par l'import **amont** `/api/importers/ged/file`, ni par `/api/racines/gedcom/import`, ni par la sauvegarde ou la restauration.
- **Correction :** lancer `pytest tests/test_racines tests/test_racines_*.py` sous Linux, et, sous Windows, un test de fumée qui enchaîne import Racines, sauvegarde, restauration et rotation. Cela aurait détecté B1. C'est un écart avec `CONSTRAINTS.md` (couverture ≥ 85 % par module).

---

## Mineurs

| # | Fichier:ligne | Constat et scénario | Correction |
|---|---|---|---|
| M1 | `racines/local.py:174-194` | `_last_backup` cherche `backup.get_last_backup`, qui n'existe pas (vérifié). `status.last_backup` ne reflète donc que les sauvegardes du lanceur : une sauvegarde manuelle ou d'avant fusion n'apparaît pas sur l'accueil. | Exposer `get_last_backup()` dans `backup/__init__.py`, qui renvoie `service.last_backup(tree)`. |
| M2 | `launcher:643-677` | Le lanceur a sa propre date `last_backup` et appelle `/backup/run` sans `only_if_due` : il ignore le réglage `daily: false` et l'état du service. Deux sources de vérité. | Appeler `{"only_if_due": true}` et supprimer `backup_due` côté lanceur. |
| M3 | `launcher:1031-1034`, `1050` | `Settings.load` avec un type inattendu (`"port": "abc"`) ou un port pris entre `choose_port` et `Server()` lève une exception hors du `try`. Sous `pythonw`, rien ne s'affiche : « l'icône ne fait rien ». | Englober tout `main()` dans un `try` qui appelle `show_error`, et valider les types des réglages. |
| M4 | `launcher:300-316` | Une **autre session Windows** du même PC (compte d'un petit-enfant) peut ouvrir `http://127.0.0.1:47321/`, lire le secret et obtenir un jeton propriétaire, données privées comprises. La boucle locale n'isole pas les sessions. | Accepter le risque et le documenter, ou servir le secret par un canal propre à la session (pipe nommé, ou `--app` avec un jeton à usage unique passé dans l'URL et invalidé après le premier `local-login`). |
| M5 | `racines/local.py:104-110` | `Origin: null` est accepté (iframe sandboxée, `file://`). Sans effet aujourd'hui, car le secret reste nécessaire et la réponse est illisible hors origine, mais l'ouverture est inutile. Points positifs : vérification de l'en-tête `Host` (anti DNS rebinding) dans l'API **et** dans l'injecteur, comparaison en temps constant, JWT en en-tête (pas de CSRF par cookie), `no-store` et `X-Frame-Options: DENY`. | Refuser `null` en mode local. |
| M6 | `service.py:334-348`, `553-558` | `_copy_verified` ne fait pas de `fsync` avant `os.replace` sur la clé USB : `verify_zip` relit le cache, et une clé retirée aussitôt peut garder un ZIP tronqué sous un nom « complet ». La restauration vérifie l'original puis copie sans revérifier la copie (TOCTOU sur un disque externe). | Ajouter un `fsync` à la copie, vérifier `copy` au lieu de `file_path`, et proposer « Éjecter la clé » dans l'interface. |
| M7 | `gedcom/routes.py:178-185` ; `launcher:973-976`, `1068` | Rapports d'import, `instance.json` et `serveur.json` sont écrits sans écriture atomique : un rapport tronqué est ignoré en silence par `list_reports` (`routes.py:201-202`). | Utiliser `common.write_json_atomic`. |
| M8 | `service.py:224`, `354-363` | Nom de fichier en heure locale, sans fuseau : au changement d'heure d'octobre, ou avec une horloge décalée (pile du BIOS), l'ordre de rotation ne suit plus l'ordre réel. La sauvegarde la plus récente peut être prise pour la plus ancienne et supprimée à la passe suivante. | Nommer en UTC (`…Z`) et trier sur `created_at` du manifeste, avec repli sur la date de modification du fichier. |
| M9 | `launcher:715-719`, `761-766` | Avec un jeton (dépôt privé), `urllib` recopie l'en-tête `Authorization` sur la redirection vers le stockage de GitHub. Le jeton fuit vers un autre hôte, et S3 peut refuser une double authentification (400). Plausible. | Gérer la redirection à la main (`HTTPRedirectHandler` sans `Authorization`), ou n'utiliser que des dépôts publics. |
| M10 | `RacinesViewDuplicates.js:368-395` | Après une fusion, seule la paire fusionnée sort de la liste. Les autres paires qui contiennent la fiche supprimée restent, et un clic donne une erreur technique. | Retirer de la liste toutes les paires qui contiennent `titanic`, ou recharger. |
| M11 | `common.py:279-293` | Sous Windows, `os.replace` échoue (`PermissionError`) si le fichier cible est ouvert au même moment par `read_json` dans une autre requête. La sauvegarde est faite, mais `run_backup` renvoie 500, ce qui annule la fusion. Plausible, fenêtre très courte. | Réessayer quelques fois avec une courte pause en cas de `PermissionError`. |
| M12 | amont `/api/importers/ged/file` | L'import amont reste accessible sans sauvegarde préalable ni conservation des balises inconnues. Le test de fumée l'utilise. Écart avec `CONSTRAINTS.md` si une vue y mène encore. | En mode local, rediriger ou refuser cette route pour les `.ged`, et passer le test de fumée sur la route Racines. |
| M13 | `docs/api-racines.md` (§ Sauvegarde et § Doublons) | Plusieurs écarts avec la documentation : la sauvegarde d'avant fusion n'a pas la raison `avant-fusion` documentée dans `backup_now` ; la restauration accepte `location` (non documenté) ; `backup/run` renvoie aussi `counts` et `warnings` et peut répondre `{"skipped": true}` ; `local-login` n'est pas documenté comme acceptant `Origin: null`. | Mettre le contrat à jour. |

---

## Ce qui est bien fait

- Écriture des ZIP en `.part`, vérification CRC et SHA-256 de chaque membre, puis `os.replace` : jamais de `racines-*.zip` partiel (`service.py:298-331`), à B1 près.
- Copie du fichier choisi avant la sauvegarde de sécurité, pour que la rotation ne le supprime pas (`service.py:555-558`) ; restauration appliquée en une seule transaction ; noms de fichiers validés par expression régulière (pas de traversée de chemin dans `find_backup`).
- Mode local soigné : boucle locale vérifiée sur l'adresse, sur `Host` et sur `Origin`, secret renouvelé à chaque démarrage et comparé en temps constant, injection JSON échappée contre la fermeture de `<script>` (`launcher:246-256`).
- Installateur par utilisateur sans élévation ; données hors du dossier programme ; la CI vérifie qu'une désinstallation conserve les données (`build-windows.yml:165-173`).
- Import GEDCOM : passage à blanc en base mémoire pour l'analyse ; contrôle aller-retour qui compte les lignes réellement perdues au lieu de les supposer conservées (`importer.py:313-321`).

## Vérifications faites

- Tests : lus (dossiers `test_racines*`, `desktop/tests`), pas exécutés. Ils ne couvrent ni Windows, ni la fermeture pendant une opération, ni deux lanceurs simultanés.
- Build : non vérifié.
- Sécurité : local-login, injecteur, mise à jour, traversée de chemins et zip slip relus ligne à ligne. Aucune faille exploitable à distance trouvée ; les risques restants sont la chaîne de mise à jour (I5) et les autres sessions Windows (M4).
- À faire confirmer par une exécution sur Windows : B1 (test minimal : `with open(p,"rb") as f: os.fsync(f.fileno())`), I1, M9 et M11.
