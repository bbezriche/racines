/*
Racines — formats français par défaut, sans réglage de l'utilisatrice.

Noms : convention des logiciels de généalogie français (Heredis, Généatique) :
le patronyme d'abord, en capitales, sans virgule (« DUPONT Jean »), partout
où l'interface affiche un nom (arbre, listes, fiches, accueil). « N /,/ »,
« ? /?/ » et « .. /../ », qu'ELIE écrit pour une personne sans nom, donnent
« Nom inconnu ».

Langue : français, quelle que soit la langue du navigateur.

Les dates, elles, sont mises en forme par l'API (« 29 août 1987 », « vers
1650 », « 3 brumaire an VIII ») : voir gramps_webapi/racines/formats.py.
*/
import {setNameConvention} from './personName.js'

export const RACINES_NAME_CONVENTION = {
  surnameFirst: true,
  upperSurname: true,
  comma: false,
  unknown: 'Nom inconnu',
}

export const RACINES_DEFAULT_LANG = 'fr'

export function applyRacinesFormats() {
  setNameConvention(RACINES_NAME_CONVENTION)
}
