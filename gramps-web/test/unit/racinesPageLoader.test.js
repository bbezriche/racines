import {describe, it, expect, beforeEach, vi} from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const SRC = path.resolve(import.meta.dirname, '../../src')
const read = file => fs.readFileSync(path.join(SRC, file), 'utf-8')

const LATER = ['RacinesMainPages.js', 'RacinesSecondaryPages.js']
const order = []

const settle = () => new Promise(resolve => setTimeout(resolve, 120))

describe('pages loaded after the home page', () => {
  beforeEach(() => {
    order.length = 0
    vi.resetModules()
    vi.doMock('../../src/RacinesMainPages.js', () => {
      order.push('main')
      return {}
    })
    vi.doMock('../../src/RacinesSecondaryPages.js', () => {
      order.push('secondary')
      return {}
    })
  })

  it('loads nothing for the home page', async () => {
    const {loadPage} = await import('../../src/RacinesPageLoader.js')
    await loadPage('home')
    await settle()
    expect(order).toEqual([])
  })

  it('loads the pages at once when one is asked for', async () => {
    const {loadPage} = await import('../../src/RacinesPageLoader.js')
    await loadPage('sauvegardes')
    expect([...order].sort()).toEqual(['main', 'secondary'])
  })

  it('loads the main pages, then the others, once the home page shows', async () => {
    await import('../../src/RacinesPageLoader.js')
    await settle()
    expect(order).toEqual([])
    window.dispatchEvent(new Event('racines:affiche'))
    await vi.waitFor(() => expect(order).toEqual(['main', 'secondary']))
  })
})

describe('every page is imported somewhere', () => {
  const later = LATER.map(read).join('\n')

  it.each(['components/GrampsjsPages.js', 'RacinesPages.js'])('%s', file => {
    const tags = new Set(
      [...read(file).matchAll(/<((?:grampsjs|racines)-view-[a-z-]+)/g)].map(
        m => m[1]
      )
    )
    expect(tags.size).toBeGreaterThan(5)
    const files = fs.readdirSync(path.join(SRC, 'views'))
    const byTag = new Map(
      files.flatMap(name =>
        [
          ...read(`views/${name}`).matchAll(
            /customElements\s*\.define\(\s*'([^']+)'/g
          ),
        ].map(m => [m[1], name])
      )
    )
    const missing = [...tags].filter(
      tag =>
        tag !== 'racines-view-home' &&
        !later.includes(`'./views/${byTag.get(tag)}'`)
    )
    expect(missing).toEqual([])
  })

  // le premier écran ne doit pas ramener les autres avec lui
  it('the home page does not pull the other pages in', () => {
    const seen = new Set()
    const walk = file => {
      if (seen.has(file)) return
      seen.add(file)
      const source = fs.readFileSync(file, 'utf-8')
      const imports = source.matchAll(
        /^(?:import|export)\b[^;'"]*?'(\.[^']+)'/gm
      )
      for (const [, target] of imports) {
        const full = path.resolve(path.dirname(file), target)
        const found = [full, full.replace(/\.js$/, '.ts')].find(f =>
          fs.existsSync(f)
        )
        if (found) walk(found)
      }
    }
    walk(path.join(SRC, 'GrampsJs.js'))
    const names = [...seen].map(f => path.basename(f))
    expect(names).toContain('RacinesViewHome.js')
    for (const heavy of [
      'GrampsjsMap.js',
      'GrampsjsEditor.js',
      'GrampsjsViewPerson.js',
      'RacinesViewFullTree.js',
    ]) {
      expect(names).not.toContain(heavy)
    }
  })
})
