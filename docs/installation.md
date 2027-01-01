# Racines — guide d'installation et d'assistance (pour Brice)

Ce guide est pour l'aidant. L'utilisatrice, elle, n'a qu'une chose à savoir : **double-cliquer sur l'icône « Racines » du bureau**.

## 1. Installer

1. Récupérer `Racines-Setup-<version>.exe` :
   - version publiée : page **Releases** du dépôt GitHub `bbezriche/racines` ;
   - version de test : onglet **Actions** > workflow **build-windows** > dernière exécution réussie > **Artifacts** > `Racines-Setup-<version>` (fichier zip à décompresser).
2. Sur le PC de l'utilisatrice, double-cliquer sur l'installateur. **Aucun droit administrateur n'est demandé** : Racines s'installe pour la session Windows en cours.
3. Windows peut afficher « Windows a protégé votre ordinateur » (l'installateur n'est pas signé) : cliquer **Informations complémentaires**, puis **Exécuter quand même**.
4. Suivre l'assistant (licence AGPL, puis Installer). À la fin, laisser cochée **Ouvrir Racines**.

Résultat : une icône **Racines** sur le bureau et dans le menu Démarrer. Racines s'ouvre dans sa propre fenêtre (Microsoft Edge en mode application, sans barre d'adresse), **sans écran de connexion**.

Au premier lancement, Racines crée un arbre vide nommé « Mon arbre » et le compte propriétaire `racines`. L'arbre ELIE (GEDCOM) s'ouvre ensuite depuis l'application : **Fichier > Ouvrir un fichier…**. S'il y en a plusieurs (un par parent), ouvrir chaque fichier : chacun devient un arbre à part, et **Fichier > Réunir deux arbres…** en fait un troisième.

Configuration requise : Windows 10 (1809) ou 11, 64 bits, Microsoft Edge (présent d'origine). Environ 300 Mo d'espace disque pour le programme, plus l'arbre et les photos.

## 2. Où sont les choses

| Quoi | Où |
|---|---|
| Programme | `%LOCALAPPDATA%\Programs\Racines` (remplacé à chaque mise à jour) |
| **Données** | `%LOCALAPPDATA%\Racines` (jamais touchées par une mise à jour ou une désinstallation) |
| — arbres (une base SQLite de Gramps par arbre) | `…\Racines\arbre\<identifiant>\sqlite.db` (nom affiché : `name.txt`, à côté) |
| — photos et documents | `…\Racines\medias` (premier arbre), `…\Racines\medias\<identifiant>` (les autres) |
| — réglages | `…\Racines\config\racines.json` |
| — comptes | `…\Racines\config\utilisateurs.sqlite` |
| — sauvegardes | `…\Racines\sauvegardes` |
| — journaux | `…\Racines\journaux\racines.log` (et `installation.log` après une mise à jour) |
| — fichiers reconstructibles | `…\Racines\cache` (index de recherche, vignettes, profil de la fenêtre) |

Pour ouvrir le dossier des données : touche Windows + R, taper `%LOCALAPPDATA%\Racines`, Entrée.

Ne pas déplacer ni renommer les fichiers de `arbre` pendant que Racines est ouvert.

## 3. Sauvegardes

- **Automatique** : à chaque ouverture, le lanceur demande à Racines la sauvegarde quotidienne ; elle est faite si la dernière (de n'importe quel type) a plus de 24 h. C'est un ZIP (l'arbre au format Gramps et un GEDCOM 7) rangé dans `…\Racines\sauvegardes` ; les photos et documents sont rangés une seule fois, à côté, dans `…\Racines\sauvegardes\racines-medias` (voir `docs/adr/0006-sauvegardes.md`). Une copie est faite dans `<disque>\Racines-sauvegardes` si un disque externe est branché et choisi (écran « Sauvegardes » → « Copier mes sauvegardes sur ce disque »). Pour copier des sauvegardes à la main, copier tout le dossier, `racines-medias` compris.
- **Avant chaque import, chaque réunion de deux fiches (doublons), chaque restauration, chaque suppression d'un arbre et chaque mise à jour**, une sauvegarde est faite d'office, dans le même dossier. L'écran « Sauvegarde » de l'application dit pour chacune pourquoi elle a été faite et permet d'y revenir en un clic.
- **À la main** : bouton « Sauvegarder maintenant » (accueil ou écran « Sauvegarde »), ou par un export GEDCOM.
- **Le mieux** : brancher de temps en temps le disque externe. Une sauvegarde qui reste sur le même PC ne protège pas d'une panne du disque.

Chaque arbre a ses sauvegardes, dans le même dossier. L'écran « Sauvegarde » montre aussi celles des autres arbres, même supprimés : **Restaurer** les rouvre à part, sans toucher à l'arbre ouvert.

Conservation : les 30 dernières sauvegardes quotidiennes (réglable) ; pour chaque autre raison (avant import, avant fusion, avant restauration, avant mise à jour, à la main), les 10 dernières et toutes celles de moins de 30 jours ; jamais la plus récente de chaque sorte. Les fichiers qui ne sont pas des sauvegardes de cet arbre ne sont jamais supprimés. Une seule sauvegarde « avant fusion » est faite par séance de 15 minutes. La date de la dernière sauvegarde est tenue par l'application (`…\Racines\trees\<identifiant>\sauvegarde-etat.json`) et renvoyée par `GET /api/racines/status` ; le lanceur en garde une copie dans `config\racines.json` (`last_backup`).

### Formats français
Sans aucun réglage : dates « 29 août 1987 », « 1er août 1987 », « vers 1650 », « entre 1700 et 1710 », « 3 brumaire an VIII » ; noms « DUPONT Jean » (patronyme en capitales, comme Heredis) ; interface en français même si Windows ou Edge sont dans une autre langue. Voir `docs/adr/0005-formats-francais.md`.

Après l'import d'un arbre, la personne de départ de l'arbre est choisie d'office (plus petit numéro Sosa d'ELIE, sinon la première personne du fichier) ; elle se change depuis n'importe quelle fiche.

## 4. Mises à jour

### Ce que voit l'utilisatrice
Racines s'ouvre sans attendre Internet. Si une nouvelle version est publiée, une question apparaît par-dessus la fenêtre : « Une mise à jour de Racines est disponible (version X). L'installer maintenant ? ». Si elle répond **Oui**, une fenêtre « Mise à jour de Racines » montre les cinq étapes, cochées une à une : connexion à GitHub, téléchargement (barre avec « 92 Mo sur 149 Mo (61 %) »), vérification de la signature, sauvegarde des arbres, installation. Si une étape échoue (par exemple disque plein pour la sauvegarde), elle passe en rouge, un message dit quoi faire et Racines s'ouvre normalement. Ensuite la fenêtre d'installation « Mise à jour de Racines » affiche sa barre sans poser de question, annonce « Installation terminée. Racines va se rouvrir tout seul dans un instant. », et Racines se rouvre. Captures : `docs/captures/mise-a-jour/`. Si elle répond **Non**, la question reviendra à la prochaine ouverture. Sans Internet, rien ne se passe.

### Clé de signature (une seule fois)
Le lanceur n'installe que des mises à jour signées par la clé de Brice (ADR 0008). Sans le fichier `desktop/cle-mise-a-jour.pub` dans l'installateur, aucune mise à jour automatique n'est proposée.

Le plus simple, sur le PC Windows de Brice, Racines installé (rien d'autre à installer) :
1. Double-cliquer `%LOCALAPPDATA%\Programs\Racines\outils\Créer la clé de mise à jour.cmd`, choisir une phrase de passe (12 caractères au moins, tapée deux fois).
2. L'assistant crée `Documents\Clé de mise à jour Racines\` avec `cle-mise-a-jour.secret.json` (clé secrète chiffrée), `cle-mise-a-jour.pub` et `LISEZ-MOI.txt`, puis ouvre ce dossier et la page GitHub de dépôt de fichiers. Il refuse de remplacer une clé existante.
3. Garder `cle-mise-a-jour.secret.json` **hors ligne, en deux exemplaires** (clé USB + coffre), et la phrase de passe dans un gestionnaire de mots de passe. La perdre empêche toute mise à jour automatique.
4. Déposer `cle-mise-a-jour.pub` sur `https://github.com/bbezriche/racines/upload/main/desktop` (nom exact), « Commit changes ».
5. Facultatif mais le plus commode : secrets GitHub `RACINES_SIGNING_KEY` (contenu du `.secret.json`) et `RACINES_SIGNING_PASSWORD` (`Settings > Secrets and variables > Actions`) : chaque version publiée est alors signée toute seule. Moins sûr : quiconque prend le contrôle du compte GitHub peut signer.
6. Construire et installer **à la main une dernière fois** la version suivante (elle contient la clé publique). Les suivantes sont proposées au démarrage.

Sans Racines installé : `python desktop/windows/creer_cle_mise_a_jour.py` (Python avec `cryptography`), ou la commande d'origine `python desktop/windows/signer_mise_a_jour.py generer --sortie D:\cles-racines`.

Vérification de bout en bout (en CI, Linux et Windows) : `desktop/e2e/mise_a_jour.py` démarre le vrai lanceur face à un faux GitHub local qui publie une version 9.9.9 signée par une clé d'essai, et vérifie dix cas : dépôt public, dépôt privé avec et sans jeton, signature d'une autre clé, installateur modifié après vérification, réponse « Non », même version, version plus ancienne, pas de clé publique, pas d'Internet.

### Publier une mise à jour (Brice)
1. Changer la version dans `gramps-web-api/gramps_webapi/racines/version.py` (ex. `0.1.1`), commiter.
2. Créer et pousser le tag correspondant : `git tag v0.1.1 && git push origin v0.1.1`.
3. Le workflow **build-windows** teste, construit `Racines-Setup-0.1.1.exe` et crée la **Release** GitHub avec l'installateur et `SHA256SUMS`, signé (`SHA256SUMS.minisig`) si les secrets de signature existent. Le tag doit correspondre exactement à `version.py`, sinon le workflow s'arrête.
4. Sans secrets en CI : télécharger `SHA256SUMS` de la release, puis `python desktop/windows/signer_mise_a_jour.py signer SHA256SUMS --cle D:\cles-racines\cle-mise-a-jour.secret.json --version 0.1.1` et joindre `SHA256SUMS.minisig` à la release.
5. Les PC sous Racines la proposeront à leur prochaine ouverture.

Le lanceur refuse une version plus ancienne ou égale (une sauvegarde d'une version récente ne se relit pas dans une ancienne), puis vérifie la signature de `SHA256SUMS`, la version signée, la taille et l'empreinte de l'installateur, et revérifie l'empreinte juste avant de le lancer.

### Dépôt public ou privé
- **Dépôt public (recommandé, le plus simple)** : rien à configurer. Le code est sous licence AGPL-3.0 (comme Gramps Web) ; le publier est conforme à la licence et en respecte l'esprit. Aucune donnée personnelle n'est dans le dépôt (l'arbre reste sur le PC).
- **Dépôt privé** : créer un jeton GitHub « fine-grained » en **lecture seule** limité au dépôt `racines` (permission *Contents: Read-only*), puis l'écrire dans `%LOCALAPPDATA%\Racines\config\racines.json` :
  ```json
  "update_token": "github_pat_…"
  ```
  (ou variable d'environnement `RACINES_UPDATE_TOKEN`). Penser à son expiration : à la date d'expiration, les mises à jour s'arrêtent en silence.
- Autres réglages du même fichier : `update_repo` (défaut `bbezriche/racines`), `check_updates` (`false` pour couper la vérification).

### Installer une version à la main
Lancer le nouvel `Racines-Setup-<version>.exe` par-dessus : il remplace le programme et garde les données. En silencieux : `Racines-Setup-<version>.exe /VERYSILENT /SUPPRESSMSGBOXES`.

## 5. Assistance à distance (Assistance rapide de Windows)

L'application **Assistance rapide** (*Quick Assist*) est intégrée à Windows 10/11 ; il faut un compte Microsoft côté aidant.

1. **Brice** : ouvrir *Assistance rapide* (menu Démarrer, taper « Assistance rapide ») > **Aider quelqu'un** > se connecter > un **code de sécurité** à 6 caractères s'affiche (valable 10 minutes). Le dicter par téléphone.
2. **L'utilisatrice** : menu Démarrer, taper « Assistance rapide », l'ouvrir, saisir le code dans **Obtenir de l'aide**, puis cliquer **Autoriser** quand Brice demande le contrôle total.
3. En fin de session, n'importe lequel des deux ferme la fenêtre d'Assistance rapide.

Astuce : épingler *Assistance rapide* dans la barre des tâches de l'utilisatrice lors de l'installation.

## 6. Dépannage

| Symptôme | Que faire |
|---|---|
| L'icône ne fait rien / la fenêtre ne s'ouvre pas | L'écran de chargement doit apparaître en quelques secondes. Sinon lire `…\Racines\journaux\racines.log` (fin du fichier). |
| Message « Racines n'a pas pu démarrer » | Le détail est dans `racines.log`. Causes fréquentes : disque plein, antivirus qui bloque `pythonw.exe`, dossier `arbre` déplacé. |
| « Racines n'a pas pu ouvrir votre arbre » dans la fenêtre | Fermer la fenêtre et relancer Racines. Si cela persiste : `racines.log`. |
| L'ouverture est lente | L'écran de chargement montre l'étape en cours. `racines.log` donne, à chaque lancement, « Écran de chargement affiché » et « Accueil affiché » en secondes après le clic, et la durée de chaque étape. « Modules lus un par un » signale un `app\modules.paquet` absent ou abîmé : réinstaller. |
| Racines est déjà ouvert (deuxième double-clic) | Normal : la fenêtre déjà ouverte revient au premier plan ; aucun second Racines ne démarre (verrou `…\Racines\cache\run\racines.lock`, libéré tout seul à la fermeture ou après une coupure). |
| Fenêtre fermée mais Racines semble encore tourner | Racines termine peut-être un import ou une sauvegarde (message « Racines termine… », 30 min au plus ; voir `racines.log`). Sinon : Gestionnaire des tâches > terminer `pythonw.exe` (un import interrompu est annulé en entier, ADR 0007). |
| « Votre arbre est introuvable sur cet ordinateur » | Le dossier `…\Racines\arbre\<identifiant>` a disparu. Racines refuse de créer un arbre vide à sa place : restaurer le dossier, ou une sauvegarde. Si seul `racines.json` est perdu ou abîmé, Racines reprend tout seul l'arbre présent (copie `racines.json.bak`). |
| Recherche qui ne trouve pas une personne récemment ajoutée | Supprimer `…\Racines\cache\recherche.sqlite` puis relancer (l'index se reconstruit). |
| Les mises à jour ne sont plus proposées | Vérifier Internet, `update_repo`, pour un dépôt privé l'expiration du `update_token`, la présence de `app\cle-mise-a-jour.pub` et de `SHA256SUMS.minisig` dans la release (`racines.log` dit pourquoi une mise à jour est refusée). |
| Revenir à une version précédente | Télécharger l'ancien `Racines-Setup-<version>.exe` (Releases) et l'installer par-dessus. Attention : si l'arbre a été migré par la version récente, restaurer aussi une sauvegarde d'avant la mise à jour. |
| Réglages avancés (format Gramps Web) | Créer `…\Racines\config\avance.cfg` (ex. `LOG_LEVEL="DEBUG"`), relancer. À réserver au dépannage. |
| Tout réinstaller sans perdre l'arbre | Désinstaller (Paramètres > Applications > Racines), réinstaller : les données de `%LOCALAPPDATA%\Racines` sont reprises. |

### Vérifier une version avant de la publier (Brice)
Le scénario de bout en bout rejoue tout le parcours de l'utilisatrice dans un vrai navigateur, sur un dossier de données vierge (import ELIE, arbre, fiche, ajout d'une personne avec photo, doublons et fusion, sauvegarde, restauration) et range une capture par étape dans `docs/captures/v0.1-e2e/` :

```
cd gramps-web && npm ci && npm run build && cd ..
npm i -g playwright && npx playwright install chromium
RACINES_PYTHON=python node desktop/e2e/scenario_v01.mjs
```

Toutes les étapes doivent être « OK » ; le détail est dans `docs/captures/v0.1-e2e/resultats.json`.

Le menu « Fichier » (ouvrir, fermer, exporter, réunir deux arbres) a son propre scénario : `node desktop/e2e/fichier.mjs --python python`, captures dans `docs/captures/fichier/`.

Le démarrage aussi : `node desktop/e2e/demarrage.mjs --python python` vérifie l'écran de chargement et mesure l'ouverture, captures dans `docs/captures/demarrage/`. Sous Windows, `desktop\e2e\demarrage_edge.py` fait la même chose avec la vraie fenêtre.

### Pour aller plus loin (Brice)
- Essayer un fichier `.py` modifié à la main dans l'installation : supprimer son `.pyc` (dossier `__pycache__` voisin) et lancer avec la variable `RACINES_SANS_PAQUET=1` (ADR 0014).
- Lancer à la main avec journal dans la console : `"%LOCALAPPDATA%\Programs\Racines\runtime\bin\python.exe" "%LOCALAPPDATA%\Programs\Racines\app\racines_launcher.py" --verbose`.
- Options : `--headless` (sans fenêtre), `--no-update-check`, `--no-backup`, `--data-dir <dossier>` (autre dossier de données, utile pour essayer sans toucher au vrai arbre), `--port <n>`.
- Racines n'écoute que sur `127.0.0.1` : rien n'est accessible depuis le réseau. La connexion sans mot de passe n'est acceptée que depuis ce PC, avec un secret renouvelé à chaque lancement.
- Le compte `racines` a un mot de passe aléatoire que personne ne connaît (inutile en local). Pour en définir un : `python.exe -m gramps_webapi user set-password racines`, avec les variables `GRAMPSWEB_TREE` (`tree_name`), `GRAMPSWEB_SECRET_KEY` (`secret_key`, dans `racines.json`) et `GRAMPSWEB_USER_DB_URI=sqlite:///C:/Users/<nom>/AppData/Local/Racines/config/utilisateurs.sqlite`, Racines fermé.

### Limites connues de la v0.1 (Windows)
Pas d'assistant IA, pas de détection de visages, pas d'OCR, pas de vignettes pour les vidéos et les PDF (voir `docs/adr/0003-empaquetage-windows.md`).
