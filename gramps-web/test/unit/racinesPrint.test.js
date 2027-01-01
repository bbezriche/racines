import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest'
import {
  DEFAULT_CHOICES,
  LIVING,
  fetchPdf,
  initialChoices,
  printPath,
  printQuery,
  printRemarks,
  rememberedChoices,
  sheetSvg,
  summaryText,
  writeSheets,
} from '../../src/RacinesPrint.js'
import '../../src/views/RacinesViewPrint.js'

// Racines : « Imprimer une branche »

const DOC = {
  title: 'Ancêtres de DUPONT Jean',
  file_name: 'Ancetres-de-DUPONT-Jean.pdf',
  width: 297,
  height: 210,
  per_page: 4,
  max_per_page: 7,
  images: {photo1: 'data:image/jpeg;base64,AAAA'},
  summary: {
    pages: 2,
    people: 9,
    living_masked: 1,
    private_masked: 0,
    shortened: 0,
    more: false,
  },
  pages: [1, 2].map(number => ({
    number,
    title: 'Ancêtres de DUPONT Jean',
    items: [
      {t: 'rect', x: 1, y: 2, w: 3, h: 4, r: 1, fill: '#fff', stroke: '#000'},
      {
        t: 'line',
        points: [
          [0, 0],
          [5, 5],
        ],
        color: '#888888',
        sw: 0.2,
      },
      {
        t: 'text',
        x: 1,
        y: 2,
        text: '<img src=x onerror=alert(1)>',
        size: 8,
        color: '#000000',
        bold: true,
        anchor: 'start',
        page: 2,
      },
      {t: 'image', x: 1, y: 1, w: 9, h: 9, image: 'photo1'},
    ],
  })),
}

describe('choix', () => {
  it('masque les personnes vivantes par défaut', () => {
    expect(DEFAULT_CHOICES.living).toBe('masquer')
    expect(DEFAULT_CHOICES.includePrivate).toBe(false)
    expect(LIVING[0][0]).toBe('masquer')
  })

  it('ne retient jamais l’affichage des vivants ni du privé', () => {
    const kept = rememberedChoices({
      ...DEFAULT_CHOICES,
      living: 'tout',
      includePrivate: true,
      perPage: 6,
    })
    expect(kept).toMatchObject({perPage: 6, paper: 'a4'})
    expect(kept).not.toHaveProperty('living')
    expect(kept).not.toHaveProperty('includePrivate')
    // même si un réglage enregistré le demandait
    const choices = initialChoices({
      racinesPrint: {living: 'tout', includePrivate: true, perPage: 6},
    })
    expect(choices.living).toBe('masquer')
    expect(choices.includePrivate).toBe(false)
    expect(choices.perPage).toBe(6)
  })

  it('ignore un réglage enregistré abîmé', () => {
    expect(initialChoices({racinesPrint: {perPage: 'x'}}).perPage).toBe(4)
    expect(initialChoices(undefined)).toEqual(DEFAULT_CHOICES)
  })

  it('prépare la demande au serveur', () => {
    const query = new URLSearchParams(
      printQuery('I0001', {
        ...DEFAULT_CHOICES,
        direction: 'descendants',
        side: 'pere',
        title: ' Pour Mamie & moi ',
      })
    )
    expect(query.get('person')).toBe('I0001')
    expect(query.get('living')).toBe('masquer')
    expect(query.get('private')).toBe('0')
    // le côté ne concerne que les ancêtres
    expect(query.get('side')).toBe('tous')
    expect(query.get('title')).toBe('Pour Mamie & moi')
  })

  it('reprend les couleurs communes des bulles', () => {
    const colors = settings => {
      const query = new URLSearchParams(
        printQuery('I0001', DEFAULT_CHOICES, settings)
      )
      return [query.get('certified_color'), query.get('plain_color')]
    }
    // sans choix, le papier reste blanc
    expect(colors()).toEqual([null, null])
    expect(colors({racinesPlainColor: 'vert'})).toEqual(['or', 'vert'])
    expect(colors({racinesCertifiedColor: 'bleu'})).toEqual(['bleu', ''])
  })

  it('part du graphique affiché dans l’arbre', () => {
    expect(printPath('I1', 'ancestor')).toBe('imprimer/I1/ancetres')
    expect(printPath('I1', 'descendant')).toBe('imprimer/I1/descendants')
    expect(printPath('I1', 'hourglass')).toBe('imprimer/I1/les-deux')
    expect(printPath('I1')).toBe('imprimer/I1')
    expect(printPath('', 'descendant')).toBe('imprimer')
  })
})

describe('textes', () => {
  it('compte les pages et les personnes', () => {
    expect(summaryText({pages: 1, people: 1})).toBe('1 page, 1 personne')
    expect(summaryText({pages: 3, people: 40})).toBe('3 pages, 40 personnes')
  })

  it('prévient de ce qui est masqué, abrégé ou limité', () => {
    const doc = {
      per_page: 4,
      summary: {living_masked: 3, private_masked: 1, shortened: 2},
    }
    const remarks = printRemarks(doc, {...DEFAULT_CHOICES, perPage: 6})
    expect(remarks[0]).toBe('3 personnes vivantes sont masquées.')
    expect(remarks[1]).toContain('1 personne marquée « privé »')
    expect(remarks[2]).toContain('que les années')
    expect(remarks[3]).toContain('4 générations par page au plus')
    expect(printRemarks(DOC, {...DEFAULT_CHOICES, living: 'nom'})[0]).toBe(
      '1 personne vivante : son nom seulement.'
    )
    const nothing = {living_masked: 0, private_masked: 0, shortened: 0}
    expect(
      printRemarks({per_page: 4, summary: nothing}, DEFAULT_CHOICES)
    ).toEqual([])
  })
})

describe('feuilles', () => {
  it('dessine les éléments, et les noms toujours comme du texte', () => {
    const svg = sheetSvg(DOC, DOC.pages[0])
    expect(svg.getAttribute('viewBox')).toBe('0 0 297 210')
    expect(svg.getAttribute('aria-label')).toBe(
      'Page 1 : Ancêtres de DUPONT Jean'
    )
    expect(svg.querySelector('img')).toBeNull()
    const text = svg.querySelector('text')
    expect(text.textContent).toBe('<img src=x onerror=alert(1)>')
    expect(text.dataset.page).toBe('2')
    expect(Number(text.getAttribute('font-size'))).toBeCloseTo(2.8222, 3)
    expect(svg.querySelector('image').getAttribute('href')).toContain('data:')
  })

  it('imprime les feuilles seules, à la taille du papier', () => {
    const target = document.implementation.createHTMLDocument('')
    writeSheets(target, DOC)
    expect(target.querySelectorAll('svg')).toHaveLength(2)
    expect(target.title).toBe('Ancetres-de-DUPONT-Jean')
    expect(target.querySelector('style').textContent).toContain(
      '@page{size:297mm 210mm;margin:0}'
    )
  })
})

describe('PDF', () => {
  const appState = {refreshTokenIfNeeded: vi.fn()}

  it('rend le fichier, ou le message du serveur', async () => {
    const blob = new Blob(['%PDF-'])
    const ok = vi.fn().mockResolvedValue({ok: true, blob: async () => blob})
    expect(await fetchPdf(appState, 'person=I1', ok)).toEqual({blob})
    expect(ok.mock.calls[0][0]).toContain('/api/racines/print/pdf?person=I1')
    const refused = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({error: {message: 'Trop de pages.'}}),
    })
    expect(await fetchPdf(appState, '', refused)).toEqual({
      error: 'Trop de pages.',
    })
    const down = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    expect((await fetchPdf(appState, '', down)).error).toContain(
      'n’a pas pu être préparé'
    )
  })
})

describe('écran', () => {
  const mounted = []
  let answers
  beforeEach(() => {
    vi.useFakeTimers()
    window.IntersectionObserver = class {
      constructor(callback) {
        this.callback = callback
      }

      observe(target) {
        this.callback([{isIntersecting: true, target}])
      }

      disconnect() {}
    }
    answers = {preview: {data: DOC}}
  })
  afterEach(() => {
    mounted.splice(0).forEach(el => el.remove())
    vi.useRealTimers()
  })

  async function mount(path = {page: 'imprimer', pageId: 'I0001'}) {
    const el = document.createElement('racines-view-print')
    el.appState = {
      path,
      settings: {},
      i18n: {strings: {}, lang: 'fr'},
      permissions: {},
      updateSettings: vi.fn(),
      apiGet: vi.fn(async url =>
        url.includes('/print/preview')
          ? answers.preview
          : {
              data: [{profile: {name_given: 'Jean', name_surname: 'Dupont'}}],
            }
      ),
    }
    el.active = true
    document.body.append(el)
    mounted.push(el)
    await vi.advanceTimersByTimeAsync(1000)
    await el.updateComplete
    return el
  }
  const calls = el =>
    el.appState.apiGet.mock.calls
      .map(([url]) => url)
      .filter(url => url.includes('/print/preview'))

  it('montre l’aperçu et active les boutons', async () => {
    const el = await mount()
    expect(calls(el)).toHaveLength(1)
    expect(calls(el)[0]).toContain('living=masquer')
    expect(el.renderRoot.querySelectorAll('.sheet svg')).toHaveLength(2)
    expect(el.renderRoot.querySelector('.count').textContent).toBe(
      '2 pages, 9 personnes'
    )
    expect(el.renderRoot.querySelector('#print').disabled).toBe(false)
  })

  it('refait l’aperçu une fois après plusieurs clics', async () => {
    const el = await mount()
    const more = () => el.renderRoot.querySelector('#more')
    more().click()
    await el.updateComplete
    more().click()
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls(el)).toHaveLength(2)
    expect(calls(el)[1]).toContain('per_page=6')
    expect(el.appState.updateSettings).toHaveBeenCalledWith({
      racinesPrint: expect.objectContaining({perPage: 6}),
    })
  })

  it('suit la direction demandée par l’adresse', async () => {
    const el = await mount({
      page: 'imprimer',
      pageId: 'I0001',
      pageId2: 'descendants',
    })
    expect(calls(el)[0]).toContain('direction=descendants')
  })

  it('demande une personne quand aucune n’est choisie', async () => {
    const el = await mount({page: 'imprimer', pageId: ''})
    expect(calls(el)).toHaveLength(0)
    expect(el.renderRoot.querySelector('.r-empty').textContent).toContain(
      'Choisissez d’abord une personne'
    )
    expect(el.renderRoot.querySelector('#print').disabled).toBe(true)
  })

  it('affiche le message du serveur, sans boutons actifs', async () => {
    answers.preview = {error: 'Cette branche ferait plus de 400 pages.'}
    const el = await mount()
    expect(el.renderRoot.querySelector('[role="alert"]').textContent).toContain(
      '400 pages'
    )
    expect(el.renderRoot.querySelector('#save').disabled).toBe(true)
  })
})
