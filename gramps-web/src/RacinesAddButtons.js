/*
The small « + » on the sides of a person's card, in edit mode: a child on the
side of the descendants, a parent on the side of the ancestors, and a brother,
a sister or a spouse on a third side. See docs/adr/0017.
*/

import {fireEvent} from './util.js'
import {appendPlusIcon, makeAddButton} from './charts/addPersonButton.js'
import {SIDES, availableRelations} from './RacinesAddRelative.js'

const radius = 8
// The area that reacts to the mouse is larger than the drawing
const hitRadius = 14

// The side of the card for each button: trees grow to the right in columns,
// and up in rows
const places = {
  columns: {descendants: 'left', ancestors: 'right', beside: 'top'},
  rows: {descendants: 'bottom', ancestors: 'top', beside: 'right'},
}

// The centre of a button, on the edge of the card. Above and below, it stays
// a little inside: in columns, the next card is only 5px away. So does the one
// on the right in rows, where the circle of a couple touches the card.
function position(side, {boxWidth, boxHeight, vertical}) {
  return {
    left: [-boxWidth / 2 - 2, 0],
    right: [boxWidth / 2 - (vertical ? 11 : 0), 0],
    top: [0, -boxHeight / 2 + 4],
    bottom: [0, boxHeight / 2 - 4],
  }[side]
}

// Draws the buttons of each node, or removes them without `canEdit`. The data
// of a node has a `person` and a `handle`. `labels` gives the text of each
// button, see addButtonLabels.
export function updateAddButtons(
  nodes,
  {canEdit, vertical = false, labels = {}, palette, boxWidth, boxHeight}
) {
  const sides = places[vertical ? 'rows' : 'columns']
  const buttons = nodes
    .selectChildren('.add-relative-btn')
    .data(
      node =>
        canEdit && node.person
          ? Object.keys(SIDES)
              .filter(name => availableRelations(node.person, name).length)
              .map(name => ({name, node}))
          : [],
      ({name}) => name
    )
    .join(enter => {
      const button = enter.append('g').attr('class', 'add-relative-btn')
      makeAddButton(button, function ({name, node}) {
        fireEvent(this, 'add-new-person-relation', {
          handle: node.handle,
          side: name,
        })
      })
      button
        .append('circle')
        .attr('class', 'hit')
        .attr('r', hitRadius)
        .attr('fill', 'transparent')
      button
        .append('circle')
        .attr('class', 'disc')
        .attr('r', radius)
        .attr('stroke-width', 1.5)
      appendPlusIcon(button, 3.5)
      button.append('title')
      return button
    })
    .attr('data-side', ({name}) => name)
    .attr(
      'transform',
      ({name}) =>
        `translate(${position(sides[name], {
          boxWidth,
          boxHeight,
          vertical,
        }).join(', ')})`
    )
  buttons
    .select('.disc')
    .attr('fill', palette.addButton)
    .attr('stroke', palette.personBox)
  buttons.selectAll('line').attr('stroke', palette.addButtonIcon)
  const text = ({name, node}) => labels[name]?.(node.person) ?? ''
  buttons.attr('aria-label', text)
  buttons.select('title').text(text)
}
