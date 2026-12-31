import {afterEach, describe, expect, it, vi} from 'vitest'
import {isMainPage} from '../../src/RacinesHomeButton.js'
import '../../src/RacinesClosedShell.js'
import '../../src/views/RacinesViewImport.js'
import '../../src/views/RacinesViewMerge.js'

// Racines : « ← Accueil » et « Annuler », pour sortir d'un écran ouvert par erreur

vi.mock('../../src/RacinesLocalLogin.js', async importOriginal => ({
  ...(await importOriginal()),
  isRacinesLocal: () => true,
}))

const CLOSED_KEY = 'racines_tree_closed'

function fakeState(page = 'home', extra = {}) {
  return {
    i18n: {strings: {}, lang: 'fr'},
    settings: {},
    permissions: {canAdd: true},
    dbInfo: {},
    path: {page, pageId: ''},
    updateSettings: vi.fn(),
    apiGet: vi.fn(async () => ({data: []})),
    apiPost: vi.fn(async () => ({data: {}})),
    apiPut: vi.fn(async () => ({data: {}})),
    ...extra,
  }
}

async function mount(tag, props) {
  const element = document.createElement(tag)
  Object.assign(element, props)
  document.body.append(element)
  await element.updateComplete
  return element
}

function listenNav() {
  const paths = []
  const listen = e => paths.push(e.detail.path)
  document.body.addEventListener('nav', listen)
  return paths
}

const cancel = element =>
  [...element.renderRoot.querySelectorAll('md-text-button')].find(
    b => b.textContent.trim() === 'Annuler'
  )

afterEach(() => {
  document.body.replaceChildren()
  window.sessionStorage.clear()
})

describe('racines-home-button', () => {
  it('is on every page but the main one', () => {
    expect(isMainPage({page: 'home'})).toBe(true)
    expect(isMainPage({page: ''})).toBe(true)
    expect(isMainPage({page: 'ouvrir'})).toBe(false)
    expect(isMainPage({page: 'person'})).toBe(false)
  })

  it.each([true, false])('leads home (labelled: %s)', async labelled => {
    const paths = listenNav()
    const element = await mount('racines-home-button', {
      labelled,
      appState: fakeState('ouvrir'),
    })
    element.renderRoot.querySelector('#button-back-home').click()
    expect(paths).toEqual([''])
  })

  it('leads back to the trees when none is open', async () => {
    window.sessionStorage.setItem(CLOSED_KEY, '1')
    expect(isMainPage({page: 'ouvrir'})).toBe(false)
    expect(isMainPage({page: 'arbres'})).toBe(true)
    const shell = await mount('racines-closed-shell', {
      appState: fakeState('ouvrir'),
    })
    const button = shell.renderRoot.querySelector('racines-home-button')
    await button.updateComplete
    expect(button.renderRoot.querySelector('#button-back-home')).toBeTruthy()
  })
})

describe('the assistants', () => {
  it.each(['racines-view-import', 'racines-view-merge'])(
    '%s can be cancelled',
    async tag => {
      const paths = listenNav()
      const element = await mount(tag, {
        active: true,
        mode: 'open',
        appState: fakeState('ouvrir'),
      })
      await new Promise(resolve => {
        setTimeout(resolve)
      })
      await element.updateComplete
      cancel(element).click()
      expect(paths).toEqual([''])
    }
  )

  it('starts afresh after she left in the middle', async () => {
    const element = await mount('racines-view-import', {
      active: true,
      appState: fakeState('importer'),
    })
    element._step = 1
    element._analysis = {people: 3}
    await element.updateComplete
    element.active = false
    await element.updateComplete
    element.active = true
    await element.updateComplete
    expect(element._step).toBe(0)
  })

  it('never leaves her stuck on an error', async () => {
    const element = await mount('racines-view-import', {
      active: true,
      appState: fakeState('importer'),
    })
    element._step = 2
    element._error = 'Fichier illisible'
    await element.updateComplete
    expect(element.renderRoot.querySelector('md-linear-progress')).toBeNull()
    expect(cancel(element)).toBeTruthy()
    element.renderRoot.querySelector('.r-actions md-filled-button').click()
    await element.updateComplete
    expect(element._step).toBe(0)
  })
})
