# ADR 0010 — Imprimer une branche

Date : 30/12/2026. Statut : accepté.

## Contexte

Brice demande d'imprimer tout ou partie d'une branche, avec un aperçu et le
choix du nombre de générations par page. L'utilisatrice distribue ces pages à
la famille : une personne vivante ne doit pas y figurer par mégarde.

Les rapports PDF de Gramps passent par GTK, Pango et Cairo, ne montrent pas
d'aperçu et ne découpent pas une branche en pages reliées. L'impression du
navigateur seule coupe les cases au bord des feuilles.

## Décision

1. **Une seule mise en page, côté serveur** (`racines/printing/layout.py`).
   Elle place des éléments simples (rectangle, trait, texte, image) en
   millimètres. L'aperçu les dessine en SVG, `pdf.py` les écrit en PDF : les
   deux ne peuvent pas différer.
2. **fpdf2** écrit le PDF : du Python pur, qui n'ajoute rien à compiler à
   l'installateur Windows (licence LGPL). La police « Racines Impression »
   (Inter figée, sans crénage, `tools/police-impression.py`) sert à l'aperçu et
   au PDF : les textes y ont la même largeur.
3. **Les générations par page sont bornées par la lisibilité.** De 2 à 7 en A4
   couchée, 4 en A4 debout, 10 en A3 couchée, 7 en A3 debout. L'écran dit
   pourquoi il s'arrête là.
4. **Ce qui dépasse continue sur une autre page.** La case porte le renvoi
   « → p. 5 », la page d'arrivée rappelle « Suite de X, venant de la page 1 ».
   Les renvois sont cliquables dans l'aperçu et dans le PDF. Un bloc trop haut
   perd d'abord les lieux, puis les dates complètes, enfin se répartit sur
   plusieurs pages. Les petites suites partagent une page.
5. **Un couple de cousins ne double pas le document** : un ancêtre commun est
   développé une fois, les autres cases renvoient à cette page.
6. **Les personnes vivantes sont masquées par défaut** : case « Personne
   vivante », sans nom, date ni photo, y compris dans le titre, les
   propriétés du PDF et le nom du fichier. Le masquage se fait sur le serveur :
   le nom n'est jamais envoyé à l'écran. Les fiches « privées » suivent la même
   règle. L'écran retient les choix de feuille, jamais celui de montrer les
   vivants.

## Conséquences

- Un document s'arrête à 400 pages et 20 000 cases : au-delà, un message
  propose de réduire. Sur royal92.ged (3 010 personnes), l'aperçu prend moins
  d'une seconde et un PDF de 47 pages environ une seconde.
- Changer la police de l'interface ne change pas celle des impressions.
- Contrôles : `tests/test_racines/test_printing.py`,
  `test/unit/racinesPrint.test.js`, `desktop/e2e/impression.mjs` (vrai
  navigateur et relecture du PDF), test de fumée du lanceur sous Windows.
