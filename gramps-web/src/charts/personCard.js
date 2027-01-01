import {local, select} from 'd3-selection'
import {fireEvent} from '../util.js'
import {
  appendAddPersonButton,
  colorAddPersonButtons,
} from './addPersonButton.js'
import {chartPalette} from './palette.js'
import {isHoverDevice} from './util.js'
// RACINES: the small « + » on the sides of the cards
import {updateAddButtons} from '../RacinesAddButtons.js'
// RACINES: certified people have a gold card and a seal
import {CERTIFIED} from '../RacinesCertification.js'
import {appendSeal} from '../RacinesSeal.js'
// RACINES: the colour and the lines chosen for the bubbles
import {LINE_HEIGHT, bubbleLines, openBubbleMenu} from '../RacinesBubbles.js'

// Pattern ids must be unique in the document, and the same person can be
// shown in several cards
let imagePatternCount = 0

// Shortens `s` to fit `length` pixels, estimating the character width
export function clipString(s, length) {
  if (!s) {
    return ''
  }
  const fontSize = 13
  const nChar = length / (fontSize * 0.6)
  if (s.length <= nChar) {
    return s
  }
  if (nChar < 2) {
    return ''
  }
  return `${s.slice(0, nChar - 2)}…`
}

// RACINES: whether a text can be read whole in a card, with a photo or not
const photoSize = 70
export function fitsCard(text, {photo = false, boxWidth = 190} = {}) {
  const width = boxWidth - (photo ? photoSize + 20 : 20)
  return clipString(text, width) === text
}

// Appends the visible part of a person card, centred on each node of the
// selection. `profile(d)` returns the person's profile, and `imageUrl(d)`
// returns the URL of their image or an empty string. Colours come from
// `palette`.
export function appendPersonCard(
  nodes,
  {
    profile,
    imageUrl = () => '',
    boxWidth = 190,
    boxHeight = 90,
    imgPadding = 10,
    nameDisplayFormat,
    birthSymbol,
    deathSymbol,
    palette = chartPalette,
    certification = () => '',
    // RACINES: the lines of a card, and the key of its colour or ''
    lines = d =>
      bubbleLines(profile(d), {nameDisplayFormat, birthSymbol, deathSymbol}),
    color = () => '',
  }
) {
  const left = -boxWidth / 2
  const top = -boxHeight / 2
  // RACINES: a card with more lines keeps the usual size of the photo
  const imgRadius = Math.min(photoSize, boxHeight - imgPadding * 2) / 2
  const certified = d => certification(d) === CERTIFIED
  const textPadding = d =>
    imageUrl(d) ? 2 * imgRadius + 2 * imgPadding : 2 * imgPadding

  nodes
    .append('rect')
    .attr('fill', d => palette.sex[profile(d)?.sex] ?? palette.sex.U)
    .attr('x', left - 4)
    .attr('y', top + 0.5)
    .attr('width', 24)
    .attr('height', boxHeight - 1)
    .attr('rx', 12)
    .attr('ry', 12)

  nodes
    .append('rect')
    .attr('class', 'person-box')
    .attr('fill', d =>
      // RACINES: the chosen colour first, then gold for a certified person,
      // who keeps the gold edge in any case
      color(d)
        ? palette.bubbles[color(d)].card
        : certified(d)
        ? palette.certified.card
        : palette.personBox
    )
    .attr('stroke', d =>
      certified(d)
        ? palette.certified.border
        : palette.bubbles[color(d)]?.border ?? null
    )
    .attr('x', left)
    .attr('y', top)
    .attr('width', boxWidth)
    .attr('height', boxHeight)
    .attr('rx', 8)
    .attr('ry', 8)

  // RACINES: the lines come from RacinesBubbles.js
  nodes
    .selectAll(null)
    .data(d => lines(d).map(line => ({...line, left: left + textPadding(d)})))
    .join('text')
    .attr('x', line => line.left + (line.indent ?? 0))
    .attr('y', (line, i) => top + 25 + LINE_HEIGHT * i)
    .attr('text-anchor', 'start')
    .attr('font-weight', line => line.weight)
    .attr('font-style', line => (line.italic ? 'italic' : null))
    .attr('fill', palette.text)
    .attr('paint-order', 'stroke')
    .text(line => clipString(line.text, -left - line.left - (line.indent ?? 0)))

  nodes
    .filter(d => imageUrl(d))
    .each(function (d) {
      imagePatternCount += 1
      const patternId = `person-card-image-${imagePatternCount}`
      const node = select(this)
      node
        .append('defs')
        .append('pattern')
        .attr('id', patternId)
        .attr('width', 1)
        .attr('height', 1)
        .append('image')
        .attr('width', 2 * imgRadius)
        .attr('height', 2 * imgRadius)
        .attr('xlink:href', imageUrl(d))
      node
        .append('circle')
        .attr('r', imgRadius)
        .attr('cx', left + imgPadding + imgRadius)
        .attr('cy', top + imgPadding + imgRadius)
        .attr('fill', `url(#${patternId})`)
    })

  // RACINES: in the corner that neither the texts, nor the photo, nor the
  // buttons of the edit mode use
  appendSeal(nodes, {
    state: certification,
    palette: palette.certified,
    x: left + 7,
    y: top + 7,
  })
}

// Sets click and hover handling on each node of the selection, and adds the
// add person button in edit mode. Calling it again updates the nodes in place.
export function setPersonCardInteraction(
  nodes,
  {
    profile,
    handle,
    boxWidth = 190,
    boxHeight = 90,
    canEdit = false,
    palette = chartPalette,
  }
) {
  nodes
    .style('cursor', canEdit ? 'default' : 'pointer')
    .on('click', function (event, d) {
      const grampsId = profile(d)?.gramps_id
      if (!canEdit && grampsId) {
        fireEvent(this, 'pedigree:person-selected', {grampsId})
      }
    })
  // RACINES: a right click opens the menu of the bubble
  nodes.on('contextmenu', function (event, d) {
    openBubbleMenu(this, event, {
      handle: handle(d),
      grampsId: profile(d)?.gramps_id,
    })
  })
  // The preview shows while the pointer is on the card itself, so buttons
  // next to the card in the node do not show it
  nodes
    .select('.person-card')
    .on('mouseenter', function (event, d) {
      const grampsId = profile(d)?.gramps_id
      if (canEdit || !grampsId || !isHoverDevice()) {
        return
      }
      fireEvent(window, 'object:preview-show', {
        objectType: 'person',
        grampsId,
        anchorRect: this.getBoundingClientRect(),
        chart: true,
      })
    })
    .on('mouseleave', () => {
      if (isHoverDevice()) {
        fireEvent(window, 'object:preview-hide')
      }
    })

  if (!canEdit) {
    nodes.selectAll('.add-person-btn').remove()
    return
  }
  // Selecting existing buttons passes them the current data of their node
  colorAddPersonButtons(nodes.select('.add-person-btn'), palette)
  appendAddPersonButton(
    nodes.filter(function () {
      return !this.querySelector('.add-person-btn')
    }),
    boxWidth / 2 - 14,
    -boxHeight / 2 + 14,
    handle,
    palette
  )
}

// The inputs each card was last drawn with
const cardInputs = local()

// Draws the card of each node whose person, image, name format or palette
// changed since its card was last drawn. The data of each node has a
// `person`, and each node has a `.person-card` group for the card.
export function drawChangedCards(
  nodes,
  {
    getImageUrl = () => '',
    nameDisplayFormat,
    birthSymbol,
    deathSymbol,
    palette = chartPalette,
    boxWidth,
    boxHeight,
    certification = () => '', // RACINES
    lines = d =>
      bubbleLines(d.person?.profile, {
        nameDisplayFormat,
        birthSymbol,
        deathSymbol,
      }),
    color = () => '',
  }
) {
  const changed = new Set()
  nodes.each(function (d) {
    const inputs = {
      person: d.person,
      imageUrl: getImageUrl(d),
      nameDisplayFormat,
      birthSymbol,
      deathSymbol,
      palette,
      certification: certification(d),
      lines: JSON.stringify(lines(d)),
      color: color(d),
      boxHeight,
    }
    const previous = cardInputs.get(this)
    cardInputs.set(this, inputs)
    if (
      !previous ||
      Object.keys(inputs).some(key => inputs[key] !== previous[key])
    ) {
      changed.add(this)
    }
  })
  const cards = nodes
    .filter(function () {
      return changed.has(this)
    })
    .select('.person-card')
  cards.selectChildren().remove()
  appendPersonCard(cards, {
    profile: d => d.person?.profile,
    imageUrl: getImageUrl,
    boxWidth,
    boxHeight,
    nameDisplayFormat,
    birthSymbol,
    deathSymbol,
    palette,
    certification,
    lines,
    color,
  })
}

// Sets click and hover handling and add person buttons on nodes whose data
// have a `person` and a `handle`, or removes them without `interactive`
export function updatePersonCardInteraction(
  nodes,
  {
    interactive,
    canEdit,
    palette = chartPalette,
    boxWidth,
    boxHeight,
    // RACINES: whether generations are in rows, and the texts of the buttons
    vertical,
    addLabels,
  }
) {
  if (!interactive) {
    clearPersonCardInteraction(nodes)
    return
  }
  setPersonCardInteraction(nodes, {
    profile: d => d.person?.profile,
    handle: d => d.handle,
    boxWidth,
    boxHeight,
    canEdit,
    palette,
  })
  // RACINES: name the main « + » too, and add those of the sides
  if (canEdit && addLabels) {
    const text = d => addLabels.corner(d.person)
    const buttons = nodes.select('.add-person-btn').attr('aria-label', text)
    buttons.selectChildren('title').remove()
    buttons.append('title').text(text)
  }
  updateAddButtons(nodes, {
    canEdit,
    vertical,
    labels: addLabels,
    palette,
    boxWidth,
    boxHeight,
  })
}

// Removes what `setPersonCardInteraction` added: click and hover handling,
// cursors and add person buttons
export function clearPersonCardInteraction(nodes) {
  nodes.style('cursor', null).on('click contextmenu', null)
  nodes.select('.person-card').on('mouseenter mouseleave', null)
  nodes.selectAll('.add-person-btn, .add-relative-btn').remove()
}
