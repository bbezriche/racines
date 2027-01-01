/*
The size of everything on the screen: texts, icons, menus, in percent.

A page cannot change the zoom of the browser. In the window of Racines
(desktop/fenetre.html), the app therefore lies in a frame, and the zoom is that
of the frame. Edge treats it as its own zoom: the app simply sees a smaller or
a larger window, so its layout, its menus and its drawings all follow. The
button of the bar (RacinesZoomButton.js), Ctrl + wheel and Ctrl + « + », « − »
and « 0 » all lead here. Opened in an ordinary browser, the app has no frame
and leaves the zoom to the browser. See docs/adr/0021.
*/

import {getSettings, updateSettings} from './api.js'
import {fireEvent} from './util.js'

export const ZOOM_MIN = 50
export const ZOOM_MAX = 200
export const ZOOM_STEP = 10
export const ZOOM_DEFAULT = 100
export const ZOOM_FRAME_ID = 'racines-cadre'

// One notch of the wheel scrolls by 100 pixels, or a third of that when
// Windows is set to one line per notch. A touchpad sends smaller moves, many.
const NOTCH = 100
const SMALL_MOVE = 30

// The nearest step between the smallest and the largest size
export function cleanZoom(value) {
  const percent = Number(value)
  if (!Number.isFinite(percent) || percent <= 0) return ZOOM_DEFAULT
  const step = Math.round(percent / ZOOM_STEP) * ZOOM_STEP
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, step))
}

// The frame that carries the zoom, or null in an ordinary browser
export function zoomFrame(win = window) {
  try {
    const frame = win.frameElement
    return frame?.id === ZOOM_FRAME_ID ? frame : null
  } catch {
    return null // the frame of another site
  }
}

export function getZoom() {
  return cleanZoom(getSettings().racinesZoom)
}

export function setZoom(value) {
  const frame = zoomFrame()
  const zoom = cleanZoom(value)
  if (!frame || zoom === getZoom()) return
  frame.style.zoom = zoom / 100
  updateSettings({racinesZoom: zoom})
  fireEvent(window, 'racines:zoom')
}

// Prints at the normal size, whatever the size on the screen
export function printAtFullSize(target = window) {
  const frame = zoomFrame()
  if (frame) frame.style.zoom = 1
  try {
    target.print() // returns once the print window is closed
  } finally {
    if (frame) frame.style.zoom = getZoom() / 100
  }
}

// The direction asked by a key held with Ctrl: 1, -1, 0 for the normal size,
// or null for any other key. On a French keyboard « 0 » is typed with Shift.
export function zoomKey(e) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null
  if (e.key === '+' || e.key === '=') return 1
  if (e.key === '-') return -1
  if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') return 0
  return null
}

// In the lifespan chart, Ctrl + wheel already zooms the chart itself
const keepsItsWheel = e =>
  e.composedPath().some(el => el.localName === 'grampsjs-lifespan-chart')

// One step per notch. Returns the handler of the wheel events.
export function wheelZoomer() {
  let turned = 0
  return e => {
    if (!e.ctrlKey && !e.metaKey) {
      turned = 0
      return
    }
    // never the zoom of Edge, which would add to ours
    e.preventDefault()
    if (keepsItsWheel(e)) return
    // nor that of the tree or of the map under the mouse
    e.stopImmediatePropagation()
    // the browser divides the move by the zoom, as it does for lengths
    const move = e.deltaMode
      ? -Math.sign(e.deltaY) * NOTCH
      : (-e.deltaY * getZoom()) / 100
    // a change of direction answers at once
    if (Math.sign(move) !== Math.sign(turned)) turned = 0
    let steps
    if (Math.abs(move) >= SMALL_MOVE) {
      steps = Math.round(move / NOTCH) || Math.sign(move)
      turned = 0
    } else {
      turned += move
      steps = Math.trunc(turned / NOTCH)
      turned -= steps * NOTCH
    }
    if (!steps) return
    setZoom(getZoom() + steps * ZOOM_STEP)
  }
}

export function isReloadKey(e) {
  return (
    !e.shiftKey &&
    !e.altKey &&
    (e.key === 'F5' ||
      ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r'))
  )
}

function handleKey(e) {
  const direction = zoomKey(e)
  if (direction === 0) {
    // Edge also goes back to 100 %, should its own zoom have been changed
    // from its menu
    setZoom(ZOOM_DEFAULT)
  } else if (direction) {
    e.preventDefault()
    setZoom(getZoom() + direction * ZOOM_STEP)
  } else if (
    (e.ctrlKey || e.metaKey) &&
    !e.altKey &&
    !e.shiftKey &&
    e.key.toLowerCase() === 'p'
  ) {
    // Edge would print the frame, cut at the height of the window
    e.preventDefault()
    printAtFullSize()
  } else if (isReloadKey(e)) {
    // the app alone, not its frame, which would forget the pages visited
    e.preventDefault()
    window.location.reload()
  }
}

export function installZoom() {
  if (!zoomFrame()) return
  window.addEventListener('wheel', wheelZoomer(), {
    capture: true,
    passive: false,
  })
  window.addEventListener('keydown', handleKey, true)
}

installZoom()
