# ADR 0013 : échelle de temps, survol et choix de plusieurs personnes dans « Tout l'arbre »

Date : 31/12/2026. Statut : accepté. Complète l'ADR 0009.

## Contexte
Brice demande trois ajouts à la vue de l'arbre entier : des informations au survol, une échelle de temps sur les côtés, et le choix de plusieurs personnes. Il a confirmé l'usage de ce choix : mettre en valeur ensemble les personnes, leurs lignées et le lien qui les unit.

Les rangées de la vue sont des générations. Deux personnes d'une même rangée peuvent être nées à des dizaines d'années d'écart, et beaucoup de dates manquent.

## Décision
1. **L'échelle suit les rangées, elle ne les déplace pas** (`RacinesFullTreeTime.js`). Chaque rangée est placée à la médiane des années de naissance connues, qui résiste aux dates fausses. Si une rangée semble plus ancienne que celle du dessus, elles sont regroupées à leur moyenne, pour que le temps descende toujours. Entre deux rangées, il avance régulièrement. Placer chaque personne à sa date exacte a été écarté : les conjoints ne seraient plus côte à côte, et une personne sans date n'aurait pas de place.
2. **L'échelle dit ce qu'elle ignore.** Rien n'est tracé avant la première ni après la dernière rangée datée. Aucune graduation n'est plus fine que dix ans. Au survol d'une personne, son année exacte s'affiche à sa hauteur ; au survol de l'échelle, l'étendue réelle de la rangée et le nombre de dates connues.
3. **Une échelle par famille séparée**, montrée quand cette famille est seule à sa hauteur dans la vue. Deux familles côte à côte n'ont pas les mêmes années aux mêmes hauteurs.
4. **La parenté est calculée dans la page** (`RacinesKinship.js`), pas par `/api/relations`. Le calcul de Gramps s'arrête à 15 générations par défaut et donne des tournures comme « l'ascendante lointaine (6ème génération) ». Le nôtre donne aussi le chemin, dont le dessin a besoin. Un lien par filiation passe toujours avant un chemin plus court par mariage.
5. **Les liens partent de la première personne choisie**, au plus pour 30 personnes. Au-delà, seules les lignées restent : trente chemins superposés ne se lisent plus.
6. **Tout arrive avec l'arbre** : lieux, âge au décès, métier et mariage sont dans `GET /api/racines/full-tree`. Le survol n'attend aucune requête.
7. **« Nom inconnu »** remplace les signes qu'ELIE écrit pour une personne sans nom (`N /,/`, `? /?/`, `.. /../`), dans toute l'interface et à l'impression. Les données ne changent pas.

## Conséquences
- L'âge au décès est exact si les deux dates sont complètes et sûres ; sinon il est annoncé « environ ».
- La fiche au survol n'existe pas au clavier ni sur un écran tactile : le panneau d'une personne donne les mêmes informations.
