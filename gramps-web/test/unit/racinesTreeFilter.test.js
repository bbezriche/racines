import {describe, expect, it} from 'vitest'
import {
  originText,
  peopleShown,
  toggleTree,
  treeCounts,
} from '../../src/RacinesTreeFilter.js'
import {linksAmong} from '../../src/RacinesFullTreeCanvas.js'

const TREES = [{name: 'Côté père'}, {name: 'Côté mère'}]
// one person of each tree, one of both, and one added later without relatives
const PEOPLE = [{trees: [0]}, {trees: [1]}, {trees: [0, 1]}, {}]

describe('toggleTree', () => {
  it('greys a tree and brings it back', () => {
    expect(toggleTree([true, true], 1)).toEqual([true, false])
    expect(toggleTree([true, false], 1)).toEqual([true, true])
  })

  it('never leaves the page all grey', () => {
    expect(toggleTree([true, false], 0)).toEqual([false, true])
    expect(toggleTree([false, true, false], 1)).toEqual([true, false, true])
  })
})

describe('peopleShown', () => {
  it('is everybody when all the trees are shown', () => {
    expect(peopleShown(PEOPLE, [true, true])).toBe(null)
    expect(peopleShown(PEOPLE, [])).toBe(null)
  })

  it('keeps the people in common with either tree', () => {
    expect([...peopleShown(PEOPLE, [true, false])]).toEqual([0, 2, 3])
    expect([...peopleShown(PEOPLE, [false, true])]).toEqual([1, 2, 3])
  })
})

it('counts the people in common in each tree', () => {
  expect(treeCounts(PEOPLE, TREES)).toEqual([2, 2])
})

it('says where a person comes from', () => {
  expect(PEOPLE.map(person => originText(person, TREES))).toEqual([
    'Côté père',
    'Côté mère',
    'Côté père et Côté mère',
    '',
  ])
  expect(originText({trees: [0, 1, 2]}, [...TREES, {name: 'Cousins'}])).toBe(
    'Côté père, Côté mère et Cousins'
  )
})

describe('linksAmong', () => {
  const links = [
    {kind: 'partners', people: [0, 1]},
    {kind: 'child', people: [0, 1], child: 2},
    {kind: 'child', people: [], child: 3},
  ]

  it('keeps the lines between the people shown', () => {
    expect(linksAmong(links, new Set([0, 1, 2, 3]))).toEqual(links)
    // one parent is enough for the line of a child, not for a couple
    expect(linksAmong(links, new Set([0, 2]))).toEqual([links[1]])
    expect(linksAmong(links, new Set([0, 1]))).toEqual([links[0]])
    expect(linksAmong(links, new Set([3]))).toEqual([links[2]])
  })
})
