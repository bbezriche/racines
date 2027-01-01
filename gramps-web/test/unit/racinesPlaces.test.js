import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {
  mainBounds,
  placedFr,
  toCheckFr,
  whoFr,
} from '../../src/RacinesPlaces.js'
import {placedRows} from '../../src/views/RacinesViewPlaces.js'
import '../../src/RacinesMapPlaces.js'

// Racines : les lieux de l'arbre se placent tout seuls sur la carte

const BASE = '/api/racines/places'
const DOUBT = {
  handle: 'h1',
  name: 'Holque ou Watten',
  people: ['Louise PETIT'],
  people_total: 1,
  options: [
    {label: 'Holque (Nord)', lat: 50.85, long: 2.2},
    {label: 'Watten (Nord)', lat: 50.83, long: 2.21},
  ],
}
const UNKNOWN = {
  handle: 'h2',
  name: 'Ferme des Morel',
  people: [],
  people_total: 0,
  options: [],
}
const PLACED = {
  handle: 'h3',
  name: 'Ledrinhem',
  label: 'Ledringhem (Nord)',
  how: 'spelling',
  lat: 50.82,
  long: 2.44,
}
const empty = {check: [], placed: [], left: [], areas: [], own: 0}

function fakeState(answers = {}) {
  const reply = async (method, url) => {
    const answer = answers[`${method} ${url}`]
    return typeof answer === 'function' ? answer() : answer ?? {data: {}}
  }
  return {
    i18n: {strings: {}, lang: 'fr'},
    settings: {},
    permissions: {canEdit: true},
    apiGet: vi.fn(url => reply('GET', url)),
    apiPost: vi.fn(url => reply('POST', url)),
    apiPut: vi.fn((url, body) => reply('PUT', url, body)),
    apiDelete: vi.fn(url => reply('DELETE', url)),
  }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

async function mount(tag, appState) {
  const el = document.createElement(tag)
  el.appState = appState
  el.active = true
  document.body.append(el)
  await flush()
  await el.updateComplete
  return el
}

const text = el => el.renderRoot.textContent.replace(/\s+/g, ' ')
const button = (el, label) =>
  [
    ...el.renderRoot.querySelectorAll(
      'md-text-button, md-outlined-button, md-filled-tonal-button'
    ),
  ].find(b => b.textContent.trim() === label)

afterEach(() => {
  document.body.innerHTML = ''
  vi.useRealTimers()
})

describe('where the map opens', () => {
  const at = (lat, long) => ({lat, long})

  it('shows the whole family', () => {
    expect(mainBounds([at(50, 2), at(51, 3), at(50.5, 2.2)])).toEqual([
      [2, 50],
      [3, 51],
    ])
  })

  it('leaves a far cousin out, but not a family in two countries', () => {
    const home = [at(50, 2), at(50.5, 2.2), at(51, 3), at(50.2, 2.1)]
    const canada = at(46.8, -71.2)
    expect(mainBounds([...home, canada])[0][0]).toBe(2)
    expect(mainBounds([...home, canada, canada, canada])[0][0]).toBe(-71.2)
  })

  it('has nothing to show without a position', () => {
    expect(mainBounds([at(null, null)])).toBe(null)
  })
})

describe('sentences about the places', () => {
  it('agrees in number', () => {
    expect(toCheckFr(1)).toBe('1 lieu à vérifier')
    expect(toCheckFr(3)).toBe('3 lieux à vérifier')
    expect(placedFr(1)).toContain('vient')
    expect(placedFr(2)).toContain('viennent')
  })

  it('names the people', () => {
    expect(whoFr({people: ['A', 'B'], people_total: 2})).toBe('A et B')
    expect(whoFr({people: ['A', 'B'], people_total: 3})).toBe(
      'A, B et 1 autre personne'
    )
    expect(whoFr({people: ['A'], people_total: 4})).toBe(
      'A et 3 autres personnes'
    )
    expect(whoFr({})).toBe('')
  })

  it('finds a place without its accents, doubtful spellings first', () => {
    const rows = [{name: 'Arnèke', label: '', how: 'name'}, PLACED]
    expect(placedRows(rows)[0]).toBe(PLACED)
    expect(placedRows(rows, 'arneke')).toHaveLength(1)
  })
})

describe('places on the map page', () => {
  const open = async state => {
    const el = await mount('racines-map-places', state)
    await el.locate()
    await el.updateComplete
    return el
  }

  it('places them, tells the other pages, and says what is left', async () => {
    let calls = 0
    const state = fakeState({
      [`POST ${BASE}/locate`]: () => {
        calls += 1
        return {data: {placed: calls === 1 ? 5 : 0, to_check: 2}}
      },
    })
    const located = vi.fn()
    const changed = vi.fn()
    document.body.addEventListener('racines:places-located', located)
    window.addEventListener('db:changed', changed)
    const el = await open(state)
    window.removeEventListener('db:changed', changed)
    expect(located).toHaveBeenCalledOnce()
    expect(changed).toHaveBeenCalledOnce()
    expect(text(el)).toContain('5 lieux viennent d’être placés')
    const link = el.renderRoot.querySelector('a')
    expect(link.getAttribute('href')).toBe('/lieux-carte')
    expect(link.textContent).toContain('2 lieux à vérifier')
  })

  it('stays silent when the server fails or the tree is read-only', async () => {
    const broken = fakeState({[`POST ${BASE}/locate`]: {error: 'panne'}})
    const el = await open(broken)
    expect(text(el).trim()).toBe('')
    const state = fakeState()
    state.permissions.canEdit = false
    await open(state)
    expect(state.apiPost).not.toHaveBeenCalled()
  })
})

describe('« Lieux sur la carte »', () => {
  let places
  let state

  beforeEach(() => {
    places = {...empty, check: [UNKNOWN, DOUBT], placed: [PLACED]}
    state = fakeState({
      [`GET ${BASE}/location`]: () => ({data: places}),
      [`GET ${BASE}/directory?q=worm`]: {
        data: [{label: 'Wormhout (Nord)', lat: 50.88, long: 2.47}],
      },
      [`GET ${BASE}/directory?q=zzz`]: {data: []},
    })
  })

  const settle = async (el, turns = 4) => {
    await flush()
    await el.updateComplete
    if (turns > 1) await settle(el, turns - 1)
  }

  it('answers a doubt in one click, and takes it back', async () => {
    const el = await mount('racines-view-places', state)
    await settle(el)
    expect(text(el)).toContain('2 lieux à vérifier')
    expect(text(el)).toContain('Louise PETIT')
    places = {...places, check: [UNKNOWN]}
    button(el, 'Watten (Nord)').click()
    await settle(el)
    expect(state.apiPut.mock.calls[0].slice(0, 2)).toEqual([
      `${BASE}/location/h1`,
      {label: 'Watten (Nord)', lat: 50.83, long: 2.21},
    ])
    expect(text(el)).toContain('est sur la carte : Watten (Nord)')
    expect(text(el)).toContain('1 lieu à vérifier')
    button(el, 'Annuler').click()
    await settle(el)
    expect(state.apiDelete.mock.calls[0][0]).toBe(`${BASE}/location/h1`)
    expect(state.apiPost.mock.calls.map(c => c[0])).toContain(
      `${BASE}/location/h1/again`
    )
  })

  it('searches the town of an unknown name', async () => {
    const el = await mount('racines-view-places', state)
    await settle(el)
    const field = el.renderRoot.getElementById('search-h2')
    const type = async value => {
      field.value = value
      field.dispatchEvent(new Event('input'))
      await new Promise(resolve => setTimeout(resolve, 300))
      await settle(el)
    }
    await type('zzz')
    expect(text(el)).toContain('Aucune commune de ce nom')
    await type('worm')
    button(el, 'Wormhout (Nord)').click()
    await settle(el)
    expect(state.apiPut.mock.calls[0][0]).toBe(`${BASE}/location/h2`)
  })

  it('puts a removed place back where it was', async () => {
    const el = await mount('racines-view-places', state)
    await settle(el)
    button(el, 'Retirer').click()
    await settle(el)
    expect(state.apiDelete.mock.calls[0][0]).toBe(`${BASE}/location/h3`)
    button(el, 'Annuler').click()
    await settle(el)
    expect(state.apiPut.mock.calls[0][1]).toEqual({
      lat: 50.82,
      long: 2.44,
      label: 'Ledringhem (Nord)',
    })
  })

  it('says when all is well, when there is nothing and when it fails', async () => {
    places = {...empty, placed: [PLACED]}
    const el = await mount('racines-view-places', state)
    await settle(el)
    expect(text(el)).toContain('Rien à vérifier')
    places = empty
    window.dispatchEvent(new CustomEvent('db:changed'))
    await settle(el)
    expect(text(el)).toContain('Votre arbre n’a pas encore de ville.')
    const broken = await mount(
      'racines-view-places',
      fakeState({[`GET ${BASE}/location`]: {error: 'panne'}})
    )
    await settle(broken)
    expect(text(broken)).toContain('panne')
  })

  it('keeps the place in the list when the change is refused', async () => {
    state.apiPut = vi.fn(async () => ({error: 'refusé'}))
    const el = await mount('racines-view-places', state)
    await settle(el)
    const failed = vi.fn()
    el.addEventListener('grampsjs:error', failed)
    button(el, 'Holque (Nord)').click()
    await settle(el)
    expect(failed.mock.calls[0][0].detail.message).toBe('refusé')
    expect(text(el)).toContain('Holque ou Watten')
  })
})
