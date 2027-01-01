import {describe, it, expect, vi, afterEach, beforeEach} from 'vitest'
import {contrastRatio} from '../../src/RacinesTheme.js'
import {nextTheme, TOGGLE_COLORS} from '../../src/RacinesThemeToggle.js'
import {
  isRawNote,
  HIDE_RAW_NOTES_RULE,
  RAW_NOTE_TYPE,
} from '../../src/RacinesRawNotes.js'

// Racines : bascule clair / sombre de la barre du haut.

vi.mock('tippy.js', () => ({default: () => ({setContent() {}, destroy() {}})}))

const mounted = []
let settings
beforeEach(() => {
  settings = {}
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })
})
afterEach(() => mounted.splice(0).forEach(el => el.remove()))

async function mountToggle() {
  const el = document.createElement('racines-theme-toggle')
  el.appState = {
    settings,
    treeConfig: {},
    i18n: {strings: {}},
    updateSettings: vi.fn(s => Object.assign(settings, s)),
  }
  document.body.appendChild(el)
  mounted.push(el)
  await el.updateComplete
  return el
}

const button = el => el.renderRoot.querySelector('button')

describe('bascule clair / sombre', () => {
  it('passe de clair à sombre et inversement', () => {
    expect(nextTheme('light')).toBe('dark')
    expect(nextTheme('dark')).toBe('light')
  })

  it('suit Windows tant que rien n’est choisi', async () => {
    const el = await mountToggle()
    expect(el.current).toBe('light')
    expect(button(el).getAttribute('aria-checked')).toBe('false')
  })

  it('n’affiche aucun texte, seulement deux icônes', async () => {
    const el = await mountToggle()
    expect(button(el).textContent.trim()).toBe('')
    expect(button(el).querySelectorAll('svg')).toHaveLength(2)
    // le nom est donné aux lecteurs d'écran
    expect(button(el).getAttribute('role')).toBe('switch')
    expect(button(el).getAttribute('aria-label')).toBe('Affichage sombre')
  })

  it('un clic passe en sombre, retient le choix et colore tout Racines', async () => {
    const el = await mountToggle()
    button(el).click()
    await el.updateComplete
    expect(el.appState.updateSettings).toHaveBeenCalledWith({theme: 'dark'})
    expect(button(el).classList.contains('dark')).toBe(true)
    expect(button(el).getAttribute('aria-checked')).toBe('true')
    expect(
      document.documentElement.style.getPropertyValue('--md-sys-color-surface')
    ).toBe('#131614')
    button(el).click()
    await el.updateComplete
    expect(settings.theme).toBe('light')
    expect(
      document.documentElement.style.getPropertyValue('--md-sys-color-surface')
    ).toBe('#f8f7f4')
  })

  it('suit un changement fait dans les réglages', async () => {
    const el = await mountToggle()
    settings.theme = 'dark'
    window.dispatchEvent(new Event('settings:changed'))
    await el.updateComplete
    expect(button(el).dataset.theme).toBe('dark')
  })

  it('icônes lisibles (3:1) sur le rond et sur la pilule', () => {
    expect(
      contrastRatio(TOGGLE_COLORS.sun, TOGGLE_COLORS.knob)
    ).toBeGreaterThanOrEqual(3)
    expect(
      contrastRatio(TOGGLE_COLORS.moon, TOGGLE_COLORS.knob)
    ).toBeGreaterThanOrEqual(3)
    for (const t of ['light', 'dark']) {
      const c = TOGGLE_COLORS[t]
      expect(contrastRatio(c.idle, c.track)).toBeGreaterThanOrEqual(3)
    }
  })
})

describe('notes techniques « GEDCOM d’origine »', () => {
  it('reconnaît leur type, sous toutes ses formes', () => {
    expect(isRawNote({type: RAW_NOTE_TYPE})).toBe(true)
    expect(isRawNote({type: {string: RAW_NOTE_TYPE}})).toBe(true)
    expect(isRawNote({type: {_string: RAW_NOTE_TYPE}})).toBe(true)
    expect(isRawNote({type: 'General'})).toBe(false)
    expect(isRawNote(undefined)).toBe(false)
  })

  it('le filtre de la liste les écarte', () => {
    expect(HIDE_RAW_NOTES_RULE).toEqual({
      rules: [{name: 'HasType', values: [RAW_NOTE_TYPE]}],
      invert: true,
    })
  })
})

describe('oui / non des balises d’ELIE', async () => {
  const {racinesYesNo} = await import('../../src/RacinesStrings.js')
  it('affiche Oui / Non sans toucher aux autres valeurs', () => {
    expect(racinesYesNo('YES')).toBe('Oui')
    expect(racinesYesNo('no')).toBe('Non')
    expect(racinesYesNo('N')).toBe('Non')
    expect(racinesYesNo('Tisserand')).toBe('Tisserand')
    expect(racinesYesNo('12 MAR 2004')).toBe('12 mars 2004')
    expect(racinesYesNo('1 AUG 1999')).toBe('1er août 1999')
    expect(racinesYesNo('03 JAN 2010')).toBe('3 janvier 2010')
    expect(racinesYesNo('FEB 1752')).toBe('février 1752')
    expect(racinesYesNo('12 XYZ 2004')).toBe('12 XYZ 2004')
    expect(racinesYesNo('8')).toBe('8')
    expect(racinesYesNo(undefined)).toBe(undefined)
  })
})

describe('informations système en français', async () => {
  const {languageName, yesNo} = await import(
    '../../src/components/GrampsjsSysinfo.js'
  )
  it('nomme la langue en toutes lettres', () => {
    expect(languageName('fr')).toBe('français')
    expect(yesNo(true)).toBe('oui')
    expect(yesNo(false)).toBe('non')
  })
})

describe('mention des fonds de carte en français', async () => {
  const {frenchAttribution, frenchAttributionText} = await import(
    '../../src/RacinesMapLocale.js'
  )
  it('traduit les mots anglais et garde les noms', () => {
    expect(
      frenchAttributionText(
        '© OpenMapTiles Data from OpenStreetMap contributors'
      )
    ).toBe('© OpenMapTiles Données OpenStreetMap contributeurs')
  })
  it('garde les liens dans la mention', () => {
    const box = document.createElement('div')
    box.innerHTML =
      '<div class="maplibregl-ctrl-attrib-inner"><a href="https://openmaptiles.org">© OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org">OpenStreetMap</a></div>'
    frenchAttribution(box)
    expect(box.textContent).toBe('© OpenMapTiles Données OpenStreetMap')
    expect(box.querySelectorAll('a')).toHaveLength(2)
  })
})

describe('textes de Gramps en français même si le serveur répond en anglais', async () => {
  const {withRacinesStrings, racinesErrorText} = await import(
    '../../src/RacinesStrings.js'
  )
  it('reprend la traduction figée quand le serveur renvoie l’anglais', () => {
    const fromServer = {Relationships: 'Relationships', Siblings: 'Siblings'}
    const strings = withRacinesStrings(fromServer, 'fr')
    expect(strings.Relationships).toBe('Relations')
    expect(strings.Siblings).toBe('Frères et sœurs')
    expect(strings.Partner).toBe('Conjoint')
  })
  it('garde la traduction du serveur quand il en a une', () => {
    const strings = withRacinesStrings({Siblings: 'Fratrie'}, 'fr')
    expect(strings.Siblings).toBe('Fratrie')
  })
  it('ne touche pas aux autres langues', () => {
    expect(withRacinesStrings({Siblings: 'Siblings'}, 'en').Siblings).toBe(
      'Siblings'
    )
  })
  it('remplace un message d’erreur anglais inconnu par une phrase simple', () => {
    expect(
      racinesErrorText('Something is not allowed', 'Something is not allowed')
    ).toBe('Une erreur est survenue. Si elle revient, appelez Brice.')
    expect(racinesErrorText('Not Found', 'Introuvable')).toBe('Introuvable')
    expect(
      racinesErrorText('Rapport introuvable.', 'Rapport introuvable.')
    ).toBe('Rapport introuvable.')
  })
})

describe('langue des fiches demandées à l’API', async () => {
  const {racinesWithLocale} = await import('../../src/api.js')
  it('ajoute la langue aux fiches qui n’en ont pas', () => {
    expect(racinesWithLocale('/api/people/?gramps_id=I1&profile=self')).toBe(
      '/api/people/?gramps_id=I1&profile=self&locale=fr'
    )
    expect(racinesWithLocale('/api/people/?profile=self&locale=fr')).toBe(
      '/api/people/?profile=self&locale=fr'
    )
    expect(racinesWithLocale('/api/metadata/')).toBe('/api/metadata/')
  })
})

describe('raccourcis clavier en mode avancé seulement', async () => {
  const {racinesShortcutsEnabled} = await import('../../src/RacinesApi.js')
  it('ne fait rien quand on tape hors d’une case en mode simple', () => {
    expect(racinesShortcutsEnabled({})).toBe(false)
    expect(racinesShortcutsEnabled({racinesAdvanced: false})).toBe(false)
    expect(racinesShortcutsEnabled({racinesAdvanced: true})).toBe(true)
  })
})
