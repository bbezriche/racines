import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {create} from 'd3-selection'
import {
  CONTENT_CHOICES,
  DEFAULT_CONTENT,
  TEXT_MAX,
  BubbleController,
  bubbleColor,
  bubbleContent,
  bubbleHeight,
  bubbleLines,
  bubbleOf,
  cardColor,
  openBubbleMenu,
  resetBubbles,
  setBubbleColor,
  yearOnly,
} from '../../src/RacinesBubbles.js'
import {BubbleCards} from '../../src/RacinesBubbleCards.js'
import {BUBBLE_COLORS} from '../../src/RacinesBubbleColors.js'
import {menuPlace} from '../../src/RacinesBubbleTools.js'
import {changedEssentials} from '../../src/RacinesBubbleEditor.js'
import {consequences, namesText} from '../../src/RacinesDeletePerson.js'
import '../../src/RacinesTreeStyle.js'
import '../../src/components/GrampsjsUndoTransaction.js'
import '../../src/components/GrampsjsPerson.js'
import {
  drawChangedCards,
  setPersonCardInteraction,
} from '../../src/charts/personCard.js'
import {chartPalette, exportPalette} from '../../src/charts/palette.js'
import {chartNameDisplayFormat} from '../../src/util.js'
import {getNameConvention, setNameConvention} from '../../src/personName.js'
import {RACINES_NAME_CONVENTION} from '../../src/RacinesFormats.js'

const GRAMPS_WEB = {...getNameConvention()}

const PEOPLE = {
  claire: {color: 'bleu', text: 'Mamie Claire', occupation: 'Couturière'},
  paul: {color: 'fuchsia'},
}

const PROFILE = {
  gramps_id: 'I0001',
  name_given: 'Claire',
  name_surname: 'Valombre',
  birth: {date: '3 mars 1850', place_name: 'Blois, Loir-et-Cher, France'},
  death: {date: 'vers 1912', place: 'Vienne'},
}

const DELETION = {
  name: 'VALOMBRE Claire',
  gramps_id: 'I0001',
  parents: ['VALOMBRE Paul', 'TILLEUX Jeanne'],
  partners: ['MONTBRUME Julien'],
  children: [],
  events: 2,
  media: 1,
  notes: 2,
  cut_off: 2,
  is_home: true,
  next: {gramps_id: 'I0004', name: 'MONTBRUME Julien'},
}

const ESSENTIALS = {
  given: 'Claire',
  surname: 'Valombre',
  text: '',
  birth: {date: {dateval: [3, 3, 1850, false]}, place: 'p1', place_name: 'B'},
  death: {date: {dateval: [0, 0, 0, false]}, place: '', place_name: ''},
}

const makeState = (changes = {}) => ({
  i18n: {strings: {}, lang: 'fr'},
  permissions: {canEdit: true},
  settings: {homePerson: 'I0001'},
  path: {},
  updateSettings: vi.fn(),
  apiGet: vi.fn(async url => {
    if (url.includes('/deletion')) return {data: DELETION}
    if (url.includes('/essentials')) return {data: ESSENTIALS}
    return {data: {people: PEOPLE}}
  }),
  apiPut: vi.fn(async () => ({data: {}})),
  apiPost: vi.fn(async () => ({data: {}})),
  apiDelete: vi.fn(async () => ({
    data: {name: 'VALOMBRE Claire', transaction: [{type: 'delete'}]},
  })),
  ...changes,
})

const flush = async () => {
  for (let i = 0; i < 6; i += 1) {
    await new Promise(resolve => {
      setTimeout(resolve)
    })
  }
}

const use = async state => {
  const host = {appState: state, addController() {}, requestUpdate: vi.fn()}
  const controller = new BubbleController(host)
  controller.hostConnected()
  controller.hostUpdate()
  await flush()
  return {host, controller}
}

const add = async (tag, props) => {
  const element = Object.assign(document.createElement(tag), props)
  document.body.append(element)
  await element.updateComplete
  return element
}

const listen = (target, name) => {
  const heard = vi.fn(e => e.detail)
  target.addEventListener(name, heard)
  return heard
}

beforeEach(() => {
  resetBubbles()
  setNameConvention(RACINES_NAME_CONVENTION)
})
afterEach(() => {
  setNameConvention(GRAMPS_WEB)
  resetBubbles()
  document.body.replaceChildren()
})

describe('the bubbles', () => {
  it('are asked once, and again after a change', async () => {
    const state = makeState()
    const {host, controller} = await use(state)
    controller.hostUpdate()
    await flush()
    expect(state.apiGet).toHaveBeenCalledTimes(1)
    expect(host.requestUpdate).toHaveBeenCalledTimes(1)
    expect(bubbleColor('claire')).toBe('bleu')
    expect(bubbleColor('paul')).toBe('')
    expect(bubbleColor(undefined)).toBe('')
    expect(bubbleOf('toString')).toEqual({})
    window.dispatchEvent(new CustomEvent('db:changed'))
    await flush()
    expect(state.apiGet).toHaveBeenCalledTimes(2)
    controller.hostDisconnected()
  })

  it('show a new colour at once, and the old one again after an error', async () => {
    const state = makeState()
    await use(state)
    const done = setBubbleColor(state, 'claire', 'vert')
    expect(bubbleColor('claire')).toBe('vert')
    expect(bubbleOf('claire').text).toBe('Mamie Claire')
    await done
    expect(state.apiPut.mock.calls[0].slice(0, 2)).toEqual([
      '/api/racines/people/claire/bubble',
      {color: 'vert'},
    ])
    state.apiPut = vi.fn(async () => ({error: 'Disque plein'}))
    await flush()
    const {error} = await setBubbleColor(state, 'claire', 'rose')
    expect(error).toBe('Disque plein')
    expect(bubbleColor('claire')).toBe('bleu')
  })

  it('say what was chosen, in order', () => {
    const texts = content =>
      bubbleLines(PROFILE, {
        bubble: PEOPLE.claire,
        content: {...DEFAULT_CONTENT, ...content},
      }).map(line => line.text)
    expect(texts({})).toEqual([
      'VALOMBRE',
      'Claire',
      'Mamie Claire',
      '* 3 mars 1850',
      '† vers 1912',
    ])
    expect(
      texts({birthPlace: true, deathPlace: true, years: true, occupation: true})
    ).toEqual([
      'VALOMBRE',
      'Claire',
      'Mamie Claire',
      '* 1850, Blois',
      '† v. 1912, Vienne',
      'Couturière',
    ])
    expect(
      texts({text: false, birth: false, death: false, birthPlace: true})
    ).toEqual(['VALOMBRE', 'Claire', '* Blois'])
    expect(bubbleLines(undefined)).toEqual([])
    expect(bubbleLines({})).toEqual([])
    expect(
      bubbleLines(PROFILE, {
        nameDisplayFormat: chartNameDisplayFormat.givenThenSurname,
      })[0].text
    ).toBe('Claire')
  })

  it('put a place that does not fit on the next line', () => {
    const lines = bubbleLines(PROFILE, {
      content: {...DEFAULT_CONTENT, birthPlace: true},
      fits: () => false,
    })
    expect(lines.slice(2, 4).map(({text}) => text)).toEqual([
      '* 3 mars 1850',
      'Blois',
    ])
    expect(lines[3].indent).toBeGreaterThan(0)
  })

  it('shorten dates to their years', () => {
    expect(yearOnly('12 juin 1978')).toBe('1978')
    expect(yearOnly('vers mai 1650')).toBe('v. 1650')
    expect(yearOnly('avant 1700')).toBe('av. 1700')
    expect(yearOnly('après 1700')).toBe('ap. 1700')
    expect(yearOnly('entre 1640 et 1650')).toBe('1640/1650')
    expect(yearOnly('au printemps')).toBe('au printemps')
    expect(yearOnly(undefined)).toBe('')
  })

  it('grow by one line at a time', () => {
    expect(bubbleHeight(0)).toBe(90)
    expect(bubbleHeight(4)).toBe(90)
    expect(bubbleHeight(6)).toBe(124)
    const host = {
      appState: {settings: {racinesBubbleContent: {occupation: true}}},
      addController() {},
      _: s => s,
      data: [{handle: 'claire', profile: PROFILE}],
    }
    const cards = new BubbleCards(host)
    expect(cards.heightChanged()).toBe(true)
    expect(cards.height).toBe(90)
    expect(cards.heightChanged()).toBe(false)
  })

  it('have settings that all exist', () => {
    expect(CONTENT_CHOICES.map(({key}) => key).sort()).toEqual(
      Object.keys(DEFAULT_CONTENT).sort()
    )
    expect(bubbleContent(undefined)).toEqual(DEFAULT_CONTENT)
    expect(TEXT_MAX).toBe(60)
  })
})

describe('a card', () => {
  const draw = (options = {}) => {
    const svg = create('svg')
    const nodes = svg
      .selectAll('g')
      .data([{handle: 'claire', person: {profile: PROFILE}}])
      .join('g')
    nodes.append('g').attr('class', 'person-card')
    drawChangedCards(nodes, {imageUrl: () => '', ...options})
    return nodes
  }

  it('has the chosen colour, before gold whose edge stays', () => {
    const box = draw({color: () => 'bleu'}).select('.person-box')
    expect(box.attr('fill')).toBe(chartPalette.bubbles.bleu.card)
    expect(box.attr('stroke')).toBe(chartPalette.bubbles.bleu.border)
    const both = draw({
      color: () => 'bleu',
      certification: () => 'certified',
    }).select('.person-box')
    expect(both.attr('fill')).toBe(chartPalette.bubbles.bleu.card)
    expect(both.attr('stroke')).toBe(chartPalette.certified.border)
    expect(draw().select('.person-box').attr('fill')).toBe(
      chartPalette.personBox
    )
  })

  it('keeps its colour in the exported picture', () => {
    for (const [key, {light}] of Object.entries(BUBBLE_COLORS)) {
      expect(exportPalette.bubbles[key]).toMatchObject({
        card: light.card,
        border: light.border,
      })
    }
  })

  it('asks for its menu with a right click', () => {
    const nodes = draw()
    document.body.append(nodes.node().ownerSVGElement ?? nodes.node())
    setPersonCardInteraction(nodes, {
      profile: d => d.person.profile,
      handle: d => d.handle,
    })
    const asked = vi.fn(e => e.preventDefault())
    document.addEventListener('racines:bubble-menu', asked, {once: true})
    const click = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 12,
      clientY: 34,
    })
    nodes.node().dispatchEvent(click)
    expect(asked.mock.calls[0][0].detail).toEqual({
      handle: 'claire',
      grampsId: 'I0001',
      x: 12,
      y: 34,
    })
    expect(click.defaultPrevented).toBe(true)
  })

  it('leaves the right click alone where there is no menu', () => {
    const click = new MouseEvent('contextmenu', {cancelable: true})
    openBubbleMenu(document.body, click, {handle: 'a', grampsId: 'I1'})
    openBubbleMenu(document.body, click, {})
    expect(click.defaultPrevented).toBe(false)
  })
})

describe('the colour of a card', () => {
  it('is its own, else that of all the others', async () => {
    await use(makeState())
    const settings = {racinesPlainColor: 'vert'}
    expect(cardColor('claire', settings)).toBe('bleu')
    expect(cardColor('paul', settings)).toBe('vert')
    expect(cardColor('paul', {})).toBe('')
  })
})

describe('the menu', () => {
  const open = async (changes, props) => {
    const state = makeState(changes)
    await use(state)
    const tools = await add('racines-bubble-tools', {
      appState: state,
      people: [{handle: 'claire', gramps_id: 'I0001', profile: PROFILE}],
      ...props,
    })
    const event = new CustomEvent('racines:bubble-menu', {
      detail: {handle: 'claire', grampsId: 'I0001', x: 10, y: 20},
      cancelable: true,
    })
    document.body.dispatchEvent(event)
    await tools.open(event, 'VALOMBRE Claire')
    const $ = selector => tools.renderRoot.querySelector(selector)
    return {state, tools, $, event}
  }
  const press = key =>
    window.dispatchEvent(new KeyboardEvent('keydown', {key, cancelable: true}))

  it('opens where there is room', () => {
    const view = {width: 1000, height: 700}
    const size = {width: 300, height: 400}
    expect(menuPlace({x: 10, y: 20}, size, view)).toEqual({x: 10, y: 20})
    expect(menuPlace({x: 900, y: 600}, size, view)).toEqual({x: 692, y: 292})
    expect(menuPlace({x: 5, y: 5}, {width: 2000, height: 900}, view)).toEqual({
      x: 8,
      y: 8,
    })
  })

  it('offers the colours but that of the certified people', async () => {
    const {$, tools, event} = await open()
    expect(event.defaultPrevented).toBe(true)
    const colors = [...tools.renderRoot.querySelectorAll('.color')]
    expect(colors).toHaveLength(8)
    expect($('[data-color="or"]')).toBeNull()
    expect($('[data-color="bleu"]').getAttribute('aria-checked')).toBe('true')
    expect($('[data-color=""]').getAttribute('aria-checked')).toBe('false')
  })

  it('leaves out another colour when certified people have it', async () => {
    const {$} = await open({settings: {racinesCertifiedColor: 'vert'}})
    expect($('[data-color="vert"]')).toBeNull()
    expect($('[data-color="or"]')).not.toBeNull()
  })

  it('gives a colour and closes', async () => {
    const {state, tools, $} = await open()
    $('[data-color="rose"]').click()
    await flush()
    expect(state.apiPut.mock.calls[0][1]).toEqual({color: 'rose'})
    await tools.updateComplete
    expect($('#menu')).toBeNull()
  })

  it('colours all the certified bubbles, or all the others', async () => {
    const {state, tools, $} = await open()
    expect($('#certified [aria-checked="true"]').dataset.key).toBe('or')
    expect($('#certified-title').textContent).toContain('Doré')
    expect($('#plain [aria-checked="true"]').dataset.key).toBe('')
    expect($('#plain-title').textContent).toContain('Sans couleur')
    expect($('#plain [data-key="or"]')).toBeNull()
    expect($('#plain [data-key="vert"]').getAttribute('aria-label')).toBe(
      'Vert'
    )
    $('#plain [data-key="vert"]').click()
    expect(state.updateSettings).toHaveBeenLastCalledWith({
      racinesPlainColor: 'vert',
    })
    await tools.updateComplete
    expect($('#menu')).toBeNull()
    expect(state.apiPut).not.toHaveBeenCalled()
  })

  it('shows what a bubble without its own colour looks like', async () => {
    const {$} = await open({settings: {racinesPlainColor: 'vert'}})
    expect($('[data-color=""] .swatch').getAttribute('style')).toContain(
      '--racines-bubble-vert-card'
    )
    expect($('#certified [data-key="vert"]')).toBeNull()
  })

  it('says when the colour was not saved', async () => {
    const {tools, $} = await open({
      apiPut: vi.fn(async () => ({error: 'Disque plein'})),
    })
    const heard = listen(tools, 'grampsjs:error')
    $('[data-color="rose"]').click()
    await flush()
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('only shows what can be done without the right to change', async () => {
    const {tools} = await open({permissions: {canEdit: false}}, {people: null})
    expect(
      [...tools.renderRoot.querySelectorAll('#menu .item')].map(b => b.id)
    ).toEqual(['page'])
    expect(tools.renderRoot.querySelector('.color')).toBeNull()
  })

  it('is used with the keyboard', async () => {
    const {tools, $} = await open()
    const at = () => {
      const {activeElement: el} = tools.renderRoot
      return el.id || (el.dataset.color ?? el.dataset.key)
    }
    press('ArrowDown')
    expect(at()).toBe('')
    press('ArrowRight')
    expect(at()).toBe('corail')
    press('ArrowDown')
    expect(at()).toBe('turquoise')
    press('ArrowDown')
    expect(at()).toBe('corail')
    expect($('#certified').contains(tools.renderRoot.activeElement)).toBe(true)
    press('End')
    press('Home')
    press('ArrowRight')
    press('ArrowRight')
    press('ArrowRight')
    expect(at()).toBe('violet')
    for (let i = 0; i < 4; i += 1) press('ArrowDown')
    expect(at()).toBe('edit')
    press('ArrowUp')
    expect($('#plain').contains(tools.renderRoot.activeElement)).toBe(true)
    press('End')
    expect(at()).toBe('remove')
    press('ArrowDown')
    press('ArrowLeft')
    expect(at()).toBe('remove')
    press('Home')
    press('x')
    expect(at()).toBe('')
    press('Escape')
    await tools.updateComplete
    expect($('#menu')).toBeNull()
  })

  it('closes with a click elsewhere', async () => {
    const {tools, $} = await open()
    $('#menu').dispatchEvent(
      new Event('pointerdown', {bubbles: true, composed: true})
    )
    await tools.updateComplete
    expect($('#menu')).not.toBeNull()
    document.body.dispatchEvent(new Event('pointerdown', {bubbles: true}))
    await tools.updateComplete
    expect($('#menu')).toBeNull()
  })

  it('goes to the page of the person', async () => {
    const {tools, $} = await open()
    const heard = listen(tools, 'nav')
    $('#page').click()
    expect(heard.mock.results[0].value.path).toBe('person/I0001')
  })

  it('chooses the lines of all the bubbles, with an example', async () => {
    const {state, tools, $} = await open()
    $('#choose-content').click()
    await tools.updateComplete
    const content = $('racines-bubble-content')
    await content.updateComplete
    expect(content.renderRoot.querySelector('svg').textContent).toContain(
      'Mamie Claire'
    )
    const box = content.renderRoot.querySelector('[data-key="occupation"]')
    box.checked = true
    box.dispatchEvent(new Event('change'))
    expect(state.updateSettings).toHaveBeenCalledWith({
      racinesBubbleContent: {...DEFAULT_CONTENT, occupation: true},
    })
  })

  it('opens the window that changes the person', async () => {
    const {tools, $} = await open()
    $('#edit').click()
    await flush()
    const editor = tools.renderRoot.querySelector('#editor')
    await editor.updateComplete
    expect(editor.renderRoot.querySelector('#given').value).toBe('Claire')
  })

  it('asks before deleting, and tells the screen', async () => {
    const leave = vi.fn()
    const {state, tools, $} = await open({}, {leave, undoPath: 'tree/x'})
    $('#remove').click()
    await flush()
    const ask = tools.renderRoot.querySelector('#delete')
    await ask.updateComplete
    expect(state.apiGet.mock.calls.at(-1)[0]).toBe(
      '/api/racines/people/claire/deletion?home=I0001'
    )
    expect(state.apiDelete).not.toHaveBeenCalled()
    const undo = listen(window, 'transaction:undo')
    ask.renderRoot.querySelector('#confirm-delete').click()
    await flush()
    expect(state.apiDelete.mock.calls[0][0]).toBe('/api/racines/people/claire')
    expect(leave).toHaveBeenCalledWith({
      handle: 'claire',
      grampsId: 'I0001',
      next: DELETION.next,
    })
    expect(state.updateSettings).toHaveBeenLastCalledWith(
      {homePerson: 'I0004'},
      true
    )
    const detail = undo.mock.results[0].value
    expect(detail.redirect).toBe('tree/x')
    detail.undone()
    expect(state.updateSettings).toHaveBeenLastCalledWith(
      {homePerson: 'I0001'},
      true
    )
  })
})

describe('the window that changes a person', () => {
  const change = (key, value) => ({...ESSENTIALS, [key]: value})

  it('sends only what was changed', () => {
    expect(changedEssentials(ESSENTIALS, structuredClone(ESSENTIALS))).toEqual(
      {}
    )
    expect(changedEssentials(ESSENTIALS, change('given', ' Clara '))).toEqual({
      given: 'Clara',
    })
    expect(
      changedEssentials(
        ESSENTIALS,
        change('birth', {...ESSENTIALS.birth, place: ''})
      )
    ).toEqual({birth: {place: ''}})
  })

  it('saves, and keeps the window open after an error', async () => {
    const state = makeState()
    const editor = await add('racines-bubble-editor', {appState: state})
    await editor.open({handle: 'claire', grampsId: 'I0001', name: 'C'})
    await editor.updateComplete
    const $ = id => editor.renderRoot.querySelector(id)
    const type = value => {
      $('#text').value = value
      $('#text').dispatchEvent(new Event('input'))
    }
    type('Mamie')
    $('#death-date').dispatchEvent(
      new CustomEvent('formdata:changed', {
        detail: {data: {dateval: [0, 0, 1912, false]}},
      })
    )
    state.apiPut = vi.fn(async () => ({error: 'Date impossible'}))
    $('#save').click()
    await flush()
    await editor.updateComplete
    expect($('.error').textContent).toBe('Date impossible')
    state.apiPut = vi.fn(async () => ({data: {}}))
    const changed = listen(window, 'db:changed')
    $('#save').click()
    await flush()
    expect(state.apiPut.mock.calls[0][1]).toEqual({
      text: 'Mamie',
      death: {date: {dateval: [0, 0, 1912, false]}},
    })
    expect(changed).toHaveBeenCalled()
  })

  it('says when the person is gone', async () => {
    const editor = await add('racines-bubble-editor', {
      appState: makeState({apiGet: vi.fn(async () => ({error: 'Absente'}))}),
    })
    const heard = listen(editor, 'grampsjs:error')
    await editor.open({handle: 'x', grampsId: 'I9', name: 'X'})
    expect(heard).toHaveBeenCalled()
  })
})

describe('deleting a person', () => {
  const texts = (deletion, certified) =>
    consequences(deletion, certified).flatMap(({text, relatives = []}) => [
      text,
      ...relatives,
    ])

  it('says all that it entails', () => {
    const found = texts(DELETION, true)
    expect(found).toEqual([
      'Sa fiche est effacée, avec ses 2 événements (naissance, profession…).',
      'Cette fiche était certifiée : son sceau disparaît aussi.',
      'Ses proches restent dans l’arbre, mais ne lui sont plus reliés :',
      'Parents : VALOMBRE Paul, TILLEUX Jeanne',
      'Conjoint : MONTBRUME Julien',
      '2 personnes ne seront plus reliées au reste de l’arbre. Elles restent visibles dans « Afficher tout ».',
      'Ce qui était joint à sa fiche n’est pas effacé : 1 photo ou document et 2 notes.',
      'C’est la personne de départ de l’arbre : MONTBRUME Julien la remplacera.',
    ])
  })

  it('says little for someone alone', () => {
    expect(texts({})).toEqual(['Sa fiche est effacée.'])
    expect(texts({events: 1, cut_off: 1, is_home: true})).toEqual([
      'Sa fiche est effacée, avec son événement.',
      'Une personne ne sera plus reliée au reste de l’arbre. Elle reste visible dans « Afficher tout ».',
      'C’est la personne de départ de l’arbre : il faudra en choisir une autre.',
    ])
  })

  it('counts the names when there are many', () => {
    const names = [...'abcdefghi']
    expect(namesText(names.slice(0, 7))).toBe('a, b, c, d, e, f, g')
    expect(namesText(names)).toBe('a, b, c, d, e, f et 3 autres')
  })

  it('changes nothing when the server refuses', async () => {
    const state = makeState({
      apiDelete: vi.fn(async () => ({error: 'La sauvegarde a échoué'})),
    })
    const ask = await add('racines-delete-person', {appState: state})
    const leave = vi.fn()
    await ask.open({handle: 'claire', grampsId: 'I0001', leave})
    await ask.updateComplete
    ask.renderRoot.querySelector('#confirm-delete').click()
    await flush()
    await ask.updateComplete
    expect(ask.renderRoot.querySelector('.error').textContent).toBe(
      'La sauvegarde a échoué'
    )
    expect(leave).not.toHaveBeenCalled()
    expect(state.updateSettings).not.toHaveBeenCalled()
  })

  it('puts back what its sender asks when undone', async () => {
    const state = makeState()
    const undo = await add('grampsjs-undo-transaction', {appState: state})
    const heard = listen(undo, 'grampsjs:notification')
    const undone = vi.fn()
    window.dispatchEvent(
      new CustomEvent('transaction:undo', {
        detail: {message: 'x', transaction: [1], timeout: 5, undone},
      })
    )
    const {action, timeout} = heard.mock.results[0].value
    expect(timeout).toBe(5)
    await action.handler()
    expect(undone).toHaveBeenCalledTimes(1)
  })

  it('has a button on the page of the person, for who may', async () => {
    const buttons = canEdit => {
      const person = document.createElement('grampsjs-person')
      person.appState = makeState({permissions: {canEdit}})
      person.data = {gramps_id: 'I0001', handle: 'claire'}
      return {person, list: person._getButtons()}
    }
    const {person, list} = buttons(true)
    const last = list.at(-1)
    expect(last.label).toBe('Supprimer cette personne')
    const heard = listen(person, 'racines:delete-person')
    last.handler.call(person)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(buttons(false).list.some(b => b.danger)).toBe(false)
    person.edit = true
    expect(person._getButtons().some(b => b.danger)).toBe(false)
  })
})

describe('« Personnaliser l’arbre »', () => {
  it('has the lines of the bubbles for the charts that have some', async () => {
    const style = await add('racines-tree-style', {
      appState: makeState(),
      bubbles: true,
    })
    expect(
      style.renderRoot.querySelector('racines-bubble-content')
    ).toBeTruthy()
    style.bubbles = false
    await style.updateComplete
    expect(style.renderRoot.querySelector('racines-bubble-content')).toBeNull()
  })
})
