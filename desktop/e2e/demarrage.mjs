#!/usr/bin/env node
/*
Le démarrage de Racines vu de l'écran (ADR 0014), avec le vrai lanceur : la
page s'ouvre avant que le moteur soit prêt, la barre avance et nomme ses
étapes, l'accueil la remplace sans recharger la page, les autres écrans se
chargent ensuite en arrière-plan. Mesure aussi chaque étape.

  node desktop/e2e/demarrage.mjs [--python python3] [--lanceur DOSSIER]
      [--captures DOSSIER] [--mesures FICHIER.json]
      [--max-fenetre 4] [--max-accueil 20]

--lanceur : dossier « app » assemblé (par défaut, celui du dépôt).
--max-… : budgets en secondes, du lancement à l'écran de chargement et à
l'accueil. Ils attrapent une régression franche, pas une machine chargée.
Prérequis : ceux de scenario_v01.mjs.
*/

import {spawn} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  ROOT,
  arg,
  check,
  loadPlaywright,
  pageText,
  stopLauncher,
  waitForText,
} from './outils.mjs'

const python = arg('--python', process.env.RACINES_PYTHON || 'python3')
const appDir = path.resolve(arg('--lanceur', path.join(ROOT, 'desktop')))
const SHOTS = path.resolve(
  arg('--captures', path.join(ROOT, 'docs', 'captures', 'demarrage'))
)
const MAX_WINDOW = Number(arg('--max-fenetre', '4'))
const MAX_HOME = Number(arg('--max-accueil', '20'))
const STEPS = [
  'Préparation du moteur de généalogie',
  'Vérification de vos réglages',
  'Ouverture de votre arbre',
  "Affichage de l'accueil",
]
const WELCOME = /Bienvenue|Bonjour/
const VIEWPORT = {width: 1280, height: 860}

const {chromium} = loadPlaywright()
const pause = ms => new Promise(r => setTimeout(r, ms))

// Lance Racines et rend la main dès que sa page répond, moteur pas prêt
async function launchEarly(dataDir) {
  const runDir = path.join(dataDir, 'cache', 'run')
  fs.rmSync(path.join(runDir, 'instance.json'), {force: true})
  const args = [
    path.join(appDir, 'racines_launcher.py'),
    '--headless',
    '--no-update-check',
    '--data-dir',
    dataDir,
    '--port',
    '0',
  ]
  if (!fs.existsSync(path.join(appDir, 'frontend'))) {
    args.push('--frontend-dir', path.join(ROOT, 'gramps-web', 'dist'))
  }
  const start = Date.now()
  const proc = spawn(python, args, {stdio: ['ignore', 'pipe', 'pipe']})
  let log = ''
  proc.stdout.on('data', d => (log += d))
  proc.stderr.on('data', d => (log += d))
  const file = path.join(runDir, 'instance.json')
  for (;;) {
    if (fs.existsSync(file)) {
      const text = fs.readFileSync(file, 'utf-8')
      if (text.trim().endsWith('}')) {
        const base = JSON.parse(text).url.replace(/\/$/, '')
        // le fichier, et non la console : elle n'est pas en UTF-8 sous Windows
        const journal = path.join(dataDir, 'journaux', 'racines.log')
        return {
          proc,
          base,
          start,
          log: () => log,
          journal: () => fs.readFileSync(journal, 'utf-8'),
        }
      }
    }
    check(proc.exitCode === null, `le lanceur s'est arrêté :\n${log}`)
    check(Date.now() - start < 60000, 'le lanceur ne démarre pas')
    await pause(20)
  }
}

// Ce que montre l'écran de chargement, noté à chaque changement
function watchLoading() {
  window.__suivi = []
  window.__affiche = 0
  window.addEventListener('racines:affiche', () => (window.__affiche += 1))
  const note = () => {
    const root = document.getElementById('racines-chargement')
    if (!root) return
    const state = {
      pourcent: Number(root.querySelector('.piste').ariaValueNow ?? 0),
      etapes: [...root.querySelectorAll('li')].map(li => [
        li.textContent.trim(),
        li.dataset.etat,
      ]),
    }
    const last = window.__suivi.at(-1)
    if (JSON.stringify(last) !== JSON.stringify(state)) {
      window.__suivi.push(state)
    }
  }
  new MutationObserver(note).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
  })
}

async function realStart(browser, dataDir, {label, goTo = '/'}) {
  const launcher = await launchEarly(dataDir)
  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      locale: 'fr-FR',
    })
    const page = await context.newPage()
    const errors = []
    const requests = []
    let loads = 0
    page.on('pageerror', e => errors.push(e.message))
    page.on('request', r => requests.push(r.url().replace(launcher.base, '')))
    page.on('load', () => (loads += 1))
    await page.addInitScript(watchLoading)
    await page.goto(`${launcher.base}${goTo}`, {waitUntil: 'commit'})
    await page.locator('#racines-chargement').waitFor({timeout: 10000})
    const shown = Date.now()
    await page.waitForFunction(() => window.__affiche > 0, null, {
      timeout: 60000,
      polling: 50,
    })
    const home = Date.now()
    await page.locator('#racines-chargement').waitFor({state: 'detached'})
    await page.waitForFunction(
      () => customElements.get('racines-view-print'),
      null,
      {timeout: 20000}
    )
    const all = Date.now()
    const track = await page.evaluate(() => window.__suivi)
    const text = await pageText(page)
    await page.waitForTimeout(500)
    check(
      /Accueil affiché : [\d.]+ s après le clic/.test(launcher.journal()),
      'le journal doit dire quand l’accueil est apparu'
    )
    check(loads === 1, `la page s'est chargée ${loads} fois au lieu d'une`)
    check(!errors.length, `erreurs dans la page : ${errors.join(' | ')}`)
    const values = track.map(s => s.pourcent)
    check(
      values.every((v, i) => i === 0 || v >= values[i - 1]),
      `la barre recule : ${values}`
    )
    check(new Set(values).size >= 4, `la barre n'avance pas : ${values}`)
    check(
      STEPS.every((s, i) => track[0].etapes[i][0].endsWith(s)),
      `étapes inattendues : ${JSON.stringify(track[0].etapes)}`
    )
    check(
      track.some(s => s.etapes.some(([, state]) => state === 'en-cours')),
      'aucune étape « en cours » affichée'
    )
    const measures = {
      fenetre: (shown - launcher.start) / 1000,
      accueil: (home - launcher.start) / 1000,
      tout: (all - launcher.start) / 1000,
    }
    console.log(
      `${label} : écran de chargement ${measures.fenetre.toFixed(2)} s, ` +
        `accueil ${measures.accueil.toFixed(2)} s, ` +
        `tous les écrans ${measures.tout.toFixed(2)} s ` +
        `(barre : ${[...new Set(values)].join(' → ')})`
    )
    return {launcher, context, page, text, measures, requests}
  } catch (error) {
    console.error(launcher.log())
    await stopLauncher(launcher, dataDir)
    throw error
  }
}

// Captures : l'avancement est joué par l'essai, pour tomber juste à chaque fois
async function screenshots(browser, launcher) {
  fs.mkdirSync(SHOTS, {recursive: true})
  const state = (done, avancement, detail, echec = '') => ({
    etapes: STEPS.map((texte, i) => {
      if (i < done) return {texte, etat: 'fait'}
      if (i > done) return {texte, etat: 'attente'}
      return {texte, etat: echec ? 'echec' : 'en-cours'}
    }),
    detail,
    avancement,
    pret: false,
    echec,
  })
  const cases = [
    ['01-preparation', 'light', state(0, 0.42, '812 éléments sur 1 930'), 0],
    ['02-arbre', 'light', state(2, 0.78, '« Famille Martin »'), 0],
    ['03-sombre', 'dark', state(0, 0.42, '812 éléments sur 1 930'), 0],
    ['04-long', 'light', state(0, 0.6, '1 204 éléments sur 1 930'), 9000],
    [
      '05-echec',
      'light',
      state(2, 0.78, '', "Racines n'a pas pu démarrer."),
      0,
    ],
  ]
  for (const [name, colorScheme, status, wait] of cases) {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      locale: 'fr-FR',
      colorScheme,
      deviceScaleFactor: 2,
    })
    const page = await context.newPage()
    await page.addInitScript(() => {
      // page ouverte avant que le moteur soit prêt
      let value
      Object.defineProperty(window, '__RACINES__', {
        get: () => value,
        set: v => (value = {...v, pret: false}),
      })
    })
    if (wait) await page.clock.install()
    await page.route('**/racines/demarrage', route =>
      route.fulfill({json: status})
    )
    await page.goto(launcher.base)
    if (wait) await page.clock.runFor(wait)
    await page.waitForTimeout(600)
    const text = await page.locator('#racines-chargement').innerText()
    if (wait) check(text.includes('Tout va bien'), `message d'attente : ${text}`)
    if (status.echec) {
      const alert = page.locator('#racines-chargement [role=alert]')
      check((await alert.innerText()) === status.echec, `échec : ${text}`)
    }
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth
    )
    check(!overflow, `${name} : la page déborde`)
    await page.screenshot({path: path.join(SHOTS, `${name}.png`)})
    await context.close()
  }
  console.log(`captures : ${SHOTS}`)
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'racines-demarrage-'))
const browser = await chromium.launch()
const measures = {}
try {
  // 1. tout premier lancement, sur l'accueil
  const first = await realStart(browser, dataDir, {label: 'premier lancement'})
  measures.premier = first.measures
  check(WELCOME.test(first.text), `accueil attendu : ${first.text.slice(0, 400)}`)
  const firstApi = first.requests.findIndex(u => u.startsWith('/api/'))
  check(firstApi > 0, "l'interface doit arriver avant les demandes à l'API")
  check(
    !first.requests.includes('/sw.js'),
    'le service worker ne doit plus être installé'
  )

  // 2. page rechargée, moteur prêt : pas d'écran de chargement qui clignote
  await first.page.reload()
  const classes = await first.page
    .locator('#racines-chargement')
    .getAttribute('class', {timeout: 5000})
    .catch(() => 'discret')
  check(
    (classes || '').includes('discret'),
    `l'écran de chargement clignote au rechargement (« ${classes} »)`
  )
  await waitForText(first.page, WELCOME)
  await screenshots(browser, first.launcher)
  await first.context.close()
  await stopLauncher(first.launcher, dataDir)

  // 3. deuxième lancement, ouvert droit sur un écran secondaire
  const second = await realStart(browser, dataDir, {
    label: 'deuxième lancement, sur « Sauvegardes »',
    goTo: '/sauvegardes',
  })
  measures.deuxieme = second.measures
  await waitForText(second.page, 'Sauvegardes')
  await second.page
    .locator('racines-view-backups[active]')
    .waitFor({timeout: 5000})
  await second.context.close()
  await stopLauncher(second.launcher, dataDir)

  const out = arg('--mesures', null)
  if (out) {
    fs.mkdirSync(path.dirname(path.resolve(out)), {recursive: true})
    fs.writeFileSync(out, `${JSON.stringify(measures, null, 2)}\n`)
  }
  for (const [name, m] of Object.entries(measures)) {
    check(
      m.fenetre <= MAX_WINDOW,
      `${name} : écran de chargement en ${m.fenetre} s, budget ${MAX_WINDOW} s`
    )
    check(
      m.accueil <= MAX_HOME,
      `${name} : accueil en ${m.accueil} s, budget ${MAX_HOME} s`
    )
  }
  console.log('OK : démarrage vérifié')
} finally {
  await browser.close()
}
fs.rmSync(dataDir, {recursive: true, force: true, maxRetries: 5})
