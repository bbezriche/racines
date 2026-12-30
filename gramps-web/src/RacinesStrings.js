/*
Plain French wording of Racines.

The Gramps translations use the vocabulary of genealogists who know Gramps
(« Souche », « Individu par défaut », « Objet média »). For the screens a
beginner sees, these words are replaced with everyday French. The overlay
wins over both the frontend and the backend translations.
*/

// Traductions françaises de Gramps, figées (tools/traductions/catalogue_gramps_fr.py)
import RACINES_GRAMPS_FR from './RacinesGrampsFr.js'

export const RACINES_FR = {
  Home: 'Accueil',
  // the column of the lists: « Identifiant Gramps » means nothing to her
  'Gramps ID': 'N°',
  // buttons of the forms (Gramps: « objet medium »)
  'Select an existing media object': 'Choisir une photo déjà dans Racines',
  'Add a new media object': 'Ajouter une photo ou un document',
  'Select an existing place': 'Choisir un lieu déjà connu',
  'Add a new place': 'Ajouter un nouveau lieu',
  // kinds of date of the date field (Gramps: « Étendu(e) », « Incrémenté(e) »)
  Regular: 'Précise',
  Range: 'Entre deux dates',
  Span: 'De… à…',
  Earliest: 'Au plus tôt',
  Latest: 'Au plus tard',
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
  Plugins: 'Extensions',
  filter: 'Filtrer',
  'Last changed': 'Dernière modification',

  // ---- 100 % français : textes que Gramps et Gramps Web n'ont pas traduits
  // (relevés écran par écran par desktop/e2e/francais.mjs)
  Blog: 'Journal',
  'Blog Post': 'Article du journal',
  'New Blog Post': 'Nouvel article',
  'Latest Blog Post': 'Dernier article du journal',
  'Show in blog': 'Afficher dans le journal',
  "To start using the blog, add a source with tag 'Blog'.":
    'Pour commencer le journal, ajoutez une source avec l’étiquette « Blog ».',
  'Failed to fetch the Blog tag': 'Impossible de lire l’étiquette du journal',
  'Cover image': 'Image de couverture',
  Assistant: 'Assistant',
  'outdated backend': 'serveur à mettre à jour',
  'Attach images': 'Joindre des images',
  'Proposed changes': 'Modifications proposées',
  'Changes applied': 'Modifications appliquées',
  'These changes can no longer be applied.':
    'Ces modifications ne peuvent plus être appliquées.',
  'The information below applies to this child in this family.':
    'Les informations ci-dessous concernent cet enfant dans cette famille.',
  Chromosome: 'Chromosome',
  'Estimated relationship': 'Lien de parenté estimé',
  'This note is also attached to other objects. Your changes will show there too.':
    'Cette note est aussi rattachée à d’autres fiches. Vos modifications y apparaîtront aussi.',
  calendar: 'calendrier',
  'Send welcome e-mail': 'Envoyer un e-mail de bienvenue',
  'All users': 'Tous les utilisateurs',
  'Gramps XML (.gramps), GEDCOM (.ged), GeneWeb (.gw), Pro-Gen (.def), vCard (.vcf), CSV (.csv)':
    'GEDCOM (.ged), le format de tous les logiciels de généalogie ; aussi GeneWeb (.gw), Pro-Gen (.def), vCard (.vcf), CSV (.csv)',
  'Media files are imported separately, under %s.':
    'Les photos et documents s’importent à part, dans %s.',
  '%s files could not be stored.': '%s fichiers n’ont pas pu être enregistrés.',
  'The archive has no file for %s media objects.':
    'L’archive ne contient pas le fichier de %s photos ou documents.',
  'Your tree already contains people. Importing a file again creates duplicates.':
    'Votre arbre contient déjà des personnes. Importer à nouveau un fichier crée des doublons.',
  'Central Person': 'Personne centrale',
  Grandparents: 'Grands-parents',
  'Great-grandparents': 'Arrière-grands-parents',
  'Ancestors, generation %s': 'Ancêtres, génération %s',
  Points: 'Points',
  'Heat map': 'Carte de densité',
  Intensity: 'Intensité',
  Expand: 'Déplier',
  Collapse: 'Replier',
  'Show %s older done tasks': 'Afficher %s tâches terminées plus anciennes',
  'Hide done tasks after %s days':
    'Masquer les tâches terminées après %s jours',
  'Hide done tasks': 'Masquer les tâches terminées',
  'Board view': 'Vue en tableau',
  'List view': 'Vue en liste',
  'To Do': 'À faire',
  'Failed to fetch the ToDo tag': 'Impossible de lire l’étiquette « À faire »',
  'Pending accounts': 'Comptes en attente',
  'Merge into…': 'Réunir avec…',
  'User "%s" will be deleted. Their linked sign-in methods, access tokens and edit history move to the selected user, who keeps their own calendar link if they have one.':
    'L’utilisateur « %s » sera supprimé. Ses moyens de connexion, jetons d’accès et son historique de modifications passent à l’utilisateur choisi, qui garde son propre lien d’agenda s’il en a un.',
  Wikidata: 'Wikidata',
  Occupants: 'Occupants',
  'Error creating note': 'Impossible de créer la note',
  'You do not have permissions to view private records, so the export will be incomplete.':
    'Vous n’avez pas le droit de voir les fiches privées : l’export sera incomplet.',
  'Plugins run with your permissions. Load only plugins you trust.':
    'Les extensions agissent avec vos droits. N’ajoutez que des extensions de confiance.',
  Save: 'Enregistrer',
  Descendants: 'Descendants',
  'No relationship found': 'Aucun lien de parenté trouvé',
  'How people can get an account in this tree':
    'Comment obtenir un compte dans cet arbre',
  'People who register with this link can sign in once you have given them a role.':
    'Les personnes inscrites avec ce lien pourront se connecter quand vous leur aurez donné un rôle.',
  'Who may use AI features': 'Qui peut utiliser l’intelligence artificielle',
  'Users merged': 'Utilisateurs réunis',
  'Welcome e-mail sent': 'E-mail de bienvenue envoyé',
  'Connection to another person': 'Lien avec une autre personne',
  'Blood relatives only': 'Parents par le sang seulement',
  'Affects node spacing and scaling of the graph. If the graph is smaller than the print area: Compress will not change the node spacing. Fill will increase the node spacing to fit the print area in both width and height. Expand will increase the node spacing uniformly to preserve the aspect ratio. If the graph is larger than the print area: Compress will shrink the graph to achieve tight packing at the expense of symmetry. Fill will shrink the graph to fit the print area after first increasing the node spacing. Expand will shrink the graph uniformly to fit the print area.':
    'Règle l’espacement et la taille du graphique. S’il est plus petit que la page : « Compresser » garde l’espacement, « Remplir » l’agrandit pour occuper toute la page, « Étendre » l’agrandit en gardant les proportions. S’il est plus grand que la page : « Compresser » le resserre au détriment de la symétrie, « Remplir » le réduit pour tenir dans la page, « Étendre » le réduit en gardant les proportions.',
  'The minimum amount of free space, in inches, between individual nodes. For vertical graphs, this corresponds to spacing between columns. For horizontal graphs, this corresponds to spacing between rows.':
    'Espace minimal, en pouces, entre deux cases. Pour un graphique vertical, c’est l’espace entre les colonnes ; pour un graphique horizontal, entre les lignes.',
  'Bar Mitzvah': 'Bar-mitsva',
  'Bas Mitzvah': 'Bat-mitsva',
  'Bat Mitzvah': 'Bat-mitsva',
  Catalan: 'Catalan',
  'Complete names replaced, and data removed':
    'Noms remplacés et données retirées',
  'Full names, but data removed': 'Noms complets, données retirées',
  'Given names replaced, and data removed':
    'Prénoms remplacés et données retirées',
  'Included, and all data': 'Inclus, avec toutes les données',
  'Not included': 'Non inclus',
  Con_fidence: 'Con_fiance',
  GE_DCOM: 'GE_DCOM',
  _GeneWeb: '_GeneWeb',
  vC_alendar: 'vC_alendar',
  _vCard: '_vCard',
  '_Web Family Tree': 'Arbre familial _Web',
  Feudal: 'Féodal',
  Inherited: 'Hérité',
  Taken: 'Pris',
  legal: 'légal',
  letter: 'lettre',
  Orthogonal: 'Orthogonal',
  'Horizontal (←)': 'Horizontal (←)',
  'Horizontal (→)': 'Horizontal (→)',
  'Vertical (↑)': 'Vertical (↑)',
  'Vertical (↓)': 'Vertical (↓)',
  Ukraine: 'Ukraine',
  'Unknown ': 'Inconnu ',
  'people with media': 'personnes avec photos',
  'SURNAME, Given (Common)': 'NOM, Prénom (usuel)',
  'The centre person for the report': 'La personne au centre du rapport',
  'Whether to include other events people participated in':
    'Inclure aussi les événements auxquels les personnes ont participé',
  'Volume/Page': 'Volume / page',
  // vocabulaire simple pour les photos (Gramps : « medium »)
  'Edit Media Object': 'Modifier la photo ou le document',
  'Media Note': 'Note sur la photo',
  'Media Reference Note': 'Note sur la photo dans cette fiche',
  'Delete Media': 'Supprimer la photo',
  'Export media': 'Exporter les photos',
  'Media file not found': 'Fichier de la photo introuvable',
  // balises d'ELIE gardées comme types d'événement (voir docs/gedcom-elie.md)
  _SOSA: 'Numéro Sosa',
  _FLAG: 'Marqueur',
  _SIGN: 'Sait signer',
  _CRE: 'Fiche créée le',
  _GED: 'Importée le',
  // attributs créés par l'import GEDCOM de Gramps
  'Media-Type': 'Type de document',
  REFN: 'Référence',
  'REFN-TYPE': 'Type de référence',
  YES: 'Oui',
  NO: 'Non',
  // historique : nom des opérations enregistrées en anglais
  'GEDCOM import': 'Import GEDCOM',
  // informations système (Réglages)
  'multi-tree:': 'plusieurs arbres :',
  'task queue:': 'file de tâches :',
  'chat:': 'assistant :',
  'chat vision:': 'assistant avec images :',
  'locale:': 'langue :',
  'OCR:': 'lecture de texte (OCR) :',
  'ID:': 'identifiant :',
  false: 'non',
  true: 'oui',
  // textes demandés sans traduction (relevés par desktop/e2e/francais.mjs)
  _Open: 'Ouvrir',
  'No notifications': 'Aucune notification',
  'User settings': 'Paramètres utilisateur',
  'System Information': 'Informations système',
  'Log out': 'Se déconnecter',
  Family: 'Famille',
  Event: 'Évènement',
  Place: 'Lieu',
  Repository: 'Dépôt',
  'Father Age': 'Âge du père',
  'Mother Age': 'Âge de la mère',
  'Edit Repository Type': 'Modifier le type de dépôt',
  // messages d'erreur du serveur
  'Not Found': 'Introuvable',
  'Bad Request': 'Demande incorrecte',
  Forbidden: 'Accès refusé',
  Unauthorized: 'Accès refusé',
  'Unprocessable Entity': 'Données incorrectes',
  'Internal Server Error': 'Erreur interne de Racines',
  'Service Unavailable': 'Racines est momentanément indisponible',
  'Request Entity Too Large': 'Le fichier est trop gros',
  'Too Many Requests': 'Trop de demandes à la fois, réessayez dans un instant',
  'Unexpected error.': 'Erreur inattendue.',
  'Error while adding object': 'L’ajout n’a pas pu être enregistré',
  'Error while updating object': 'La modification n’a pas pu être enregistrée',
  'Object does not exist': 'Cette fiche n’existe plus',
  'Empty object': 'La fiche est vide',
  'Empty payload': 'Aucune donnée reçue',
  'Error decoding JSON': 'Données illisibles',
  'Wrong object type': 'Type de fiche incorrect',
  'ETag mismatch. Resource has been modified.':
    'La fiche a été modifiée entre-temps : rechargez la page',
  'Resource does not match provided ETag':
    'La fiche a été modifiée entre-temps : rechargez la page',
  'Person not found': 'Personne introuvable',
  'Person with this Gramps ID not found': 'Personne introuvable',
  'Person with this handle not found': 'Personne introuvable',
  'Media object not found': 'Photo ou document introuvable',
  'File not found': 'Fichier introuvable',
  'File access not allowed': 'Accès au fichier refusé',
  'File is not a valid image file': 'Ce fichier n’est pas une image',
  'File is not a valid PDF file': 'Ce fichier n’est pas un PDF',
  'Image file is corrupt or truncated': 'L’image est abîmée ou incomplète',
  'Image has too many pixels': 'L’image est trop grande',
  'File too large for thumbnailing': 'Fichier trop gros pour un aperçu',
  'Invalid filename': 'Nom de fichier incorrect',
  'Imported file is empty': 'Le fichier importé est vide',
  'Uploaded file is empty': 'Le fichier envoyé est vide',
  'Uploaded archive is too large': 'L’archive envoyée est trop grosse',
  'The uploaded file is not a valid ZIP file.':
    'Le fichier envoyé n’est pas une archive ZIP',
  'Exporter not found': 'Format d’export introuvable',
  'Export function failed': 'L’export a échoué',
  'Not enough free space on disk': 'Pas assez de place sur le disque',
  'No backup directory is configured':
    'Aucun dossier de sauvegarde n’est réglé',
  'Nothing selected to restore': 'Rien n’a été choisi pour la restauration',
  'Filter nesting depth exceeded': 'Filtre trop compliqué',
  'Report cannot be run on this tree':
    'Ce document ne peut pas être créé pour cet arbre',
  'Locale not found': 'Langue introuvable',
  'Bookmark does not exist': 'Ce favori n’existe plus',
  'Tree does not exist': 'L’arbre n’existe pas',
  'Invalid access token': 'Connexion expirée : relancez Racines',
  'Access token not found': 'Connexion expirée : relancez Racines',
  'Token has been revoked': 'Connexion expirée : relancez Racines',
  'Network error': 'Problème de connexion',
  'Failed to fetch': 'Racines ne répond pas : relancez-le',
  'Poppler is not installed': 'Aperçu des PDF indisponible',
  'Tesseract is not installed': 'Lecture de texte indisponible',
  'pytesseract is not installed': 'Lecture de texte indisponible',
  'OpenCV is not installed': 'Reconnaissance des visages indisponible',
  'The ffmpeg binary is not installed': 'Lecture des vidéos indisponible',
  'ffmpeg-python is not installed': 'Lecture des vidéos indisponible',
  'pdf2image is not installed': 'Aperçu des PDF indisponible',
}

// The strings with the Racines wording on top, for French
export function withRacinesStrings(strings, lang) {
  if (!lang || !lang.startsWith('fr')) {
    return strings
  }
  // Textes de Gramps que le serveur n'a pas traduits (catalogue français de
  // Gramps introuvable sur le PC) : la traduction figée de Gramps
  const gramps = {}
  for (const [key, french] of Object.entries(RACINES_GRAMPS_FR)) {
    if (!(key in strings) || strings[key] === key) gramps[key] = french
  }
  return {...strings, ...gramps, ...RACINES_FR}
}

// Valeur écrite telle quelle par une balise d'ELIE, affichée en français
// sans changer la donnée (l'export la réécrit à l'identique) :
// « 1 _SIGN YES » → « Oui », « 1 _CRE 12 MAR 2004 » → « 12 mars 2004 »
const YES_NO = {YES: 'Oui', Y: 'Oui', NO: 'Non', N: 'Non'}
const GEDCOM_MONTHS = {
  JAN: 'janvier',
  FEB: 'février',
  MAR: 'mars',
  APR: 'avril',
  MAY: 'mai',
  JUN: 'juin',
  JUL: 'juillet',
  AUG: 'août',
  SEP: 'septembre',
  OCT: 'octobre',
  NOV: 'novembre',
  DEC: 'décembre',
}
export function racinesYesNo(value) {
  if (typeof value !== 'string') return value
  const upper = value.trim().toUpperCase()
  if (YES_NO[upper]) return YES_NO[upper]
  const date = upper.match(/^(?:(\d{1,2}) )?([A-Z]{3}) (\d{3,4})$/)
  if (date && GEDCOM_MONTHS[date[2]]) {
    const day = date[1] ? `${date[1] === '1' ? '1er' : Number(date[1])} ` : ''
    return `${day}${GEDCOM_MONTHS[date[2]]} ${date[3]}`
  }
  return value
}

// Message d'erreur affiché : sa traduction, ou, pour un message anglais du
// serveur qui n'en a pas, une phrase simple (l'original reste dans le
// détail de la notification)
const ENGLISH_ERROR =
  /\b(the|not|is|are|no|invalid|error|while|found|file|object|does|cannot|allowed|failed|missing|empty|unexpected|too|must|has|have|user|tree|token|unable|could|wrong)\b/i
export function racinesErrorText(original, translated) {
  if (typeof original !== 'string') return translated
  if (translated !== original) return translated
  if (/[àâçéèêëîïôûùœ’«]/i.test(original) || !ENGLISH_ERROR.test(original)) {
    return translated
  }
  return 'Une erreur est survenue. Si elle revient, appelez Brice.'
}
