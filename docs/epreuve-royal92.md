# Épreuve sur un gros arbre réel : royal92.ged (22/12/2026)

Brice a proposé `royal92.ged` pour éprouver Racines. Malgré sa réputation de
fichier « d'exemple », ce n'est pas un fichier fictif : Denis R. Reid y a
saisi en 1992, avec PAF 2.2, 3 010 membres réels des familles royales
européennes, dont près de 500 encore vivants. C'est donc à la fois un test
de volume, un test de vieux logiciel (PAF, encodage ANSEL) et un test de
**protection des personnes vivantes**. Provenance et licence :
`tools/gedcom-bench/reel/LISEZMOI.md`.

## Rejouer

```sh
# API, vrai lanceur sans fenêtre : import, doublons, cohérence, exports
python tools/gedcom-bench/gros_fichier.py --rapport mesures.json
# interface, vrai navigateur, captures dans docs/captures/gros-arbre/
node desktop/e2e/gros_arbre.mjs --python python3
# fidélité ligne à ligne
PYTHONPATH=gramps-web-api python tools/gedcom-bench/bench.py tools/gedcom-bench/reel/royal92.ged
```

Les deux premiers tournent dans la construction GitHub (job Linux) à
chaque envoi.

## Résultats (conteneur de développement)

| Mesure | Résultat |
|---|---|
| Import (assistant, rapport compris) | 3 010 personnes, 1 422 familles en ≈ 10 s |
| Lignes perdues | **0** sur 30 682 |
| Lignes gardées en note « GEDCOM d'origine » | 119 (0,4 %) : `DIV N`, doubles années, adresse de l'auteur |
| Second import du même fichier | refusé (pas de doublons) |
| Export GEDCOM aller-retour | mêmes personnes, familles, 3 011 noms et 4 018 dates ; 2e tour : 0 perte |
| Doublons | 2 paires, **toutes deux de vrais doublons** du fichier (Margaret Audley †1563 et Thomas Howard, duc de Norfolk †1572, saisis deux fois), 0 fausse alerte, 1 s |
| Contrôle de cohérence | 207 remarques en 0,7 s |
| Export « vivants masqués » | 499 vivants deviennent « [Vivant] », sans dates, lieux ni titres ; leurs familles ne gardent que les liens ; ancêtres décédés intacts ; ≈ 15 s |
| Export « vivants retirés » | 499 personnes retirées |
| Interface | accueil, import, arbre, liste, recherche, fiche, doublons, export : 10/10 étapes, chaque écran en moins de 4 s |
| « Afficher tout » (30/12/2026) | les 3 010 personnes et tous leurs liens sur une page, ouverte en moins d'1 s ; une image redessinée en moins de 2 ms ; 4 étapes ajoutées au parcours (14/14) |
| Survol, échelle de temps, plusieurs personnes (31/12/2026) | 3 étapes de plus (17/17) ; les naissances connues d'une ligne sont à 10 ans de l'échelle en médiane, et à moins de 25 ans dans 90 % des cas |

## Défauts trouvés et corrigés

1. **Fuite de données de vivants à l'export protégé (grave).** Les lignes
   d'origine que Racines conserve à l'import et réécrit à l'export (pour ne
   rien perdre) étaient réécrites même sur les personnes et familles que le
   filtre « vivants » venait de masquer : sur royal92, 20 familles de
   couples vivants laissaient sortir leur statut de divorce (`DIV Y`).
   Correction (`racines/gedcom/exporter.py`) : aucune ligne d'origine n'est
   réécrite sur un objet modifié par un filtre de confidentialité, et la
   famille d'un couple vivant ne garde que ses liens (mari, femme, enfants),
   sans notes ni attributs (Gramps n'y retirait que les événements).
2. **Rien ne protégeait les vivants dans l'écran d'export.** L'option
   existait dans l'API mais pas dans l'interface : un export partait avec
   tout. L'écran propose maintenant « Personnes vivantes » : *les masquer*
   (par défaut, conseillé pour partager), *les retirer*, ou *tout garder*
   (pour soi ou pour changer de logiciel). Le format par défaut est GEDCOM
   5.5.1 et le fichier s'appelle `mon-arbre.ged`. Les sauvegardes, elles,
   restent complètes.
3. **Noms PAF mis en note pour rien.** `Albert Augustus Charles//` et
   `Henry William Frederick/Windsor/` sont réécrits par Gramps avec des
   espaces ; la comparaison les croyait différents et en gardait une copie
   en note sur 322 fiches. Les formes équivalentes d'un nom sont maintenant
   reconnues (441 → 119 lignes en note).
4. **Fausses alertes de doublons (8 paires, 6 fausses).** Frères et sœurs
   (« Anna Petrovna » / « Elizabeth Petrovna »), jumeaux numérotés
   (`Twin-Boy_1` / `Twin-Boy_2`), enfants numérotés (`Son` / `Son_2`) et
   prénoms partageant seulement une désignation (`Philip of_Yugoslavia` /
   `Alexander of_Yugoslavia`) étaient proposés. Désormais : un numéro
   d'ordre (chiffres, ou chiffres romains comme Louis XIV / XV) distingue
   deux personnes ; ce qui suit une particule (of, de, von…) n'est pas un
   prénom ; deux enfants des mêmes parents aux prénoms différents ne sont
   pas proposés (un enfant saisi deux fois, « Jean » / « Jean Baptiste »,
   l'est toujours) ; un prénom en partie commun n'est jamais affiché
   « même prénom ».

## Ce qui reste propre au fichier

- Les soulignés de PAF (`Francis_I`, `Louise of_Savoy`) sont affichés tels
  quels : ils font partie des données et reviennent à l'identique à
  l'export. Le fichier ELIE de l'utilisatrice n'en contient pas.
- Les dates s'arrêtent en 1992 : la reine Elizabeth II et le prince Philip
  y sont « vivants », ce qui est juste du point de vue du fichier.
- L'export « vivants masqués » prend ≈ 15 s pour 3 000 personnes (contre
  2 s pour l'export complet) : c'est le calcul « probablement vivant » de
  Gramps pour chaque personne. Une barre de progression s'affiche.
