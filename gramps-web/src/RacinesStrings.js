/*
Plain French wording of Racines.

The Gramps translations use the vocabulary of genealogists who know Gramps
(« Souche », « Individu par défaut », « Objet média »). For the screens a
beginner sees, these words are replaced with everyday French. The overlay
wins over both the frontend and the backend translations.
*/

export const RACINES_FR = {
  Home: 'Accueil',
  'Family Tree': 'Arbre',
  People: 'Personnes',
  Person: 'Personne',
  Search: 'Rechercher',
  Media: 'Photos et documents',
  'Media Object': 'Photo ou document',
  'Media Objects': 'Photos et documents',
  'New Media': 'Nouvelle photo',
  'New Person': 'Nouvelle personne',
  'Home Person': 'Personne de départ',
  'Set _Home Person': 'Choisir comme personne de départ',
  'No Home Person set.': "Vous n'avez pas encore choisi de personne de départ.",
  'Home page image': "Image de l'accueil",
  'Home page note': "Note de l'accueil",
  Settings: 'Réglages',
  Preferences: 'Réglages',
  Lists: 'Listes',
  Timeline: 'Frise chronologique',
  Map: 'Carte',
  Help: 'Aide',
  // a Gramps key that its French translation turns into « Assistant »
  Aide: 'Aide',
  Import: 'Importer',
  Add: 'Ajouter',
  'Show all': 'Tout afficher',
  'Person Details': 'Voir la fiche',
  'Max Ancestor Generations': "Générations d'ancêtres affichées",
  'Max Descendant Generations': 'Générations de descendants affichées',
  'Name Display Format': 'Affichage des noms',
  'Tree direction': "Sens de l'arbre",
  'Relationship to home person': 'Lien avec la personne de départ',
  self: 'C’est la personne de départ',
  'Add a new person': 'Ajouter une personne',
  'Edit Person': 'Modifier la personne',
  'Open in map': 'Voir sur la carte',
  'Show on timeline': 'Voir sur la frise',
  'Timeline Chart': 'Frise chronologique',
  'Fan Chart': 'Roue',
  '2-Way Fan Chart': 'Roue double',
  Lifespans: 'Durées de vie',
  Reset: 'Rétablir',
  Close: 'Fermer',
}

// The strings with the Racines wording on top, for French
export function withRacinesStrings(strings, lang) {
  if (!lang || !lang.startsWith('fr')) {
    return strings
  }
  return {...strings, ...RACINES_FR}
}
