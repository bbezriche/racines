# ADR 0006 — Sauvegardes : médias partagés, conservation par catégorie, restauration vérifiée

Date : 20/12/2026. Statut : accepté. Corrige B1, B2, I3, I6, I9, M6, M8, M10, M11 de `docs/revue/revue-v0.1.md`.

## Contexte

La v0.1 écrivait un ZIP complet (arbre, GEDCOM 7, toutes les photos) à chaque sauvegarde et gardait les 30 dernières, toutes raisons confondues, sur le PC comme sur le disque externe. Conséquences relevées par la revue : jusqu'à 30 copies des photos sur C:, une séance de fusions qui efface la dernière sauvegarde quotidienne, une restauration qui ignore les photos, et un `fsync` qui échoue sous Windows (fichier ouvert en lecture seule), donc aucune sauvegarde du tout.

## Décision

### 1. Écritures atomiques portables

Toute écriture de sauvegarde passe par `service.atomic_write` : fichier temporaire `.racines-*.part` dans le dossier cible, ouvert **en écriture** ; `flush` puis `os.fsync` sur ce même descripteur (Windows refuse `fsync` sur un descripteur en lecture) ; vérification (ZIP relu, empreinte d'un média) ; `os.replace` ; `fsync` du dossier hors Windows seulement (Windows ne sait pas ouvrir un dossier). Un test simule le comportement de Windows (`fsync` sur un descripteur en lecture → `OSError`).

### 2. Médias partagés par empreinte (format 2)

Choix le plus simple et le plus robuste parmi ceux étudiés (médias seulement dans une sauvegarde hebdomadaire, copie différentielle) :

- chaque dossier de sauvegarde contient un sous-dossier `racines-medias/` ; chaque photo y est rangée **une seule fois**, sous son empreinte SHA-256 (`racines-medias/ab/abcdef…`) ;
- le ZIP ne contient plus que `manifeste.json`, `arbre.gramps` et `arbre-gedcom7.ged` ; le manifeste liste chaque média : chemin relatif au dossier des médias, taille, empreinte ;
- une photo inchangée (même taille, même date, déjà rangée) n'est ni relue ni recopiée : un cache des empreintes est tenu dans `<données>/trees/<arbre>/sauvegarde-empreintes.json` ;
- une photo retouchée prend une nouvelle empreinte : l'ancienne version reste disponible tant qu'une sauvegarde la cite ;
- ménage après chaque rotation : un média que plus aucun ZIP ne cite est supprimé s'il a plus de 6 h (un plus récent peut appartenir à une sauvegarde en cours) ; **si un seul ZIP du dossier est illisible, aucun média n'est supprimé** ; les `.part` de plus de 6 h sont supprimés ;
- copie sur le disque externe : d'abord les médias qui lui manquent (vérifiés par empreinte), puis le ZIP ; un ZIP n'y apparaît donc que lorsque toutes ses photos y sont ;
- avant d'écrire, la place libre est vérifiée (marge de 200 Mo) ; sinon « Le disque est presque plein » (HTTP 507) ;
- les sauvegardes du format 1 (photos dans le ZIP) restent lisibles et restaurables.

Avec 5 Go de photos, 30 sauvegardes occupent environ 5 Go plus 30 fois la taille de l'arbre, au lieu de 150 Go.

### 3. Conservation par catégorie

La catégorie d'une sauvegarde est sa raison (`avant-import`, `avant-fusion`, `avant-restauration`, `avant-mise-a-jour`, `manuelle`…) ou « quotidienne » si elle n'en a pas. Dans chaque dossier (PC et disque externe, même règle) :

| Catégorie | Gardées |
|---|---|
| quotidienne | les `keep` plus récentes (réglage, 30 par défaut) |
| chaque raison | les 10 plus récentes **et** toutes celles de moins de 30 jours |
| toutes | jamais la plus récente de la catégorie ; jamais la plus récente sauvegarde qui contient les médias |

L'ordre suit la date du manifeste (`created_at`, avec fuseau), pas le nom du fichier : une horloge décalée ou le changement d'heure ne fait plus supprimer la plus récente. Seules les sauvegardes **de cet arbre** (identifiant du manifeste) sont candidates : un fichier illisible, une sauvegarde d'un autre arbre (clé USB partagée dans la famille, ancien PC) ou tout fichier qui n'est pas `racines-*.zip` n'est jamais supprimé.

Fusions en série : une sauvegarde `avant-fusion` de moins de 15 minutes est réutilisée (`"reused": true`, HTTP 200). Une séance de 35 fusions fait une sauvegarde, celle de l'état d'avant la séance.

### 4. Restauration vérifiée avant de toucher à l'arbre

`POST /api/racines/backup/restore {"file", "location"}` n'accepte qu'un nom de fichier listé dans l'un des dossiers de sauvegarde (aucun chemin). Dans l'ordre :

1. copie du ZIP dans un dossier temporaire (la clé USB peut être retirée, la rotation ne peut plus supprimer le fichier choisi) ;
2. vérification de **la copie** : CRC, empreinte de chaque membre, manifeste ;
3. lecture de l'arbre de la sauvegarde et comparaison avec les comptes du manifeste (personnes, familles…) : un écart arrête tout (422) ;
4. localisation et vérification (empreinte) des photos à remettre, dans le dossier de la sauvegarde puis dans les autres dossiers connus ;
5. sauvegarde de sécurité `avant-restauration` de l'arbre actuel ; si elle échoue, rien n'est changé ;
6. remplacement de l'arbre en une seule transaction ;
7. remise en place des photos **manquantes** seulement ; un fichier existant n'est jamais écrasé (identique : rien à faire ; différent : la version actuelle est gardée et c'est signalé) ; chaque chemin est contrôlé (pas de chemin absolu, de lecteur `C:`, de `..`, de `:` ni de lien qui sort du dossier des médias : protection « zip slip »).

La réponse donne `media: {restored, unchanged, kept_current, missing, refused}` et des `warnings` en français.

### 5. Disque externe : un dossier à Racines

Le réglage `external_dir` peut être la racine du disque (`E:\`) : Racines écrit toujours dans un sous-dossier `Racines-sauvegardes` (sauf si le dossier choisi s'appelle déjà ainsi). L'écran « Sauvegardes » propose « Copier mes sauvegardes sur ce disque » quand un disque est branché mais pas choisi. Les dossiers de sauvegarde n'acceptent que des chemins absolus, sans `..`, hors dossiers système (`C:\Windows`, `Program Files`, `ProgramData`, `/etc`, `/usr`…).

### 6. Sauvegarde du démarrage en tâche de fond

`POST /api/racines/backup/run {"only_if_due": true, "background": true}` répond tout de suite (202 `{"started": true}`, ou 200 `{"skipped": true}`) ; `GET /api/racines/backup/status` dit si elle tourne et comment la dernière s'est terminée. Le fil n'est pas « daemon » : le processus attend sa fin avant de s'arrêter.

## Conséquences

- Le lanceur doit appeler la sauvegarde du démarrage avec `background: true` **après** l'ouverture de la fenêtre, et, à la fermeture, attendre `GET /backup/status` → `running: false` avant d'arrêter le serveur (voir I7).
- Pour la mise à jour (`avant-mise-a-jour`), le lanceur doit garder l'appel synchrone et annuler la mise à jour si la réponse n'est pas 201 (I5).
- Copier les sauvegardes à la main, c'est copier le dossier entier (ZIP **et** `racines-medias/`) : un ZIP seul restaure l'arbre, pas les photos (la restauration le signale).
- Le format 2 n'est pas lisible par Racines v0.1 (`format_version` > 1 → « version plus récente ») : pas de retour arrière possible vers v0.1 avec une sauvegarde v0.2, ce qui est acceptable avant la première installation.
