# ADR 0007 — Import GEDCOM atomique, réimport sans doublon, photos copiées

Date : 20/12/2026. Statut : accepté. Revue v0.1 : I2, I10.

## Contexte

L'import Racines (`POST /api/racines/gedcom/import`) enchaînait plusieurs
transactions Gramps validées l'une après l'autre : celle du lecteur GEDCOM
de Gramps (les personnes), puis, après deux exports de contrôle, celle des
notes « GEDCOM d'origine » (les balises inconnues, ADR 0004). Une panne
entre les deux (mémoire saturée sur un gros fichier, fichier exotique,
fenêtre fermée, coupure de courant) laissait un arbre à moitié importé, sans
rapport, avec les balises inconnues perdues. L'utilisatrice réessayait :
l'arbre entier était importé une seconde fois, en double.

Trois solutions ont été comparées :

| Solution | Coupure de courant pendant l'import | Coût |
|---|---|---|
| Restaurer automatiquement la sauvegarde « avant-import » après une erreur | non couverte (rien ne restaure), et la restauration peut elle-même échouer | une restauration complète (minutes), dépend du module Sauvegarde |
| Importer dans une base temporaire, puis basculer (copie des objets ou échange du fichier `sqlite.db`) | couverte | identifiants Gramps renumérotés à la copie ; sous Windows, un fichier ouvert ne peut pas être remplacé |
| **Une seule transaction SQLite pour tout l'import** | **couverte par SQLite** (journal annulé à l'ouverture suivante) | aucun ; la base reste verrouillée en écriture pendant l'import |

## Décision

1. **Une transaction unique.** `racines/gedcom/atomic.py` ouvre une
   transaction sur la connexion de la base de l'arbre, puis rend inopérants,
   le temps de l'import, les `BEGIN`/`COMMIT`/`ROLLBACK` que Gramps envoie
   lui-même (méthodes de la connexion remplacées sur l'instance, puis
   rétablies). Lecture GEDCOM, exports de contrôle, notes « GEDCOM
   d'origine », copie des photos et, au besoin, vidage de l'arbre
   (« Remplacer ») sont validés ensemble à la fin, ou annulés ensemble.
   Une erreur répond 500 `import_failed` : « L'import n'a pas pu se faire.
   Votre arbre n'a pas été modifié : vous pouvez réessayer sans risque de
   doublons. » Le paquet `gramps` n'est pas modifié. La sauvegarde ZIP
   « avant-import » reste faite avant (exigence de `CONSTRAINTS.md`) : c'est
   le filet en cas de défaut de cette logique, pas le mécanisme normal.
2. **Réimport du même fichier.** L'empreinte SHA-256 du fichier envoyé est
   enregistrée dans le rapport (`file_sha256`). Si l'arbre n'est pas vide et
   qu'un rapport porte la même empreinte, l'import est refusé (409
   `already_imported`) avec un message en français simple, les informations
   du premier import (`previous_import`) et les deux choix
   (`choices: ["replace", "cancel"]`). Le choix se donne par le champ de
   formulaire explicite `if_already_imported` :
   - `replace` : l'arbre est vidé puis rempli à nouveau depuis le fichier,
     dans la même transaction (une sauvegarde est faite avant ; les
     changements faits depuis le premier import sont retirés, le message le
     dit) ;
   - `cancel` : rien n'est fait (200 `{"cancelled": true}`).
   Dans un arbre vide (après une restauration, par exemple), le réimport est
   accepté sans question : il ne peut rien mettre en double.
3. **Photos.** En mode local seulement, les fichiers cités par les `OBJE`
   sont cherchés (chemin absolu tel quel ; fin du chemin dans le dossier du
   `.ged`, retrouvé par son nom et sa taille dans Bureau, Documents,
   Téléchargements, Images, OneDrive, ou donné par le champ `source_dir`),
   **copiés** dans `<médias>/Photos importées/<nom du .ged>/` (originaux
   jamais modifiés) et le média pointe vers la copie ; le chemin d'origine
   est gardé dans l'attribut « Chemin d'origine du fichier ». Seuls les
   types photo, son, vidéo et document sont copiés. Les introuvables sont
   listés dans le rapport (`media.missing`) avec un message simple ; l'écran
   affiche pour eux l'icône « photo absente », jamais une image cassée. Les
   copies sont retirées si l'import est annulé.

## Conséquences

- Pendant un import, les autres écritures attendent (verrou SQLite) ; la
  page d'état indique `busy` et le lanceur attend la fin avant de fermer
  (revue I7).
- Le contournement dépend des noms `begin`/`commit`/`rollback` de la
  connexion DB-API de Gramps 6.0 ; une base sans ces méthodes est refusée
  (`AtomicImportUnavailable`) plutôt qu'importée sans garantie. Les tests
  `test_racines_gedcom_import_safe.py` provoquent une panne après la
  transaction du lecteur Gramps et vérifient que l'arbre reste vide.
- Une recherche de fichier bornée (profondeur 4, 20 000 dossiers) a lieu
  dans les dossiers habituels à chaque import en mode local.
