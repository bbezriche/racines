#!/usr/bin/env node
/*
Le bandeau du haut dans la vraie fenêtre (le cadre de /fenetre, ADR 0021) :
« ‹ » et « › », puis le zoom par le curseur, la molette et le clavier.

  node desktop/e2e/bandeau.mjs [--python python3] [--lanceur dossier]
                               [--navigateur msedge] [--captures dossier]

L'essai se sert de la souris et du clavier comme l'utilisatrice. Il regarde
aussi 15 écrans à 50, 150 et 200 % : rien ne déborde, le bouton reste à portée.
*/

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  ROOT,
  arg,
  check,
  loadPlaywright,
  startLauncher,
  stopLauncher,
} from './outils.mjs'

const python = arg('--python', process.env.RACINES_PYTHON || 'python3')
const channel = arg('--navigateur')
const SHOTS = path.resolve(
  arg('--captures', path.join(ROOT, 'docs/captures/bandeau'))
)
const GEDCOM = path.join(
  ROOT,
  'tools/gedcom-bench/corpus/elie-6.2-ansi-cp1252.ged'
)
const WIDTH = 1280
const HEIGHT = 800
const SCREENS = [
  '',
  'tree',
  'arbre-complet',
  'people',
  'person/I0001',
  'search',
  'medialist',
  'imprimer',
  'new_person',
  'sauvegardes',
  'plus-outils',
  'arbres',
  'reunir',
  'map',
  'settings/user',
]

const ok = text => console.log(`  OK  ${text}`)

async function main() {
  fs.mkdirSync(SHOTS, {recursive: true})
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'racines-bandeau-'))
  const launcher = await startLauncher(dataDir, python, arg('--lanceur'))
  const browser = await loadPlaywright().chromium.launch({channel})
  console.log(`Navigateur ${browser.version()}`)
  const context = await browser.newContext({
    viewport: {width: WIDTH, height: HEIGHT},
    deviceScaleFactor: 2,
    locale: 'fr-FR',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))

  // le cadre est le même après un rechargement de l'application
  const app = () => page.frames().find(f => f.parentFrame())
  const pathname = () => app().evaluate(() => window.location.pathname)
  const until = async (read, expected, label) => {
    const deadline = Date.now() + 15000
    let value
    for (;;) {
      value = await read().catch(() => undefined)
      if (value === expected) break
      if (Date.now() > deadline) {
        throw new Error(`${label} : ${value} au lieu de ${expected}`)
      }
      await page.waitForTimeout(50)
    }
  }
  const zoom = () =>
    app().evaluate(() => Math.round(window.frameElement.style.zoom * 100))
  const label = () =>
    app().evaluate(() => {
      const bar = document
        .querySelector('gramps-js')
        .shadowRoot.querySelector('grampsjs-app-bar, racines-closed-shell')
      return parseInt(
        bar.shadowRoot
          .querySelector('racines-zoom-button')
          .shadowRoot.querySelector('#button-zoom').textContent,
        10
      )
    })
  const zoomIs = async (value, how) => {
    await until(zoom, value, `zoom ${how}`)
    await until(label, value, `bouton ${how}`)
  }
  // le milieu d'un élément à l'écran : Playwright ne compte pas le zoom
  const spot = async selector => {
    const el = app().locator(selector).filter({visible: true}).first()
    await el.waitFor()
    return el.evaluate(node => {
      const k = Number(window.frameElement.style.zoom)
      const r = node.getBoundingClientRect()
      return {
        x: (r.x + r.width / 2) * k,
        y: (r.y + r.height / 2) * k,
        width: r.width * k,
        height: r.height * k,
      }
    })
  }
  const click = async selector => {
    const {x, y} = await spot(selector)
    await page.mouse.click(x, y)
  }
  const nav = route =>
    app().evaluate(r => {
      document
        .querySelector('gramps-js')
        .dispatchEvent(new CustomEvent('nav', {detail: {path: r}}))
    }, route)
  const go = async route => {
    await nav(route)
    // l'arbre ajoute son type à l'adresse
    await until(
      async () => (await pathname()).startsWith(`/${route}`),
      true,
      `/${route} ouvert`
    )
  }
  const arrows = () =>
    app().evaluate(() => {
      const bar = document
        .querySelector('gramps-js')
        .shadowRoot.querySelector('grampsjs-app-bar, racines-closed-shell')
      const root = bar.shadowRoot.querySelector(
        'racines-history-buttons'
      ).shadowRoot
      return ['back', 'forward']
        .map(n =>
          root.querySelector(`#button-history-${n}`).disabled ? '-' : n
        )
        .join(' ')
    })
  const wheel = async notches => {
    await page.keyboard.down('Control')
    for (let i = 0; i < Math.abs(notches); i += 1) {
      await page.mouse.wheel(0, notches > 0 ? -120 : 120)
      await page.waitForTimeout(60)
    }
    await page.keyboard.up('Control')
  }
  // l'écran de chargement couvre la page un instant
  const ready = () =>
    until(
      () =>
        app().evaluate(() => !document.querySelector('#racines-chargement')),
      true,
      'écran de chargement retiré'
    )
  const shoot = async name => {
    await page.mouse.move(WIDTH / 2, HEIGHT - 5)
    await page.waitForTimeout(500)
    await page.screenshot({path: path.join(SHOTS, `${name}.png`)})
  }

  try {
    await page.goto(`${launcher.base}/fenetre`)
    await app().getByText('Passer la visite').click({timeout: 60000})
    await app().evaluate(async b64 => {
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
      const form = new FormData()
      form.append('file', new Blob([bytes]), 'elie.ged')
      await fetch('/api/racines/gedcom/import', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('access_token')}`,
        },
        body: form,
      })
    }, fs.readFileSync(GEDCOM).toString('base64'))

    // --- Page précédente, page suivante
    const BACK = 'racines-history-buttons #button-history-back'
    const FORWARD = 'racines-history-buttons #button-history-forward'
    await until(arrows, '- -', 'flèches au départ')
    await go('people')
    await go('person/I0001')
    await until(arrows, 'back -', 'flèches après deux pages')
    await until(() => page.title(), await app().title(), 'titre de la fenêtre')
    await shoot('01-bandeau')
    await click(BACK)
    await until(pathname, '/people', 'page précédente')
    await until(arrows, 'back forward', 'flèches au milieu')
    await click(BACK)
    await until(pathname, '/', 'première page')
    await until(arrows, '- forward', 'flèches à la première page')
    await click(FORWARD)
    await click(FORWARD)
    await until(pathname, '/person/I0001', 'page suivante')
    await until(arrows, 'back -', 'flèches à la dernière page')
    await click(BACK)
    await until(pathname, '/people', 'page précédente')
    await go('tree')
    await until(arrows, 'back -', 'une nouvelle page efface la suite')
    ok(
      '« ‹ » et « › » suivent les pages, grisés quand ils ne mènent nulle part'
    )

    // --- F5 garde la page et l'historique ; « Actualiser » du menu, la page
    await go('person/I0001')
    await app().evaluate(() => {
      window.avant = true
    })
    await page.keyboard.press('F5')
    await until(() => app().evaluate(() => !window.avant), true, 'F5')
    await ready()
    await until(pathname, '/person/I0001', 'page après F5')
    await until(arrows, 'back -', 'flèches après F5')
    await page.reload()
    await until(pathname, '/person/I0001', 'page après F5')
    await ready()
    await until(label, 100, 'application de retour')
    ok('F5 rouvre la même page')

    // --- Le curseur, tiré à la souris
    const BUTTON = 'racines-zoom-button #button-zoom'
    const SLIDER = 'racines-zoom-button input'
    await click(BUTTON)
    const slider = await spot(SLIDER)
    check(slider.height > slider.width * 2, 'le curseur est vertical')
    await shoot('02-curseur')
    await page.mouse.move(slider.x, slider.y)
    await page.mouse.down()
    await page.mouse.up()
    const middle = await zoom()
    check(middle >= 120 && middle <= 130, `milieu du curseur : ${middle} %`)
    // le curseur ne bouge pas sous la souris quand tout grandit autour de lui
    const start = slider.y
    await page.mouse.down()
    for (let i = 0; i <= 10; i += 1) {
      await page.mouse.move(slider.x, start - (slider.height / 2) * (i / 10))
      await page.waitForTimeout(40)
      const now = await spot(SLIDER)
      check(
        Math.abs(now.x - slider.x) < 2 && Math.abs(now.y - slider.y) < 2,
        `le curseur s'est déplacé de ${now.x - slider.x}, ${now.y - slider.y}`
      )
    }
    await zoomIs(200, 'tiré tout en haut')
    await shoot('03-tout-en-grand')
    for (let i = 0; i <= 10; i += 1) {
      await page.mouse.move(
        slider.x,
        slider.y - slider.height / 2 + slider.height * (i / 10)
      )
      await page.waitForTimeout(40)
    }
    await page.mouse.up()
    await zoomIs(50, 'tiré tout en bas')
    await click('racines-zoom-button .more')
    await zoomIs(60, 'par « + »')
    await page.keyboard.press('Escape')
    await click(BUTTON)
    await until(
      () =>
        app()
          .locator(SLIDER)
          .evaluate(el => el.matches(':focus')),
      true,
      'curseur prêt pour le clavier'
    )
    await page.keyboard.press('ArrowUp')
    await zoomIs(70, 'par la flèche du haut')
    await click('racines-zoom-button #reset')
    await zoomIs(100, 'remis à 100 %')
    await page.keyboard.press('Escape')
    await until(
      () => app().locator(SLIDER).isVisible(),
      false,
      'panneau fermé par Échap'
    )
    ok('le curseur monte et descend, le panneau reste en place')

    // --- Ctrl + molette, partout
    for (const route of ['people', 'tree', 'arbre-complet', 'map']) {
      await go(route)
      await page.waitForTimeout(1200)
      await page.mouse.move(WIDTH / 2, HEIGHT / 2)
      await wheel(3)
      await zoomIs(130, `à la molette sur /${route}`)
      await wheel(-4)
      await zoomIs(90, `à la molette sur /${route}`)
      await wheel(1)
      await zoomIs(100, `à la molette sur /${route}`)
    }
    await page.mouse.wheel(0, 120)
    await page.waitForTimeout(200)
    await zoomIs(100, 'sans Ctrl')
    ok('Ctrl + molette : un cran, 10 %, sur les listes, l’arbre et la carte')

    // --- Le clavier, et la mémoire
    await page.keyboard.press('Control++')
    await page.keyboard.press('Control++')
    await zoomIs(120, 'par Ctrl et +')
    await page.keyboard.press('Control+-')
    await zoomIs(110, 'par Ctrl et -')
    await page.keyboard.press('Control+0')
    await zoomIs(100, 'par Ctrl et 0')
    await page.keyboard.press('Control++')
    await page.reload()
    await zoomIs(110, 'après F5')
    await page.goto(`${launcher.base}/fenetre?zoom=150`)
    await ready()
    await zoomIs(110, 'à la réouverture')
    ok('Ctrl + « + », « − » et « 0 » ; la taille est retenue')

    // --- Menus à leur place, à 150 %
    await app().evaluate(() => window.focus())
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('Control++')
    await zoomIs(150, 'à 150 %')
    await click('racines-file-menu #button-file')
    await page.waitForTimeout(400)
    const menu = await app().evaluate(() => {
      const root = document
        .querySelector('gramps-js')
        .shadowRoot.querySelector('grampsjs-app-bar')
        .shadowRoot.querySelector('racines-file-menu').shadowRoot
      const b = root.querySelector('#button-file').getBoundingClientRect()
      const m = root
        .querySelector('md-menu')
        .shadowRoot.querySelector('.menu')
        .getBoundingClientRect()
      return {dx: m.left - b.left, dy: m.top - b.bottom}
    })
    check(
      Math.abs(menu.dx) < 12 && Math.abs(menu.dy) < 12,
      `menu « Fichier » loin de son bouton : ${JSON.stringify(menu)}`
    )
    await page.keyboard.press('Escape')
    ok('à 150 %, les menus s’ouvrent sous leur bouton')

    // --- Impression à la taille normale
    const printed = await app().evaluate(() => {
      const seen = []
      window.print = () => seen.push(window.frameElement.style.zoom)
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'p',
          ctrlKey: true,
          cancelable: true,
        })
      )
      return [...seen, window.frameElement.style.zoom].join(' ')
    })
    check(
      printed === '1 1.5',
      `zoom pendant et après l'impression : ${printed}`
    )
    ok('Ctrl + P imprime à la taille normale, puis l’écran revient')

    // --- Chaque écran, du plus petit au plus grand
    const overflow = []
    for (const size of [50, 150, 200]) {
      await app().evaluate(z => {
        const s = JSON.parse(localStorage.getItem('grampsjs_settings'))
        localStorage.setItem(
          'grampsjs_settings',
          JSON.stringify({...s, racinesZoom: z})
        )
      }, size)
      await page.goto(`${launcher.base}/fenetre`)
      await ready()
      await zoomIs(size, 'au lancement')
      for (const route of SCREENS) {
        await go(route)
        await page.waitForTimeout(500)
        const wide = await app().evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        )
        const button = await spot(BUTTON)
        if (wide > 1) overflow.push(`/${route} à ${size} % : ${wide} px`)
        check(
          button.x + button.width / 2 <= WIDTH,
          `/${route} à ${size} % : bouton du zoom hors de l'écran`
        )
        if (size !== 50 && ['', 'tree'].includes(route)) {
          await shoot(`04-${route || 'accueil'}-${size}`)
        }
      }
    }
    check(!overflow.length, `débordements :\n${overflow.join('\n')}`)
    ok(`${SCREENS.length} écrans à 50, 150 et 200 %, rien ne déborde`)

    // --- Un autre arbre : on ne revient pas dans le précédent
    await page.keyboard.press('Control+0')
    await zoomIs(100, 'avant de fermer l’arbre')
    await until(arrows, 'back -', 'flèches avant de fermer')
    await click('racines-file-menu #button-file')
    await app().getByText('Fermer cet arbre').click()
    await app().getByText('Aucun arbre n’est ouvert').waitFor()
    await until(arrows, '- -', 'flèches sans arbre')
    await nav('ouvrir')
    await until(arrows, 'back -', 'flèches dans un assistant')
    await click(BACK)
    await until(pathname, '/', 'retour à la liste des arbres')
    await wheel(2)
    await zoomIs(120, 'sans arbre ouvert')
    await shoot('05-sans-arbre')
    ok(
      'sans arbre ouvert, même bandeau ; les pages de l’arbre fermé sont oubliées'
    )
  } catch (e) {
    await page.screenshot({path: path.join(SHOTS, 'echec.png')}).catch(() => {})
    throw e
  } finally {
    await browser.close()
    await stopLauncher(launcher, dataDir)
    fs.rmSync(dataDir, {recursive: true, force: true})
  }
  check(!errors.length, `erreurs dans la page :\n${errors.join('\n')}`)
  ok('aucune erreur dans la page')
}

main().catch(e => {
  console.error(`ÉCHEC : ${e.message}`)
  process.exit(1)
})
