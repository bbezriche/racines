import {describe, it, expect, beforeAll} from 'vitest'
import {RACINES_EXTRA, contrastRatio} from '../../src/RacinesTheme.js'
import {RELIEF_STYLES, installRelief} from '../../src/RacinesRelief.js'
import {applyColors} from '../../src/theme.js'

// Racines : le léger relief des boutons.

const SHEENS = ['--racines-relief-sheen', '--racines-relief-solid-sheen']

// Les couleurs d'un dégradé : [r, g, b, opacité]
const stops = gradient =>
  [...gradient.matchAll(/rgba\(([^)]+)\)/g)].map(m =>
    m[1].split(',').map(Number)
  )

// Une couleur hexadécimale sous un voile
function veiled(hex, [r, g, b, a]) {
  const mix = (v, i) =>
    Math.round(v * a + parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) * (1 - a))
  return `#${[r, g, b]
    .map((v, i) => mix(v, i).toString(16).padStart(2, '0'))
    .join('')}`
}

describe('relief des boutons', () => {
  it('garde la couleur du bouton en son milieu', () => {
    for (const theme of ['light', 'dark']) {
      for (const name of SHEENS) {
        const all = stops(RACINES_EXTRA[theme][name])
        expect(all).toHaveLength(4)
        expect(all[1][3]).toBe(0)
        expect(all[2][3]).toBe(0)
      }
    }
  })

  it.each([
    ['light', false],
    ['dark', true],
  ])('laisse le texte lisible partout (%s)', (theme, isDark) => {
    applyColors(undefined, undefined, isDark)
    const color = name =>
      document.documentElement.style.getPropertyValue(`--md-sys-color-${name}`)
    const extra = RACINES_EXTRA[theme]
    for (const stop of stops(extra['--racines-relief-solid-sheen'])) {
      expect(
        contrastRatio(veiled(color('primary'), stop), color('on-primary'))
      ).toBeGreaterThanOrEqual(4.5)
    }
    for (const stop of stops(extra['--racines-relief-sheen'])) {
      for (const surface of [
        color('surface'),
        extra['--racines-card-color'],
        extra['--racines-sidebar-color'],
      ]) {
        for (const text of ['on-surface', 'on-surface-variant']) {
          expect(
            contrastRatio(veiled(surface, stop), color(text))
          ).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })
})

describe('boutons Material', () => {
  beforeAll(() => installRelief())

  it('ajoute le relief une seule fois à chaque sorte de bouton', () => {
    for (const [element, sheet] of RELIEF_STYLES) {
      expect(element.elementStyles.filter(s => s === sheet)).toHaveLength(1)
    }
  })

  it('laisse plats les boutons désactivés et la croix des champs', () => {
    const text = name =>
      [...RELIEF_STYLES].find(
        ([element]) => customElements.getName(element) === name
      )[1].cssText
    expect(text('md-filled-button')).toContain(
      ':host(:not([disabled], [soft-disabled])) .background'
    )
    expect(text('md-icon-button')).toContain(":not([slot='trailing-icon'])")
  })
})
