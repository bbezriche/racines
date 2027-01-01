/*
What unites two people of the tree, for « Tout l’arbre »: the way from one to
the other, their nearest common ancestors, and the word for it in French
(« sa grand-mère », « son cousin germain »).

A link by descent always wins over a shorter one by marriage. Everything here
is a pure function of a tree read by `readTree` (RacinesFullTreeLayout.js).
*/

const known = new WeakMap()

// The parents, children and partners of each person, and the brothers and
// sisters known only as such (a family without parents), read once per tree
export function relatives(tree) {
  if (known.has(tree)) return known.get(tree)
  const lists = () => tree.people.map(() => new Set())
  const links = {
    parents: lists(),
    children: lists(),
    partners: lists(),
    siblings: lists(),
  }
  for (const {partners, children} of tree.families) {
    for (const p of partners) {
      partners.forEach(q => q !== p && links.partners[p].add(q))
      for (const {id} of children) {
        links.children[p].add(id)
        links.parents[id].add(p)
      }
    }
    if (!partners.length) {
      for (const {id} of children) {
        children.forEach(c => c.id !== id && links.siblings[id].add(c.id))
      }
    }
  }
  known.set(tree, links)
  return links
}

// The ancestors, descendants and partners of one or several people. The
// people themselves are among their ancestors and descendants.
export function lineage(tree, ids) {
  const {parents, children, partners} = relatives(tree)
  const walk = next => {
    const found = new Set(ids)
    for (const person of found) next[person].forEach(p => found.add(p))
    return found
  }
  return {
    ancestors: walk(parents),
    descendants: walk(children),
    partners: new Set(ids.flatMap(id => [...partners[id]])),
  }
}

// How far up each ancestor of a person is, nearest first, and the child each
// was reached from
function climb({parents}, id) {
  const steps = new Map([[id, {up: 0, from: -1}]])
  for (const [person, {up}] of steps) {
    for (const p of parents[person]) {
      if (!steps.has(p)) steps.set(p, {up: up + 1, from: person})
    }
  }
  return steps
}

// From an ancestor down to the person `climb` started from
function descent(steps, ancestor) {
  const path = [ancestor]
  while (steps.get(path[path.length - 1]).from >= 0) {
    path.push(steps.get(path[path.length - 1]).from)
  }
  return path
}

// The nearest ancestors that all the people share, at most a couple in a
// usual tree. Someone can be their own ancestor here: a father and his son
// share the father.
export function commonAncestors(tree, ids) {
  if (!ids.length) return []
  const links = relatives(tree)
  const climbs = ids.map(id => climb(links, id))
  const shared = [...climbs[0].keys()].filter(p => climbs.every(c => c.has(p)))
  const distance = p => climbs.reduce((sum, c) => sum + c.get(p).up, 0)
  const nearest = Math.min(...shared.map(distance))
  return shared.filter(p => distance(p) === nearest)
}

// The shortest way between two people through any link, as steps {id, by}
// where `by` is what the person is for the one before
function anyWay({parents, children, partners, siblings}, from, to) {
  const before = new Map([[from, {id: from, by: ''}]])
  const kinds = [
    ['parent', parents],
    ['child', children],
    ['sibling', siblings],
    ['partner', partners],
  ]
  for (const person of before.keys()) {
    if (person === to) break
    for (const [by, list] of kinds) {
      for (const next of list[person]) {
        if (!before.has(next)) before.set(next, {id: person, by})
      }
    }
  }
  if (!before.has(to)) return null
  const steps = []
  for (let id = to; id !== from; id = before.get(id).id) {
    steps.unshift({id, by: before.get(id).by})
  }
  return [{id: from, by: ''}, ...steps]
}

// The link between two people, or null if there is none: the `steps` from one
// to the other, the `common` ancestors they have if they are related by
// descent, and how far `up` and `down` these are
export function linkBetween(tree, from, to) {
  const links = relatives(tree)
  const common = commonAncestors(tree, [from, to])
  if (!common.length) {
    const steps = anyWay(links, from, to)
    return steps && {steps, common, up: -1, down: -1}
  }
  const rise = climb(links, from)
  const fall = climb(links, to)
  const [top] = common
  const up = descent(rise, top).reverse()
  const down = descent(fall, top).slice(1)
  return {
    steps: [
      ...up.map((id, i) => ({id, by: i ? 'parent' : ''})),
      ...down.map(id => ({id, by: 'child'})),
    ],
    common,
    up: up.length - 1,
    down: down.length,
  }
}

// --- In French -------------------------------------------------------------

// A word for a man, a woman, and someone whose sex is unknown
const WORDS = {
  parent: ['père', 'mère', 'parent'],
  child: ['fils', 'fille', 'enfant'],
  sibling: ['frère', 'sœur', 'frère ou sœur'],
  partner: ['conjoint', 'conjointe', 'conjoint'],
  grandparent: ['grand-père', 'grand-mère', 'grand-parent'],
  grandchild: ['petit-fils', 'petite-fille', 'petit-enfant'],
  uncle: ['oncle', 'tante', 'oncle ou tante'],
  greatUncle: ['grand-oncle', 'grand-tante', 'grand-oncle ou grand-tante'],
  nephew: ['neveu', 'nièce', 'neveu ou nièce'],
  greatNephew: ['petit-neveu', 'petite-nièce', 'petit-neveu ou petite-nièce'],
  cousin: ['cousin', 'cousine', 'cousin'],
  descendant: ['descendant', 'descendante', 'descendant'],
  inLawParent: ['beau-père', 'belle-mère', 'beau-parent'],
  inLawChild: ['gendre', 'belle-fille', 'gendre ou belle-fille'],
  stepChild: ['beau-fils', 'belle-fille', 'enfant du conjoint'],
  inLawSibling: ['beau-frère', 'belle-sœur', 'beau-frère ou belle-sœur'],
}

const feminine = person => person?.sex === 'F'

function word(name, person) {
  const [man, woman, either] = WORDS[name]
  if (feminine(person)) return woman
  return person?.sex === 'M' ? man : either
}

// « son oncle », « sa tante », « son arrière-grand-mère »
function his(text, person) {
  const vowel = /^[aeiouéèêh]/i.test(text)
  return `${feminine(person) && !vowel ? 'sa' : 'son'} ${text}`
}

const great = n => 'arrière-'.repeat(n)

// What a person is for the one before on the way between two people
export function stepText(person, by) {
  return by ? his(word(by, person), person) : ''
}

function descentText(tree, from, to, up, down) {
  const person = tree.people[to]
  const e = feminine(person) ? 'e' : ''
  if (!down) {
    if (up === 1) return word('parent', person)
    if (up <= 4) return great(up - 2) + word('grandparent', person)
    return `ancêtre à ${up} générations`
  }
  if (!up) {
    if (down === 1) return word('child', person)
    if (down <= 4) return great(down - 2) + word('grandchild', person)
    return `${word('descendant', person)} à ${down} générations`
  }
  if (up === 1 && down === 1) {
    // Half brothers and sisters: only if the other parents are both known
    const [mine, theirs] = [from, to].map(id => relatives(tree).parents[id])
    const half =
      mine.size > 1 &&
      theirs.size > 1 &&
      [...mine].filter(p => theirs.has(p)).length === 1
    if (!half) return word('sibling', person)
    if (feminine(person)) return 'demi-sœur'
    return person?.sex === 'M' ? 'demi-frère' : 'demi-frère ou demi-sœur'
  }
  if (down === 1 && up <= 4) {
    return up === 2
      ? word('uncle', person)
      : great(up - 3) + word('greatUncle', person)
  }
  if (up === 1 && down <= 4) {
    return down === 2
      ? word('nephew', person)
      : great(down - 3) + word('greatNephew', person)
  }
  if (up === 2 && down === 2) return `${word('cousin', person)} germain${e}`
  if (up === 3 && down === 3) {
    return `${word('cousin', person)} issu${e} de germains`
  }
  if (up === 2 && down === 3) {
    return `${word(
      'nephew',
      person
    )} à la mode de Bretagne (enfant d’un cousin germain)`
  }
  if (up === 3 && down === 2) {
    return `${word('uncle', person)} à la mode de Bretagne (cousin${
      feminine(person) ? 'e' : ''
    } germain${e} d’un parent)`
  }
  return `${word('cousin', person)} éloigné${e}`
}

// Links by marriage that have a word of their own, by the steps to them
const BY_MARRIAGE = {
  partner: 'partner',
  sibling: 'sibling',
  'partner parent': 'inLawParent',
  'parent partner': 'inLawParent',
  'child partner': 'inLawChild',
  'partner child': 'stepChild',
  'partner sibling': 'inLawSibling',
  'sibling partner': 'inLawSibling',
  'partner parent child': 'inLawSibling',
  'parent child partner': 'inLawSibling',
}

// « oncle de sa conjointe », « conjoint de sa cousine germaine »: a link by
// descent before or after a single marriage, or null for a longer way
function throughMarriage(tree, steps) {
  const kin = (from, to) => {
    const {common, up, down} = linkBetween(tree, from, to)
    return common.length ? descentText(tree, from, to, up, down) : null
  }
  const [from, to] = [steps[0].id, steps[steps.length - 1].id]
  if (steps[1].by === 'partner') {
    const partner = tree.people[steps[1].id]
    const text = kin(steps[1].id, to)
    return text && `${text} de ${his(word('partner', partner), partner)}`
  }
  if (steps[steps.length - 1].by === 'partner') {
    const {id} = steps[steps.length - 2]
    const text = kin(from, id)
    return (
      text &&
      `${word('partner', tree.people[to])} de ${his(text, tree.people[id])}`
    )
  }
  return null
}

// What `to` is for `from`: « sa grand-mère », « son cousin germain »
export function kinshipText(
  tree,
  from,
  to,
  link = linkBetween(tree, from, to)
) {
  if (from === to) return ''
  if (!link) return 'aucun lien connu'
  const person = tree.people[to]
  // A cousin one has married is first of all a husband or a wife
  if (relatives(tree).partners[from].has(to)) {
    const partner = his(word('partner', person), person)
    if (!link.common.length) return partner
    const kin = descentText(tree, from, to, link.up, link.down)
    return `${partner} et ${his(kin, person)}`
  }
  if (link.common.length) {
    return his(descentText(tree, from, to, link.up, link.down), person)
  }
  const kind =
    BY_MARRIAGE[
      link.steps
        .slice(1)
        .map(step => step.by)
        .join(' ')
    ]
  if (kind) return his(word(kind, person), person)
  return throughMarriage(tree, link.steps) ?? 'parenté par alliance'
}
