import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {
  closeTree,
  createTree,
  deleteTree,
  exportFileName,
  fetchTrees,
  hasSeveralTrees,
  isTreeClosed,
  isTreeFile,
  openTree,
  peopleFr,
  racinesPageLoader,
  renameTree,
  showOpenedTree,
  treeNameFromFile,
  treeSummary,
} from '../../src/RacinesTrees.js'
import {
  DIFFERENT,
  SAME,
  addPair,
  choose,
  commonFr,
  joined,
  pairHandles,
  startingPairs,
  unanswered,
  unionSize,
} from '../../src/RacinesUnion.js'
import {personFacts} from '../../src/RacinesPersonPicker.js'
import '../../src/RacinesFileMenu.js'
import '../../src/RacinesTreeList.js'
import '../../src/views/RacinesViewBackups.js'
import '../../src/views/RacinesViewImport.js'
import '../../src/views/RacinesViewMerge.js'

// Racines : menu « Fichier », plusieurs arbres, réunion de deux arbres

const TREES = [
  {id: 'pere', name: 'Côté père', people: 10, current: true},
  {id: 'mere', name: 'Côté mère', people: 11, current: false},
]
const TOKENS = {tokens: {access_token: 'jeton', refresh_token: 'suivant'}}

function fakeState(answers = {}) {
  const reply = async (method, url) => {
    const answer = answers[`${method} ${url}`]
    return typeof answer === 'function' ? answer() : answer ?? {data: {}}
  }
  return {
    i18n: {strings: {}, lang: 'fr'},
    settings: {},
    permissions: {canAdd: true, canEdit: true, canViewPrivate: true},
    dbInfo: {database: {name: 'Côté père'}, object_counts: {people: 10}},
    path: {page: 'home', pageId: ''},
    updateSettings: vi.fn(),
    apiGet: vi.fn(url => reply('GET', url)),
    apiPost: vi.fn(url => reply('POST', url)),
    apiPut: vi.fn(url => reply('PUT', url)),
    apiDelete: vi.fn(url => reply('DELETE', url)),
  }
}

const refusal = (type, message, more = {}) => ({
  error: message,
  errorDetail: {status: 409, response: {error: {type, message, ...more}}},
})

const LIST = {'GET /api/racines/trees': {data: TREES}}

async function mount(tag, props) {
  const el = document.createElement(tag)
  Object.assign(el, props)
  document.body.append(el)
  await el.updateComplete
  await new Promise(resolve => setTimeout(resolve, 0))
  await el.updateComplete
  return el
}

const textOf = el => el.renderRoot.textContent.replace(/\s+/g, ' ')

beforeEach(() => {
  window.__RACINES__ = {secret: 'cle'}
  localStorage.clear()
  sessionStorage.clear()
  vi.spyOn(racinesPageLoader, 'go').mockImplementation(() => {})
})

afterEach(() => {
  window.__RACINES__ = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('fichiers', () => {
  it('reconnaît les fichiers d’arbre', () => {
    for (const name of ['a.ged', 'A.GED', 'b.gedcom', 'c.gramps', 'd.gpkg']) {
      expect(isTreeFile(name)).toBe(true)
    }
    for (const name of ['photo.jpg', 'ged', 'a.ged.zip', '', undefined]) {
      expect(isTreeFile(name)).toBe(false)
    }
  })

  it('propose un nom d’arbre d’après le fichier', () => {
    expect(treeNameFromFile('Famille_Durand.GED')).toBe('Famille Durand')
    expect(treeNameFromFile(undefined)).toBe('')
  })

  it('donne au fichier exporté le nom de l’arbre, sans signe refusé', () => {
    expect(exportFileName('Côté père', 'ged')).toBe('Côté père.ged')
    expect(exportFileName('A/B : "C"?', 'ged')).toBe('A B C.ged')
    expect(exportFileName('Fin...', 'gramps')).toBe('Fin.gramps')
    expect(exportFileName('', 'ged')).toBe('mon-arbre.ged')
    expect(exportFileName(undefined, 'ged')).toBe('mon-arbre.ged')
  })

  it('écrit le nombre de personnes', () => {
    expect(peopleFr(0)).toBe('aucune personne')
    expect(peopleFr(1)).toBe('1 personne')
    expect(peopleFr(12)).toBe('12 personnes')
    expect(treeSummary({people: 3})).toBe('3 personnes')
    expect(
      treeSummary(
        {people: 3, opened_at: '2026-12-29T18:05:00'},
        new Date('2026-12-30T10:00:00')
      )
    ).toMatch(/^3 personnes · ouvert hier/)
  })
})

describe('passer d’un arbre à l’autre', () => {
  it('ferme l’arbre pour cette fenêtre seulement', () => {
    expect(isTreeClosed()).toBe(false)
    closeTree()
    expect(isTreeClosed()).toBe(true)
    expect(racinesPageLoader.go).toHaveBeenCalledWith('/')
    expect(localStorage.length).toBe(0)
  })

  it('ne ferme rien sur un serveur partagé', () => {
    closeTree()
    window.__RACINES__ = undefined
    expect(hasSeveralTrees()).toBe(false)
    expect(isTreeClosed()).toBe(false)
  })

  it('ouvre un arbre avec ses propres jetons', async () => {
    closeTree()
    const state = fakeState({
      'POST /api/racines/trees/mere/open': {data: TOKENS},
    })
    expect(await openTree(state, 'mere')).toEqual({})
    expect(localStorage.getItem('access_token')).toBe('jeton')
    expect(isTreeClosed()).toBe(false)
    expect(racinesPageLoader.go).toHaveBeenLastCalledWith('/')
  })

  it('ne recharge pas la page sans jetons', () => {
    expect(showOpenedTree({})).toBe(false)
    expect(showOpenedTree(null)).toBe(false)
    expect(racinesPageLoader.go).not.toHaveBeenCalled()
  })

  it('explique un refus', async () => {
    const gone = {error: 'x', errorDetail: {status: 404}}
    const state = fakeState({
      'POST /api/racines/trees/perdu/open': gone,
      'PUT /api/racines/trees/perdu': gone,
      'DELETE /api/racines/trees/perdu': gone,
      'GET /api/racines/trees': {error: 'coupé'},
      'POST /api/racines/trees': refusal('tree_refused', 'Nom déjà pris.'),
    })
    const missing = {error: 'Cet arbre n’existe plus.'}
    expect(await openTree(state, 'perdu')).toEqual(missing)
    expect(await renameTree(state, 'perdu', 'A')).toEqual(missing)
    expect(await deleteTree(state, 'perdu')).toEqual(missing)
    expect(await fetchTrees(state)).toEqual([])
    expect(await createTree(state, 'A')).toEqual({error: 'Nom déjà pris.'})
    expect(racinesPageLoader.go).not.toHaveBeenCalled()
  })

  it('reste fermé quand on supprime un arbre depuis l’écran fermé', async () => {
    closeTree()
    const state = fakeState({
      'DELETE /api/racines/trees/pere': {data: TOKENS},
    })
    expect(await deleteTree(state, 'pere')).toEqual({})
    expect(isTreeClosed()).toBe(true)
    expect(racinesPageLoader.go).toHaveBeenLastCalledWith('/arbres')
  })
})

describe('menu « Fichier »', () => {
  const labels = el =>
    [...el.renderRoot.querySelectorAll('md-menu-item')].map(i =>
      i.textContent.trim().replace(/\s+/g, ' ')
    )

  it('a les commandes habituelles et les autres arbres', async () => {
    const el = await mount('racines-file-menu', {
      appState: fakeState(LIST),
      labelled: true,
    })
    expect(labels(el)).toEqual([
      'Nouvel arbre…',
      'Ouvrir un fichier…',
      'Côté père',
      'Côté mère',
      'Tous vos arbres…',
      'Réunir deux arbres…',
      'Importer dans cet arbre…',
      'Exporter cet arbre…',
      'Imprimer une branche…',
      'Sauvegarder maintenant',
      'Renommer cet arbre…',
      'Fermer cet arbre',
    ])
  })

  it('n’offre que l’ouverture quand l’arbre est fermé', async () => {
    closeTree()
    const el = await mount('racines-file-menu', {appState: fakeState(LIST)})
    expect(labels(el)).toEqual([
      'Nouvel arbre…',
      'Ouvrir un fichier…',
      'Côté père',
      'Côté mère',
      'Tous vos arbres…',
      'Réunir deux arbres…',
    ])
  })

  it('garde l’import et l’export sur un serveur partagé', async () => {
    window.__RACINES__ = undefined
    const el = await mount('racines-file-menu', {appState: fakeState()})
    expect(labels(el)).toEqual([
      'Importer dans cet arbre…',
      'Exporter cet arbre…',
      'Imprimer une branche…',
      'Sauvegarder maintenant',
    ])
  })

  it('va à la page choisie, sauf si Échap ferme le menu', async () => {
    const el = await mount('racines-file-menu', {appState: fakeState(LIST)})
    const paths = []
    el.addEventListener('nav', e => paths.push(e.detail.path))
    const item = el.renderRoot.querySelector('#item-export')
    const close = key =>
      item.dispatchEvent(
        new CustomEvent('close-menu', {detail: {reason: {key}}})
      )
    close('Escape')
    expect(paths).toEqual([])
    close('Enter')
    expect(paths).toEqual(['export'])
  })
})

describe('« Vos arbres »', () => {
  it('présente chaque arbre et l’action qui va avec', async () => {
    const el = await mount('racines-tree-list', {appState: fakeState(LIST)})
    const cards = [...el.renderRoot.querySelectorAll('li')].map(li =>
      li.textContent.replace(/\s+/g, ' ')
    )
    expect(cards).toHaveLength(2)
    expect(cards[0]).toContain('Ouvert')
    expect(cards[0]).toContain('Fermer')
    expect(cards[1]).toContain('11 personnes')
    expect(textOf(el)).toContain('Réunir deux arbres')
  })
})

describe('assistant d’ouverture et d’import', () => {
  const file = new File(['0 HEAD'], 'Durand.ged')

  it('ouvre un fichier comme arbre à part', async () => {
    const state = fakeState({
      'POST /api/racines/trees/open-file': {
        data: {...TOKENS, report_id: 'r 1'},
      },
    })
    const el = await mount('racines-view-import', {
      appState: state,
      active: true,
      mode: 'open',
    })
    el._file = file
    await el._open()
    const [, form] = state.apiPost.mock.calls[0]
    expect(form.get('name')).toBe('Durand')
    expect(racinesPageLoader.go).toHaveBeenCalledWith('/ouvrir/r%201')
  })

  it('ne mélange jamais deux familles sans demander', async () => {
    const state = fakeState({
      'POST /api/racines/gedcom/import': refusal(
        'tree_not_empty',
        'Votre arbre contient déjà 10 personnes.',
        {tree_name: 'Côté père'}
      ),
      'POST /api/racines/trees/open-file': {data: TOKENS},
    })
    const el = await mount('racines-view-import', {
      appState: state,
      active: true,
    })
    el._file = file
    await el._import()
    await el.updateComplete
    const buttons = [...el.renderRoot.querySelectorAll('.r-actions > *')].map(
      b => b.textContent.trim()
    )
    expect(buttons).toEqual([
      'Ouvrir comme un nouvel arbre (conseillé)',
      'Ajouter à « Côté père »',
      'Annuler',
    ])
    el.renderRoot.querySelector('md-outlined-button').click()
    await new Promise(resolve => setTimeout(resolve, 0))
    const [, form] = state.apiPost.mock.calls.at(-1)
    expect(form.get('if_not_empty')).toBe('add')
  })

  it('signale un fichier déjà ouvert', async () => {
    const state = fakeState({
      'POST /api/racines/trees/open-file': refusal('already_open', 'Déjà là.', {
        tree: TREES[1],
      }),
      'POST /api/racines/trees/mere/open': {data: TOKENS},
    })
    const el = await mount('racines-view-import', {
      appState: state,
      active: true,
      mode: 'open',
    })
    el._file = file
    await el._open()
    await el.updateComplete
    expect(textOf(el)).toContain('Ouvrir « Côté mère »')
    el.renderRoot.querySelector('.r-actions md-filled-button').click()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(racinesPageLoader.go).toHaveBeenCalledWith('/')
  })
})

describe('sauvegarde d’un autre arbre', () => {
  it('se rouvre à part, sauf dans un arbre encore vide', async () => {
    const el = document.createElement('racines-view-backups')
    el.appState = fakeState()
    expect(el._opensApart({other_tree: true})).toBe(true)
    expect(el._opensApart({other_tree: false})).toBe(false)
    el.appState = {...fakeState(), dbInfo: {object_counts: {people: 0}}}
    expect(el._opensApart({other_tree: true})).toBe(false)
  })
})

describe('personnes en commun', () => {
  const person = (handle, name = handle) => ({handle, name})
  const pair = (a, b, sure) => ({
    first: person(a),
    second: person(b),
    sure,
    reasons_fr: ['même prénom', 'même date de naissance'],
  })
  const start = () => startingPairs([pair('a1', 'b1', true), pair('a2', 'b2')])

  it('réunit les personnes sûres et attend une réponse pour les autres', () => {
    const pairs = start()
    expect(pairs.map(p => p.choice)).toEqual([SAME, ''])
    expect(unanswered(pairs)).toHaveLength(1)
    expect(pairHandles(pairs)).toEqual([['a1', 'b1']])
    expect(startingPairs(undefined)).toEqual([])
  })

  it('suit les réponses', () => {
    let pairs = start()
    pairs = choose(pairs, pairs[0], DIFFERENT)
    pairs = choose(pairs, pairs[1], SAME)
    expect(pairHandles(pairs)).toEqual([['a2', 'b2']])
    expect(unanswered(pairs)).toHaveLength(0)
    expect(unionSize({people: 10}, {people: 11}, pairs)).toBe(20)
  })

  it('remplace les propositions sur une personne indiquée à la main', () => {
    const pairs = addPair(start(), person('a1'), person('b2'))
    expect(pairs).toHaveLength(1)
    expect(joined(pairs)[0]).toMatchObject({added: true, choice: SAME})
  })

  it('compte les personnes en commun', () => {
    expect(commonFr(0)).toBe('aucune personne en commun')
    expect(commonFr(1)).toBe('1 personne en commun')
    expect(commonFr(3)).toBe('3 personnes en commun')
  })

  it('présente une personne en français', () => {
    expect(
      personFacts({
        sex: 'F',
        birth: '3 mars 1970, Lyon',
        death: '2001',
        parents: ['Paul DURAND', 'Émilie ROUX'],
        partners: ['Luc PETIT'],
      })
    ).toEqual([
      'née le 3 mars 1970, Lyon',
      'morte en 2001',
      'fille de Paul DURAND et d’Émilie ROUX',
      'en couple avec Luc PETIT',
    ])
    expect(personFacts({sex: 'M', birth: 'vers 1912'})).toEqual([
      'né vers 1912',
    ])
    expect(personFacts({sex: 'U', birth: '1912', parents: ['X']})).toEqual([
      'naissance : 1912',
      'enfant de X',
    ])
  })
})

describe('« Réunir deux arbres »', () => {
  const preview = {
    first: TREES[0],
    second: TREES[1],
    suggested_name: 'Côté père et Côté mère',
    pairs: [
      {
        first: {handle: 'a', name: 'Claire FONTAINE', sex: 'F'},
        second: {handle: 'b', name: 'Claire FONTAINE', sex: 'F'},
        sure: true,
        reasons_fr: ['même prénom'],
      },
    ],
  }
  const answers = {
    ...LIST,
    'POST /api/racines/trees/merge/preview': {data: preview},
    'POST /api/racines/trees/merge': {data: TOKENS},
  }

  it('va des deux arbres au nouvel arbre', async () => {
    const state = fakeState(answers)
    const el = await mount('racines-view-merge', {
      appState: state,
      active: true,
    })
    expect(el._chosen).toEqual(['pere', 'mere'])
    await el._search()
    await el.updateComplete
    expect(textOf(el)).toContain('Reconnues dans les deux arbres')
    expect(textOf(el)).toContain('20 personnes, dont 1 personne en commun.')
    expect(textOf(el)).toContain('Même prénom')
    await el._merge()
    expect(state.apiPost.mock.calls.at(-1)[1]).toMatchObject({
      first: 'pere',
      second: 'mere',
      pairs: [['a', 'b']],
    })
    expect(racinesPageLoader.go).toHaveBeenCalledWith('/reunir/bilan')
  })

  it('reste sur la page et dit pourquoi si la réunion échoue', async () => {
    const state = fakeState({
      ...answers,
      'POST /api/racines/trees/merge': refusal(
        'merge_failed',
        'Rien n’a changé.'
      ),
    })
    const el = await mount('racines-view-merge', {
      appState: state,
      active: true,
    })
    await el._search()
    await el.updateComplete
    await el._merge()
    await el.updateComplete
    expect(textOf(el)).toContain('Rien n’a changé.')
    expect(racinesPageLoader.go).not.toHaveBeenCalled()
  })

  it('demande d’abord un deuxième arbre', async () => {
    const el = await mount('racines-view-merge', {
      appState: fakeState({'GET /api/racines/trees': {data: [TREES[0]]}}),
      active: true,
    })
    expect(textOf(el)).toContain('Il faut deux arbres pour les réunir')
  })

  it('montre les différences dans le bilan', async () => {
    const state = fakeState({
      'GET /api/racines/trees/merge/report': {
        data: {
          name: 'Toute la famille',
          people: 20,
          people_merged: 1,
          first: TREES[0],
          second: TREES[1],
          home_person: 'I0001',
          differences: [
            {
              gramps_id: 'I0002',
              name: 'Michel FONTAINE',
              what: 'naissance',
              first: '1939',
              second: '1938',
              kept: '1939',
            },
            {name: 'Luc', what: 'nom', first: 'A', second: 'B', kept: null},
          ],
        },
      },
    })
    const el = await mount('racines-view-merge', {
      appState: state,
      active: true,
      pageId: 'bilan',
    })
    const text = textOf(el)
    expect(text).toContain(
      'Vos deux arbres sont réunis dans « Toute la famille »'
    )
    expect(text).toContain('les deux sont gardés')
    expect(el.renderRoot.querySelector('a.r-link').getAttribute('href')).toBe(
      '/person/I0002'
    )
    expect(state.updateSettings).toHaveBeenCalledWith(
      {homePerson: 'I0001'},
      true
    )
  })
})
