import {describe, it, expect, vi, afterEach} from 'vitest'
import {
  GrampsjsViewExport,
  LIVING_CHOICES,
  DEFAULT_LIVING,
} from '../../src/views/GrampsjsViewExport.js'

// Racines : protection des personnes vivantes dans l'écran d'export.

vi.mock('tippy.js', () => ({default: () => ({setContent() {}})}))

const mounted = []
afterEach(() => mounted.splice(0).forEach(el => el.remove()))

async function mountExport(apiPost = vi.fn()) {
  const el = document.createElement('grampsjs-view-export')
  el.appState = {
    apiGet: vi.fn().mockResolvedValue({data: []}),
    apiPost,
    refreshTokenIfNeeded: vi.fn().mockResolvedValue(undefined),
    registerTask: vi.fn(),
    i18n: {strings: {}},
    permissions: {canViewPrivate: true},
  }
  document.body.appendChild(el)
  mounted.push(el)
  el.active = true
  await el.updateComplete
  return el
}

describe('export : personnes vivantes', () => {
  it('exporte en GEDCOM par défaut, dans « mon-arbre.ged »', () => {
    const el = new GrampsjsViewExport()
    expect(el._getQueryUrl()).toMatch(/^\/api\/exporters\/ged\/file\?/)
    expect(el._getFileName()).toBe('mon-arbre.ged')
  })

  it('masque les vivants par défaut', () => {
    expect(DEFAULT_LIVING).toBe('ReplaceCompleteName')
    const el = new GrampsjsViewExport()
    expect(el._getQueryUrl()).toContain('living=ReplaceCompleteName')
    expect(el._getQueryUrl()).toContain('locale=fr')
  })

  it('propose trois choix, le premier coché', async () => {
    const el = await mountExport()
    const radios = [...el.renderRoot.querySelectorAll('md-radio[name=living]')]
    expect(radios.map(r => r.value)).toEqual(LIVING_CHOICES.map(c => c.value))
    expect(radios.filter(r => r.checked).map(r => r.value)).toEqual([
      'ReplaceCompleteName',
    ])
    expect(el.renderRoot.textContent).toContain('Personnes vivantes')
  })

  it('envoie le choix avec la demande d’export', async () => {
    const el = await mountExport()
    el._handleLiving({target: {value: 'IncludeAll'}})
    expect(el._getQueryUrl()).toContain('living=IncludeAll')
    el._handleLiving({target: {value: 'ExcludeAll'}})
    expect(el._getQueryUrl()).toContain('living=ExcludeAll')
    expect(el._formData.exporter).toBe('ged')
  })

  it('un nouveau choix efface le fichier déjà préparé', async () => {
    const el = await mountExport()
    el._downloadUrl = '/api/exporters/ged/file/processed/x.ged'
    el._handleLiving({target: {value: 'IncludeAll'}})
    expect(el._downloadUrl).toBe('')
  })
})
