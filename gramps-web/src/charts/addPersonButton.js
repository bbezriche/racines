import {fireEvent} from '../util.js'
import {chartPalette} from './palette.js'

// RACINES: an SVG group that acts as a button, with the mouse and the keyboard.
// Shared with the small « + » of RacinesAddButtons.js.
export function makeAddButton(selection, activate) {
  function onActivate(event, d) {
    activate.call(this, d)
    event.stopPropagation()
    event.preventDefault()
  }
  return selection
    .attr('role', 'button')
    .attr('tabindex', 0)
    .style('cursor', 'pointer')
    .on('click', onActivate)
    .on('keydown', function (event, d) {
      if (event.key === 'Enter' || event.key === ' ') {
        onActivate.call(this, event, d)
      }
    })
    .on('pointerdown', e => e.stopPropagation())
}

// RACINES: the plus sign of a button, whose arms have a length of `arm`
export function appendPlusIcon(button, arm) {
  for (const [dx, dy] of [
    [arm, 0],
    [0, arm],
  ]) {
    button
      .append('line')
      .attr('x1', -dx)
      .attr('x2', dx)
      .attr('y1', -dy)
      .attr('y2', dy)
      .attr('stroke-width', 1.5)
      .attr('stroke-linecap', 'round')
      .style('pointer-events', 'none')
  }
}

// Appends a circular "+" button to each node in the selection.
// cx, cy: center position relative to the node's origin.
// getHandle(d) must return the person handle for a given datum.
export function appendAddPersonButton(
  nodeSelection,
  cx,
  cy,
  getHandle,
  palette = chartPalette
) {
  const r = 10

  const btn = nodeSelection
    .append('g')
    .attr('class', 'add-person-btn')
    .attr('transform', `translate(${cx}, ${cy})`)
    .style('filter', 'drop-shadow(0 1px 3px rgba(0,0,0,0.45))')
  makeAddButton(btn, function (d) {
    fireEvent(this, 'add-new-person-relation', {handle: getHandle(d)})
  })

  btn.append('circle').attr('r', r).attr('opacity', 0.9)
  appendPlusIcon(btn, 4)

  colorAddPersonButtons(btn, palette)
}

// Colours the circle and plus sign of the buttons in the selection
export function colorAddPersonButtons(buttons, palette = chartPalette) {
  buttons.select('circle').attr('fill', palette.addButton)
  buttons.selectAll('line').attr('stroke', palette.addButtonIcon)
}
