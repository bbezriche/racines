// Names of people and families as shown in the interface.
//
// A person's name comes from the name parts of their profile, which the
// backend fills in, or else from the primary name of the person object.

const MISSING = '…'

// RACINES: convention d'affichage des noms, réglable une fois pour toute
// l'application. Par défaut celle de Gramps Web (« John Smith »,
// « Smith, John ») ; Racines choisit celle des logiciels français (Heredis) :
// patronyme en capitales, d'abord, sans virgule (« DUPONT Jean »).
// `unknown` est le texte d'une personne dont le nom est inconnu, écrit
// « N /,/ », « ? /?/ » ou « .. /../ » par d'autres logiciels ; sans lui, ces
// signes sont affichés tels quels.
const convention = {
  surnameFirst: false,
  upperSurname: false,
  comma: true,
  unknown: '',
}

export function setNameConvention(changes) {
  Object.assign(convention, changes)
}

export function getNameConvention() {
  return {...convention}
}

// RACINES: whether a part of a name only says that it is unknown (« , »)
const isMark = part =>
  Boolean(convention.unknown && part) && !/[\p{L}\p{N}]/u.test(part)

// RACINES: a surname as shown, in capitals with the French convention
export function displaySurname(surname) {
  if (isMark(surname)) return ''
  if (!surname) return surname
  return convention.upperSurname ? surname.toLocaleUpperCase('fr-FR') : surname
}

// RACINES: the surname at the start of a name, with the comma of the
// convention (« Smith, » or « DUPONT »)
export function leadingSurname(surname) {
  const text = displaySurname(surname) || MISSING
  return convention.comma ? `${text},` : text
}

// The surnames of a Gramps name, each with its prefix and connector
function surnameText(name) {
  return (name?.surname_list ?? [])
    .map(surname =>
      [surname?.prefix, surname?.surname, surname?.connector]
        .filter(Boolean)
        .join(' ')
    )
    .filter(Boolean)
    .join(' ')
}

// "Given Surname Suffix", or "Surname, Given Suffix" with `surnameFirst`. A
// missing given name or surname is shown as an ellipsis, and a name without
// any of the three is `unnamed`.
function formatParts(
  {given, surname, suffix},
  // RACINES: the order follows the convention unless asked
  {surnameFirst = convention.surnameFirst, unnamed = MISSING} = {}
) {
  if (!given && !surname && !suffix) {
    return unnamed
  }
  // RACINES: « N » (« nomen nescio ») is no name either without a surname
  const first = isMark(given) ? '' : given
  if (
    convention.unknown &&
    !displaySurname(surname) &&
    !suffix &&
    (!first || /^N\.?$/i.test(first))
  ) {
    return convention.unknown
  }
  const parts = surnameFirst
    ? [leadingSurname(surname), first || MISSING, suffix]
    : [first || MISSING, displaySurname(surname) || MISSING, suffix]
  return parts.filter(Boolean).join(' ')
}

// The name of a Gramps name object, e.g. one of a person's alternate names
export function nameText(name, options) {
  return formatParts(
    {
      given: name?.first_name,
      surname: surnameText(name),
      suffix: name?.suffix,
    },
    options
  )
}

// The name of a person profile
export function personProfileName(profile, options) {
  return formatParts(
    {
      given: profile?.name_given,
      surname: profile?.name_surname,
      suffix: profile?.name_suffix,
    },
    options
  )
}

// The name of a person object, from its profile if it was fetched with one
export function personName(person, options) {
  return person?.profile
    ? personProfileName(person.profile, options)
    : nameText(person?.primary_name, options)
}

// The names of the parents of a family profile, empty if it has neither
export function familyProfileName(familyProfile) {
  if (!familyProfile?.father && !familyProfile?.mother) {
    return ''
  }
  return `${personProfileName(familyProfile.father)} & ${personProfileName(
    familyProfile.mother
  )}`
}
