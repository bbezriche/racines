import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {beforeAll, describe, expect, it} from 'vitest'
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  assignRows,
  assignTracks,
  closeRelatives,
  countGenerations,
  layoutFullTree,
  orderPartners,
  placeRow,
  readTree,
  treeParts,
} from '../../src/RacinesFullTreeLayout.js'
import {
  CardIndex,
  DETAIL_LEVELS,
  FIT_MARGINS,
  detailLevel,
  fitTransform,
  routeLinks,
} from '../../src/RacinesFullTreeCanvas.js'
import {
  ageText,
  eventText,
  lifeFacts,
  lifeYears,
  marriageOf,
  plainText,
  searchPeople,
} from '../../src/RacinesFullTreePeople.js'
import {linkBetween} from '../../src/RacinesKinship.js'
import {
  sliderToZoom,
  tipPlace,
  zoomToSlider,
} from '../../src/views/RacinesViewFullTree.js'

// 'A+B>C,D' is a couple with two children, '?>C,D' children of nobody known
function family(text, i) {
  const [parents, children = ''] = text.split('>')
  const [father, mother] = parents.split('+').map(p => p.replace('?', ''))
  return {
    handle: `f${i}`,
    father: father || null,
    mother: mother || null,
    children: children
      .split(',')
      .filter(Boolean)
      .map(handle => ({handle})),
  }
}

function treeOf(people, ...families) {
  return readTree({
    people: people.split(' ').map(handle => ({handle})),
    families: families.map(family),
  })
}

function positions(tree) {
  const layout = layoutFullTree(tree)
  const by = {}
  for (const card of layout.cards) by[tree.people[card.id].handle] = card
  return {layout, by}
}

// Everybody once, no card over another, and nothing outside the page
function expectSound(tree, layout) {
  expect(layout.cards.map(c => c.id).sort((a, b) => a - b)).toEqual(
    tree.people.map((_, i) => i)
  )
  const index = new CardIndex(layout.cards)
  for (const card of layout.cards) {
    const {x, y} = card
    expect(x).toBeGreaterThanOrEqual(0)
    expect(y).toBeGreaterThanOrEqual(0)
    expect(x + CARD_WIDTH).toBeLessThanOrEqual(layout.width + 0.01)
    expect(y + CARD_HEIGHT).toBeLessThanOrEqual(layout.height + 0.01)
    expect(
      index.within(x + 1, y + 1, x + CARD_WIDTH - 1, y + CARD_HEIGHT - 1)
    ).toEqual([card])
  }
}

// Each child has a line from each family, which ends on the child's card
function expectLinked(tree, layout) {
  const cards = new Map(layout.cards.map(c => [c.id, c]))
  for (const link of layout.links) {
    expect(link.points.every(Number.isFinite)).toBe(true)
    if (link.kind === 'child') {
      const card = cards.get(link.child)
      const [x, y] = link.points.slice(-2)
      expect(x).toBeGreaterThanOrEqual(card.x - 0.01)
      expect(x).toBeLessThanOrEqual(card.x + CARD_WIDTH)
      expect(y).toBeGreaterThanOrEqual(card.y - 0.01)
      expect(y).toBeLessThanOrEqual(card.y + CARD_HEIGHT)
    }
  }
  const wanted = tree.families.reduce((n, f) => n + f.children.length, 0)
  expect(layout.links.filter(l => l.kind === 'child')).toHaveLength(wanted)
}

describe('readTree', () => {
  it('leaves out unknown people, repeats and families of one', () => {
    const tree = readTree({
      people: [{handle: 'a'}, {handle: 'b'}],
      families: [
        {
          handle: 'f',
          father: 'a',
          mother: 'gone',
          children: [{handle: 'b', birth: false}, {handle: 'b'}, {handle: 'x'}],
        },
        {handle: 'g', father: 'a', mother: null, children: []},
      ],
    })
    expect(tree.families).toEqual([
      {handle: 'f', partners: [0], children: [{id: 1, birth: false}]},
    ])
  })

  it('reads nothing', () => {
    const tree = readTree()
    expect(layoutFullTree(tree).cards).toEqual([])
    expect(countGenerations(tree)).toBe(0)
  })
})

describe('assignRows', () => {
  const length = (row, edges) =>
    edges.reduce((n, e) => n + row[e.to] - row[e.from], 0)

  // The best total length, by trying all the rows
  function best(n, edges, rows) {
    let min = Infinity
    const row = new Array(n).fill(0)
    const next = i => {
      if (i === n) {
        if (edges.every(e => row[e.to] > row[e.from])) {
          min = Math.min(min, length(row, edges))
        }
        return
      }
      for (row[i] = 0; row[i] < rows; row[i] += 1) next(i + 1)
      row[i] = 0
    }
    next(0)
    return min
  }

  it('finds the shortest total length', () => {
    let seed = 7
    const random = max => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return Math.floor((seed / 2147483648) * max)
    }
    for (let round = 0; round < 60; round += 1) {
      const n = 6
      const edges = []
      for (let to = 1; to < n; to += 1) edges.push({from: random(to), to})
      for (let k = 0; k < 4; k += 1) {
        const from = random(n - 1)
        edges.push({from, to: from + 1 + random(n - 1 - from)})
      }
      const row = assignRows(n, edges)
      expect(edges.every(e => row[e.to] > row[e.from])).toBe(true)
      expect(Math.min(...row)).toBe(0)
      expect(length(row, edges)).toBe(best(n, edges, 6))
    }
  })

  it('starts each separate set at the top', () => {
    expect([
      ...assignRows(5, [
        {from: 0, to: 1},
        {from: 3, to: 2},
      ]),
    ]).toEqual([0, 1, 1, 0, 0])
  })
})

describe('placeRow', () => {
  it('keeps the order without overlap, as near as possible', () => {
    const row = [0, 1, 2].map(() => ({width: 100, x: 0}))
    placeRow(row, [50, 50, 1000], [1, 1, 1])
    expect(row[1].x - row[0].x).toBe(126)
    expect((row[0].x + row[1].x) / 2).toBe(50)
    expect(row[2].x).toBe(1000)
  })
})

describe('orderPartners', () => {
  it('puts the father on the left', () => {
    expect(orderPartners([1, 2], [[2, 1]])).toEqual([2, 1])
  })

  it('puts the person married several times between the partners', () => {
    const couples = [
      [1, 2],
      [1, 3],
      [1, 4],
    ]
    expect(orderPartners([1, 2, 3, 4], couples)).toEqual([2, 1, 3, 4])
  })
})

describe('assignTracks', () => {
  it('never lets two lines lie on each other', () => {
    const lines = [
      {from: 0, to: 100},
      {from: 50, to: 150},
      {from: 200, to: 300},
    ]
    expect(assignTracks(lines)).toBe(2)
    expect(lines[0].track).not.toBe(lines[1].track)
    expect(lines[2].track).toBe(0)
  })
})

describe('layoutFullTree', () => {
  it('puts partners side by side and children below', () => {
    const tree = treeOf('p m a b', 'p+m>a,b')
    const {layout, by} = positions(tree)
    expectSound(tree, layout)
    expectLinked(tree, layout)
    expect(by.p.y).toBe(by.m.y)
    expect(by.p.x).toBeLessThan(by.m.x)
    expect(by.a.y).toBe(by.b.y)
    expect(by.a.y).toBeGreaterThan(by.p.y + CARD_HEIGHT)
    // the parents over the middle of the children
    expect(by.p.x + by.m.x).toBeCloseTo(by.a.x + by.b.x, -1)
  })

  it('shows both families of a couple, without crossing', () => {
    const tree = treeOf(
      'gf gm hf hm x y c u v',
      'hf+hm>y,v',
      'gf+gm>u,x',
      'x+y>c'
    )
    const {layout, by} = positions(tree)
    expectSound(tree, layout)
    expectLinked(tree, layout)
    expect(by.gf.y).toBe(by.hf.y)
    expect(by.x.y).toBe(by.y.y)
    // the parents of each partner are on the partner's side
    expect(Math.sign(by.gf.x - by.hf.x)).toBe(Math.sign(by.x.x - by.y.x))
  })

  it('brings an uncle down to the row of the niece he married', () => {
    const tree = treeOf(
      'a b uncle s t niece k',
      'a+b>uncle,s',
      's+t>niece',
      'uncle+niece>k'
    )
    const {layout, by} = positions(tree)
    expectSound(tree, layout)
    expectLinked(tree, layout)
    expect(by.niece.y).toBe(by.uncle.y)
    expect(by.uncle.y).toBeGreaterThan(by.s.y)
    expect(by.k.y).toBeGreaterThan(by.niece.y)
  })

  it('joins with a line partners who cannot be in the same row', () => {
    // he married a widow, then her daughter
    const tree = treeOf('h w z d k', 'z+w>d', 'h+w', 'h+d>k')
    const {layout, by} = positions(tree)
    expectSound(tree, layout)
    expectLinked(tree, layout)
    expect(by.d.y).toBeGreaterThan(by.h.y)
    expect(by.k.y).toBeGreaterThan(by.d.y)
    expect(layout.links.filter(l => l.apart)).toHaveLength(1)
  })

  it('draws a tree with an impossible loop', () => {
    const tree = treeOf('a b c', 'a>b', 'b>c', 'c>a')
    const {layout} = positions(tree)
    expectSound(tree, layout)
    expect(layout.links).toHaveLength(3)
  })

  it('links several marriages, unknown parents and adoptions', () => {
    const tree = treeOf(
      'h w1 w2 w3 a b c d e',
      'h+w1>a',
      'h+w2>b',
      'h+w3>c',
      '?>d,e',
      'w3>d'
    )
    const {layout} = positions(tree)
    expectSound(tree, layout)
    expectLinked(tree, layout)
    expect(layout.links.filter(l => l.kind === 'partners')).toHaveLength(3)
  })

  it('shows separate families and people without any link', () => {
    const tree = treeOf('p m a q n z1 z2', 'p+m>a', 'q+n')
    expect(treeParts(tree).map(part => part.people.length)).toEqual([
      3, 2, 1, 1,
    ])
    const {layout, by} = positions(tree)
    expectSound(tree, layout)
    expect(layout.titles.map(t => [t.kind, t.count])).toEqual([
      ['others', 2],
      ['alone', 2],
    ])
    expect(by.q.y).toBeGreaterThan(by.a.y)
    expect(by.z1.y).toBeGreaterThan(by.q.y)
  })

  it('piles up brothers and sisters only in wide trees', () => {
    const children = n => Array.from({length: n}, (_, i) => `c${i}`)
    const small = treeOf(`p m ${children(6).join(' ')}`, `p+m>${children(6)}`)
    const wide = treeOf(`p m ${children(30).join(' ')}`, `p+m>${children(30)}`)
    const ys = tree =>
      new Set(layoutFullTree(tree).cards.map(card => card.y)).size
    expect(ys(small)).toBe(2)
    expect(ys(wide)).toBe(6)
    expectSound(wide, layoutFullTree(wide))
    expectLinked(wide, layoutFullTree(wide))
  })
})

// A real tree of 3 010 people, read well enough for the layout
function readGedcom(path) {
  const people = []
  const families = []
  let current = null
  for (const line of readFileSync(path, 'latin1').split(/\r?\n/)) {
    const [, level, id, tag, value] =
      /^\s*(\d+) (?:(@[^@]+@) )?(\w+) ?(.*)$/.exec(line) ?? []
    if (level === '0') {
      current = {handle: id, children: []}
      if (tag === 'INDI') people.push(current)
      if (tag === 'FAM') families.push(current)
    } else if (level === '1') {
      if (tag === 'HUSB') current.father = value
      if (tag === 'WIFE') current.mother = value
      if (tag === 'CHIL') current.children.push({handle: value})
    }
  }
  return {people, families}
}

describe('royal92.ged, 3 010 people', () => {
  let tree
  let layout
  beforeAll(() => {
    tree = readTree(
      readGedcom(
        resolve(__dirname, '../../../tools/gedcom-bench/reel/royal92.ged')
      )
    )
    layout = layoutFullTree(tree)
  })

  it('shows everybody once, linked, without overlap', () => {
    expect(layout.cards).toHaveLength(3010)
    expectSound(tree, layout)
    expectLinked(tree, layout)
  })

  it('puts parents above their children', () => {
    const y = new Map(layout.cards.map(card => [card.id, card.y]))
    for (const {partners, children} of tree.families) {
      for (const p of partners) {
        for (const c of children) expect(y.get(p)).toBeLessThan(y.get(c.id))
      }
    }
  })

  it('has the proportions of a page, and is always the same', () => {
    expect(layout.width / layout.height).toBeGreaterThan(1)
    expect(layout.width / layout.height).toBeLessThan(4)
    expect(layoutFullTree(tree)).toEqual(layout)
  })
})

describe('relatives', () => {
  const tree = treeOf('p m a b s k', 'p+m>a,b', 'a+s>k')
  const names = ids => [...ids].map(id => tree.people[id].handle).sort()
  const a = tree.index.get('a')

  it('finds the close relatives', () => {
    const {parents, partners, children} = closeRelatives(tree, a)
    expect([parents, partners, children].map(names)).toEqual([
      ['m', 'p'],
      ['s'],
      ['k'],
    ])
  })

  it('counts the generations', () => {
    expect(countGenerations(tree)).toBe(3)
  })
})

describe('view', () => {
  it('shows the whole page in the view', () => {
    const view = {width: 1000, height: 600}
    const page = {width: 20000, height: 3000}
    const {k, x, y} = fitTransform(page, view)
    expect(x).toBeGreaterThanOrEqual(FIT_MARGINS.left - 0.01)
    expect(y).toBeGreaterThanOrEqual(FIT_MARGINS.top - 0.01)
    expect(x + k * page.width).toBeLessThanOrEqual(1000)
    expect(y + k * page.height).toBeLessThanOrEqual(600)
    // a small tree is not blown up
    expect(fitTransform({width: 200, height: 72}, view).k).toBe(1)
  })

  it('never draws a name smaller than 9 pixels', () => {
    for (const {from, size} of DETAIL_LEVELS) {
      if (size) expect(from * size).toBeGreaterThanOrEqual(9)
    }
    expect(detailLevel(0.01).name).toBe('blocks')
    expect(detailLevel(2).name).toBe('full')
  })

  it('finds the card under the mouse, or a near one', () => {
    const cards = [
      {id: 0, x: 0, y: 0},
      {id: 1, x: 900, y: 0},
    ]
    const index = new CardIndex(cards)
    expect(index.at(10, 10).id).toBe(0)
    expect(index.at(500, 10)).toBe(null)
    expect(index.at(890, 10, 50).id).toBe(1)
  })

  it('goes from the whole tree to the largest zoom with the slider', () => {
    expect(zoomToSlider(0.02, 0.02)).toBe(0)
    expect(zoomToSlider(2.5, 0.02)).toBe(100)
    expect(zoomToSlider(sliderToZoom(37, 0.02), 0.02)).toBe(37)
  })
})

describe('search', () => {
  const people = [
    {name_surname: 'Lefèvre', name_given: 'Pierre', birth: {year: 1752}},
    {name_surname: 'Martin', name_given: 'Jean-Lefebvre'},
    {name_surname: 'Lefèvre', name_given: 'Œdipe', sex: 'F'},
  ]

  it('ignores accents, capitals and the order of the words', () => {
    expect(plainText('LEFÈVRE Œdipe')).toBe('lefevre oedipe')
    expect(searchPeople(people, 'pierre LEFEVRE').found).toEqual([0])
    expect(searchPeople(people, 'lef 1752').found).toEqual([0])
    expect(searchPeople(people, 'oedi').found).toEqual([2])
    expect(searchPeople(people, 'dupont').total).toBe(0)
    expect(searchPeople(people, '  ').total).toBe(0)
  })

  it('limits the list but counts everybody', () => {
    expect(searchPeople(people, 'lef', 2)).toEqual({found: [0, 1], total: 3})
  })

  it('writes the years of a life in French', () => {
    expect(lifeYears({birth: {year: 1819}, death: {year: 1901}})).toBe(
      '1819 – 1901'
    )
    expect(lifeYears({sex: 'F', birth: {year: 1987}})).toBe('née en 1987')
    expect(lifeYears({death: {year: 1650}})).toBe('† 1650')
    expect(lifeYears({})).toBe('')
  })
})

describe('routeLinks', () => {
  const tree = treeOf(
    'gf gm p m u v a c s1 s2',
    'gf+gm>p,u',
    'p+m>a',
    'u+v>c',
    '?>s1,s2'
  )
  const {links} = layoutFullTree(tree)
  const id = handle => tree.index.get(handle)
  const lines = (from, to) =>
    routeLinks(links, [linkBetween(tree, id(from), id(to)).steps])
      .map(({child, people}) =>
        [...people, ...(child === undefined ? [] : ['>', child])]
          .map(p => tree.people[p]?.handle ?? p)
          .join(' ')
      )
      .sort()

  it('follows the lines of the page from one person to the other', () => {
    expect(lines('a', 'c')).toEqual([
      'gf gm',
      'gf gm > p',
      'gf gm > u',
      'p m',
      'p m > a',
      'u v',
      'u v > c',
    ])
    expect(lines('m', 'u')).toEqual(['gf gm', 'gf gm > p', 'gf gm > u', 'p m'])
    expect(lines('s1', 's2')).toEqual(['> s1', '> s2'])
  })
})

describe('facts of a life', () => {
  it('tells dates, places and ages in French', () => {
    const facts = lifeFacts({
      birth: {date: '24 mai 1819', year: 1819, place: 'Kensington'},
      death: {date: '1901', type: 'Burial', age: 81, about: true},
      occupation: 'Reine',
    })
    expect(facts).toEqual([
      {label: 'Naissance', text: '24 mai 1819, Kensington'},
      {label: 'Burial', text: '1901, à environ 81 ans'},
      {label: 'Profession', text: 'Reine'},
    ])
    expect(lifeFacts({})).toEqual([])
    expect(eventText({place: 'Lille'})).toBe('Lille')
    expect(ageText({age: 1})).toBe('à 1 an')
    expect(ageText({age: 0})).toBe('à moins d’un an')
    expect(ageText({age: 0, about: true})).toBe('en bas âge')
  })

  it('finds the marriage of two people', () => {
    const tree = readTree({
      people: [{handle: 'a'}, {handle: 'b'}, {handle: 'c'}],
      families: [
        {handle: 'f', father: 'a', mother: 'b', marriage: {year: 1840}},
        {handle: 'g', father: 'a', mother: 'c'},
      ],
    })
    expect(marriageOf(tree, 1, 0)).toEqual({year: 1840})
    expect(marriageOf(tree, 0, 2)).toBe(undefined)
  })
})

describe('tipPlace', () => {
  const size = {width: 300, height: 200}
  const place = (left, top, height = 600) =>
    tipPlace(
      {left, right: left + 100, top, bottom: top + 40, from: 70, to: 900},
      size,
      height
    )

  it('goes above, or else below, or else at the side', () => {
    expect(place(400, 300)).toEqual({x: 300, y: 100})
    expect(place(400, 100)).toEqual({x: 300, y: 140})
    expect(place(400, 150, 380)).toEqual({x: 500, y: 70})
    expect(place(700, 150, 380)).toEqual({x: 400, y: 70})
  })

  it('stays between the scale and the panel', () => {
    expect(place(80, 300).x).toBe(70)
    expect(place(850, 300).x).toBe(600)
  })
})
