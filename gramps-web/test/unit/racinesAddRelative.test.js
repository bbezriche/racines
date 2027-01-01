import {afterEach, describe, expect, it, vi} from 'vitest'
import {select} from 'd3-selection'
import {
  RELATIONS,
  SIDES,
  addButtonLabels,
  availableRelations,
  linkSibling,
  requestEdit,
  takeEditRequest,
} from '../../src/RacinesAddRelative.js'
import {updateAddButtons} from '../../src/RacinesAddButtons.js'
import {chartPalette} from '../../src/charts/palette.js'
import '../../src/components/GrampsjsTreeChartAddPerson.js'

const person = (handle, family, given = handle) => ({
  handle,
  gramps_id: `I-${handle}`,
  profile: {name_given: given, name_surname: 'Valombre'},
  extended: {primary_parent_family: family ?? {}, families: []},
})
const family = (handle, rest = {}) => ({handle, child_ref_list: [], ...rest})

const appState = () => ({
  i18n: {strings: {}, lang: 'fr'},
  permissions: {canEdit: true},
  apiPut: vi.fn(async () => ({data: []})),
  apiPost: vi.fn(async () => ({data: []})),
  apiGet: vi.fn(async () => ({data: {}})),
})

describe('availableRelations', () => {
  it('offers everyone without a side', () => {
    expect(availableRelations(person('a'))).toEqual([
      'father',
      'mother',
      'brother',
      'sister',
      'spouse',
      'child',
    ])
  })

  it('leaves out the parents who are known', () => {
    const fatherKnown = person('a', family('f', {father_handle: 'x'}))
    expect(availableRelations(fatherKnown, 'ancestors')).toEqual(['mother'])
    const both = family('f', {father_handle: 'x', mother_handle: 'y'})
    expect(availableRelations(person('a', both), 'ancestors')).toEqual([])
  })

  it('offers only known relations on each side', () => {
    expect(SIDES.beside.relations).toEqual(['brother', 'sister', 'spouse'])
    for (const {relations} of Object.values(SIDES))
      for (const name of relations) expect(RELATIONS).toHaveProperty(name)
  })
})

describe('linkSibling', () => {
  const child = ref => ({_class: 'ChildRef', ref})

  it('adds the sibling to the family of the parents', async () => {
    const state = appState()
    const parents = family('f', {
      father_handle: 'x',
      child_ref_list: [{ref: 'a'}],
      extended: {},
    })
    await linkSibling(state, person('a', parents), {handle: 'b'})
    expect(state.apiPut).toHaveBeenCalledWith('/api/families/f', {
      _class: 'Family',
      handle: 'f',
      father_handle: 'x',
      child_ref_list: [{ref: 'a'}, child('b')],
    })
  })

  it('joins the family of a sibling whose parents are known', async () => {
    const state = appState()
    await linkSibling(state, person('a'), person('b', family('g')))
    expect(state.apiPut.mock.calls[0][0]).toBe('/api/families/g')
    expect(state.apiPut.mock.calls[0][1].child_ref_list).toEqual([child('a')])
  })

  it('creates a family without parents when nobody knows them', async () => {
    const state = appState()
    await linkSibling(state, person('a'), person('b'))
    expect(state.apiPost).toHaveBeenCalledWith('/api/families/', {
      _class: 'Family',
      child_ref_list: [child('a'), child('b')],
    })
  })

  it('changes nothing for the same person, siblings or other parents', async () => {
    const state = appState()
    const a = person('a', family('f'))
    for (const b of [a, person('b', family('f')), person('c', family('g'))]) {
      // eslint-disable-next-line no-await-in-loop
      expect(await linkSibling(state, a, b)).toHaveProperty('error')
    }
    expect(state.apiPut).not.toHaveBeenCalled()
    expect(state.apiPost).not.toHaveBeenCalled()
  })
})

describe('edit request', () => {
  it('counts once, for the person asked', () => {
    requestEdit('I1')
    expect(takeEditRequest('I1')).toBe(true)
    expect(takeEditRequest('I1')).toBe(false)
  })

  it('is forgotten when another person is shown', () => {
    requestEdit('I1')
    expect(takeEditRequest('I2')).toBe(false)
    expect(takeEditRequest('I1')).toBe(false)
  })
})

describe('updateAddButtons', () => {
  const draw = (people, options = {}) => {
    const nodes = select(
      document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    )
      .selectAll('g')
      .data(people.map(p => ({handle: p?.handle, person: p})))
      .join('g')
    const update = more =>
      updateAddButtons(nodes, {
        canEdit: true,
        labels: addButtonLabels((s, name) => s.replace('%s', name)),
        palette: chartPalette,
        boxWidth: 190,
        boxHeight: 90,
        ...options,
        ...more,
      })
    update()
    return {nodes, update}
  }
  const buttons = nodes => [
    ...nodes.node().querySelectorAll('.add-relative-btn'),
  ]
  const offsets = nodes =>
    Object.fromEntries(
      buttons(nodes).map(b => [
        b.dataset.side,
        b
          .getAttribute('transform')
          .match(/-?[\d.]+/g)
          .map(Number),
      ])
    )

  it('puts children on the left, parents on the right, others above', () => {
    const {descendants, ancestors, beside} = offsets(draw([person('a')]).nodes)
    expect(descendants[0]).toBeLessThan(-90)
    expect(ancestors[0]).toBeGreaterThan(90)
    expect(beside[1]).toBeLessThan(-35)
  })

  it('follows the tree when generations are in rows', () => {
    const {nodes, update} = draw([person('a')])
    update({vertical: true})
    const {descendants, ancestors, beside} = offsets(nodes)
    expect(descendants[1]).toBeGreaterThan(35)
    expect(ancestors[1]).toBeLessThan(-35)
    expect(beside[0]).toBeGreaterThan(80)
  })

  it('says what each button does and for whom', () => {
    const [child] = buttons(draw([person('a', undefined, 'Claire')]).nodes)
    expect(child.getAttribute('aria-label')).toBe('Ajouter un enfant à Claire')
    expect(child.querySelector('title').textContent).toBe(
      'Ajouter un enfant à Claire'
    )
    const [unnamed] = buttons(draw([person('a', undefined, '')]).nodes)
    expect(unnamed.getAttribute('aria-label')).toBe(
      'Ajouter un enfant à cette personne'
    )
  })

  it('draws each once, none for an unknown person, none outside edit mode', () => {
    const {nodes, update} = draw([person('a')])
    update()
    expect(buttons(nodes)).toHaveLength(3)
    update({canEdit: false})
    expect(buttons(nodes)).toHaveLength(0)
    expect(buttons(draw([undefined]).nodes)).toHaveLength(0)
  })

  it('tells the person and the side, with the mouse and the keyboard', () => {
    const {nodes} = draw([person('a')])
    const details = []
    nodes
      .node()
      .addEventListener('add-new-person-relation', e => details.push(e.detail))
    const beside = buttons(nodes).find(b => b.dataset.side === 'beside')
    beside.dispatchEvent(new MouseEvent('click', {bubbles: true}))
    for (const key of ['Enter', ' ', 'a'])
      beside.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true}))
    expect(details).toEqual(Array(3).fill({handle: 'a', side: 'beside'}))
  })
})

describe('the window of the « + »', () => {
  afterEach(() => document.body.replaceChildren())

  const open = async (data, side) => {
    const element = document.createElement('grampsjs-tree-chart-add-person')
    element.appState = appState()
    document.body.append(element)
    element.open(data, side)
    await element.updateComplete
    return element
  }
  const rows = element =>
    [...element.renderRoot.querySelectorAll('.relation-row > span')].map(e =>
      e.textContent.trim()
    )

  it('offers to edit the person and to add anyone', async () => {
    const element = await open(person('a'))
    expect(rows(element)).toEqual([
      'Père',
      'Mère',
      'Frère',
      'Sœur',
      'Conjoint',
      'Enfant',
    ])
    const paths = []
    element.addEventListener('nav', e => paths.push(e.detail.path))
    element.renderRoot.querySelector('#edit-person').click()
    expect(paths).toEqual(['person/I-a'])
    expect(takeEditRequest('I-a')).toBe(true)
  })

  it('offers what the side is for', async () => {
    const element = await open(person('a'), 'beside')
    expect(rows(element)).toEqual(['Frère', 'Sœur', 'Conjoint'])
    expect(element.renderRoot.querySelector('#edit-person')).toBeNull()
  })

  it('opens the form at once for a single choice, and closes it', async () => {
    const element = await open(person('a'), 'descendants')
    const form = element.renderRoot.querySelector('grampsjs-form-new-child')
    expect(form.dialogTitle).toBe('Ajouter un enfant')
    form.dispatchEvent(new CustomEvent('object:cancel'))
    await element.updateComplete
    expect(element._pickerOpen).toBe(false)
    expect(element._formOpen).toBe(false)
  })

  it('links a new brother and says so', async () => {
    const element = await open(person('a', family('f')), 'beside')
    element._selectRelationship('brother', 'new')
    await element.updateComplete
    const form = element.renderRoot.querySelector('grampsjs-form-new-person')
    expect(form.data.gender).toBe(1)
    const messages = []
    element.addEventListener('grampsjs:notification', e =>
      messages.push(e.detail)
    )
    element.appState.apiPost.mockResolvedValue({
      data: [{new: {_class: 'Person', gramps_id: 'I9'}}],
    })
    const processedData = [
      {_class: 'Person', handle: 'b', primary_name: {first_name: 'Hugo'}},
    ]
    await element._handleNewPersonSave({detail: {data: {processedData}}})
    expect(element.appState.apiPut.mock.calls[0][1].child_ref_list).toEqual([
      {_class: 'ChildRef', ref: 'b'},
    ])
    expect(messages[0].message).toContain('Frère ajouté : ')
    expect(messages[0].message).toContain('Hugo')
    const paths = []
    element.addEventListener('nav', e => paths.push(e.detail.path))
    messages[0].action.handler()
    expect(paths).toEqual(['tree/relationship/I9'])
  })

  it('keeps the window open when the link is refused', async () => {
    const element = await open(person('a', family('f')), 'beside')
    element._selectRelationship('sister', 'link')
    element.appState.apiGet.mockResolvedValue({
      data: person('c', family('g')),
    })
    const errors = []
    element.addEventListener('grampsjs:error', e => errors.push(e.detail))
    await element._handleExistingPersonSave({detail: {data: {ref: 'c'}}})
    expect(errors[0].message).toContain('déjà d’autres parents')
    expect(element._pickerOpen).toBe(true)
    expect(element.appState.apiPut).not.toHaveBeenCalled()
  })
})
