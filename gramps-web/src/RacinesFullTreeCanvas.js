/*
Draws the page of « Afficher tout » (see RacinesFullTreeLayout.js) in a
canvas: thousands of cards and lines have to follow the mouse, which an SVG of
that size cannot do.

What a card shows depends on the zoom, so that it can always be read: a block
of colour from far away, then the surname, the full name, and at last the
years and the photo. Text is never drawn smaller than can be read.
*/

import {select} from 'd3-selection'
import {zoom, zoomIdentity, zoomTransform} from 'd3-zoom'
import 'd3-transition'
import {CARD_HEIGHT, CARD_WIDTH} from './RacinesFullTreeLayout.js'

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
    background: read('var(--md-sys-color-surface)', '#f8f7f4'),
    sex: {
      M: read('var(--color-boy)', '#4f8a73'),
      F: read('var(--color-girl)', '#c98a5b'),
      X: read('var(--color-other)', '#8c7bb0'),
      U: read('var(--color-unknown)', '#a3aaa5'),
    },
    lines: LINE_COLORS[dark ? 'dark' : 'light'],
    font: doc.defaultView.getComputedStyle(element).fontFamily || 'sans-serif',
  }
  probe.remove()
  return palette
}

export class FullTreeCanvas {
  // `texts(id)` gives the {surname, given, years} of a person, `sex(id)` their
  // sex, `photo(id)` the address of their photo or an empty string.
  // `onZoom(k)`, `onHover(id, point)` and `onPick(id)` tell what happens.
  constructor(canvas, {texts, sex, photo, titles, onZoom, onHover, onPick}) {
    this.canvas = canvas
    this._texts = texts
    this._sex = sex
    this._photo = photo
    this._titleText = titles
    this._onZoom = onZoom
    this._onHover = onHover
    this._onPick = onPick
    this._view = {width: 0, height: 0}
    this._margins = FIT_MARGINS
    this._layout = null
    this._index = null
    this._highlight = null
    this._selected = -1
    this._home = -1
    this._hover = -1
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
      .filter(e => !e.button && (!e.ctrlKey || e.type === 'wheel'))
      .clickDistance(5)
      .on('start', () => {
        this._moving = true
      })
      .on('zoom', e => {
        if (e.sourceEvent) this._whole = false
        this._setHover(-1)
        this._onZoom?.(e.transform.k)
        this.draw()
      })
      .on('end', () => {
        this._moving = false
      })
    this._selection = select(canvas)
    this._selection.call(this._zoom).on('dblclick.zoom', null)
    this._selection
      .on('click', e => this._onPick?.(this._cardAt(e)?.id ?? -1))
      .on('dblclick', e => {
        const [x, y] = this._point(e)
        this.zoomBy(2, {at: [x, y], duration: 250})
      })
      .on('mousemove.hover', e => {
        if (!this._moving) this._setHover(this._cardAt(e)?.id ?? -1)
      })
      .on('mouseleave.hover', () => this._setHover(-1))
  }

  destroy() {
    cancelAnimationFrame(this._frame)
    this._selection.on('.zoom', null).on('.hover', null)
    this._selection.on('click', null).on('dblclick', null)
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
  setCovered({right = 0, bottom = 0}, {duration = 0} = {}) {
    const margins = {
      ...FIT_MARGINS,
      right: FIT_MARGINS.right + right,
      bottom: FIT_MARGINS.bottom + bottom,
    }
    if (
      margins.right === this._margins.right &&
      margins.bottom === this._margins.bottom
    ) {
      return
    }
    this._margins = margins
    this._updateExtent()
    if (this._whole) this.showAll({duration})
    else this._onZoom?.(this.transform.k)
  }

  // --- What is shown

  setLayout(layout) {
    this._layout = layout
    this._index = new CardIndex(layout.cards)
    this._cards = new Map(layout.cards.map(card => [card.id, card]))
    // The numbers of the people may have changed with the tree
    this._fitted.clear()
    this._images.clear()
    this._hover = -1
    this._paths = this._linePaths(layout.links)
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

  // Shows a person as selected, with `related` people and the lines between
  // them in full colour and the others faded. -1 selects nobody.
  select(id, related = null) {
    this._selected = id
    this._highlight = null
    if (id >= 0 && related && this._layout) {
      const links = this._layout.links.filter(
        item =>
          (item.child === undefined || related.has(item.child)) &&
          item.people.some(p => related.has(p)) &&
          (item.child !== undefined || item.people.every(p => related.has(p)))
      )
      this._highlight = {people: related, paths: this._linePaths(links)}
    }
    this.draw()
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
    const right = this._margins.right - FIT_MARGINS.right
    const bottom = this._margins.bottom - FIT_MARGINS.bottom
    this.centreOn(
      card.x + CARD_WIDTH / 2 + right / 2 / k,
      card.y + CARD_HEIGHT / 2 + bottom / 2 / k,
      {k, duration}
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

  _setHover(id) {
    if (id === this._hover) return
    this._hover = id
    this.canvas.style.cursor = id >= 0 ? 'pointer' : 'grab'
    const card = this._cards?.get(id)
    const t = this.transform
    this._onHover?.(
      id,
      card && {
        x: t.applyX(card.x + CARD_WIDTH / 2),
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
    ctx.setTransform(ratio * k, 0, 0, ratio * k, ratio * x, ratio * y)
    const highlight = this._highlight
    this._drawLines(ctx, this._paths, k, highlight ? 0.22 : 1)
    if (highlight) this._drawLines(ctx, highlight.paths, k, 1, 1.8)
    this._drawTitles(ctx, k)

    const [x1, y1] = this.transform.invert([0, 0])
    const [x2, y2] = this.transform.invert([view.width, view.height])
    const level = detailLevel(k)
    const cards = this._index.within(x1, y1, x2, y2)
    for (const card of cards) {
      const faded = highlight && !highlight.people.has(card.id)
      ctx.globalAlpha = faded ? 0.28 : 1
      this._drawCard(ctx, card, k, level)
    }
    ctx.globalAlpha = 1
    for (const id of [this._home, this._hover, this._selected]) {
      const card = id >= 0 && this._cards.get(id)
      if (card) this._drawRing(ctx, card, k, id)
    }
    this._drawOverview(ratio)
  }

  _drawLines(ctx, paths, k, alpha, strength = 1) {
    // At least a hair on the screen, whatever the zoom
    const width = strength * Math.max(1.6, 0.7 / k)
    ctx.lineWidth = width
    ctx.lineJoin = 'round'
    ctx.globalAlpha = alpha
    for (const {color, dashed, path} of paths) {
      ctx.strokeStyle = this._palette.lines[color]
      ctx.setLineDash(dashed ? [width * 5, width * 3] : [])
      ctx.stroke(path)
    }
    ctx.setLineDash([])
    ctx.globalAlpha = 1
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

  _drawCard(ctx, card, k, level) {
    const {x, y, id} = card
    const palette = this._palette
    const color = palette.sex[this._sex(id)] ?? palette.sex.U
    if (level.name === 'blocks') {
      ctx.fillStyle = color
      ctx.fillRect(x, y, CARD_WIDTH, CARD_HEIGHT)
      return
    }
    ctx.beginPath()
    ctx.roundRect(x, y, CARD_WIDTH, CARD_HEIGHT, RADIUS)
    ctx.fillStyle = palette.card
    ctx.fill()
    ctx.lineWidth = 1
    ctx.strokeStyle = palette.border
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

  _drawRing(ctx, {x, y}, k, id) {
    const selected = id === this._selected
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
      this._drawLines(ctx, this._paths, k, 0.25)
      for (const card of this._layout.cards) {
        ctx.fillStyle =
          this._palette.sex[this._sex(card.id)] ?? this._palette.sex.U
        ctx.fillRect(card.x, card.y, CARD_WIDTH, CARD_HEIGHT)
      }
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
