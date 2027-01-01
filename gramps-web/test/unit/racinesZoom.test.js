import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {
  cleanZoom,
  getZoom,
  installZoom,
  isReloadKey,
  printAtFullSize,
  setZoom,
  wheelZoomer,
  zoomFrame,
  zoomKey,
} from '../../src/RacinesZoom.js'
import '../../src/RacinesZoomButton.js'

// Racines : « 100 % » dans le bandeau, Ctrl + molette et Ctrl + « + » / « − »

vi.mock('tippy.js', () => ({default: () => ({setContent() {}, destroy() {}})}))

function inFrame(id = 'racines-cadre') {
  const frame = {id, style: {}}
  Object.defineProperty(window, 'frameElement', {
    configurable: true,
    get: () => frame,
  })
  return frame
}

let frame
beforeEach(() => {
  localStorage.clear()
  frame = inFrame()
})
afterEach(() => {
  delete window.frameElement
  document.body.replaceChildren()
})

const turn = (up, extra = {}) => ({
  ctrlKey: true,
  deltaY: -up,
  deltaMode: 0,
  composedPath: () => [],
  preventDefault: vi.fn(),
  stopImmediatePropagation: vi.fn(),
  ...extra,
})

describe('zoom', () => {
  it('stays on a step, between 50 and 200 %', () => {
    expect([10, 104, 106, 999].map(cleanZoom)).toEqual([50, 100, 110, 200])
    expect([undefined, null, '', 'abc', NaN, -5].map(cleanZoom)).toEqual(
      Array(6).fill(100)
    )
  })

  it('is that of the frame, and is remembered', () => {
    setZoom(130)
    expect(frame.style.zoom).toBe(1.3)
    expect(getZoom()).toBe(130)
    expect(JSON.parse(localStorage.getItem('grampsjs_settings'))).toEqual({
      racinesZoom: 130,
    })
  })

  it('leaves an ordinary browser and the frames of others alone', () => {
    inFrame('autre')
    expect(zoomFrame()).toBeNull()
    setZoom(130)
    expect(getZoom()).toBe(100)
    const listen = vi.spyOn(window, 'addEventListener')
    installZoom()
    expect(listen).not.toHaveBeenCalled()
    listen.mockRestore()
  })

  it('reads the keys of any keyboard', () => {
    const key = (k, extra) => zoomKey({key: k, ctrlKey: true, ...extra})
    expect([key('+'), key('='), key('-'), key('0')]).toEqual([1, 1, -1, 0])
    // « 0 » without Shift on a French keyboard
    expect(key('à', {code: 'Digit0'})).toBe(0)
    expect(key('a')).toBeNull()
    expect(zoomKey({key: '+'})).toBeNull()
    // AltGr is Ctrl + Alt
    expect(key('0', {altKey: true})).toBeNull()
  })

  it('knows the keys that load the page again', () => {
    expect(isReloadKey({key: 'F5'})).toBe(true)
    expect(isReloadKey({key: 'r', ctrlKey: true})).toBe(true)
    expect(isReloadKey({key: 'r', ctrlKey: false})).toBeFalsy()
  })

  it('moves by one step per notch, whatever the zoom', () => {
    const handle = wheelZoomer()
    // what the browser reports: the notch divided by the zoom
    for (const expected of [110, 120, 130, 140, 150]) {
      handle(turn(10000 / getZoom()))
      expect(getZoom()).toBe(expected)
    }
    handle(turn(-10000 / getZoom()))
    expect(getZoom()).toBe(140)
  })

  it('adds up the small turns of a touchpad', () => {
    const handle = wheelZoomer()
    for (let i = 0; i < 9; i += 1) handle(turn(11))
    expect(getZoom()).toBe(100)
    handle(turn(11))
    expect(getZoom()).toBe(110)
    handle(turn(-11))
    expect(getZoom()).toBe(110)
  })

  it('follows the settings of the mouse in Windows', () => {
    const handle = wheelZoomer()
    handle(turn(33)) // one line per notch
    expect(getZoom()).toBe(110)
    handle(turn(1, {deltaMode: 2})) // one page per notch
    expect(getZoom()).toBe(120)
    handle(turn(-300 / 1.2)) // three notches at once
    expect(getZoom()).toBe(90)
  })

  it('takes the wheel from the page only with Ctrl', () => {
    const handle = wheelZoomer()
    const plain = turn(120, {ctrlKey: false})
    handle(plain)
    expect(plain.preventDefault).not.toHaveBeenCalled()
    const withCtrl = turn(120)
    handle(withCtrl)
    expect(withCtrl.preventDefault).toHaveBeenCalled()
    expect(withCtrl.stopImmediatePropagation).toHaveBeenCalled()
  })

  it('leaves Ctrl + wheel to the lifespan chart', () => {
    const handle = wheelZoomer()
    const event = turn(120, {
      composedPath: () => [{localName: 'grampsjs-lifespan-chart'}],
    })
    handle(event)
    expect(event.stopImmediatePropagation).not.toHaveBeenCalled()
    expect(getZoom()).toBe(100)
  })

  it('prints at the normal size, then comes back, even after an error', () => {
    setZoom(150)
    const seen = []
    printAtFullSize({print: () => seen.push(frame.style.zoom)})
    expect(seen).toEqual([1])
    expect(frame.style.zoom).toBe(1.5)
    expect(() =>
      printAtFullSize({
        print() {
          throw new Error('non')
        },
      })
    ).toThrow('non')
    expect(frame.style.zoom).toBe(1.5)
  })
})

describe('racines-zoom-button', () => {
  async function mount() {
    const element = document.createElement('racines-zoom-button')
    element.appState = {i18n: {strings: {}}, settings: {}}
    document.body.append(element)
    await element.updateComplete
    return element
  }
  const get = (element, selector) => element.renderRoot.querySelector(selector)

  it('shows the size, which its slider and its buttons change', async () => {
    const element = await mount()
    const text = () => get(element, '#button-zoom').textContent.trim()
    expect(text()).toBe('100\u00a0%')
    expect(get(element, '#reset').disabled).toBe(true)
    const slider = get(element, 'input')
    slider.value = '140'
    slider.dispatchEvent(new Event('input'))
    await element.updateComplete
    expect(text()).toBe('140\u00a0%')
    // the panel keeps its own size
    expect(Number(element._panel.style.zoom)).toBeCloseTo(100 / 140)
    get(element, '.more').click()
    expect(getZoom()).toBe(150)
    get(element, '.less').click()
    get(element, '.less').click()
    expect(getZoom()).toBe(130)
    get(element, '#reset').click()
    await element.updateComplete
    expect(text()).toBe('100\u00a0%')
  })

  it('keeps the place of its panel while the size changes', async () => {
    const element = await mount()
    element._panel.style.left = '300px'
    setZoom(170)
    await element.updateComplete
    expect(element._panel.style.left).toBe('300px')
  })

  it('is absent from an ordinary browser', async () => {
    delete window.frameElement
    const element = await mount()
    expect(element.hidden).toBe(true)
    expect(get(element, '#button-zoom')).toBeNull()
  })
})
