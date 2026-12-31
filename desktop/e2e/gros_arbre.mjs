#!/usr/bin/env node
/*
Racines face à un gros arbre réel : royal92.ged (3 010 personnes, PAF 2.2,
encodage ANSEL, 1992), dans le vrai lanceur et un vrai navigateur.

  node desktop/e2e/gros_arbre.mjs [--python python3] [--gedcom fichier.ged] [--keep]

Mêmes prérequis que scenario_v01.mjs. Une capture 1366×768 par étape dans
docs/captures/gros-arbre/, avec la durée de chaque étape dans
resultats.json : import par l'assistant, arbre, « Afficher tout », liste des personnes,
recherche, fiche d'une personne vivante, doublons, écran d'export (vivants
masqués par défaut) et fichier exporté vérifié.
*/

import {spawn, execSync} from 'node:child_process'
import {createRequire} from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const SHOTS = path.join(ROOT, 'docs', 'captures', 'gros-arbre')
const VIEWPORT = {width: 1366, height: 768}

function arg(name, fallback) {
  const i = process.argv.indexOf(name)
  return i > -1 ? process.argv[i + 1] : fallback
}

const python = arg('--python', process.env.RACINES_PYTHON || 'python3')
const GEDCOM = arg(
  '--gedcom',
  path.join(ROOT, 'tools', 'gedcom-bench', 'reel', 'royal92.ged')
)
const keep = process.argv.includes('--keep')

// Durées maximales (secondes) d'une étape vue par l'utilisatrice
const MAX_IMPORT_S = 120
const MAX_SCREEN_S = 15

function loadPlaywright() {
  const require = createRequire(import.meta.url)
  try {
    return require('playwright')
  } catch {
    const globalRoot = execSync('npm root -g').toString().trim()
    return require(path.join(globalRoot, 'playwright'))
  }
}

async function startLauncher(dataDir) {
  const proc = spawn(
    python,
    [
      path.join(ROOT, 'desktop', 'racines_launcher.py'),
      '--headless',
      '--no-update-check',
      '--data-dir',
      dataDir,
      '--frontend-dir',
      path.join(ROOT, 'gramps-web', 'dist'),
      '--port',
      '0',
    ],
    {stdio: ['ignore', 'pipe', 'pipe']}
  )
  let log = ''
  proc.stdout.on('data', d => (log += d))
  proc.stderr.on('data', d => (log += d))
  const serverFile = path.join(dataDir, 'cache', 'run', 'serveur.json')
  const deadline = Date.now() + 180000
  while (!fs.existsSync(serverFile)) {
    if (proc.exitCode !== null) throw new Error(`lanceur arrêté :\n${log}`)
    if (Date.now() > deadline) throw new Error('le lanceur ne démarre pas')
    await new Promise(r => setTimeout(r, 300))
  }
  return {proc, info: JSON.parse(fs.readFileSync(serverFile, 'utf-8'))}
}

async function stopLauncher(launcher, dataDir) {
  const stop = path.join(dataDir, 'cache', 'run', 'arreter')
  fs.mkdirSync(path.dirname(stop), {recursive: true})
  fs.writeFileSync(stop, '1')
  await new Promise(resolve => {
    if (launcher.proc.exitCode !== null) resolve()
    launcher.proc.on('exit', resolve)
    setTimeout(() => {
      launcher.proc.kill()
      resolve()
    }, 60000)
  })
}

const results = []
let shotNumber = 0

function check(condition, message) {
  if (!condition) throw new Error(message)
}

async function step(page, name, fn, maxSeconds = MAX_SCREEN_S) {
  const started = Date.now()
  shotNumber += 1
  const file = `${String(shotNumber).padStart(2, '0')}-${name}.png`
  try {
    await fn()
    const s = (Date.now() - started) / 1000
    check(
      s <= maxSeconds,
      `étape trop lente : ${s.toFixed(1)} s > ${maxSeconds} s`
    )
    await page.screenshot({path: path.join(SHOTS, file)})
    results.push({name, ok: true, file, s})
    console.log(`  OK  ${name} en ${s.toFixed(1)} s (${file})`)
  } catch (error) {
    const bad = file.replace('.png', '-ECHEC.png')
    await page.screenshot({path: path.join(SHOTS, bad)}).catch(() => {})
    results.push({name, ok: false, file: bad, error: error.message})
    console.log(`  KO  ${name} : ${error.message}`)
    throw error
  }
}

async function pageText(page) {
  return page.evaluate(() => {
    const texts = []
    const walk = root => {
      const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      while (tw.nextNode()) {
        const parent = tw.currentNode.parentElement
        if (parent && parent.checkVisibility())
          texts.push(tw.currentNode.textContent)
      }
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) walk(el.shadowRoot)
      }
    }
    if (document.body) walk(document.body)
    return texts.join(' ').replace(/\s+/g, ' ')
  })
}

async function waitForText(page, text, timeout = 30000) {
  const deadline = Date.now() + timeout
  for (;;) {
    // la connexion automatique recharge la page : on relit au tour suivant
    const body = await pageText(page).catch(() => '')
    if (typeof text === 'string' ? body.includes(text) : text.test(body))
      return body
    if (Date.now() > deadline) throw new Error(`texte attendu absent : ${text}`)
    await page.waitForTimeout(250)
  }
}

const visibleText = (page, text) =>
  page.getByText(text).filter({visible: true}).first()
const visibleButton = (page, name) =>
  page.getByRole('button', {name}).filter({visible: true}).first()

async function api(page, method, endpoint) {
  return page.evaluate(
    async ([m, e]) => {
      const token = localStorage.getItem('access_token')
      const resp = await fetch(e, {
        method: m,
        headers: {Authorization: `Bearer ${token}`},
      })
      const type = resp.headers.get('content-type') || ''
      const data = type.includes('json') ? await resp.json() : await resp.text()
      return {status: resp.status, data}
    },
    [method, endpoint]
  )
}

async function go(page, route) {
  await page.evaluate(r => {
    window.history.pushState({}, '', r)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, route)
}

async function main() {
  fs.mkdirSync(SHOTS, {recursive: true})
  for (const f of fs.readdirSync(SHOTS)) {
    if (f.endsWith('.png')) fs.rmSync(path.join(SHOTS, f))
  }
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'racines-gros-'))
  const launcher = await startLauncher(dataDir)
  const base = launcher.info.url.replace(/\/$/, '')
  const {chromium} = loadPlaywright()
  const browser = await chromium.launch()
  const context = await browser.newContext({
    viewport: VIEWPORT,
    locale: 'fr-FR',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  let people = 0
  try {
    await step(page, 'accueil', async () => {
      await page.goto(`${base}/`)
      await waitForText(page, 'Bienvenue dans Racines')
      await page.getByText('Passer la visite').click()
      await waitForText(page, 'Importer mon ancien arbre')
    })

    await step(
      page,
      'import-analyse',
      async () => {
        await visibleText(page, 'Importer mon ancien arbre').click()
        await waitForText(page, '1. Choisissez le fichier de votre arbre')
        await page.locator('input[type="file"]').setInputFiles(GEDCOM)
        await visibleButton(page, 'Continuer').click()
        const body = await waitForText(
          page,
          '2. Voici ce que contient votre fichier',
          60000
        )
        check(body.includes('PAF'), "logiciel d'origine (PAF) reconnu")
        check(/3\s?010/.test(body), '3 010 personnes annoncées')
      },
      60
    )

    await step(
      page,
      'import-rapport',
      async () => {
        await visibleButton(page, 'Importer mon arbre').click()
        const body = await waitForText(
          page,
          '4. Rapport de migration',
          MAX_IMPORT_S * 1000
        )
        check(
          body.includes('Tout votre arbre a été repris'),
          'rapport : rien de perdu'
        )
        const status = await api(page, 'GET', '/api/racines/status')
        people = status.data.people_count
        check(people === 3010, `3 010 personnes (${people})`)
      },
      MAX_IMPORT_S
    )

    await step(page, 'arbre', async () => {
      await visibleText(page, 'Voir mon arbre').click()
      await page.waitForTimeout(3000)
      const body = await pageText(page)
      check(/[A-Z]{3,}/.test(body), "noms affichés dans l'arbre")
    })

    // « Afficher tout » : l'état de la page, lu dans la vue elle-même
    const fullTree = () =>
      page.evaluate(() => {
        let view = null
        const walk = root => {
          for (const el of root.querySelectorAll('*')) {
            if (el.localName === 'racines-view-full-tree') view = el
            if (el.shadowRoot) walk(el.shadowRoot)
          }
        }
        walk(document)
        const {_chart: chart, _layout: layout} = view
        const {k, x, y} = chart.transform
        const {width, height} = chart._view
        return {
          k,
          cards: new Set(layout.cards.map(card => card.id)).size,
          inView: layout.cards.filter(
            card =>
              x + k * card.x >= 0 &&
              y + k * card.y >= 0 &&
              x + k * (card.x + 200) <= width &&
              y + k * (card.y + 72) <= height
          ).length,
          selected: view._tree.people[view._selected]?.name_given ?? '',
          chosen: view._chosen.length,
          marks: chart._visibleScales().length,
          row: view._row?.row.known ?? 0,
        }
      })

    // Où se trouve une personne à l'écran, par son prénom et sa naissance
    const spot = (given, year) =>
      page.evaluate(
        ([name, born]) => {
          let view = null
          const walk = root => {
            for (const el of root.querySelectorAll('*')) {
              if (el.localName === 'racines-view-full-tree') view = el
              if (el.shadowRoot) walk(el.shadowRoot)
            }
          }
          walk(document)
          const {_chart: chart, _tree: tree} = view
          const id = tree.people.findIndex(
            p => p.name_given.startsWith(name) && p.birth?.year === born
          )
          const card = chart._cards.get(id)
          const box = chart.canvas.getBoundingClientRect()
          return {
            x: box.left + chart.transform.applyX(card.x + 100),
            y: box.top + chart.transform.applyY(card.y + 36),
          }
        },
        [given, year]
      )
    const findPerson = async text => {
      await page
        .getByRole('combobox', {name: 'Trouver une personne'})
        .fill(text)
      await page.waitForTimeout(200)
      await page.keyboard.press('Enter')
      await page.waitForTimeout(800)
    }

    await step(page, 'afficher-tout', async () => {
      await visibleText(page, 'Afficher tout').click()
      await waitForText(page, /3\s?010 personnes, 80 générations/)
      await visibleText(page, 'Tout voir').waitFor()
      const {cards, inView} = await fullTree()
      check(cards === 3010, `3 010 personnes sur la page (${cards})`)
      check(inView === 3010, `toutes visibles d'un coup (${inView})`)
    })

    await step(page, 'afficher-tout-agrandi', async () => {
      const before = await fullTree()
      await page.locator('#page').hover({position: {x: 480, y: 420}})
      for (let i = 0; i < 8; i++) {
        await page.mouse.wheel(0, -240)
        await page.waitForTimeout(40)
      }
      const wheel = await fullTree()
      check(wheel.k > before.k * 5, 'la molette agrandit')
      check(wheel.inView < 3010, "une partie de l'arbre à l'écran")
      await visibleButton(page, 'Agrandir').click()
      await page.waitForTimeout(400)
      const button = await fullTree()
      check(button.k > wheel.k * 1.2, 'le bouton « + » agrandit')
      await visibleButton(page, 'Réduire').click()
      await page.waitForTimeout(400)
      check((await fullTree()).k < button.k, 'le bouton « − » réduit')
    })

    await step(page, 'afficher-tout-personne', async () => {
      await page
        .getByRole('combobox', {name: 'Trouver une personne'})
        .fill('victoria 1819')
      await waitForText(page, 'HANOVER Victoria')
      await page.keyboard.press('Enter')
      const body = await waitForText(
        page,
        /340\s+ancêtres\s*,\s*331\s+descendants/
      )
      check(body.includes('24 mai 1819'), 'naissance en français')
      check((await fullTree()).selected === 'Victoria', 'Victoria choisie')
      await page.waitForTimeout(800)
    })

    await step(page, 'afficher-tout-lignee', async () => {
      await visibleText(page, 'Tout voir').click()
      await page.waitForTimeout(700)
      const {inView} = await fullTree()
      check(inView === 3010, `tout l'arbre de nouveau visible (${inView})`)
    })

    await step(page, 'afficher-tout-survol', async () => {
      await page.keyboard.press('Escape')
      const {x, y} = await spot('Victoria', 1819)
      await page.mouse.move(x, y)
      const body = await waitForText(page, 'à 81 ans')
      check(body.includes('Kensington'), 'lieu de naissance au survol')
      check(body.includes('mariage en 1840'), 'mariage au survol')
      check((await fullTree()).selected === '', 'survoler ne choisit personne')
    })

    await step(page, 'afficher-tout-echelle', async () => {
      const {marks} = await fullTree()
      check(marks > 0, 'échelle de temps affichée')
      const box = await page.locator('#page').boundingBox()
      const {y} = await spot('Victoria', 1819)
      for (const x of [box.x + 30, box.x + box.width - 30]) {
        await page.mouse.move(x, y)
        await waitForText(page, /années de naissance connues/)
        check((await fullTree()).row > 50, 'la rangée est expliquée')
      }
    })

    await step(page, 'afficher-tout-plusieurs', async () => {
      await visibleText(page, 'Choisir plusieurs personnes').click()
      await findPerson('victoria 1819')
      await findPerson('elizabeth 1926')
      let body = await waitForText(page, '2 personnes choisies')
      check(
        /Pour Victoria : son\s+arrière-arrière-petite-fille/.test(body),
        'lien de parenté en français'
      )
      check(body.includes('Le chemin qui les relie'), 'chemin entre les deux')
      await findPerson('philip 1921')
      body = await waitForText(page, '3 personnes choisies')
      await visibleText(page, 'Les voir ensemble').click()
      await page.waitForTimeout(900)
      check((await fullTree()).chosen === 3, 'trois personnes choisies')
      check(!body.includes('undefined'), 'pas de texte manquant')
    })

    await step(page, 'liste-des-personnes', async () => {
      await go(page, '/people')
      const body = await waitForText(page, /I\d{4}/)
      check(body.includes('Naissance'), 'colonnes de la liste')
      check(
        !/\b\d{4}-\d{2}-\d{2}\b/.test(body),
        'pas de date ISO dans la liste'
      )
    })

    await step(page, 'recherche', async () => {
      await go(page, '/')
      await page.waitForTimeout(800)
      const box = page.locator('#search-input').filter({visible: true}).first()
      await box.fill('Charles Philip')
      const body = await waitForText(page, /Charles Philip/)
      check(body.includes('WINDSOR'), 'Charles WINDSOR trouvé')
    })

    await step(page, 'fiche-personne-vivante', async () => {
      await page
        .getByText(/Charles Philip Arthur/)
        .filter({visible: true})
        .first()
        .click()
      const body = await waitForText(page, 'WINDSOR Charles Philip Arthur')
      check(body.includes('14 novembre 1948'), 'naissance en français')
    })

    await step(
      page,
      'doublons',
      async () => {
        await go(page, '/doublons')
        await waitForText(page, /paires? à examiner/, 60000)
        await waitForText(page, /AUDLEY Margaret · AUDLEY Margaret/, 15000)
        // les fiches de chaque paire arrivent l'une après l'autre
        const deadline = Date.now() + 15000
        let body = await pageText(page)
        while (
          body.includes('Chargement des fiches') &&
          Date.now() < deadline
        ) {
          await page.waitForTimeout(250)
          body = await pageText(page)
        }
        check(!body.includes('Chargement des fiches'), 'fiches chargées')
        check(
          !/Twin-Boy|Son_2|of_Yugoslavia/.test(body),
          'pas de frères et sœurs proposés'
        )
      },
      60
    )

    await step(page, 'export-vivants-masques', async () => {
      await go(page, '/export')
      const body = await waitForText(page, 'Personnes vivantes')
      check(
        body.includes('Les masquer (conseillé pour partager)'),
        'choix proposé'
      )
      await waitForText(page, 'GEDCOM 5.5.1')
      await page.waitForTimeout(500)
      const checked = await page.evaluate(() => {
        const found = []
        const walk = root => {
          for (const el of root.querySelectorAll('*')) {
            if (el.tagName === 'MD-RADIO' && el.name === 'living' && el.checked)
              found.push(el.value)
            if (el.shadowRoot) walk(el.shadowRoot)
          }
        }
        walk(document)
        return found
      })
      check(
        checked.includes('ReplaceCompleteName'),
        `vivants masqués par défaut (${checked})`
      )
    })

    await step(
      page,
      'export-fichier-verifie',
      async () => {
        const made = await api(
          page,
          'POST',
          '/api/exporters/ged/file?living=ReplaceCompleteName&locale=fr'
        )
        check([200, 201].includes(made.status), `export (${made.status})`)
        const url = made.data.url || made.data.data?.url
        check(
          url,
          `lien du fichier (${JSON.stringify(made.data).slice(0, 200)})`
        )
        const file = await api(page, 'GET', url)
        const text = String(file.data)
        check(
          !text.includes('Charles Philip Arthur'),
          'Charles masqué dans le fichier'
        )
        check(text.includes('[Vivant]'), 'vivants remplacés par « [Vivant] »')
        check(
          text.includes('Albert Augustus Charles'),
          'ancêtres décédés gardés'
        )
      },
      60
    )
  } finally {
    const failed = results.filter(r => !r.ok)
    console.log(
      `\n${results.length - failed.length}/${results.length} étapes réussies`
    )
    if (errors.length) console.log('Erreurs JS :', errors)
    await browser.close()
    await stopLauncher(launcher, dataDir)
    if (!keep) fs.rmSync(dataDir, {recursive: true, force: true})
    fs.writeFileSync(
      path.join(SHOTS, 'resultats.json'),
      JSON.stringify({results, errors}, null, 2)
    )
    if (failed.length || errors.length) process.exitCode = 1
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
