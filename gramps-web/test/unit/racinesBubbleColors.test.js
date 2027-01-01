import {afterEach, describe, expect, it, vi} from 'vitest'
import {
  BUBBLE_COLORS,
  DEFAULT_CERTIFIED_COLOR,
  applyCertifiedColor,
  bubbleVariables,
  certifiedColor,
  groupChoices,
  plainColor,
} from '../../src/RacinesBubbleColors.js'
import '../../src/RacinesCertifiedColor.js'
import '../../src/RacinesTreeStyle.js'
import {
  RACINES_EXTRA,
  RACINES_SURFACES,
  TREE_PALETTES,
  contrastRatio,
  racinesStyleSheetText,
} from '../../src/RacinesTheme.js'

const root = document.documentElement

afterEach(() => {
  root.removeAttribute('style')
  document.body.replaceChildren()
})

describe('the colours of the cards', () => {
  const all = ['light', 'dark'].flatMap(theme =>
    Object.keys(BUBBLE_COLORS).map(key => [key, theme])
  )
  it.each(all)('%s can be read in the %s theme', (key, theme) => {
    const {card, seal, mark} = BUBBLE_COLORS[key][theme]
    const text = RACINES_SURFACES[theme]['on-surface']
    const muted = RACINES_EXTRA[theme]['--racines-muted-color']
    expect(contrastRatio(text, card)).toBeGreaterThan(7)
    expect(contrastRatio(muted, card)).toBeGreaterThan(4.5)
    expect(contrastRatio(seal, card)).toBeGreaterThan(3)
    expect(contrastRatio(mark, seal)).toBeGreaterThan(3)
  })

  it('are variables of the style sheet, in both themes', () => {
    const text = racinesStyleSheetText()
    for (const theme of ['light', 'dark']) {
      for (const [name, value] of Object.entries(bubbleVariables(theme))) {
        expect(text).toContain(`${name}: ${value};`)
      }
    }
  })
})

describe('the colour of all the others', () => {
  it('is none unless one is chosen', () => {
    expect(plainColor({racinesPlainColor: 'bleu'})).toBe('bleu')
    for (const key of [undefined, '', 'toString', 'fuchsia']) {
      expect(plainColor({racinesPlainColor: key})).toBe('')
    }
    expect(plainColor(undefined)).toBe('')
  })

  it('is never that of the certified people', () => {
    expect(plainColor({racinesPlainColor: 'or'})).toBe('')
    const settings = {racinesPlainColor: 'bleu', racinesCertifiedColor: 'vert'}
    const keys = group => groupChoices(group, settings).map(([key]) => key)
    expect(keys('certified')).not.toContain('bleu')
    expect(keys('certified')).toContain('vert')
    expect(keys('plain')).not.toContain('vert')
    expect(keys('plain').slice(0, 2)).toEqual(['', 'or'])
    expect(keys('plain')).toHaveLength(8)
  })
})

describe('the colour of certified people', () => {
  it('is gold unless another one is chosen', () => {
    expect(certifiedColor({racinesCertifiedColor: 'bleu'})).toBe('bleu')
    for (const key of [undefined, 'toString', 'fuchsia']) {
      expect(certifiedColor({racinesCertifiedColor: key})).toBe(
        DEFAULT_CERTIFIED_COLOR
      )
    }
    expect(certifiedColor(undefined)).toBe(DEFAULT_CERTIFIED_COLOR)
  })

  it('follows the theme', () => {
    applyCertifiedColor({racinesCertifiedColor: 'bleu'})
    expect(root.style.getPropertyValue('--racines-certified-card')).toBe(
      'var(--racines-bubble-bleu-card)'
    )
  })

  const show = async (tag, settings = {}) => {
    const element = document.createElement(tag)
    const appState = {i18n: {strings: {}}, settings, updateSettings: vi.fn()}
    Object.assign(element, {appState})
    document.body.append(element)
    await element.updateComplete
    const choices = [
      ...element.renderRoot.querySelectorAll('racines-color-choice'),
    ]
    await Promise.all(choices.map(c => c.updateComplete))
    return {appState, choices}
  }

  it('is chosen with the mouse or the arrows', async () => {
    const {appState, choices} = await show('racines-certified-color')
    const [choice] = choices
    const button = key => choice.renderRoot.querySelector(`[data-key="${key}"]`)
    expect(button('or').getAttribute('aria-checked')).toBe('true')
    button('bleu').click()
    await choice.updateComplete
    expect(appState.updateSettings).toHaveBeenLastCalledWith({
      racinesCertifiedColor: 'bleu',
    })
    expect(button('bleu').getAttribute('aria-checked')).toBe('true')
    expect(root.style.getPropertyValue('--racines-certified-seal')).toBe(
      'var(--racines-bubble-bleu-seal)'
    )
    const press = key =>
      button(choice.selected).dispatchEvent(
        new KeyboardEvent('keydown', {key, bubbles: true})
      )
    press('ArrowRight')
    expect(choice.selected).toBe('turquoise')
    await choice.updateComplete
    press('ArrowLeft')
    expect(choice.selected).toBe('bleu')
    press('Tab')
    expect(choice.selected).toBe('bleu')
  })

  it('has next to it that of the others', async () => {
    const {appState, choices} = await show('racines-plain-color')
    const button = key =>
      choices[0].renderRoot.querySelector(`[data-key="${key}"]`)
    expect(button('').getAttribute('aria-checked')).toBe('true')
    expect(button('').textContent).toContain('Sans couleur')
    expect(button('or')).toBeNull()
    button('bleu').click()
    expect(appState.updateSettings).toHaveBeenLastCalledWith({
      racinesPlainColor: 'bleu',
    })
  })

  it('is next to the colours of the tree', async () => {
    const {appState, choices} = await show('racines-tree-style')
    expect(choices).toHaveLength(1)
    const keys = [...choices[0].renderRoot.querySelectorAll('button')]
    expect(keys.map(b => b.dataset.key)).toEqual(Object.keys(TREE_PALETTES))
    keys[0].click()
    expect(appState.updateSettings).toHaveBeenCalledWith({
      racinesTreePalette: 'classic',
    })
  })
})
