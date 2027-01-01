/*
The gold seal of certified people: a rosette with a tick, or a hollow one with
a question mark when something changed since. The same lines are drawn in the
charts (SVG), in « Tout l'arbre » (canvas) and on the page of a person.
*/

import {css, svg} from 'lit'
import {TO_CHECK} from './RacinesCertification.js'

// The seal is drawn around 0, 0
export const SEAL_RADIUS = 10

const LOBES = 12
const STEPS = 120

const ROSETTE = `${Array.from({length: STEPS}, (_, i) => {
  const angle = (2 * Math.PI * i) / STEPS
  const r = SEAL_RADIUS * (0.94 + 0.06 * Math.cos(LOBES * angle))
  const point = [r * Math.sin(angle), -r * Math.cos(angle)]
  return `${i ? 'L' : 'M'}${point.map(v => v.toFixed(2)).join(',')}`
}).join('')}Z`

const TICK = 'M-4.3,0.4L-1.3,3.4L4.5,-3'
const QUESTION = 'M-2.6,-2.3A2.7,2.7 0 1 1 1.2,0.1Q0,0.8 0,2M0,4.9L0,5'

// What to draw for a state, one shape after the other. Colours are those of
// `palette`: {seal, mark, card}
export function sealShapes(state, palette) {
  const hollow = state === TO_CHECK
  return [
    {
      d: ROSETTE,
      fill: hollow ? palette.card : palette.seal,
      stroke: hollow ? palette.seal : palette.card,
      width: hollow ? 1.8 : 1,
    },
    {
      d: hollow ? QUESTION : TICK,
      fill: 'none',
      stroke: hollow ? palette.seal : palette.mark,
      width: hollow ? 2 : 2.4,
    },
  ]
}

export function sealLabel(state) {
  return state === TO_CHECK ? 'Certification à revérifier' : 'Fiche certifiée'
}

// Adds the seal to d3 selections of SVG groups whose state is `state(d)`
export function appendSeal(nodes, {state, palette, x, y}) {
  const seals = nodes
    .filter(d => state(d))
    .append('g')
    .attr('class', 'certified-seal')
    .attr('data-state', state)
    .attr('transform', `translate(${x}, ${y})`)
    .attr('stroke-linecap', 'round')
    .attr('stroke-linejoin', 'round')
  seals.append('title').text(d => sealLabel(state(d)))
  seals
    .selectAll('path')
    .data(d => sealShapes(state(d), palette))
    .join('path')
    .attr('d', shape => shape.d)
    .attr('fill', shape => shape.fill)
    .attr('stroke', shape => shape.stroke)
    .attr('stroke-width', shape => shape.width)
}

// Draws the seal in a canvas, around x, y
export function drawSeal(ctx, state, palette, x, y, radius) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(radius / SEAL_RADIUS, radius / SEAL_RADIUS)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const shape of sealShapes(state, palette)) {
    const path = new Path2D(shape.d)
    if (shape.fill !== 'none') {
      ctx.fillStyle = shape.fill
      ctx.fill(path)
    }
    ctx.strokeStyle = shape.stroke
    ctx.lineWidth = shape.width
    ctx.stroke(path)
  }
  ctx.restore()
}

export const sealPalette = {
  seal: 'var(--racines-certified-seal)',
  mark: 'var(--racines-certified-mark)',
  card: 'var(--racines-certified-card)',
}

// The seal as an image of `size` pixels, for the pages
export function renderSeal(state, size = 24, palette = sealPalette) {
  return svg`<svg
    class="seal"
    width="${size}"
    height="${size}"
    viewBox="-11 -11 22 22"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >${sealShapes(state, palette).map(
    ({d, fill, stroke, width}) =>
      svg`<path
        d="${d}"
        fill="${fill}"
        stroke="${stroke}"
        stroke-width="${width}"
      ></path>`
  )}</svg>`
}

// « Fiche certifiée » with its seal, on one line
export const sealLineStyles = css`
  .certified-line {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: var(--grampsjs-font-weight-medium);
  }

  .certified-line svg {
    flex: none;
  }
`
