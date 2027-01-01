/*
Draws the page of « Afficher tout » (see RacinesFullTreeLayout.js) in a
canvas: thousands of cards and lines have to follow the mouse, which an SVG of
that size cannot do.

What a card shows depends on the zoom, so that it can always be read: a block
of colour from far away, then the surname, the full name, and at last the
years and the photo. Text is never drawn smaller than can be read.

The scale of time (see RacinesFullTreeTime.js) is drawn on both sides, over
the page: it follows the page up and down but stays at the edges of the view.
*/

import {select} from 'd3-selection'
import {zoom, zoomIdentity, zoomTransform} from 'd3-zoom'
import 'd3-transition'
import {CARD_HEIGHT, CARD_WIDTH} from './RacinesFullTreeLayout.js'
import {marksOf, scalesInView} from './RacinesFullTreeTime.js'
import {CERTIFIED} from './RacinesCertification.js'
import {drawSeal} from './RacinesSeal.js'
import {BUBBLE_COLORS} from './RacinesBubbleColors.js'

// Space around the page when all of it is shown, in pixels: the title and the
// zoom buttons are above and below it
export const FIT_MARGINS = {top: 88, right: 28, bottom: 88, left: 28}
const MAP_MARGINS = {top: 8, right: 8, bottom: 8, left: 8}
// Zoom at which a card has its full size, and the largest zoom
export const FULL_SIZE = 1
export const MAX_ZOOM = 2.5
// Size of the squares that sort the cards by place, in page units
const CELL = 800
const RADIUS = 9
// Pixels between two years of the scale, and the mouse's reach around a row
const MARK_SPACE = 20
const ROW_REACH = 23
// People chosen together that still get a number on their card
export const MAX_BADGES = 30
// Height of the second line of tools at the top, next to an open panel
const SECOND_LINE = 76
// A drag shorter than this, in pixels, is a click
const CLICK_DISTANCE = 5

// What cards show from a zoom level up, the largest first. `size` is the
// height of the name in page units.
export const DETAIL_LEVELS = [
  {name: 'full', from: 0.7, size: 15.5},
  {name: 'names', from: 0.42, size: 24},
  {name: 'surname', from: 0.25, size: 36},
  {name: 'blocks', from: 0, size: 0},
]

export function detailLevel(k) {
  return DETAIL_LEVELS.find(level => k >= level.from)
}

// The zoom that shows a page of `width` × `height` in a view, as {k, x, y}
export function fitTransform(page, view, margins = FIT_MARGINS) {
  const width = Math.max(1, view.width - margins.left - margins.right)
  const height = Math.max(1, view.height - margins.top - margins.bottom)
  const k = Math.min(
    FULL_SIZE,
    width / Math.max(1, page.width),
    height / Math.max(1, page.height)
  )
  return {
    k,
    x: margins.left + (width - k * page.width) / 2,
    y: margins.top + (height - k * page.height) / 2,
  }
}

// The cards of a layout by place, to find those in view or under the mouse
export class CardIndex {
  constructor(cards) {
    this._cells = new Map()
    for (const card of cards) {
      this._eachCell(
        card.x,
        card.y,
        card.x + CARD_WIDTH,
        card.y + CARD_HEIGHT,
        key => {
          if (!this._cells.has(key)) this._cells.set(key, [])
          this._cells.get(key).push(card)
        }
      )
    }
  }

  _eachCell(x1, y1, x2, y2, callback) {
    for (let i = Math.floor(x1 / CELL); i <= Math.floor(x2 / CELL); i += 1) {
      for (let j = Math.floor(y1 / CELL); j <= Math.floor(y2 / CELL); j += 1) {
        callback(`${i},${j}`)
      }
    }
  }

  // The cards that touch a rectangle, each once
  within(x1, y1, x2, y2) {
    const found = new Set()
    this._eachCell(x1, y1, x2, y2, key => {
      for (const card of this._cells.get(key) ?? []) {
        if (
          card.x <= x2 &&
          card.y <= y2 &&
          card.x + CARD_WIDTH >= x1 &&
          card.y + CARD_HEIGHT >= y1
        ) {
          found.add(card)
        }
      }
    })
    return [...found]
  }

  // The card at a point, or the nearest one within `reach`
  at(x, y, reach = 0) {
    let best = null
    let bestDistance = Infinity
    for (const card of this.within(
      x - reach,
      y - reach,
      x + reach,
      y + reach
    )) {
      const dx = Math.max(card.x - x, 0, x - card.x - CARD_WIDTH)
      const dy = Math.max(card.y - y, 0, y - card.y - CARD_HEIGHT)
      const distance = Math.hypot(dx, dy)
      if (distance < bestDistance) {
        best = card
        bestDistance = distance
      }
    }
    return best
  }
}

// The lines of the page to follow from one person to the next along `routes`,
// each a list of steps {id, by} (see `linkBetween` in RacinesKinship.js)
export function routeLinks(links, routes) {
  const toChild = new Map()
  // The lines of a couple, by the list of its partners, which is the same
  // object in all the lines of a family
  const ofCouple = new Map()
  const add = (map, key, item) => {
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(item)
  }
  for (const item of links) {
    if (item.kind === 'child') add(toChild, item.child, item)
    else add(ofCouple, item.people, item)
  }
  const lines = new Set()
  const follow = (child, wanted) => {
    for (const item of toChild.get(child) ?? []) {
      if (wanted(item.people)) {
        lines.add(item)
        // The line of a child starts between the parents
        ofCouple.get(item.people)?.forEach(line => lines.add(line))
      }
    }
  }
  for (const steps of routes) {
    steps.slice(1).forEach(({id, by}, i) => {
      const before = steps[i].id
      if (by === 'child') follow(id, people => people.includes(before))
      if (by === 'parent') follow(before, people => people.includes(id))
      if (by === 'sibling') {
        for (const child of [before, id]) follow(child, p => !p.length)
      }
      if (by === 'partner') {
        for (const [people, items] of ofCouple) {
          if (people.includes(id) && people.includes(before)) {
            items.forEach(item => lines.add(item))
          }
        }
      }
    })
  }
  return [...lines]
}

// The lines between `people`: those of couples who are all among them, and
// those from one of them to a child who is too
export function linksAmong(links, people) {
  return links.filter(({child, people: couple}) =>
    child === undefined
      ? couple.every(id => people.has(id))
      : people.has(child) &&
        (!couple.length || couple.some(id => people.has(id)))
  )
}

// Colours of the lines, one family after the other, so that neighbours can be
// told apart where they cross
const LINE_COLORS = {
  light: ['#5d7f72', '#a8663f', '#5b7a9d', '#8a7340', '#8a6391', '#5f8550'],
  dark: ['#8fb5a6', '#d59a74', '#93b2d4', '#c4ab72', '#c29bca', '#99c088'],
}

// Reads the colours of the theme from CSS, as a canvas cannot use variables
export function readPalette(element) {
  const doc = element.ownerDocument
  const probe = doc.createElement('span')
  probe.style.display = 'none'
  element.append(probe)
  const read = (value, fallback) => {
    probe.style.color = ''
    probe.style.color = value
    return doc.defaultView.getComputedStyle(probe).color || fallback
  }
  const dark = doc.documentElement.getAttribute('data-theme') === 'dark'
  const palette = {
    dark,
    card: read('var(--grampsjs-chart-person-box)', '#ffffff'),
    text: read('var(--md-sys-color-on-surface)', '#1c201e'),
    muted: read('var(--racines-muted-color)', '#5b625e'),
    border: read('var(--md-sys-color-outline-variant)', '#d8d5ce'),
    primary: read('var(--md-sys-color-primary)', '#2e5e4e'),
    onPrimary: read('var(--md-sys-color-on-primary)', '#ffffff'),
    // what belongs to a tree that is not shown
    grey: dark ? '#6d7370' : '#a9aca9',
    background: read('var(--md-sys-color-surface)', '#f8f7f4'),
    sex: {
      M: read('var(--color-boy)', '#4f8a73'),
      F: read('var(--color-girl)', '#c98a5b'),
      X: read('var(--color-other)', '#8c7bb0'),
      U: read('var(--color-unknown)', '#a3aaa5'),
    },
    certified: {
      card: read('var(--racines-certified-card)', '#fdf0c4'),
      border: read('var(--racines-certified-border)', '#d3a933'),
      seal: read('var(--racines-certified-seal)', '#a87400'),
      mark: read('var(--racines-certified-mark)', '#ffffff'),
    },
    // The colours given by hand, by key
    bubbles: Object.fromEntries(
      Object.entries(BUBBLE_COLORS).map(([key, {light}]) => [
        key,
        {
          card: read(`var(--racines-bubble-${key}-card)`, light.card),
          border: read(`var(--racines-bubble-${key}-border)`, light.border),
        },
      ])
    ),
    lines: LINE_COLORS[dark ? 'dark' : 'light'],
    font: doc.defaultView.getComputedStyle(element).fontFamily || 'sans-serif',
  }
  probe.remove()
  return palette
}

export class FullTreeCanvas {
  // `texts(id)` gives the {surname, given, years} of a person, `sex(id)` their
  // sex, `photo(id)` the address of their photo or an empty string.
  // `certification(id)` the state of their certification (see
  // RacinesCertification.js), `bubble(id)` the key of the colour given by hand,
  // `birthYear(id)` their year of birth if it is known. `onZoom(k)`,
  // `onHover(id, point)`, `onScale(row, point)`, `onPick(id, {add})` and
  // `onArea(ids)` tell what happens: `add` when a key asks to add a person to
  // those already chosen, `onArea` after a drag with that key. `onMenu(id, e)`
  // is a right click on a person.
  constructor(
    canvas,
    {
      texts,
      sex,
      photo,
      certification = () => '',
      bubble = () => '',
      birthYear,
      titles,
      onZoom,
      onHover,
      onScale,
      onPick,
      onArea,
      onMenu,
    }
  ) {
    this.canvas = canvas
    this._texts = texts
    this._sex = sex
    this._photo = photo
    this._certification = certification
    this._bubble = bubble
    this._birthYear = birthYear
    this._titleText = titles
    this._onZoom = onZoom
    this._onHover = onHover
    this._onScale = onScale
    this._onPick = onPick
    this._onArea = onArea
    this._onMenu = onMenu
    this._view = {width: 0, height: 0}
    this._gutters = {left: 0, right: 0}
    this._covered = {right: 0, bottom: 0}
    this._margins = FIT_MARGINS
    this._scales = []
    this._scaleRow = null
    this._area = null
    this._layout = null
    this._index = null
    this._highlight = null
    // The people to show in colour, null for everybody, and their lines
    this._shown = null
    this._shownPaths = []
    this._related = null
    this._routes = []
    this._chosen = []
    this._home = -1
    this._hover = -1
    this._family = null
    this._frame = 0
    this._images = new Map()
    this._fitted = new Map()
    this._overview = null
    this._overviewCanvas = null
    // Whether the whole page is shown and has to stay so when the window
    // changes size
    this._whole = true
    this._moving = false
    this._zoom = zoom()
      .filter(
        e => !e.button && ((!e.ctrlKey && !e.shiftKey) || e.type === 'wheel')
      )
      .clickDistance(CLICK_DISTANCE)
      .on('start', () => {
        this._moving = true
      })
      .on('zoom', e => {
        if (e.sourceEvent) this._whole = false
        this._setHover(-1)
        this._setScaleRow(null)
        this._onZoom?.(e.transform.k)
        this.draw()
      })
      .on('end', () => {
        this._moving = false
      })
    this._selection = select(canvas)
    this._selection.call(this._zoom).on('dblclick.zoom', null)
    this._selection
      .on('click', e => {
        if (this._sideAt(e)) return
        this._onPick?.(this._cardAt(e)?.id ?? -1, {
          add: e.shiftKey || e.ctrlKey || e.metaKey,
        })
      })
      .on('contextmenu', e => {
        const card = this._sideAt(e) ? null : this._cardAt(e)
        if (!card) return
        this._setHover(-1)
        this._onMenu?.(card.id, e)
      })
      .on('dblclick', e => {
        const [x, y] = this._point(e)
        this.zoomBy(2, {at: [x, y], duration: 250})
      })
      .on('mousedown.area', e => {
        if (e.shiftKey && !e.button) this._startArea(e)
      })
      .on('mousemove.hover', e => {
        if (this._moving || this._area) return
        const side = this._sideAt(e)
        this._setHover(side ? -1 : this._cardAt(e)?.id ?? -1)
        this._setScaleRow(side ? this._rowAt(e) : null, side)
      })
      .on('mouseleave.hover', () => {
        this._setHover(-1)
        this._setScaleRow(null)
      })
  }

  destroy() {
    cancelAnimationFrame(this._frame)
    this._selection.on('.zoom', null).on('.hover', null).on('.area', null)
    this._stopArea?.()
    this._selection.on('click contextmenu dblclick', null)
  }

  get transform() {
    return zoomTransform(this.canvas)
  }

  get smallestZoom() {
    return this._layout
      ? fitTransform(this._layout, this._view, this._margins).k
      : FULL_SIZE
  }

  // Keeps the page clear of a panel that covers `right` or `bottom` pixels of
  // the view
  setCovered({right = 0, bottom = 0}, options) {
    this._covered = {right, bottom}
    this._updateMargins(options)
  }

  // The width of the scale of time on each side, 0 without it
  setGutters({left = 0, right = 0}) {
    this._gutters = {left, right}
    this._updateMargins()
    this.draw()
  }

  _updateMargins({duration = 0} = {}) {
    const margins = {
      top: FIT_MARGINS.top,
      right: FIT_MARGINS.right + this._gutters.right + this._covered.right,
      bottom: FIT_MARGINS.bottom + this._covered.bottom,
      left: FIT_MARGINS.left + this._gutters.left,
    }
    if (
      Object.entries(margins).every(([side, v]) => v === this._margins[side])
    ) {
      return
    }
    this._margins = margins
    this._updateExtent()
    if (this._whole) this.showAll({duration})
    else this._onZoom?.(this.transform.k)
  }

  // --- What is shown

  setLayout(layout, scales = []) {
    this._layout = layout
    this._scales = scales
    this._scaleRow = null
    this._index = new CardIndex(layout.cards)
    this._cards = new Map(layout.cards.map(card => [card.id, card]))
    // The numbers of the people may have changed with the tree
    this._fitted.clear()
    this._images.clear()
    this._hover = -1
    this._family = null
    this._paths = this._linePaths(layout.links)
    this._shown = null
    this._shownPaths = []
    this._overview = null
    this._updateExtent()
    if (this._whole) this.showAll()
    this.draw()
  }

  // The lines, sorted by colour and kind so that each set is one path
  _linePaths(links) {
    const paths = new Map()
    for (const item of links) {
      const color = item.color % LINE_COLORS.light.length
      const dashed = Boolean(item.apart || item.adopted)
      const key = `${color}-${dashed}`
      if (!paths.has(key)) {
        paths.set(key, {color, dashed, path: new Path2D()})
      }
      const {path} = paths.get(key)
      const {points} = item
      path.moveTo(points[0], points[1])
      for (let i = 2; i < points.length; i += 2) {
        path.lineTo(points[i], points[i + 1])
      }
    }
    return [...paths.values()]
  }

  setPalette(palette) {
    this._palette = palette
    this._fitted.clear()
    this._overview = null
    this.draw()
  }

  // Forgets the names and photos already prepared
  refresh() {
    this._fitted.clear()
    this.draw()
  }

  setHome(id) {
    this._home = id
    this.draw()
  }

  // Shows people as chosen, with `related` people and the lines between them
  // in full colour and the others faded, and the lines along `routes` (see
  // `routeLinks`) above all. Nobody is chosen without `ids`.
  select(ids, related = null, routes = []) {
    this._chosen = ids
    this._related = related
    this._routes = routes
    this._updateHighlight()
  }

  _updateHighlight() {
    const {
      _chosen: ids,
      _related: related,
      _routes: routes,
      _shown: shown,
    } = this
    this._highlight = null
    if (ids.length && related && this._layout) {
      const {links} = this._layout
      const lit = shown
        ? new Set([...related].filter(id => shown.has(id)))
        : related
      this._highlight = {
        // Who was chosen and the way between them stay in colour, even from
        // a tree that is greyed
        people: new Set([
          ...lit,
          ...ids,
          ...routes.flatMap(steps => steps.map(step => step.id)),
        ]),
        paths: this._linePaths(
          linksAmong(links, lit).filter(item => item.people.length)
        ),
        route: this._linePaths(routeLinks(links, routes)),
      }
    }
    this.draw()
  }

  // Shows only `people` in colour, the others and their lines in grey, or
  // everybody in colour with null
  setShown(people) {
    this._shown = people
    this._shownPaths =
      people && this._layout
        ? this._linePaths(linksAmong(this._layout.links, people))
        : []
    this._overview = null
    this._updateHighlight()
  }

  resize(width, height) {
    if (!width || !height) return
    const {canvas} = this
    const ratio = window.devicePixelRatio || 1
    this._view = {width, height}
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    this._updateExtent()
    if (this._whole) this.showAll()
    // Resizing empties the canvas, so it is drawn again at once
    this.drawNow()
  }

  _updateExtent() {
    if (!this._layout || !this._view.width) return
    const {width, height} = this._layout
    const k = this.smallestZoom
    // The page can always be moved, but never lost out of view
    const [mx, my] = [this._view.width / 2 / k, this._view.height / 2 / k]
    this._zoom
      .extent([
        [0, 0],
        [this._view.width, this._view.height],
      ])
      .scaleExtent([k, MAX_ZOOM])
      .translateExtent([
        [-mx, -my],
        [width + mx, height + my],
      ])
  }

  // --- Moving around

  _go(transform, duration) {
    this._selection.interrupt()
    if (duration > 0) {
      this._selection
        .transition()
        .duration(duration)
        .call(this._zoom.transform, transform)
    } else {
      this._selection.call(this._zoom.transform, transform)
    }
  }

  // The whole page
  showAll({duration = 0} = {}) {
    if (!this._layout || !this._view.width) return
    const {k, x, y} = fitTransform(this._layout, this._view, this._margins)
    this._whole = true
    this._go(zoomIdentity.translate(x, y).scale(k), duration)
  }

  zoomBy(factor, options) {
    this.zoomTo(this.transform.k * factor, options)
  }

  // Zooms to `k`, keeping the point `at` of the view in place, by default its
  // middle
  zoomTo(k, {at, duration = 0} = {}) {
    if (!this._layout || !this._view.width) return
    const {width, height} = this._view
    const [cx, cy] = at ?? [width / 2, height / 2]
    const scale = Math.min(MAX_ZOOM, Math.max(this.smallestZoom, k))
    if (scale <= this.smallestZoom * 1.001) {
      this.showAll({duration})
      return
    }
    this._whole = false
    const [px, py] = this.transform.invert([cx, cy])
    this._go(
      zoomIdentity.translate(cx - px * scale, cy - py * scale).scale(scale),
      duration
    )
  }

  panBy(dx, dy, {duration = 0} = {}) {
    if (!this._layout || !this._view.width) return
    const {x, y, k} = this.transform
    this._whole = false
    this._go(zoomIdentity.translate(x + dx, y + dy).scale(k), duration)
  }

  // Puts a point of the page in the middle of the view
  centreOn(px, py, {k = this.transform.k, duration = 0} = {}) {
    if (!this._layout || !this._view.width) return
    const {width, height} = this._view
    this._whole = false
    this._go(
      zoomIdentity.translate(width / 2 - px * k, height / 2 - py * k).scale(k),
      duration
    )
  }

  // Shows a person in the middle of what is not covered, with a card of a size
  // that can be read, among their relatives
  showPerson(id, {duration = 0} = {}) {
    const card = this._cards?.get(id)
    if (!card) return
    const k = Math.min(FULL_SIZE, Math.max(this.transform.k, 0.8))
    const {right, bottom} = this._covered
    this.centreOn(
      card.x + CARD_WIDTH / 2 + right / 2 / k,
      card.y + CARD_HEIGHT / 2 + bottom / 2 / k,
      {k, duration}
    )
  }

  // Shows several people together, as large as they can be
  showPeople(ids, {duration = 0} = {}) {
    const cards = ids.map(id => this._cards?.get(id)).filter(Boolean)
    if (!cards.length || !this._view.width) return
    const left = Math.min(...cards.map(card => card.x))
    const top = Math.min(...cards.map(card => card.y))
    const page = {
      width: Math.max(...cards.map(card => card.x)) + CARD_WIDTH - left,
      height: Math.max(...cards.map(card => card.y)) + CARD_HEIGHT - top,
    }
    const {k, x, y} = fitTransform(page, this._view, {
      ...this._margins,
      top: this._margins.top + SECOND_LINE,
    })
    this._whole = false
    this._go(
      zoomIdentity.translate(x - left * k, y - top * k).scale(k),
      duration
    )
  }

  // --- The mouse

  _point(e) {
    const box = this.canvas.getBoundingClientRect()
    return [e.clientX - box.left, e.clientY - box.top]
  }

  _cardAt(e) {
    if (!this._index) return null
    const {k} = this.transform
    const [x, y] = this.transform.invert(this._point(e))
    // From far away, a card is smaller than the tip of a finger
    return this._index.at(x, y, k < 0.25 ? 6 / k : 0)
  }

  // The side of the scale of time under the mouse, or an empty string
  _sideAt(e) {
    const [x] = this._point(e)
    if (x < this._gutters.left) return 'left'
    return x > this._view.width - this._gutters.right ? 'right' : ''
  }

  // The row of the scale at the height of the mouse
  _rowAt(e) {
    const y = this.transform.invertY(this._point(e)[1])
    const distance = row => Math.max(row.top - y, y - row.bottom, 0)
    return (
      this._visibleScales()
        .flatMap(scale => scale.rows)
        .filter(row => distance(row) <= ROW_REACH)
        .sort((a, b) => distance(a) - distance(b))[0] ?? null
    )
  }

  _setScaleRow(row, side = '') {
    if (row === this._scaleRow) return
    this._scaleRow = row
    const t = this.transform
    this._onScale?.(
      row,
      row && {
        side,
        top: t.applyY(row.top),
        bottom: t.applyY(row.bottom),
      }
    )
    this.draw()
  }

  // Draws a frame while the mouse is dragged, and chooses the people in it
  _startArea(e) {
    e.preventDefault()
    const doc = this.canvas.ownerDocument
    const from = this._point(e)
    const move = event => {
      const to = this._point(event)
      if (
        !this._area &&
        Math.hypot(to[0] - from[0], to[1] - from[1]) < CLICK_DISTANCE
      ) {
        return
      }
      this._setHover(-1)
      this._area = [from, to]
      this.draw()
    }
    const stop = () => {
      doc.removeEventListener('mousemove', move)
      doc.removeEventListener('mouseup', end)
      this._stopArea = null
      this._area = null
      this.draw()
    }
    const end = () => {
      const area = this._area
      stop()
      if (!area) return
      // The click that ends the drag, if there is one, is not a choice
      const ignore = event => event.stopImmediatePropagation()
      this.canvas.addEventListener('click', ignore, {capture: true})
      setTimeout(() =>
        this.canvas.removeEventListener('click', ignore, {capture: true})
      )
      const [[ax, ay], [bx, by]] = area.map(point =>
        this.transform.invert(point)
      )
      const found = this._index.within(
        Math.min(ax, bx),
        Math.min(ay, by),
        Math.max(ax, bx),
        Math.max(ay, by)
      )
      // From the top left, as one reads
      found.sort((a, b) => a.y - b.y || a.x - b.x)
      this._onArea?.(found.map(card => card.id))
    }
    this._stopArea = stop
    doc.addEventListener('mousemove', move)
    doc.addEventListener('mouseup', end)
  }

  // The lines to the parents, partners and children of a person, and who is
  // at the other end
  _familyOf(id) {
    const links = this._layout.links.filter(
      item => item.child === id || item.people.includes(id)
    )
    const people = new Set(
      links.flatMap(({child = id, people: parents}) => [child, ...parents])
    )
    people.delete(id)
    return {people, paths: this._linePaths(links)}
  }

  _setHover(id) {
    if (id === this._hover) return
    this._hover = id
    this._family = id >= 0 ? this._familyOf(id) : null
    this.canvas.style.cursor = id >= 0 ? 'pointer' : 'grab'
    const card = this._cards?.get(id)
    const t = this.transform
    this._onHover?.(
      id,
      card && {
        left: t.applyX(card.x),
        right: t.applyX(card.x + CARD_WIDTH),
        top: t.applyY(card.y),
        bottom: t.applyY(card.y + CARD_HEIGHT),
        k: t.k,
      }
    )
    this.draw()
  }

  // --- Drawing

  draw() {
    if (this._frame) return
    this._frame = requestAnimationFrame(() => this.drawNow())
  }

  drawNow() {
    cancelAnimationFrame(this._frame)
    this._frame = 0
    const {canvas, _view: view, _palette: palette, _layout: layout} = this
    const ctx = canvas.getContext('2d')
    if (!ctx || !palette || !layout || !view.width) return
    const ratio = canvas.width / view.width
    const {k, x, y} = this.transform
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, view.width, view.height)
    const scales = marksOf(this._visibleScales(), MARK_SPACE / k)
    this._drawTimeLines(ctx, scales)
    ctx.setTransform(ratio * k, 0, 0, ratio * k, ratio * x, ratio * y)
    const {_highlight: highlight, _family: family, _shown: shown} = this
    if (shown) {
      this._drawLines(ctx, this._paths, k, 0.3, {color: palette.grey})
    }
    this._drawLines(
      ctx,
      shown ? this._shownPaths : this._paths,
      k,
      highlight ? 0.22 : 1
    )
    if (highlight) this._drawLines(ctx, highlight.paths, k, 1, {strength: 1.8})
    if (highlight?.route.length) this._drawRoute(ctx, highlight.route, k)
    if (family) this._drawLines(ctx, family.paths, k, 1, {strength: 2.6})
    this._drawTitles(ctx, k)

    const [x1, y1] = this.transform.invert([0, 0])
    const [x2, y2] = this.transform.invert([view.width, view.height])
    const level = detailLevel(k)
    const cards = this._index.within(x1, y1, x2, y2)
    for (const card of cards) {
      const near = card.id === this._hover || family?.people.has(card.id)
      const lit = highlight?.people.has(card.id)
      const grey = shown && !shown.has(card.id) && !lit && !near
      const faded = highlight && !lit && !near
      ctx.globalAlpha = grey || faded ? 0.28 : 1
      this._drawCard(ctx, card, k, level, grey)
    }
    ctx.globalAlpha = 1
    const ring = (id, strong) => {
      const card = this._cards.get(id)
      if (card) this._drawRing(ctx, card, k, strong)
    }
    family?.people.forEach(id => ring(id, false))
    ring(this._home, false)
    ring(this._hover, false)
    this._chosen.forEach(id => ring(id, true))
    if (this._chosen.length > 1 && this._chosen.length <= MAX_BADGES) {
      this._chosen.forEach((id, i) => this._drawBadge(ctx, id, i + 1, k))
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    this._drawArea(ctx)
    this._drawScale(ctx, scales)
    this._drawOverview(ratio)
  }

  _drawLines(ctx, paths, k, alpha, {strength = 1, color: one} = {}) {
    // At least a hair on the screen, whatever the zoom
    const width = strength * Math.max(1.6, 0.7 / k)
    ctx.lineWidth = width
    ctx.lineJoin = 'round'
    ctx.globalAlpha = alpha
    for (const {color, dashed, path} of paths) {
      ctx.strokeStyle = one ?? this._palette.lines[color]
      ctx.setLineDash(dashed ? [width * 5, width * 3] : [])
      ctx.stroke(path)
    }
    ctx.setLineDash([])
    ctx.globalAlpha = 1
  }

  // The way between chosen people, in the main colour over a clear edge
  _drawRoute(ctx, paths, k) {
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    for (const [color, width] of [
      [this._palette.background, 9],
      [this._palette.primary, 5],
    ]) {
      ctx.strokeStyle = color
      ctx.lineWidth = width * Math.max(1, 0.8 / k)
      for (const {path} of paths) ctx.stroke(path)
    }
    ctx.lineCap = 'butt'
  }

  // --- The scale of time

  _visibleScales() {
    const {left, right} = this._gutters
    if (!left && !right) return []
    const {width, height} = this._view
    const [x1, y1] = this.transform.invert([left, 0])
    const [x2, y2] = this.transform.invert([width - right, height])
    return scalesInView(this._scales, {x1, y1, x2, y2})
  }

  // Under the page: a faint line for each year that has a mark, and the row
  // the mouse shows on the scale
  _drawTimeLines(ctx, scales) {
    const {width} = this._view
    const t = this.transform
    ctx.lineWidth = 1
    ctx.strokeStyle = this._palette.border
    for (const {marks} of scales) {
      for (const {y, major} of marks) {
        ctx.globalAlpha = major ? 1 : 0.5
        ctx.beginPath()
        ctx.moveTo(0, t.applyY(y))
        ctx.lineTo(width, t.applyY(y))
        ctx.stroke()
      }
    }
    const card = this._cards.get(this._hover)
    if (card?.part >= 0 && this._birthYear?.(card.id)) {
      const y = t.applyY(card.y + CARD_HEIGHT / 2)
      ctx.globalAlpha = 1
      ctx.strokeStyle = this._palette.primary
      ctx.setLineDash([5, 4])
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(width, y)
      ctx.stroke()
      ctx.setLineDash([])
    }
    const row = this._scaleRow
    if (row) {
      const top = t.applyY(row.top) - 3
      ctx.globalAlpha = 0.16
      ctx.fillStyle = this._palette.primary
      ctx.fillRect(0, top, width, t.applyY(row.bottom) + 3 - top)
    }
    ctx.globalAlpha = 1
  }

  // The years on the sides, and the year of birth of the person under the
  // mouse. `edge` is where the page starts, `way` where the years are.
  _drawScale(ctx, scales) {
    const {width, height} = this._view
    const {left, right} = this._gutters
    const palette = this._palette
    const t = this.transform
    const card = this._cards.get(this._hover)
    const year = card && this._birthYear?.(card.id)
    for (const [edge, way, size] of [
      [left, -1, left],
      [width - right, 1, right],
    ].filter(side => side[2])) {
      ctx.fillStyle = palette.background
      ctx.globalAlpha = 0.94
      ctx.fillRect(way < 0 ? 0 : edge, 0, size, height)
      ctx.globalAlpha = 1
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'center'
      const middle = edge + way * (size / 2 + 3)
      for (const {top, bottom, marks} of scales) {
        ctx.strokeStyle = palette.muted
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.moveTo(edge, Math.max(0, t.applyY(top)))
        ctx.lineTo(edge, Math.min(height, t.applyY(bottom)))
        for (const {y, major} of marks) {
          ctx.moveTo(edge, t.applyY(y))
          ctx.lineTo(edge + way * (major ? 9 : 6), t.applyY(y))
        }
        ctx.stroke()
        for (const mark of marks) {
          ctx.font = `${mark.major ? 600 : 400} 15px ${palette.font}`
          ctx.fillStyle = mark.major ? palette.text : palette.muted
          ctx.fillText(String(mark.year), middle, t.applyY(mark.y))
        }
      }
      if (card && card.part >= 0 && year) {
        const y = t.applyY(card.y + CARD_HEIGHT / 2)
        ctx.fillStyle = palette.primary
        ctx.beginPath()
        ctx.roundRect(way < 0 ? 4 : edge + 2, y - 13, size - 6, 26, 8)
        ctx.fill()
        ctx.font = `600 15px ${palette.font}`
        ctx.fillStyle = palette.onPrimary
        ctx.fillText(
          String(year),
          way < 0 ? size / 2 + 1 : edge + size / 2 - 1,
          y
        )
      }
    }
    ctx.textAlign = 'start'
  }

  // The frame drawn by a drag
  _drawArea(ctx) {
    if (!this._area) return
    const [[ax, ay], [bx, by]] = this._area
    const box = [
      Math.min(ax, bx),
      Math.min(ay, by),
      Math.abs(bx - ax),
      Math.abs(by - ay),
    ]
    ctx.fillStyle = this._palette.primary
    ctx.strokeStyle = this._palette.primary
    ctx.lineWidth = 2
    ctx.globalAlpha = 0.12
    ctx.fillRect(...box)
    ctx.globalAlpha = 1
    ctx.strokeRect(...box)
  }

  _drawTitles(ctx, k) {
    const size = Math.min(150, Math.max(30, 15 / k))
    // Too small to be read when a large tree is shown whole
    if (size * k < 8) return
    ctx.fillStyle = this._palette.muted
    ctx.font = `600 ${size}px ${this._palette.font}`
    ctx.textBaseline = 'alphabetic'
    for (const title of this._layout.titles) {
      // Just above the cards, growing up into the empty space
      ctx.fillText(this._titleText(title), title.x, title.y + 56)
    }
  }

  // The longest start of `text` that fits in `width`, with an ellipsis if cut
  _fit(ctx, text, width) {
    if (ctx.measureText(text).width <= width) return text
    let lo = 0
    let hi = text.length
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2)
      if (ctx.measureText(`${text.slice(0, mid)}…`).width <= width) lo = mid
      else hi = mid - 1
    }
    return lo ? `${text.slice(0, lo).trimEnd()}…` : ''
  }

  // The lines of text of a card at a level of detail, cut to its width
  _cardLines(ctx, id, level, width) {
    const key = `${level.name}-${id}-${width}`
    if (this._fitted.has(key)) return this._fitted.get(key)
    const {font} = this._palette
    const {surname, given, years} = this._texts(id)
    const bold = `600 ${level.size}px ${font}`
    const plain = `400 ${level.size}px ${font}`
    const small = `400 13.5px ${font}`
    let wanted
    if (level.name === 'surname') {
      wanted = [{text: surname || given, font: bold, y: 48}]
    } else if (level.name === 'names') {
      wanted = [
        {text: surname, font: bold, y: 31},
        {text: given, font: plain, y: 59},
      ]
    } else {
      const texts = [
        {text: surname, font: bold},
        {text: given, font: plain},
        {text: years, font: small, muted: true},
      ].filter(line => line.text)
      // One to three lines, in the middle of the card
      const first = 5 + CARD_HEIGHT / 2 - ((texts.length - 1) * 19) / 2
      wanted = texts.map((line, i) => ({...line, y: first + i * 19}))
    }
    const lines = wanted
      .filter(line => line.text)
      .map(line => {
        ctx.font = line.font
        return {...line, text: this._fit(ctx, line.text, width)}
      })
    this._fitted.set(key, lines)
    return lines
  }

  _cardColor(id, grey) {
    const {sex, grey: none} = this._palette
    return grey ? none : sex[this._sex(id)] ?? sex.U
  }

  _drawCard(ctx, card, k, level, grey = false) {
    const {x, y, id} = card
    const palette = this._palette
    const color = this._cardColor(id, grey)
    // A card greyed by the filter is not gold
    const state = grey ? '' : this._certification(id)
    const certified = state === CERTIFIED
    // The colour given by hand comes before gold, whose edge stays
    const given = grey ? undefined : palette.bubbles[this._bubble(id)]
    if (level.name === 'blocks') {
      ctx.fillStyle = color
      ctx.fillRect(x, y, CARD_WIDTH, CARD_HEIGHT)
      if (given || certified) {
        // From far away: that colour over all but the band
        ctx.fillStyle = (given ?? palette.certified).border
        ctx.fillRect(x + CARD_WIDTH / 3, y, (2 * CARD_WIDTH) / 3, CARD_HEIGHT)
      }
      return
    }
    ctx.beginPath()
    ctx.roundRect(x, y, CARD_WIDTH, CARD_HEIGHT, RADIUS)
    const colors = given ?? (certified ? palette.certified : palette)
    ctx.fillStyle = colors.card
    ctx.fill()
    ctx.lineWidth = certified || given ? 1.5 : 1
    ctx.strokeStyle = (certified ? palette.certified : colors).border
    ctx.stroke()
    ctx.beginPath()
    ctx.roundRect(x, y, 8, CARD_HEIGHT, [RADIUS, 0, 0, RADIUS])
    ctx.fillStyle = color
    ctx.fill()
    const photo = level.name === 'full' ? this._image(id) : null
    const size = 50
    const left = photo ? 18 + size + 10 : 18
    if (photo) {
      ctx.save()
      ctx.beginPath()
      ctx.arc(x + 18 + size / 2, y + CARD_HEIGHT / 2, size / 2, 0, 7)
      ctx.clip()
      ctx.drawImage(photo, x + 18, y + (CARD_HEIGHT - size) / 2, size, size)
      ctx.restore()
    }
    ctx.textBaseline = 'alphabetic'
    for (const line of this._cardLines(ctx, id, level, CARD_WIDTH - left - 8)) {
      ctx.font = line.font
      ctx.fillStyle = line.muted ? palette.muted : palette.text
      ctx.fillText(line.text, x + left, y + line.y)
    }
    if (state) {
      // In the corner, a little outside. The number of a chosen person is on
      // the left: the seal then goes to the right.
      const radius = Math.min(18, Math.max(11, 8 / k))
      const numbered =
        this._chosen.length > 1 &&
        this._chosen.length <= MAX_BADGES &&
        this._chosen.includes(id)
      drawSeal(
        ctx,
        state,
        palette.certified,
        numbered ? x + CARD_WIDTH - 4 : x + 4,
        y + 4,
        radius
      )
    }
  }

  // The photo of a person once it has arrived
  _image(id) {
    const url = this._photo(id)
    if (!url) return null
    // The address carries a key that changes: one image per person is enough
    if (!this._images.has(id)) {
      const image = new Image()
      this._images.set(id, image)
      image.onload = () => this.draw()
      image.src = url
    }
    const image = this._images.get(id)
    return image.complete && image.naturalWidth ? image : null
  }

  _drawRing(ctx, {x, y}, k, selected) {
    // From far away, the ring is larger than the card so that it is seen
    const gap = Math.max(4, (selected ? 5 : 3) / k)
    ctx.beginPath()
    ctx.roundRect(
      x - gap,
      y - gap,
      CARD_WIDTH + 2 * gap,
      CARD_HEIGHT + 2 * gap,
      RADIUS + gap
    )
    ctx.strokeStyle = this._palette.primary
    ctx.lineWidth = Math.max(selected ? 4 : 2, (selected ? 3 : 1.5) / k)
    ctx.stroke()
  }

  // The number of a chosen person, the same as in the panel
  _drawBadge(ctx, id, number, k) {
    const card = this._cards.get(id)
    if (!card) return
    const radius = 13 / k
    const x = card.x - 4 / k
    const y = card.y - 4 / k
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, 7)
    ctx.fillStyle = this._palette.primary
    ctx.fill()
    ctx.strokeStyle = this._palette.background
    ctx.lineWidth = 2 / k
    ctx.stroke()
    ctx.font = `600 ${15 / k}px ${this._palette.font}`
    ctx.fillStyle = this._palette.onPrimary
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(number), x, y)
    ctx.textAlign = 'start'
  }

  // --- The small map

  // Draws the whole page small in `canvas`, with the part in view framed
  setOverview(canvas) {
    this._overviewCanvas = canvas
    this._overview = null
    this.draw()
  }

  _overviewTransform() {
    const {clientWidth: width, clientHeight: height} = this._overviewCanvas
    return {
      width,
      height,
      ...fitTransform(this._layout, {width, height}, MAP_MARGINS),
    }
  }

  _drawOverview(ratio) {
    const canvas = this._overviewCanvas
    if (!canvas?.clientWidth) return
    const {width, height, k, x, y} = this._overviewTransform()
    const w = Math.round(width * ratio)
    const h = Math.round(height * ratio)
    if (canvas.width !== w || canvas.height !== h || !this._overview) {
      canvas.width = w
      canvas.height = h
      const still = document.createElement('canvas')
      still.width = w
      still.height = h
      const ctx = still.getContext('2d')
      ctx.setTransform(ratio * k, 0, 0, ratio * k, ratio * x, ratio * y)
      const shown = this._shown
      this._drawLines(ctx, shown ? this._shownPaths : this._paths, k, 0.25)
      for (const card of this._layout.cards) {
        const grey = shown && !shown.has(card.id)
        ctx.globalAlpha = grey ? 0.28 : 1
        ctx.fillStyle = this._cardColor(card.id, grey)
        ctx.fillRect(card.x, card.y, CARD_WIDTH, CARD_HEIGHT)
      }
      ctx.globalAlpha = 1
      this._overview = still
    }
    const ctx = canvas.getContext('2d')
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.drawImage(this._overview, 0, 0)
    const t = this.transform
    const [x1, y1] = t.invert([0, 0])
    const [x2, y2] = t.invert([this._view.width, this._view.height])
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    // The frame stays visible when the view is tiny or larger than the page
    const left = Math.max(1, x + x1 * k)
    const top = Math.max(1, y + y1 * k)
    const right = Math.min(width - 1, x + x2 * k)
    const bottom = Math.min(height - 1, y + y2 * k)
    const fw = Math.max(8, right - left)
    const fh = Math.max(8, bottom - top)
    ctx.beginPath()
    ctx.roundRect(
      Math.min(left, width - 1 - fw),
      Math.min(top, height - 1 - fh),
      fw,
      fh,
      3
    )
    ctx.strokeStyle = this._palette.primary
    ctx.lineWidth = 2
    ctx.stroke()
  }

  // Moves the view to a point of the small map
  goToOverviewPoint(e, options) {
    if (!this._layout) return
    const box = this._overviewCanvas.getBoundingClientRect()
    const {k, x, y} = this._overviewTransform()
    this.centreOn(
      (e.clientX - box.left - x) / k,
      (e.clientY - box.top - y) / k,
      options
    )
  }
}
