/*
What « Tout l’arbre » says of a person: the years of their life, the facts
shown when the mouse is on them, and the search by name.
*/

// « 1819 – 1901 », « né en 1819 », « † 1901 »: the years of a person's life
export function lifeYears(person) {
  const birth = person?.birth?.year
  const death = person?.death?.year
  if (birth && death) return `${birth} – ${death}`
  if (birth) return `${person.sex === 'F' ? 'née' : 'né'} en ${birth}`
  if (death) return `† ${death}`
  return ''
}

// « LEFÈVRE » and « lefevre » are the same name when one searches
export function plainText(text) {
  return (text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
}

// The numbers of the people whose name has all the words of `query`, those
// whose surname or given name starts with them first
export function searchPeople(people, query, limit = 8) {
  const words = plainText(query)
    .split(/[\s,]+/)
    .filter(Boolean)
  if (!words.length) return {found: [], total: 0}
  const matches = []
  people.forEach((person, id) => {
    const parts = plainText(
      `${person.name_surname ?? ''} ${person.name_given ?? ''} ${
        person.birth?.year ?? ''
      } ${person.death?.year ?? ''} ${person.gramps_id ?? ''}`
    )
      .split(/[\s'’-]+/)
      .filter(Boolean)
    const text = parts.join(' ')
    if (words.every(word => text.includes(word))) {
      const starts = words.filter(word =>
        parts.some(part => part.startsWith(word))
      ).length
      matches.push({id, starts})
    }
  })
  matches.sort((a, b) => b.starts - a.starts || a.id - b.id)
  return {
    found: matches.slice(0, limit).map(match => match.id),
    total: matches.length,
  }
}

// « à 81 ans », « à environ 50 ans », from the age the API found
export function ageText({age, about} = {}) {
  if (age === undefined) return ''
  if (!age) return about ? 'en bas âge' : 'à moins d’un an'
  return `à ${about ? 'environ ' : ''}${age} ${age > 1 ? 'ans' : 'an'}`
}

// « 22 janvier 1901, Osborne House, à 81 ans »
export function eventText(event) {
  return [event.date, event.place, ageText(event)].filter(Boolean).join(', ')
}

// What is known of a life, as {label, text}. `label` is « Naissance », or
// the name Gramps gives to what stands in for it (« Baptism »), to be
// translated.
export function lifeFacts(person) {
  return [
    person.birth && {
      label: person.birth.type ?? 'Naissance',
      text: eventText(person.birth),
    },
    person.death && {
      label: person.death.type ?? 'Décès',
      text: eventText(person.death),
    },
    person.occupation && {label: 'Profession', text: person.occupation},
  ].filter(Boolean)
}

// The marriage of two people, if something is known of it
export function marriageOf(tree, a, b) {
  return tree.families.find(
    ({partners, marriage}) =>
      marriage && partners.includes(a) && partners.includes(b)
  )?.marriage
}
