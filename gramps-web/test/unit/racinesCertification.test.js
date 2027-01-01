import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {create} from 'd3-selection'
import {
  CERTIFIED,
  CertificationController,
  TO_CHECK,
  certificationOf,
  certificationState,
  changedText,
  resetCertifications,
  setCertified,
} from '../../src/RacinesCertification.js'
import {sealShapes} from '../../src/RacinesSeal.js'
import '../../src/RacinesCertificationBadge.js'
import '../../src/components/GrampsjsAttributes.js'
import {drawChangedCards} from '../../src/charts/personCard.js'
import {chartPalette, exportPalette} from '../../src/charts/palette.js'
import '../../src/views/RacinesViewCertified.js'

const PEOPLE = {
  claire: {date: '2027-01-01', changed: []},
  paul: {date: '2027-01-01', changed: ['naissance', 'parents']},
  anne: {date: null, changed: []},
}

const makeState = (people = PEOPLE) => ({
  i18n: {strings: {}, lang: 'fr'},
  permissions: {canEdit: true},
  settings: {},
  apiGet: vi.fn(async () => ({data: {people}})),
  apiPut: vi.fn(async () => ({
    data: {certification: {date: '2027-01-02', changed: []}},
  })),
  apiDelete: vi.fn(async () => ({data: {certification: null}})),
})

const flush = async () => {
  for (let i = 0; i < 6; i += 1) {
    await new Promise(resolve => {
      setTimeout(resolve)
    })
  }
}

const use = state => {
  const host = {appState: state, addController() {}, requestUpdate: vi.fn()}
  const controller = new CertificationController(host)
  controller.hostConnected()
  controller.hostUpdate()
  return {host, controller}
}

beforeEach(() => resetCertifications())
afterEach(() => {
  resetCertifications()
  document.body.replaceChildren()
})

describe('the certifications', () => {
  it('are asked once, and again after a change', async () => {
    const state = makeState()
    const {host, controller} = use(state)
    controller.hostUpdate()
    await flush()
    expect(state.apiGet).toHaveBeenCalledTimes(1)
    expect(host.requestUpdate).toHaveBeenCalledTimes(1)
    expect(certificationState('claire')).toBe(CERTIFIED)
    expect(certificationState('paul')).toBe(TO_CHECK)
    expect(certificationState('nobody')).toBe('')
    expect(certificationState(undefined)).toBe('')
    expect(certificationState('toString')).toBe('')
    window.dispatchEvent(new CustomEvent('db:changed'))
    await flush()
    expect(state.apiGet).toHaveBeenCalledTimes(2)
    controller.hostDisconnected()
  })

  it('stay on the screen when the server does not answer', async () => {
    const state = makeState()
    use(state)
    await flush()
    state.apiGet.mockResolvedValue({error: 'panne'})
    window.dispatchEvent(new CustomEvent('db:changed'))
    await flush()
    expect(certificationState('claire')).toBe(CERTIFIED)
  })

  it('change at once, and tell the page to read the fiche again', async () => {
    const state = makeState()
    use(state)
    await flush()
    const changed = vi.fn()
    window.addEventListener('db:changed', changed)
    state.apiGet.mockResolvedValue({error: 'panne'})
    await setCertified(state, 'paul', true)
    expect(certificationOf('paul').date).toBe('2027-01-02')
    await setCertified(state, 'claire', false)
    expect(certificationOf('claire')).toBe(undefined)
    expect(changed).toHaveBeenCalledTimes(2)
    window.removeEventListener('db:changed', changed)
  })

  it('do not change after an error', async () => {
    const state = makeState()
    use(state)
    await flush()
    state.apiPut.mockResolvedValue({error: 'refusé'})
    expect(await setCertified(state, 'paul', true)).toEqual({error: 'refusé'})
    expect(certificationState('paul')).toBe(TO_CHECK)
  })

  it('say what changed in a sentence', () => {
    expect(changedText(['naissance'])).toBe('la naissance')
    expect(changedText(['nom', 'deces', 'parents'])).toBe(
      'le nom, le décès et les parents'
    )
    expect(changedText([])).toBe('')
  })
})

describe('the badge on the page of a person', () => {
  const show = async (handle, {canEdit = true, state = makeState()} = {}) => {
    const badge = document.createElement('racines-certification-badge')
    Object.assign(badge, {handle, canEdit, appState: state})
    document.body.append(badge)
    await flush()
    await badge.updateComplete
    return {
      badge,
      state,
      text: () => badge.renderRoot.textContent.replace(/\s+/g, ' ').trim(),
      click: async id => {
        badge.renderRoot.getElementById(id).click()
        await flush()
      },
    }
  }

  it('says that the fiche is certified, and since when', async () => {
    const {badge, text} = await show('claire')
    expect(text()).toContain('Fiche certifiée')
    expect(text()).toContain('le 1er janvier 2027')
    expect(badge.renderRoot.querySelector('.band').dataset.state).toBe(
      CERTIFIED
    )
    expect(badge.renderRoot.getElementById('confirm')).toBe(null)
  })

  it('needs no date', async () => {
    const {text} = await show('anne')
    expect(text()).toContain('Informations sûres à 100 %.')
  })

  it('says what changed, and certifies again', async () => {
    const {state, text, click} = await show('paul')
    expect(text()).toContain('Certification à revérifier')
    expect(text()).toContain('la naissance et les parents')
    state.apiGet.mockResolvedValue({error: 'panne'})
    await click('confirm')
    expect(state.apiPut).toHaveBeenCalledWith(
      '/api/racines/people/paul/certification',
      {},
      {dbChanged: false}
    )
    expect(text()).toContain('Fiche certifiée')
  })

  it('is offered, given and taken away', async () => {
    const {badge, state, text, click} = await show('hugo')
    expect(text()).toContain('Certifier cette fiche')
    state.apiGet.mockResolvedValue({error: 'panne'})
    await click('certify')
    expect(text()).toContain('le 2 janvier 2027')
    await click('remove')
    expect(state.apiDelete).toHaveBeenCalledTimes(1)
    expect(badge.renderRoot.getElementById('certify')).toBeTruthy()
  })

  it('tells an error', async () => {
    const {badge, state, click} = await show('hugo')
    const failed = vi.fn()
    badge.addEventListener('grampsjs:error', failed)
    state.apiPut.mockResolvedValue({error: 'refusé'})
    await click('certify')
    expect(failed.mock.calls[0][0].detail.message).toBe('refusé')
  })

  it('only shows what is certified to those who cannot edit', async () => {
    const {text} = await show('hugo', {canEdit: false})
    expect(text()).toBe('')
    const {badge} = await show('claire', {canEdit: false})
    expect(badge.renderRoot.querySelector('.buttons')).toBe(null)
  })
})

describe('the cards of the charts', () => {
  const draw = (states, palette = chartPalette) => {
    const nodes = create('svg')
      .selectAll('g')
      .data(
        Object.keys(states).map(handle => ({
          handle,
          person: {profile: {sex: 'F', name_given: handle, name_surname: 'V'}},
        }))
      )
      .join('g')
    nodes.append('g').attr('class', 'person-card')
    const update = () =>
      drawChangedCards(nodes, {
        palette,
        certification: d => states[d.handle],
      })
    update()
    return {
      update,
      boxes: () =>
        nodes
          .nodes()
          .map(n => n.querySelector('.person-box').getAttribute('fill')),
      seals: () =>
        nodes
          .nodes()
          .map(n => n.querySelector('.certified-seal')?.dataset.state),
      bands: () =>
        nodes.nodes().map(n => n.querySelector('rect').getAttribute('fill')),
    }
  }

  it('are gold with a seal, and keep the colour of their band', () => {
    const {boxes, seals, bands} = draw({a: CERTIFIED, b: TO_CHECK, c: ''})
    const {certified, personBox, sex} = chartPalette
    expect(boxes()).toEqual([certified.card, personBox, personBox])
    expect(seals()).toEqual([CERTIFIED, TO_CHECK, undefined])
    expect(bands()).toEqual([sex.F, sex.F, sex.F])
  })

  it('are drawn again when the certification changes', () => {
    const states = {a: ''}
    const {boxes, update} = draw(states, exportPalette)
    states.a = CERTIFIED
    update()
    expect(boxes()).toEqual([exportPalette.certified.card])
  })

  it('have the same drawing in a hollow seal', () => {
    const palette = {seal: 'gold', mark: 'white', card: 'cream'}
    expect(sealShapes(CERTIFIED, palette)[0].fill).toBe('gold')
    expect(sealShapes(TO_CHECK, palette)[0].fill).toBe('cream')
  })
})

describe('the page « Fiches certifiées »', () => {
  const claire = {
    handle: 'c',
    gramps_id: 'I1',
    name: 'Claire VALOMBRE OK',
    sex: 'F',
    birth: {year: 1850},
    death: {},
  }
  const paul = {
    ...claire,
    handle: 'p',
    gramps_id: 'I2',
    name: 'Paul V',
    sex: 'M',
  }
  const show = async (review, state = makeState()) => {
    state.apiGet = vi.fn(async url =>
      url.endsWith('/review') ? {data: review} : {data: {people: {}}}
    )
    state.apiPost = vi.fn(async (url, {handles}) => ({
      data: {count: handles.length},
    }))
    const view = document.createElement('racines-view-certified')
    Object.assign(view, {appState: state, active: true})
    document.body.append(view)
    await flush()
    return {
      view,
      state,
      text: () => view.renderRoot.textContent.replace(/\s+/g, ' '),
      click: async id => {
        view.renderRoot.getElementById(id).click()
        await flush()
      },
    }
  }

  it('certifies the people marked « OK » at once, and undoes it', async () => {
    const review = {certified: 2, to_check: [], marked_ok: [claire, paul]}
    const {state, text, click} = await show(review)
    expect(text()).toContain('2 fiches certifiées')
    expect(text()).toContain('2 fiches notées « OK »')
    expect(text()).toContain('née en 1850')
    await click('certify-all')
    expect(state.apiPost).not.toHaveBeenCalled()
    await click('confirm-all')
    const post = (handles, certified) => [
      '/api/racines/certifications',
      {handles, certified},
      {dbChanged: false},
    ]
    expect(state.apiPost).toHaveBeenLastCalledWith(...post(['c', 'p'], true))
    expect(text()).toContain('2 fiches certifiées.')
    await click('undo')
    expect(state.apiPost).toHaveBeenLastCalledWith(...post(['c', 'p'], false))
    expect(text()).toContain('C’est annulé')
  })

  it('lists what has to be checked again', async () => {
    const {view, text} = await show({
      certified: 0,
      to_check: [{...paul, changed: ['naissance']}],
      marked_ok: [],
    })
    expect(text()).toContain('1 fiche à revérifier')
    expect(text()).toContain('a changé : la naissance')
    expect(text()).toContain('Aucune fiche certifiée')
    expect(view.renderRoot.querySelector('li a').getAttribute('href')).toBe(
      '/person/I2'
    )
    expect(view.renderRoot.getElementById('certify-all')).toBe(null)
  })

  it('shows a long list step by step', async () => {
    const marked = Array.from({length: 30}, (_, i) => ({
      ...claire,
      handle: `h${i}`,
    }))
    const {view} = await show({certified: 0, to_check: [], marked_ok: marked})
    const items = () => view.renderRoot.querySelectorAll('li').length
    expect(items()).toBe(20)
    view.renderRoot.querySelector('section md-outlined-button').click()
    await view.updateComplete
    expect(items()).toBe(30)
  })

  it('tells an error, and offers nothing to undo', async () => {
    const review = {certified: 0, to_check: [], marked_ok: [claire]}
    const {view, state, click} = await show(review)
    const failed = vi.fn()
    view.addEventListener('grampsjs:error', failed)
    state.apiPost.mockResolvedValue({error: 'refusé'})
    await click('certify-all')
    await click('confirm-all')
    expect(failed.mock.calls[0][0].detail.message).toBe('refusé')
    expect(view.renderRoot.getElementById('undo')).toBe(null)
  })

  it('does not offer to certify to those who cannot edit', async () => {
    const state = {...makeState(), permissions: {canEdit: false}}
    const review = {certified: 0, to_check: [], marked_ok: [claire]}
    const {view} = await show(review, state)
    expect(view.renderRoot.getElementById('certify-all')).toBe(null)
  })
})

describe('the list of attributes', () => {
  it('hides the certification without moving the others', async () => {
    const list = document.createElement('grampsjs-attributes')
    list.appState = makeState()
    list.edit = true
    list.data = [
      {type: 'Certifié', value: '2027-01-01 [v1 …]'},
      {type: 'Nickname', value: 'Clairette'},
    ]
    document.body.append(list)
    await list.updateComplete
    const items = [...list.renderRoot.querySelectorAll('md-list-item')]
    expect(items.map(item => item.style.display)).toEqual(['none', ''])
    items[1].click()
    expect(list._selectedIndex).toBe(1)
  })
})
