import {describe, it, expect, afterEach} from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  VIDEO_TITLES,
  playerUrl,
  videoPath,
  videosFor,
} from '../../src/RacinesVideos.js'
import {HELP_TEXTS} from '../../src/RacinesHelp.js'
import {pageTitleParts} from '../../src/routing.js'
import '../../src/views/RacinesViewVideos.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const SCENARIOS = path.join(ROOT, 'tools/videos/scenarios')
const DELIVERED = path.join(ROOT, 'gramps-web/videos')
const ids = Object.keys(VIDEO_TITLES)

const appState = (theme, page) => ({
  i18n: {strings: {}, lang: 'fr'},
  settings: {theme},
  path: {page},
  screenSize: 'large',
})

async function mount(tag, props) {
  const element = Object.assign(document.createElement(tag), props)
  document.body.append(element)
  await element.updateComplete
  return element
}

afterEach(() => document.body.replaceChildren())

describe('the list of the videos', () => {
  it('has the titles of the scenarios, all of them', () => {
    const scenarios = Object.fromEntries(
      fs
        .readdirSync(SCENARIOS)
        .filter(file => file.endsWith('.mjs'))
        .map(file => [
          path.basename(file, '.mjs'),
          /titre: '(.+)'/.exec(
            fs.readFileSync(path.join(SCENARIOS, file), 'utf-8')
          )[1],
        ])
    )
    expect(VIDEO_TITLES).toEqual(scenarios)
  })

  it('has every video delivered, in the page too', () => {
    const page = fs.readFileSync(path.join(DELIVERED, 'index.html'), 'utf-8')
    for (const id of ids) {
      expect(
        fs.statSync(path.join(DELIVERED, `${id}.mp4`)).size
      ).toBeGreaterThan(100000)
      for (const image of [`${id}.jpg`, `${id}-titre.jpg`]) {
        expect(fs.existsSync(path.join(DELIVERED, 'images', image))).toBe(true)
      }
      expect(page).toContain(`"id":"${id}"`)
    }
  })

  it('offers existing videos on the screens that have a help text', () => {
    const offered = new Set()
    for (const page of Object.keys(HELP_TEXTS)) {
      const videos = videosFor(page)
      expect(videos.length).toBeLessThanOrEqual(3)
      for (const video of videos) {
        expect(video, page).toBeDefined()
        offered.add(video[0])
      }
    }
    // every operation is offered where it happens
    expect([...offered].sort()).toEqual(ids)
    expect(videosFor('unknown-page')).toEqual([])
  })

  it('builds the addresses', () => {
    expect(videoPath()).toBe('/apprendre')
    expect(videoPath('10-sauvegarder')).toBe('/apprendre/10-sauvegarder')
    expect(playerUrl('10-sauvegarder')).toBe(
      '/videos/index.html#10-sauvegarder'
    )
    // nothing unknown goes in the address of the frame
    expect(playerUrl('//exemple.org')).toBe('/videos/index.html')
  })
})

describe('the « Aide » button', () => {
  const links = help =>
    [...help.renderRoot.querySelectorAll('.videos a')].map(a => [
      a.getAttribute('href'),
      a.textContent.trim(),
    ])

  it('offers the videos about the screen, then all of them', async () => {
    const help = await mount('racines-help-button', {
      appState: appState('light', 'sauvegardes'),
    })
    expect(links(help)).toEqual([
      ['/apprendre/10-sauvegarder', 'Vidéo : Sauvegarder'],
      ['/apprendre/11-revenir-en-arriere', 'Vidéo : Réparer une erreur'],
      ['/apprendre', 'Toutes les vidéos'],
    ])
  })

  it('always offers all the videos, except on their own page', async () => {
    const help = await mount('racines-help-button', {
      appState: appState('light', 'unknown-page'),
    })
    expect(links(help)).toEqual([['/apprendre', 'Toutes les vidéos']])
    help.appState = appState('light', 'apprendre')
    await help.updateComplete
    expect(links(help)).toEqual([])
  })

  it('closes when a video is chosen', async () => {
    const help = await mount('racines-help-button', {
      appState: appState('light', 'home'),
    })
    help._open = true
    await help.updateComplete
    const link = help.renderRoot.querySelector('.videos a')
    link.addEventListener('click', e => e.preventDefault())
    link.click()
    expect(help._open).toBe(false)
  })
})

describe('the page of the videos', () => {
  it('has a title', () => {
    expect(JSON.stringify(pageTitleParts({page: 'apprendre'}))).toContain(
      'Vidéos'
    )
  })

  it('plays the video asked for and stops when it is left', async () => {
    const view = await mount('racines-view-videos', {
      active: true,
      pageId: '04-ajouter-un-enfant',
      appState: appState('dark', 'apprendre'),
    })
    const frame = view.renderRoot.querySelector('iframe')
    expect(frame.getAttribute('src')).toBe(
      '/videos/index.html#04-ajouter-un-enfant'
    )
    expect(frame.title).toBe('Apprendre en vidéo')
    view.active = false
    await view.updateComplete
    expect(view.renderRoot.querySelector('iframe')).toBeNull()
  })
})
