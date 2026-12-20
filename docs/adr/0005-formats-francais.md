# ADR 0005 — Dates et noms à la française par défaut

Date : 20/12/2026. Statut : accepté.

## Contexte

Gramps Web affiche les dates en ISO (« 1987-08-29 ») et les noms « Jean
Dupont » ou « Dupont, Jean » selon les écrans. L'utilisatrice vient d'ELIE et
connaît les usages des logiciels français (Heredis, Généatique) : elle ne doit
rien avoir à régler.

## Décision

1. **Dates (API)** : en mode local, Racines impose le format Gramps « Jour Mois
   Année » (`RACINES_DATE_FORMAT = 2`, `gramps_webapi/racines/formats.py`) et
   remplace l'afficheur français de Gramps par une sous-classe qui écrit
   « 1er août 1987 » et le calendrier républicain comme dans les registres
   (« 3 brumaire an VIII » au lieu de « Brumaire 3, 8 (Républicain) »).
   Toutes les dates des profils renvoyés par l'API en profitent, donc tous
   les écrans (arbre, listes, fiches, accueil).
2. **Noms (interface)** : convention des logiciels français, patronyme en
   capitales d'abord, sans virgule : « DUPONT Jean ». `personName.js` (amont)
   reçoit une convention réglable (`setNameConvention`), par défaut celle de
   Gramps Web : les tests amont restent inchangés. `RacinesFormats.js`
   l'applique au démarrage. L'option « Prénom Nom » des graphiques reste
   respectée (« Jean DUPONT »).
3. **Langue** : français au premier lancement, quelle que soit la langue du
   navigateur.

## Conséquences

- Le format de date de Gramps est un réglage global du processus : les tests
  qui créent une application en mode local le remettent en place.
- Une montée de version de Gramps qui corrigerait l'afficheur français rendra
  la sous-classe inutile ; les tests `test_racines/test_formats.py` le diront.
