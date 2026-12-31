import {describe, expect, it} from 'vitest'
import {layoutFullTree, readTree} from '../../src/RacinesFullTreeLayout.js'
import {
  growingPoints,
  heightOfYear,
  marksOf,
  rowText,
  scalesInView,
  timeMarks,
  timeScales,
} from '../../src/RacinesFullTreeTime.js'

// Generations of parents and children born every 30 years from 1700
function lineOf(prefix, years) {
  const people = years.map((year, i) => ({
    handle: `${prefix}${i}`,
    ...(year && {birth: {year}}),
  }))
  const families = years.slice(1).map((_, i) => ({
    handle: `${prefix}f${i}`,
    father: `${prefix}${i}`,
    children: [{handle: `${prefix}${i + 1}`}],
  }))
  return {people, families}
}

const scalesOf = (...lines) => {
  const tree = readTree({
    people: lines.flatMap(l => l.people),
    families: lines.flatMap(l => l.families),
  })
  return timeScales(tree.people, layoutFullTree(tree))
}

describe('timeScales', () => {
  it('puts each row at the year of its people', () => {
    const [scale] = scalesOf(lineOf('a', [1700, 1730, null, 1790]))
    expect(scale.points.map(p => p.year)).toEqual([1700, 1730, 1790])
    expect(scale.rows).toHaveLength(4)
    expect(scale.rows[2]).toMatchObject({people: 1, known: 0})
    // the row without a date is where time goes by evenly
    const middle = (scale.rows[2].top + scale.rows[2].bottom) / 2
    expect(heightOfYear(scale.points, 1760)).toBeCloseTo(middle)
  })

  it('has one scale per family and none for people alone', () => {
    const scales = scalesOf(
      lineOf('a', [1700, 1730, 1760]),
      lineOf('b', [1900, 1930]),
      lineOf('c', [null, 1930]),
      {people: [{handle: 'z', birth: {year: 1500}}], families: []}
    )
    expect(scales.map(s => s.points.length)).toEqual([3, 2, 0])
    expect(scales[1].top).toBeGreaterThan(scales[0].bottom)
  })

  it('tells most people from a few far away', () => {
    const years = [1650, ...Array.from({length: 20}, (_, i) => 1700 + i), 1880]
    const [scale] = scalesOf({
      people: [
        {handle: 'p', birth: {year: 1670}},
        ...years.map((year, i) => ({handle: `c${i}`, birth: {year}})),
      ],
      families: [
        {
          handle: 'f',
          father: 'p',
          children: years.map((_, i) => ({handle: `c${i}`})),
        },
      ],
    })
    expect(scale.rows[1]).toMatchObject({
      people: 22,
      known: 22,
      from: 1650,
      to: 1880,
      most: [1701, 1718],
    })
    expect(scale.points[1].year).toBe(1709.5)
  })
})

describe('growingPoints', () => {
  it('puts together rows whose years go back', () => {
    expect(
      growingPoints([
        {y: 0, year: 1700, weight: 1},
        {y: 100, year: 1760, weight: 3},
        {y: 200, year: 1740, weight: 1},
        {y: 300, year: 1800, weight: 1},
      ])
    ).toEqual([
      {y: 0, year: 1700},
      {y: 125, year: 1755},
      {y: 300, year: 1800},
    ])
  })
})

describe('timeMarks', () => {
  const points = [
    {y: 0, year: 1590},
    {y: 1000, year: 1690},
    {y: 1500, year: 1790},
    {y: 3500, year: 1990},
  ]
  const years = space => timeMarks(points, space).map(m => m.year)

  it('marks the centuries, then more where there is room', () => {
    expect(years(480)).toEqual([1590, 1700, 1800, 1850, 1900, 1990])
    expect(years(600)).toEqual([1590, 1800, 1900, 1990])
    expect(years(300)).toEqual([1590, 1650, 1700, 1800, 1850, 1900, 1950, 1990])
    expect(timeMarks(points, 480)[1]).toEqual({
      year: 1700,
      y: 1050,
      major: true,
    })
  })

  it('never puts two marks closer than asked, in order', () => {
    for (const space of [5, 20, 60, 100, 250, 700, 5000]) {
      const marks = timeMarks(points, space)
      expect(marks.length).toBeGreaterThan(0)
      marks.forEach((m, i) => {
        expect(m.y).toBeGreaterThanOrEqual(0)
        expect(m.y).toBeLessThanOrEqual(3500)
        if (i) expect(m.y - marks[i - 1].y).toBeGreaterThanOrEqual(space)
      })
    }
  })

  it('marks nothing finer than ten years, and the ends', () => {
    const short = [
      {y: 0, year: 1800},
      {y: 1000, year: 1820},
    ]
    expect(timeMarks(short, 20).map(m => m.year)).toEqual([1800, 1810, 1820])
    expect(timeMarks([], 20)).toEqual([])
  })
})

describe('scalesInView', () => {
  const box = (part, left, right, top, bottom, dated = true) => ({
    part,
    left,
    right,
    top,
    bottom,
    points: dated ? [{}, {}] : [],
  })
  const scales = [
    box(0, 0, 1000, 0, 500),
    box(1, 0, 300, 700, 900),
    box(2, 400, 700, 700, 800),
    box(3, 0, 300, 1000, 1100, false),
  ]
  const parts = (x1, y1, x2, y2) =>
    scalesInView(scales, {x1, y1, x2, y2}).map(s => s.part)

  it('shows the scale of a family that is alone at its height', () => {
    expect(parts(0, 0, 1000, 1200)).toEqual([0])
    expect(parts(0, 400, 350, 1200)).toEqual([0, 1])
    expect(parts(350, 600, 1000, 1200)).toEqual([2])
    expect(parts(0, 950, 1000, 1200)).toEqual([])
  })
})

describe('marksOf', () => {
  it('keeps the marks of two families apart', () => {
    const scale = (y, year) => ({
      points: [
        {y, year},
        {y: y + 100, year: year + 90},
      ],
    })
    const [one, two] = marksOf([scale(0, 1905), scale(110, 1605)], 40)
    expect(one.marks.map(m => m.year)).toEqual([1905, 1950, 1995])
    expect(two.marks.map(m => m.year)).toEqual([1650, 1695])
  })
})

describe('rowText', () => {
  it('says what is known of a row', () => {
    expect(
      rowText({
        people: 1118,
        known: 93,
        from: 1734,
        to: 1907,
        most: [1757, 1884],
      })
    ).toEqual([
      '1\u202f118 personnes',
      '93 années de naissance connues',
      'De 1734 à 1907',
      'La plupart de 1757 à 1884',
    ])
    expect(rowText({people: 1, known: 0})).toEqual([
      '1 personne',
      'Aucune année de naissance connue',
    ])
    expect(rowText({people: 2, known: 2, from: 1700, to: 1700})).toEqual([
      '2 personnes',
      'Toutes les années de naissance connues',
      'En 1700',
    ])
  })
})
