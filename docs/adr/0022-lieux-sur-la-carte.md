# ADR 0022 : les lieux de l'arbre se placent seuls sur la carte

Date : 01/01/2027. Statut : accepté.

## Contexte
Chaque naissance, mariage ou décès porte déjà un nom de lieu, mais la carte de Gramps n'affiche que les lieux qui ont une latitude et une longitude, à saisir à la main. Un fichier GEDCOM n'en contient presque jamais. Brice demande que toutes les villes et tous les villages de l'arbre apparaissent d'eux-mêmes.

## Décision
1. **Une liste embarquée, pas un service en ligne.** Racines marche sans Internet et aucune donnée de l'arbre ne quitte le PC. Interroger un service de géocodage lui enverrait tous les lieux de la famille. La liste (`racines/lieux/communes.tsv.gz`, 2,4 Mo, 130 000 endroits) contient les communes de France, de Belgique, du Luxembourg et de Suisse, leurs anciennes communes et villages, et les villes du reste du monde. Sources : GeoNames (CC BY 4.0, citée à l'écran) et le Code officiel géographique de l'INSEE. Fabrication : `tools/lieux/`.
2. **Placer seulement ce qui est sûr, demander le reste.** Un lieu mal placé trompe plus qu'un lieu absent. Dans l'ordre : ce qui est écrit (département, pays, code postal) ; un nom qui n'existe qu'une fois ; à noms égaux, celui proche des autres lieux des mêmes personnes et de leurs familles ; une grande ville ; une orthographe proche, seulement dans le voisinage de la famille. Sinon, l'écran « Lieux sur la carte » propose les endroits possibles, et un clic suffit.
3. **Le nom écrit ne change jamais.** Seules la latitude et la longitude sont ajoutées, et la date de modification reste la même. Une position venue du fichier ou saisie à la main n'est jamais remplacée.
4. **Racines se souvient de ce qu'il a fait** (`lieux.json`, à côté de l'arbre) : un lieu retiré de la carte n'y revient pas, un nom corrigé est cherché de nouveau, et rien n'est recalculé tant que l'arbre n'a pas changé.
5. **Quand ?** Après l'ouverture d'un fichier, un import ou une réunion, puis à chaque ouverture de la carte, ce qui couvre les arbres déjà présents et les lieux ajoutés dans une fiche. Un échec ne fait jamais perdre un import.
6. **La carte s'ouvre sur la famille** : les points très éloignés des autres sont laissés de côté pour choisir la vue, mais restent sur la carte.
7. **Une seule demande à la fois, en écriture seulement s'il y a quelque chose à écrire** : Gramps écrit aussi en fermant une base, et deux demandes simultanées se bloquaient (« database is locked », trouvé par l'essai de bout en bout).

## Conséquences
- Mesures sur `royal92.ged` (3 010 personnes, surtout à l'étranger) : 368 lieux placés, 329 à vérifier, 2,4 s. Ce fichier est le cas difficile : beaucoup de châteaux et de villages hors des pays couverts en entier. La liste occupe environ 80 Mo de mémoire, chargés à la première utilisation.
- Les régions et pays n'ont pas de point : ils sont listés à part.
- `lieux.json` n'est pas dans les sauvegardes : après une restauration, les positions sont là (elles sont dans l'arbre), mais les lieux laissés de côté sont proposés une nouvelle fois.
- Le fond de carte reste téléchargé d'Internet, comme avant ; seuls des numéros de carreaux sont demandés.
- Essais : `test_lieux_moteur.py`, `test_lieux_api.py`, `racinesPlaces.test.js`, `desktop/e2e/lieux.mjs` (en CI).
