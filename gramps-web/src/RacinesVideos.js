/*
The tutorial videos, and which of them help on which screen. They are made by
tools/videos and put online from the folder videos/ of the repository; the
application only links to them, so that it stays light. The titles are those
of the scenarios (checked by a test).
*/

// GitHub Pages, see .github/workflows/page-videos.yml
export const VIDEOS_URL = 'https://bbezriche.github.io/racines/'

export const VIDEO_TITLES = {
  '01-comprendre-son-arbre': 'Comprendre son arbre',
  '02-decouvrir-l-ecran': 'Découvrir l’écran',
  '03-se-deplacer-dans-l-arbre': 'Se déplacer dans l’arbre',
  '04-ajouter-un-enfant': 'Ajouter un enfant',
  '05-ajouter-un-parent': 'Ajouter un père ou une mère',
  '06-ajouter-un-conjoint': 'Ajouter un mari ou une femme',
  '07-chercher-une-personne': 'Chercher une personne',
  '08-corriger-une-fiche': 'Corriger ou compléter une fiche',
  '09-ajouter-une-photo': 'Ajouter une photo',
  '10-sauvegarder': 'Sauvegarder',
  '11-revenir-en-arriere': 'Réparer une erreur',
  '12-reprendre-l-arbre-elie': 'Reprendre votre arbre d’ELIE',
  '13-reunir-les-doublons': 'Réunir deux fiches en double',
  '14-partager-son-arbre': 'Donner son arbre à quelqu’un',
  '15-supprimer-une-fiche': 'Supprimer une fiche',
  '16-afficher-tout': 'Voir tout l’arbre d’un coup',
  '17-imprimer-une-branche': 'Imprimer une branche',
  '18-ouvrir-un-autre-arbre': 'Ouvrir un autre arbre',
  '19-reunir-deux-arbres': 'Réunir deux arbres',
  '20-relier-plusieurs-personnes': 'Savoir qui est parent de qui',
  '21-ajouter-un-frere-ou-une-soeur': 'Ajouter un frère ou une sœur',
}

// At most two, the most useful one first
const VIDEOS_BY_PAGE = {
  home: ['02', '01'],
  tree: ['04', '05'],
  'arbre-complet': ['16', '20'],
  people: ['07', '15'],
  person: ['08', '09'],
  search: ['07'],
  medialist: ['09'],
  sauvegardes: ['10', '11'],
  imprimer: ['17'],
  export: ['14'],
  importer: ['12'],
  ouvrir: ['18'],
  arbres: ['18', '19'],
  reunir: ['19'],
  doublons: ['13'],
}

// [[id, title], …] of the videos about a screen
export function videosFor(page) {
  return (VIDEOS_BY_PAGE[page] ?? []).map(number =>
    Object.entries(VIDEO_TITLES).find(([id]) => id.startsWith(`${number}-`))
  )
}

// The online page of the videos, opened on one of them
export function videoUrl(id = '') {
  return id ? `${VIDEOS_URL}#${id}` : VIDEOS_URL
}
