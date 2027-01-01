import {describe, it, expect, afterEach} from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  VIDEO_TITLES,
  VIDEOS_URL,
  videoUrl,
  videosFor,
} from '../../src/RacinesVideos.js'
import {HELP_TEXTS} from '../../src/RacinesHelp.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const SCENARIOS = path.join(ROOT, 'tools/videos/scenarios')
const ONLINE = path.join(ROOT, 'videos')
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

  it('has every video online, in the page too', () => {
    const page = fs.readFileSync(path.join(ONLINE, 'index.html'), 'utf-8')
    for (const id of ids) {
      expect(fs.statSync(path.join(ONLINE, `${id}.mp4`)).size).toBeGreaterThan(
        100000
      )
      for (const image of [`${id}.jpg`, `${id}-titre.jpg`]) {
        expect(fs.existsSync(path.join(ONLINE, 'images', image))).toBe(true)
      }
      expect(page).toContain(`"id":"${id}"`)
    }
  })

  it('offers existing videos on the screens that have a help text', () => {
    for (const page of Object.keys(HELP_TEXTS)) {
      const videos = videosFor(page)
      expect(videos.length).toBeLessThanOrEqual(2)
      for (const video of videos) {
        expect(video, page).toBeDefined()
      }
    }
    expect(videosFor('unknown-page')).toEqual([])
  })

  it('builds the addresses', () => {
    expect(videoUrl()).toBe('https://bbezriche.github.io/racines/')
    expect(videoUrl('10-sauvegarder')).toBe(
      'https://bbezriche.github.io/racines/#10-sauvegarder'
    )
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
      [`${VIDEOS_URL}#10-sauvegarder`, 'Vidéo : Sauvegarder'],
      [`${VIDEOS_URL}#11-revenir-en-arriere`, 'Vidéo : Réparer une erreur'],
      [VIDEOS_URL, 'Toutes les vidéos'],
    ])
  })

  it('offers all the videos on any screen, in another window', async () => {
    const help = await mount('racines-help-button', {
      appState: appState('light', 'unknown-page'),
    })
    expect(links(help)).toEqual([[VIDEOS_URL, 'Toutes les vidéos']])
    const link = help.renderRoot.querySelector('.videos a')
    expect([link.target, link.rel]).toEqual(['_blank', 'noopener'])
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
