/*
« Tout l’arbre » of a tree made by joining others (« Réunir deux arbres »):
which of the first trees are shown, the people of the others being greyed.
Pure functions, used by RacinesViewFullTree.js. See docs/adr/0019.

`trees` are the first trees, as {name}, and each person has in `trees` the
numbers of those they come from: several for a person found in both, none for
someone added later who has no link with anybody.
*/

// A click on the box of a tree. One tree at least stays shown: without any,
// the page would be all grey, so the last box cleared brings back the others.
export function toggleTree(shown, number) {
  const next = shown.map((on, i) => (i === number ? !on : on))
  return next.some(Boolean) ? next : shown.map((_, i) => i !== number)
}

// The people to show in colour, or null for everybody
export function peopleShown(people, shown) {
  if (shown.every(Boolean)) return null
  const found = new Set()
  people.forEach(({trees}, id) => {
    if (!trees?.length || trees.some(number => shown[number])) found.add(id)
  })
  return found
}

// The number of people of each tree, those in common counted in each
export function treeCounts(people, trees) {
  return trees.map(
    (_, number) =>
      people.filter(person => person.trees?.includes(number)).length
  )
}

// « Côté père », « Côté père et Côté mère », or an empty string
export function originText(person, trees) {
  const names = (person.trees ?? []).map(number => trees[number].name)
  return names.length > 1
    ? `${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}`
    : names.join('')
}
