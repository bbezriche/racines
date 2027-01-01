# ADR 0011 : plusieurs arbres sur le PC, menu « Fichier »

Date : 30/12/2026. Statut : accepté. Complète l'ADR 0002 (mode local) et l'ADR 0007 (import atomique).

## Contexte
L'utilisatrice a deux arbres dans ELIE, un par parent. Racines n'en connaissait qu'un : importer le second fichier mélangeait les deux familles. Brice demande un menu « Fichier » classique (ouvrir, importer, exporter) et la possibilité de fermer un arbre sans quitter Racines.

## Décision
1. **Un arbre = un dossier de Gramps**, comme avant (`arbre/<identifiant>/sqlite.db`). Rien n'est converti : l'arbre déjà présent sur un PC est simplement le premier de la liste. Une base commune à plusieurs arbres a été écartée : une panne aurait touché les deux familles à la fois.
2. **« Ouvrir » et « Importer » ne font pas la même chose.** Ouvrir un fichier crée un arbre à part. Importer ajoute à l'arbre ouvert ; s'il contient déjà quelqu'un, Racines pose la question (409 `tree_not_empty`) et conseille l'arbre à part. Aucun chemin ne mélange deux familles sans un choix explicite.
3. **L'arbre ouvert est dans le jeton.** Changer d'arbre donne de nouveaux jetons, puis la page se recharge entièrement : rien de l'arbre précédent ne reste à l'écran ni en mémoire, et une fenêtre restée sur l'ancien arbre ne peut pas écrire dans le nouveau.
4. **Fermer n'est qu'un état de la fenêtre** (`sessionStorage`) : l'écran ne montre plus que la liste des arbres. Tout est déjà enregistré. Au lancement suivant, Racines rouvre le dernier arbre : personne ne se retrouve devant un écran vide sans l'avoir demandé.
5. **Photos et sauvegardes séparées.** Chaque arbre ajouté a son dossier de photos (`medias/<identifiant>`) ; celui d'origine garde le sien. Une sauvegarde porte l'identifiant de son arbre. Celle d'un autre arbre se rouvre à part, sans remplacer l'arbre ouvert.
6. **Supprimer** fait d'abord une sauvegarde complète, photos comprises. Le dernier arbre ne peut pas être supprimé.
7. **Mode local seulement.** Sur un serveur partagé, changer d'arbre donnerait accès à celui de quelqu'un d'autre : les routes répondent 403.
8. **Le même fichier ouvert deux fois** est reconnu à son empreinte. Racines propose d'ouvrir l'arbre existant, qui contient aussi ce qui a été ajouté depuis.

## Conséquences
- Les réglages propres à un arbre (personne de départ) étaient déjà rangés par arbre dans le navigateur.
- L'écran d'import de Gramps Web n'est plus accessible en mode local : il ne faisait ni sauvegarde ni rapport. `/import` mène à l'assistant de Racines.
- L'assistant accepte aussi les formats de Gramps (`.gramps`, `.gpkg`) et de GeneWeb (`.gw`). Le rapport ligne par ligne reste réservé au GEDCOM.
- Le fichier exporté porte le nom de l'arbre.
- Le menu est essayé avec le vrai lanceur par `desktop/e2e/fichier.mjs`, et la partie propre à Windows (dossiers verrouillés à la suppression) par `desktop/smoke_test.py`.
