import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {contrastRatio, RACINES_SURFACES} from '../../src/RacinesTheme.js'
import {measureTones} from '../../src/RacinesBackgroundTones.js'
import {WALLPAPER_TONES} from '../../src/RacinesWallpaperTones.js'
import {
  BACKGROUND_COLORS,
  DEFAULT_BACKGROUND,
  MIN_CONTRAST,
  WALLPAPERS,
  applyRacinesBackground,
  cleanBackground,
  isDefaultBackground,
  isReadableOn,
  mixColors,
  resolveBackground,
  veilStrength,
  wallpaperUrl,
} from '../../src/RacinesBackground.js'
import {
  MAX_FILE_SIZE,
  addPhoto,
  fileProblem,
  fitWithin,
  photoUrl,
} from '../../src/RacinesPhotos.js'
import {choiceKey} from '../../src/RacinesBackgroundCard.js'

// Racines : le fond de l'écran.

vi.mock('tippy.js', () => ({default: () => ({setContent() {}, destroy() {}})}))
vi.mock('../../src/RacinesPhotos.js', async original => ({
  ...(await original()),
  photoUrl: vi.fn(),
  listPhotos: vi.fn(async () => []),
  removePhoto: vi.fn(async () => {}),
}))

const LINKS = {light: '#9c4a26', dark: '#d4794f'}

describe('les couleurs', () => {
  it.each(Object.keys(BACKGROUND_COLORS))(
    '%s : textes et liens lisibles, en clair et en sombre',
    id => {
      for (const theme of ['light', 'dark']) {
        const color = BACKGROUND_COLORS[id][theme]
        expect(isReadableOn(color, theme === 'dark')).toBe(true)
        expect(contrastRatio(LINKS[theme], color)).toBeGreaterThanOrEqual(
          MIN_CONTRAST
        )
      }
    }
  )

  it('le fond par défaut est celui du thème', () => {
    expect(resolveBackground(undefined, false).surface).toBe(
      RACINES_SURFACES.light.surface
    )
    expect(resolveBackground(DEFAULT_BACKGROUND, true).surface).toBe(
      RACINES_SURFACES.dark.surface
    )
  })
})

describe('les images', () => {
  it.each(Object.keys(WALLPAPERS))(
    '%s : fichiers présents, légers, avec leurs tons',
    id => {
      for (const dark of [false, true]) {
        for (const [thumbnail, max] of [
          [false, 250],
          [true, 15],
        ]) {
          const file = path.join(
            __dirname,
            '../..',
            wallpaperUrl(id, dark, thumbnail)
          )
          expect(fs.statSync(file).size).toBeLessThan(max * 1024)
        }
        expect(WALLPAPER_TONES[id][dark ? 'dark' : 'light'].low).toMatch(
          /^#[0-9a-f]{6}$/
        )
      }
    }
  )

  it('laissent toutes voir quelque chose sous l’arbre', () => {
    for (const id of Object.keys(WALLPAPERS))
      for (const dark of [false, true])
        expect(
          resolveBackground({kind: 'wallpaper', id}, dark).veil
        ).toBeLessThanOrEqual(85)
  })
})

describe('le voile', () => {
  it('rend lisible le pire des fonds, sans le cacher', () => {
    for (const dark of [false, true]) {
      const {surface} = RACINES_SURFACES[dark ? 'dark' : 'light']
      const tones = {low: '#000000', high: '#ffffff'}
      const veil = veilStrength(tones, surface, dark)
      expect(veil).toBeLessThan(95)
      for (const tone of Object.values(tones))
        expect(isReadableOn(mixColors(surface, tone, veil / 100), dark)).toBe(
          true
        )
    }
  })

  it('reste léger sur un fond doux', () => {
    expect(veilStrength({low: '#f0f0f0', high: '#ffffff'}, '#f8f7f4')).toBe(15)
  })
})

describe('une autre couleur', () => {
  it('devient la surface si les textes s’y lisent, sinon va derrière', () => {
    const pale = {kind: 'custom', color: '#FFF0F0'}
    expect(resolveBackground(pale, false)).toEqual({surface: '#fff0f0'})
    const dark = resolveBackground(pale, true)
    expect(dark.surface).toBeUndefined()
    expect(dark.behind).toBe('#fff0f0')
  })
})

describe('cleanBackground', () => {
  it.each([
    undefined,
    null,
    'rouge',
    {kind: 'color', id: 'inconnue'},
    {kind: 'color', id: 'constructor'},
    {kind: 'wallpaper', id: '../../api'},
    {kind: 'custom', color: 'red;}'},
    {kind: 'photo'},
  ])('rend le fond par défaut pour %o', choice => {
    expect(isDefaultBackground(choice)).toBe(true)
  })

  it('prend une photo sans ses tons pour la plus contrastée', () => {
    expect(cleanBackground({kind: 'photo', id: 'a', position: 'x'})).toEqual({
      kind: 'photo',
      id: 'a',
      position: 'center',
      tones: {low: '#000000', high: '#ffffff', average: '#808080'},
    })
  })

  it('donne une clé à chaque choix', () => {
    expect(choiceKey(undefined)).toBe('color:ivoire')
    expect(choiceKey({kind: 'custom', color: '#123456'})).toBe('custom')
    expect(choiceKey({kind: 'wallpaper', id: 'mer'})).toBe('wallpaper:mer')
  })
})

describe('applyRacinesBackground', () => {
  const root = document.documentElement
  const value = name => root.style.getPropertyValue(name)
  const mode = () => root.getAttribute('data-racines-fond')
  beforeEach(() => root.removeAttribute('style'))

  it('pose une image, puis l’enlève', () => {
    applyRacinesBackground(root, false, {kind: 'wallpaper', id: 'mer'})
    expect(mode()).toBe('image')
    expect(value('--racines-behind-image')).toContain('mer-light.webp')
    expect(value('--racines-veil-strength')).toMatch(/^\d+%$/)
    applyRacinesBackground(root, false, {kind: 'color', id: 'rose'})
    expect(mode()).toBeNull()
    expect(value('--racines-behind-image')).toBe('')
    expect(value('--md-sys-color-surface')).toBe('#fae5ea')
    expect(value('--racines-sidebar-color')).not.toBe('')
    applyRacinesBackground(root, false, DEFAULT_BACKGROUND)
    expect(value('--racines-sidebar-color')).toBe('')
  })

  it('une photo lente ne remplace pas un choix plus récent', async () => {
    let answer
    photoUrl.mockReturnValueOnce(
      new Promise(resolve => {
        answer = resolve
      })
    )
    const slow = applyRacinesBackground(root, false, {kind: 'photo', id: 'a'})
    applyRacinesBackground(root, false, {kind: 'wallpaper', id: 'lin'})
    answer('blob:photo')
    await slow
    expect(value('--racines-behind-image')).toContain('lin-light.webp')
  })

  it.each([
    ['disparue', () => Promise.resolve('')],
    ['illisible', () => Promise.reject(new Error('base'))],
  ])('une photo %s rend le fond d’origine', async (_, answer) => {
    photoUrl.mockImplementationOnce(answer)
    await applyRacinesBackground(root, false, {kind: 'photo', id: 'a'})
    expect(mode()).toBeNull()
    expect(value('--md-sys-color-surface')).toBe('#f8f7f4')
  })
})

describe('les photos', () => {
  it('sont réduites sans être déformées ni agrandies', () => {
    expect(fitWithin(5120, 2880)).toEqual({width: 2560, height: 1440})
    expect(fitWithin(3000, 4000)).toEqual({width: 1920, height: 2560})
    expect(fitWithin(800, 600)).toEqual({width: 800, height: 600})
  })

  it('refusées, disent pourquoi en français', async () => {
    const file = (name, type, size = 10) => ({name, type, size})
    expect(fileProblem(file('a.jpg', 'image/jpeg'))).toBe('')
    expect(fileProblem(file('a.HEIC', ''))).toContain('iPhone')
    expect(fileProblem(file('a.pdf', 'application/pdf'))).toContain('image')
    expect(
      fileProblem(file('a.jpg', 'image/jpeg', MAX_FILE_SIZE + 1))
    ).toContain('trop lourde')
    await expect(addPhoto(file('a.pdf', 'application/pdf'))).rejects.toThrow(
      'n’est pas une image'
    )
  })

  it('mesure les tons sans compter les points isolés', () => {
    const grey = Array.from({length: 99}, () => [120, 120, 120, 255]).flat()
    expect(measureTones([...grey, 255, 255, 255, 255])).toEqual({
      low: '#787878',
      high: '#787878',
      average: '#797979',
    })
    expect(measureTones([]).low).toBe('#000000')
  })
})

describe('<racines-background-card>', () => {
  let card
  let settings
  beforeEach(async () => {
    settings = {theme: 'light'}
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    card = document.createElement('racines-background-card')
    card.appState = {
      settings,
      i18n: {strings: {}},
      updateSettings: vi.fn(s => Object.assign(settings, s)),
    }
    document.body.appendChild(card)
    await card.updateComplete
  })
  afterEach(() => card.remove())

  const find = selector => card.renderRoot.querySelector(selector)

  it('montre toutes les couleurs et toutes les images', () => {
    const radios = card.renderRoot.querySelectorAll('input[name="background"]')
    expect(radios.length).toBe(
      Object.keys(BACKGROUND_COLORS).length + Object.keys(WALLPAPERS).length
    )
    expect(find('input[value="color:ivoire"]').checked).toBe(true)
    expect(find('#reset')).toBeNull()
  })

  it('garde le choix, et sait revenir en arrière', async () => {
    find('input[value="wallpaper:foret"]').dispatchEvent(new Event('change'))
    expect(settings.racinesBackground).toEqual({kind: 'wallpaper', id: 'foret'})
    await card.updateComplete
    find('#reset').click()
    expect(settings.racinesBackground).toEqual(DEFAULT_BACKGROUND)
  })

  it('montre une couleur pendant qu’on la cherche, sans la garder', () => {
    const picker = find('input[type="color"]')
    picker.value = '#eef4ff'
    picker.dispatchEvent(new Event('input'))
    expect(
      document.documentElement.style.getPropertyValue('--md-sys-color-surface')
    ).toBe('#eef4ff')
    expect(settings.racinesBackground).toBeUndefined()
    picker.dispatchEvent(new Event('change'))
    expect(settings.racinesBackground).toEqual({
      kind: 'custom',
      color: '#eef4ff',
    })
  })
})
