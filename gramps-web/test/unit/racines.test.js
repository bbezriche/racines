import {describe, it, expect} from 'vitest'
import {
  RACINES_SURFACES,
  RACINES_PRIMARY,
  RACINES_SECONDARY,
  TREE_PALETTES,
  contrastRatio,
  racinesStyleSheetText,
} from '../../src/RacinesTheme.js'
import {applyColors} from '../../src/theme.js'
import {RACINES_FR, withRacinesStrings} from '../../src/RacinesStrings.js'
import {
  analysisContents,
  analysisSummary,
  durationFr,
  homePersonAfterImport,
  reportWarnings,
  backupReasonFr,
  backupStatus,
  capitalize,
  countGenerations,
  daysSince,
  formatDateFr,
  formatSize,
  formatWhenFr,
  gedcomTagLabel,
  isAdvancedMode,
  isTourDone,
  racinesBackupNow,
  racinesRestoreBackup,
  racinesPut,
  backupLocationFr,
  isDriveUsed,
  pairsWithout,
  racinesResult,
  reportIsComplete,
  reportKeptPercent,
  showTreePhotos,
} from '../../src/RacinesApi.js'
import {SIMPLE_MENU, selectedSimpleItem} from '../../src/RacinesSimpleMenu.js'
import {TOUR_STEPS, bubblePosition, deepQuery} from '../../src/RacinesTour.js'
import {HELP_TEXTS, helpFor} from '../../src/RacinesHelp.js'
import {PAGE_TITLES} from '../../src/routing.js'

const AA = 4.5

describe('Racines theme contrast (WCAG 2.2 AA)', () => {
  for (const theme of ['light', 'dark']) {
    const s = RACINES_SURFACES[theme]
    const backgrounds = [
      'background',
      'surface',
      'surface-container-low',
      'surface-container',
      'surface-container-high',
    ]
    it(`${theme}: text on every surface`, () => {
      for (const bg of backgrounds) {
        expect(contrastRatio(s['on-surface'], s[bg])).toBeGreaterThanOrEqual(7)
        expect(
          contrastRatio(s['on-surface-variant'], s[bg])
        ).toBeGreaterThanOrEqual(AA)
      }
    })
    it(`${theme}: field text on field background`, () => {
      expect(
        contrastRatio(s['on-surface'], s['surface-container-highest'])
      ).toBeGreaterThanOrEqual(AA)
    })
  }

  for (const isDark of [false, true]) {
    it(`${
      isDark ? 'dark' : 'light'
    }: primary, on-primary and link colours`, () => {
      applyColors(RACINES_PRIMARY, RACINES_SECONDARY, isDark)
      const style = document.documentElement.style
      const get = name => style.getPropertyValue(name).trim()
      const surface = get('--md-sys-color-surface')
      expect(surface).toBe(RACINES_SURFACES[isDark ? 'dark' : 'light'].surface)
      const primary = get('--md-sys-color-primary')
      expect(
        contrastRatio(primary, get('--md-sys-color-on-primary'))
      ).toBeGreaterThanOrEqual(AA)
      expect(contrastRatio(primary, surface)).toBeGreaterThanOrEqual(AA)
      // links and action icons
      expect(
        contrastRatio(get('--mdc-theme-secondary'), surface)
      ).toBeGreaterThanOrEqual(AA)
    })
  }

  it('muted text on cards', () => {
    const css = racinesStyleSheetText()
    const muted = theme =>
      new RegExp(
        `\\[data-theme='${theme}'\\][^}]*--racines-muted-color: (#[0-9a-f]{6})`
      ).exec(css)[1]
    const card = theme =>
      new RegExp(
        `\\[data-theme='${theme}'\\][^}]*--racines-card-color: (#[0-9a-f]{6})`
      ).exec(css)[1]
    expect(contrastRatio(muted('light'), card('light'))).toBeGreaterThanOrEqual(
      AA
    )
    expect(
      contrastRatio(muted('light'), RACINES_SURFACES.light.surface)
    ).toBeGreaterThanOrEqual(AA)
    expect(contrastRatio(muted('dark'), card('dark'))).toBeGreaterThanOrEqual(
      AA
    )
  })

  it('has 44 px controls and 16 px labels', () => {
    const css = racinesStyleSheetText()
    expect(css).toContain('--md-filled-button-container-height: 44px')
    expect(css).toContain('--md-filled-button-label-text-size: 16px')
    expect(css).toContain('--racines-duration: 0ms')
  })

  it('offers several tree palettes with all colours', () => {
    for (const p of Object.values(TREE_PALETTES)) {
      expect(Object.keys(p.vars)).toEqual([
        '--color-boy',
        '--color-girl',
        '--color-unknown',
        '--color-other',
      ])
    }
  })
})

describe('Racines wording', () => {
  it('replaces the Gramps jargon in French only', () => {
    const strings = {Home: 'Souche', 'Home Person': 'Individu par défaut'}
    expect(withRacinesStrings(strings, 'fr').Home).toBe('Accueil')
    expect(withRacinesStrings(strings, 'fr')['Home Person']).toBe(
      'Personne de départ'
    )
    expect(withRacinesStrings(strings, 'en')).toBe(strings)
  })

  it('has no Gramps jargon in its own words', () => {
    for (const value of Object.values(RACINES_FR)) {
      expect(value).not.toMatch(
        /souche|individu|objet média|medium|étendu|incrémenté|gramps/i
      )
    }
    // régression : jargon vu dans le formulaire « Nouvelle personne » et la
    // liste des personnes
    for (const key of [
      'Gramps ID',
      'Range',
      'Span',
      'Select an existing media object',
      'Add a new media object',
    ]) {
      expect(RACINES_FR[key]).toBeTruthy()
    }
  })
})

describe('Racines formatting', () => {
  const now = new Date(2026, 11, 20, 15, 0)

  it('says when, in plain French', () => {
    expect(formatWhenFr(new Date(2026, 11, 20, 9, 12).toISOString(), now)).toBe(
      "aujourd'hui à 9\u00a0h\u00a012"
    )
    expect(formatWhenFr(new Date(2026, 11, 19, 18, 5).toISOString(), now)).toBe(
      'hier à 18\u00a0h\u00a005'
    )
    expect(formatWhenFr(new Date(2026, 11, 3, 9, 0).toISOString(), now)).toBe(
      'le 3 décembre à 9\u00a0h\u00a000'
    )
    expect(formatWhenFr(new Date(2025, 0, 3, 9, 0).toISOString(), now)).toBe(
      'le 3 janvier 2025 à 9\u00a0h\u00a000'
    )
    expect(formatWhenFr('', now)).toBe('')
    expect(formatWhenFr('pas une date', now)).toBe('')
  })

  it('writes Gramps dates in French', () => {
    expect(formatDateFr('1987-08-29')).toBe('29 août 1987')
    expect(formatDateFr('1452-03-01')).toBe('1er mars 1452')
    expect(formatDateFr('1452-03-00')).toBe('mars 1452')
    expect(formatDateFr('1452-00-00')).toBe('1452')
    expect(formatDateFr('vers 1500')).toBe('vers 1500')
  })

  it('formats sizes and counts days', () => {
    expect(formatSize(512)).toBe('512 octets')
    expect(formatSize(14_800_000)).toMatch(/^14,1\sMo$/)
    expect(daysSince(new Date(2026, 11, 10, 15, 0).toISOString(), now)).toBe(10)
    expect(daysSince(null, now)).toBe(Infinity)
    expect(capitalize("aujourd'hui")).toBe("Aujourd'hui")
  })

  it('sums up a GEDCOM analysis in one line', () => {
    expect(
      analysisSummary({
        people: 2345,
        date_range: {min: '1452-01-01', max: '2024'},
        warnings: ['a', {level: 'attention', message_fr: 'b'}],
        unknown_tags: [{tag: '_UID', count: 3}],
      })
    ).toMatch(/^2\s345 personnes, de 1452 à 2024, 2 points à vérifier$/)
    // régression : un fichier ELIE propre annonçait « 25 points à
    // vérifier » (balises gardées en note et remarques techniques comptées)
    expect(
      analysisSummary({
        people: 9,
        warnings: [
          {level: 'info', message_fr: 'Remarque technique : Error'},
          {level: 'info', message_fr: '35 ligne(s) gardées'},
        ],
        unknown_tags: [{tag: '_SOSA', count: 7}],
      })
    ).toBe('9 personnes, rien à vérifier')
    expect(
      analysisContents({families: 4, events: 26, sources: 1, media: 1})
    ).toBe('4 familles, 26 événements, 1 source, 1 photo ou document.')
    expect(durationFr(0.4)).toBe("en moins d'une seconde")
    expect(durationFr(1)).toBe('en 1 seconde')
    expect(durationFr(12.4)).toBe('en 12 secondes')
    expect(
      reportWarnings([
        {level: 'info', message_fr: 'Remarque technique : Error: family'},
        {level: 'info', message_fr: '35 lignes gardées'},
        {level: 'attention', message_fr: 'Photo introuvable'},
      ]).map(w => w.message_fr)
    ).toEqual(['35 lignes gardées', 'Photo introuvable'])
    expect(analysisSummary({people: 1, warnings: []})).toBe(
      '1 personne, rien à vérifier'
    )
  })

  it('starts the tree from someone after an import', () => {
    const report = {suggested_home_person: 'I0003'}
    expect(homePersonAfterImport({}, report)).toBe('I0003')
    expect(homePersonAfterImport({homePerson: 'I0001'}, report)).toBe('')
    expect(homePersonAfterImport({}, {})).toBe('')
  })

  it('reads a migration report', () => {
    const report = {
      summary: {
        lines_total: 1000,
        kept: 900,
        converted: 50,
        kept_as_note: 40,
        lost: 10,
      },
    }
    expect(reportIsComplete(report)).toBe(false)
    expect(reportKeptPercent(report)).toBe(99)
    expect(reportIsComplete({summary: {lost: 0}})).toBe(true)
    expect(gedcomTagLabel('INDI')).toBe('Personnes (INDI)')
    expect(gedcomTagLabel('_UID')).toMatch(/ancien logiciel/)
  })

  it('tells the state of the backups', () => {
    expect(backupStatus(null, now).level).toBe('warning')
    const recent = backupStatus(
      new Date(2026, 11, 20, 9, 12).toISOString(),
      now
    )
    expect(recent).toEqual({
      level: 'ok',
      text: "Dernière sauvegarde : aujourd'hui à 9\u00a0h\u00a012",
    })
    expect(backupStatus(new Date(2026, 10, 1).toISOString(), now).level).toBe(
      'warning'
    )
  })
})

describe('Racines requests', () => {
  it('tells a missing endpoint from an error', () => {
    expect(racinesResult({data: {a: 1}})).toEqual({data: {a: 1}})
    expect(racinesResult({error: 'x', errorDetail: {status: 404}})).toEqual({
      missing: true,
    })
    expect(racinesResult({error: 'boom', errorDetail: {status: 500}})).toEqual({
      error: 'boom',
    })
    // the server's kind of error, for the screens that offer a choice
    const error = {
      type: 'already_imported',
      message: 'Ce fichier a été importé le 20/12/2026',
      choices: ['replace', 'cancel'],
    }
    expect(
      racinesResult({
        error: 'x',
        errorDetail: {status: 409, response: {error}},
      })
    ).toEqual({error: error.message, errorType: error.type, errorInfo: error})
  })

  it('counts the generations with the ancestor filter', async () => {
    // a tree of 6 generations: 1, 3, 7, 15, 31, 63 people
    const total = n => 2 ** Math.min(n, 6) - 1
    const appState = {
      apiGet: async url => {
        const rules = JSON.parse(
          decodeURIComponent(/rules=([^&]+)/.exec(url)[1])
        )
        const n = parseInt(rules.rules[0].values[1], 10)
        return {data: [], total_count: String(total(n))}
      },
    }
    expect(await countGenerations(appState, 'I0001')).toBe(6)
  })

  it('tells why a backup was made', () => {
    // régression : la liste montrait plusieurs « Aujourd'hui à 21 h 25 »
    // impossibles à distinguer
    expect(backupReasonFr(null)).toBe('Sauvegarde automatique')
    expect(backupReasonFr('avant-fusion')).toBe(
      'Avant la réunion de deux fiches'
    )
    expect(backupReasonFr('manuelle')).toBe('Faite à la main')
    expect(backupReasonFr('inconnue')).toBe('Sauvegarde automatique')
  })

  it('restores a listed backup by name and place only', async () => {
    const calls = []
    const appState = {
      apiPost: async (url, payload, options) => {
        calls.push([url, payload, options.dbChanged])
        return {data: {restored: 'a.zip'}}
      },
    }
    await racinesRestoreBackup(appState, {
      file: 'a.zip',
      location: 'external',
      path: 'E:\\Racines-sauvegardes\\a.zip',
    })
    await racinesRestoreBackup(appState, {file: 'b.zip'})
    expect(calls).toEqual([
      [
        '/api/racines/backup/restore',
        {file: 'a.zip', location: 'external'},
        true,
      ],
      ['/api/racines/backup/restore', {file: 'b.zip', location: 'local'}, true],
    ])
  })

  it('tells where a backup is and whether a drive is used', () => {
    expect(backupLocationFr('external')).toBe('Sur le disque externe')
    expect(backupLocationFr('local')).toBe('Sur ce PC')
    const drive = {path: 'E:\\'}
    expect(isDriveUsed(null, drive)).toBe(false)
    expect(isDriveUsed('E:\\', drive)).toBe(true)
    expect(isDriveUsed('e:\\Racines-sauvegardes', drive)).toBe(true)
    expect(isDriveUsed('F:\\Racines-sauvegardes', drive)).toBe(false)
    expect(isDriveUsed('/media/cle', {path: '/media/cle'})).toBe(true)
    expect(isDriveUsed('/media/cle2', {path: '/media/cle'})).toBe(false)
  })

  it('saves settings with PUT', async () => {
    const appState = {
      apiPut: async (url, payload) => ({data: {url, ...payload}}),
    }
    const res = await racinesPut(appState, '/x', {external_dir: 'E:\\'})
    expect(res.data).toEqual({url: '/x', external_dir: 'E:\\'})
    const failing = {
      apiPut: async () => ({error: 'non', errorDetail: {status: 422}}),
    }
    expect(await racinesPut(failing, '/x', {})).toEqual({error: 'non'})
  })

  it('forgets every pair of a merged person', () => {
    // régression M10 : les autres paires de la fiche supprimée restaient
    const pairs = [
      {handle1: 'a', handle2: 'b'},
      {handle1: 'c', handle2: 'b'},
      {handle1: 'c', handle2: 'd'},
    ]
    expect(pairsWithout(pairs, 'b')).toEqual([{handle1: 'c', handle2: 'd'}])
  })

  it('names the reason of a backup', async () => {
    const calls = []
    const appState = {
      apiPost: async (url, payload) => {
        calls.push([url, payload])
        return {data: {file: 'f.zip'}}
      },
    }
    await racinesBackupNow(appState)
    await racinesBackupNow(appState, 'avant-fusion')
    expect(calls).toEqual([
      ['/api/racines/backup/run', {reason: 'manuelle'}],
      ['/api/racines/backup/run', {reason: 'avant-fusion'}],
    ])
  })

  it('reads the Racines settings', () => {
    expect(isAdvancedMode({})).toBe(false)
    expect(isAdvancedMode({racinesAdvanced: true})).toBe(true)
    expect(isTourDone({racinesTourDone: true})).toBe(true)
    expect(showTreePhotos({})).toBe(true)
    expect(showTreePhotos({racinesTreePhotos: false})).toBe(false)
  })
})

describe('Racines simple mode', () => {
  it('keeps the basic actions in the menu', () => {
    expect(SIMPLE_MENU.map(i => i.label)).toEqual([
      'Accueil',
      'Arbre',
      'Personnes',
      'Recherche',
      'Photos',
      'Imprimer',
      'Ajouter une personne',
      'Sauvegarde',
      "Plus d'outils",
    ])
  })

  it('selects the destination of a page', () => {
    expect(selectedSimpleItem('home')).toBe('home')
    expect(selectedSimpleItem('person')).toBe('people')
    expect(selectedSimpleItem('media')).toBe('photos')
    expect(selectedSimpleItem('doublons')).toBe('more')
    expect(selectedSimpleItem('places')).toBe('more')
  })

  it('titles the Racines pages', () => {
    for (const page of [
      'importer',
      'doublons',
      'sauvegardes',
      'plus-outils',
      'imprimer',
    ]) {
      expect(PAGE_TITLES[page]).toBeTruthy()
    }
  })
})

describe('Racines tour and help', () => {
  it('has a short tour', () => {
    expect(TOUR_STEPS.length).toBeGreaterThanOrEqual(5)
    expect(TOUR_STEPS.length).toBeLessThanOrEqual(6)
  })

  it('places the bubble next to the element, inside the window', () => {
    expect(bubblePosition(null, 1366, 768)).toEqual({left: 473, top: 254})
    const right = bubblePosition(
      {left: 10, top: 100, right: 250, bottom: 150},
      1366,
      768
    )
    expect(right).toEqual({left: 266, top: 100})
    const below = bubblePosition(
      {left: 1000, top: 100, right: 1300, bottom: 150},
      1366,
      768
    )
    expect(below.top).toBe(166)
    expect(below.left + 420).toBeLessThanOrEqual(1366 - 16)
  })

  it('finds elements inside shadow roots', () => {
    const host = document.createElement('div')
    const root = host.attachShadow({mode: 'open'})
    root.innerHTML = '<span data-tour="x">x</span>'
    document.body.append(host)
    expect(deepQuery(document, '[data-tour="x"]')?.textContent).toBe('x')
    expect(deepQuery(document, '[data-tour="none"]')).toBe(null)
    host.remove()
  })

  it('explains each basic screen in two sentences', () => {
    for (const page of [
      'home',
      'tree',
      'people',
      'search',
      'medialist',
      'new_person',
      'sauvegardes',
    ]) {
      const [title, text] = HELP_TEXTS[page]
      expect(title).toBeTruthy()
      expect(
        text.split(/[.!?](\s|$)/).filter(t => t.trim()).length
      ).toBeLessThanOrEqual(2)
    }
    expect(helpFor('unknown-page')[0]).toBe('Aide')
  })
})
