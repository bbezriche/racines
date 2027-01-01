import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {historyState, markTree} from '../../src/RacinesHistory.js'

// Racines : « ‹ » et « › », la page précédente et la page suivante

vi.mock('tippy.js', () => ({default: () => ({setContent() {}, destroy() {}})}))

// A browser history of `count` pages, on the page `index`
function fakeNavigation(count, index) {
  const entries = Array.from({length: count}, (_, i) => ({
    key: `k${i}`,
    index: i,
  }))
  return Object.assign(new EventTarget(), {
    entries: () => entries,
    currentEntry: entries[index],
    canGoBack: index > 0,
    canGoForward: index < count - 1,
  })
}

beforeEach(() => window.sessionStorage.clear())
afterEach(() => {
  delete window.navigation
  document.body.replaceChildren()
})

describe('historyState', () => {
  it('follows the history of the browser', () => {
    const at = (count, index) => historyState(fakeNavigation(count, index))
    expect(at(1, 0)).toEqual({back: false, forward: false})
    expect(at(3, 1)).toEqual({back: true, forward: true})
    expect(at(3, 2)).toEqual({back: true, forward: false})
  })

  it('stops where another tree was opened', () => {
    markTree('arbre-a', fakeNavigation(1, 0))
    markTree('arbre-a', fakeNavigation(3, 2))
    expect(historyState(fakeNavigation(4, 3)).back).toBe(true)
    markTree('arbre-b', fakeNavigation(5, 4))
    expect(historyState(fakeNavigation(5, 4)).back).toBe(false)
    expect(historyState(fakeNavigation(6, 5)).back).toBe(true)
  })

  it('goes all the way back when that page has left the history', () => {
    markTree('arbre-a', fakeNavigation(1, 0))
    markTree('arbre-b', {currentEntry: {key: 'perdue'}})
    expect(historyState(fakeNavigation(2, 1)).back).toBe(true)
  })

  it('waits for the name of the tree', () => {
    markTree(undefined, fakeNavigation(1, 0))
    markTree('arbre-a', fakeNavigation(2, 1))
    expect(historyState(fakeNavigation(2, 1)).back).toBe(true)
  })

  it('stays usable in a browser that does not tell', () => {
    expect(historyState(null)).toEqual({back: true, forward: true})
  })
})

describe('racines-history-buttons', () => {
  it('greys out a button that leads nowhere, and goes back', async () => {
    window.navigation = fakeNavigation(2, 1)
    const element = document.createElement('racines-history-buttons')
    element.appState = {i18n: {strings: {}}, settings: {}}
    document.body.append(element)
    await element.updateComplete
    const get = name =>
      element.renderRoot.querySelector(`#button-history-${name}`)
    expect(get('back').disabled).toBe(false)
    expect(get('forward').disabled).toBe(true)
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    get('back').click()
    expect(back).toHaveBeenCalledOnce()
    back.mockRestore()

    Object.assign(window.navigation, {
      currentEntry: window.navigation.entries()[0],
      canGoBack: false,
      canGoForward: true,
    })
    window.navigation.dispatchEvent(new Event('currententrychange'))
    await element.updateComplete
    expect(get('back').disabled).toBe(true)
    expect(get('forward').disabled).toBe(false)
  })
})
