/*
The scale of time on the sides of « Tout l’arbre ».

The rows of the page are generations, not dates, so the scale has to be
honest about what it knows. Each row stands at the middle (median) of the
known years of birth of its people; between two rows, time goes by evenly.
Rows without any date take no part in it, and nothing is drawn before the
first or after the last row with a date. The exact years are given when the
mouse is on a person or on the scale itself.

Each family has its own scale, as separate families are drawn one under the
other. Everything here is a pure function: no DOM.
*/

import {CARD_HEIGHT, CARD_WIDTH} from './RacinesFullTreeLayout.js'

// The steps between two marks, each a divisor of the one before. Closer
// marks would promise more than the middle of a row can tell.
const STEPS = [100, 50, 10]
// Known years from which « most people » can be told from everybody
const MANY = 10

const quantile = (sorted, share) =>
  sorted[Math.round((sorted.length - 1) * share)]

function median(sorted) {
  const half = sorted.length >> 1
  return sorted.length % 2
    ? sorted[half]
    : (sorted[half - 1] + sorted[half]) / 2
}

// Makes the years grow from one row to the next: where they do not, the rows
// are put together at their average, as little changed as possible (« pool
// adjacent violators »)
export function growingPoints(rows) {
  const pools = []
  for (const {y, year, weight} of rows) {
    let pool = {y: y * weight, year: year * weight, weight}
    for (;;) {
      const last = pools[pools.length - 1]
      if (!last || last.year / last.weight < pool.year / pool.weight) break
      pools.pop()
      pool = {
        y: last.y + pool.y,
        year: last.year + pool.year,
        weight: last.weight + pool.weight,
      }
    }
    pools.push(pool)
  }
  return pools.map(({y, year, weight}) => ({
    y: y / weight,
    year: year / weight,
  }))
}

// The scale of each family of the page: where it is (`left`, `right`, `top`,
// `bottom`), its `rows` ({top, bottom, people, known, from, to, most}, from
// the top) and the `points` ({y, year}) that link heights to years. A family
// without two rows with different years has no points.
export function timeScales(people, layout) {
  const parts = new Map()
  for (const {id, x, y, row, part} of layout.cards) {
    if (part >= 0) {
      if (!parts.has(part)) {
        parts.set(part, {
          part,
          left: Infinity,
          right: -Infinity,
          top: Infinity,
          bottom: -Infinity,
          rows: new Map(),
        })
      }
      const scale = parts.get(part)
      scale.left = Math.min(scale.left, x)
      scale.right = Math.max(scale.right, x + CARD_WIDTH)
      scale.top = Math.min(scale.top, y)
      scale.bottom = Math.max(scale.bottom, y + CARD_HEIGHT)
      if (!scale.rows.has(row)) {
        scale.rows.set(row, {
          top: Infinity,
          bottom: -Infinity,
          people: 0,
          years: [],
        })
      }
      const line = scale.rows.get(row)
      line.top = Math.min(line.top, y)
      line.bottom = Math.max(line.bottom, y + CARD_HEIGHT)
      line.people += 1
      const year = people[id]?.birth?.year
      if (year) line.years.push(year)
    }
  }
  return [...parts.values()].map(scale => {
    const rows = [...scale.rows.values()].sort((a, b) => a.top - b.top)
    rows.forEach(({years}) => years.sort((a, b) => a - b))
    const points = growingPoints(
      rows
        .filter(({years}) => years.length)
        .map(({top, bottom, years}) => ({
          y: (top + bottom) / 2,
          year: median(years),
          weight: years.length,
        }))
    )
    return {
      ...scale,
      rows: rows.map(({top, bottom, people: count, years}) => ({
        top,
        bottom,
        people: count,
        known: years.length,
        from: years[0],
        to: years[years.length - 1],
        most:
          years.length >= MANY
            ? [quantile(years, 0.1), quantile(years, 0.9)]
            : null,
      })),
      points: points.length > 1 ? points : [],
    }
  })
}

// The height of a year on a scale, which has to be within its points
export function heightOfYear(points, year) {
  const i = Math.max(
    1,
    points.findIndex(point => point.year >= year)
  )
  const [a, b] = [points[i - 1], points[i]]
  return a.y + ((b.y - a.y) * (year - a.year)) / (b.year - a.year)
}

// The years to mark on a scale as {year, y, major}, with at least `space`
// page units between two marks: both ends, then round years. The centuries
// come first; what lies between two marks is divided only where all its marks
// have room, so that the marks stay regular.
export function timeMarks(points, space) {
  if (points.length < 2) return []
  const mark = year => ({
    year,
    y: heightOfYear(points, year),
    major: year % 100 === 0,
  })
  const ends = [points[0], points[points.length - 1]].map(({year, y}) => ({
    year: Math.round(year),
    y,
    major: true,
  }))
  const [first, last] = ends
  if (last.y - first.y < space) return [first]
  // The round years between two marks, away from the ends
  const between = (from, to, step) => {
    const marks = []
    const start = Math.floor(from.year / step) * step + step
    for (let year = start; year < to.year; year += step) {
      if (year > points[0].year && year < points[points.length - 1].year) {
        const item = mark(year)
        if (item.y - first.y >= space && last.y - item.y >= space) {
          marks.push(item)
        }
      }
    }
    return marks
  }
  const roomy = marks =>
    marks.every((m, i) => !i || m.y - marks[i - 1].y >= space)
  const divide = (from, to, level) => {
    if (level === STEPS.length) return []
    const marks = between(from, to, STEPS[level])
    if (!marks.length) return divide(from, to, level + 1)
    if (!roomy([from, ...marks, to])) {
      return level ? [] : crowded(marks, space)
    }
    return [...marks, to].flatMap((next, i) => [
      ...divide(i ? marks[i - 1] : from, next, level + 1),
      ...(next === to ? [] : [next]),
    ])
  }
  return [first, ...divide(first, last, 0), last]
}

// The centuries that have room when they do not all have it, the roundest
// ones first
function crowded(marks, space) {
  const kept = []
  for (const step of [500, 200, 100]) {
    for (const m of marks) {
      if (
        m.year % step === 0 &&
        kept.every(other => Math.abs(other.y - m.y) >= space)
      ) {
        kept.push(m)
      }
    }
  }
  return kept.sort((a, b) => a.y - b.y)
}

// The scales to show for a view of the page: those of the families in view
// that share their heights with no other family in view
export function scalesInView(scales, {x1, y1, x2, y2}) {
  const seen = scales.filter(
    s => s.left < x2 && s.right > x1 && s.top < y2 && s.bottom > y1
  )
  return seen.filter(
    s =>
      s.points.length &&
      seen.every(o => o === s || o.top >= s.bottom || o.bottom <= s.top)
  )
}

// The scales with their marks. Where two families are one just above the
// other, the marks of the second leave room for those of the first.
export function marksOf(scales, space) {
  const taken = []
  return scales.map(scale => {
    const marks = timeMarks(scale.points, space).filter(({y}) =>
      taken.every(other => Math.abs(other - y) >= space)
    )
    taken.push(...marks.map(({y}) => y))
    return {...scale, marks}
  })
}

// What a row of the scale tells, in French
export function rowText({people, known, from, to, most}) {
  const n = (count, one, many) =>
    `${count.toLocaleString('fr-FR')} ${count > 1 ? many : one}`
  const lines = [n(people, 'personne', 'personnes')]
  if (!known) return [...lines, 'Aucune année de naissance connue']
  lines.push(
    known === people
      ? 'Toutes les années de naissance connues'
      : n(known, 'année de naissance connue', 'années de naissance connues')
  )
  lines.push(from === to ? `En ${from}` : `De ${from} à ${to}`)
  if (most && (most[0] !== from || most[1] !== to)) {
    lines.push(
      most[0] === most[1]
        ? `La plupart en ${most[0]}`
        : `La plupart de ${most[0]} à ${most[1]}`
    )
  }
  return lines
}
