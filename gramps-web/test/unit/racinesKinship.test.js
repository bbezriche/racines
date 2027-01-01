import {describe, expect, it} from 'vitest'
import {readTree} from '../../src/RacinesFullTreeLayout.js'
import {
  commonAncestors,
  kinshipText,
  lineage,
  linkBetween,
  stepText,
} from '../../src/RacinesKinship.js'

// 'p+m>a,b' is a couple with two children, '?>a,b' children of nobody known.
// Names in capitals are women, a name with a digit has no known sex.
function treeOf(...families) {
  const read = families.map((text, i) => {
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
  })
  const handles = new Set(
    read.flatMap(f => [f.father, f.mother, ...f.children.map(c => c.handle)])
  )
  handles.delete(null)
  const sex = h => {
    if (/\d/.test(h)) return 'U'
    return h === h.toUpperCase() ? 'F' : 'M'
  }
  return readTree({
    people: [...handles].map(handle => ({handle, sex: sex(handle)})),
    families: read,
  })
}

const reader = tree => ({
  id: handle => tree.index.get(handle),
  names: ids => [...ids].map(i => tree.people[i].handle).sort(),
  what: (from, to) =>
    kinshipText(tree, tree.index.get(from), tree.index.get(to)),
})

describe('links by descent', () => {
  // six generations: a > b > c > d > e > f, and the line of B's sister
  const tree = treeOf(
    'a+A>b,B',
    'b+X>c,C',
    'c+Y>d',
    'd+Z>e',
    'e+W>f,F',
    'x+B>i,I',
    'i+J>j,JJ',
    'j+K>k',
    'k+L>l',
    'b+V>h'
  )
  const {id, names, what} = reader(tree)

  it.each([
    ['b', 'a', 'son père'],
    ['b', 'A', 'sa mère'],
    ['c', 'A', 'sa grand-mère'],
    ['d', 'A', 'son arrière-grand-mère'],
    ['e', 'a', 'son arrière-arrière-grand-père'],
    ['f', 'A', 'son ancêtre à 5 générations'],
    ['a', 'B', 'sa fille'],
    ['a', 'C', 'sa petite-fille'],
    ['A', 'd', 'son arrière-petit-fils'],
    ['a', 'F', 'sa descendante à 5 générations'],
    ['b', 'B', 'sa sœur'],
    ['c', 'h', 'son demi-frère'],
    ['c', 'B', 'sa tante'],
    ['d', 'B', 'sa grand-tante'],
    ['e', 'B', 'son arrière-grand-tante'],
    ['B', 'C', 'sa nièce'],
    ['B', 'd', 'son petit-neveu'],
    ['B', 'e', 'son arrière-petit-neveu'],
    ['c', 'I', 'sa cousine germaine'],
    ['d', 'JJ', 'sa cousine issue de germains'],
    ['c', 'JJ', 'sa nièce à la mode de Bretagne (enfant d’un cousin germain)'],
    ['d', 'I', 'sa tante à la mode de Bretagne (cousine germaine d’un parent)'],
    ['e', 'l', 'son cousin éloigné'],
    ['b', 'b', ''],
  ])('says what %s and %s are', (from, to, text) => {
    expect(what(from, to)).toBe(text)
  })

  it('goes up to the common ancestor and down again', () => {
    const link = linkBetween(tree, id('c'), id('i'))
    expect(link.steps.map(s => tree.people[s.id].handle)).toEqual([
      'c',
      'b',
      'a',
      'B',
      'i',
    ])
    expect(link.steps.map(s => s.by)).toEqual([
      '',
      'parent',
      'parent',
      'child',
      'child',
    ])
    expect(names(link.common)).toEqual(['A', 'a'])
    expect([link.up, link.down]).toEqual([2, 2])
  })

  it('finds what several people share', () => {
    expect(names(commonAncestors(tree, ['f', 'l', 'h'].map(id)))).toEqual([
      'A',
      'a',
    ])
    expect(names(commonAncestors(tree, ['b', 'f'].map(id)))).toEqual(['b'])
    expect(commonAncestors(tree, ['a', 'A'].map(id))).toEqual([])
    expect(commonAncestors(tree, [])).toEqual([])
  })

  it('puts the lines of several people together', () => {
    const {ancestors, descendants, partners} = lineage(tree, ['C', 'j'].map(id))
    expect(names(ancestors)).toEqual(
      ['A', 'B', 'C', 'J', 'X', 'a', 'b', 'i', 'j', 'x'].sort()
    )
    expect(names(descendants)).toEqual(['C', 'j', 'k', 'l'])
    expect(names(partners)).toEqual(['K'])
  })
})

describe('links by marriage', () => {
  const tree = treeOf(
    'a+A>b,B',
    'b+X>c',
    'y+Y>X,z',
    'b+V',
    'z+Z>q',
    '?>s,S',
    's+T',
    'lone+LONE'
  )
  const {id, what} = reader(tree)

  it.each([
    ['a', 'A', 'sa conjointe'],
    ['b', 'y', 'son beau-père'],
    ['c', 'V', 'sa belle-mère'],
    ['a', 'X', 'sa belle-fille'],
    ['Y', 'b', 'son gendre'],
    ['V', 'c', 'son beau-fils'],
    ['b', 'z', 'son beau-frère'],
    ['B', 'X', 'sa belle-sœur'],
    ['s', 'S', 'sa sœur'],
    ['S', 'T', 'sa belle-sœur'],
    ['B', 'q', 'parenté par alliance'],
    ['b', 'q', 'neveu de sa conjointe'],
    ['q', 'b', 'conjoint de sa tante'],
    ['a', 'lone', 'aucun lien connu'],
  ])('says what %s and %s are', (from, to, text) => {
    expect(what(from, to)).toBe(text)
  })

  it('has no way between people who are not linked', () => {
    expect(linkBetween(tree, id('a'), id('lone'))).toBe(null)
  })

  it('says both when cousins have married', () => {
    const cousins = reader(treeOf('a+A>b,B', 'b+X>c', 'x+B>D', 'c+D>e'))
    expect(cousins.what('c', 'D')).toBe('sa conjointe et sa cousine germaine')
  })

  it('has words for people of unknown sex', () => {
    const unknown = reader(treeOf('a+A>b,p1,p2', 'p1>p3', 'p3>p4'))
    expect(unknown.what('b', 'p1')).toBe('son frère ou sœur')
    expect(unknown.what('A', 'p3')).toBe('son petit-enfant')
    expect(stepText({sex: 'U'}, 'child')).toBe('son enfant')
    expect(stepText({sex: 'F'}, 'child')).toBe('sa fille')
    expect(stepText({sex: 'F'}, '')).toBe('')
  })

  it('stops in a tree where someone is their own ancestor', () => {
    const loop = reader(treeOf('a>b', 'b>c', 'c>a', 'c>d'))
    expect(loop.what('a', 'd')).toBeTruthy()
  })
})
