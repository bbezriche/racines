#!/usr/bin/env node
/*
Scénario de bout en bout de la v0.1 de Racines, rejouable, sans réponse
simulée : le vrai lanceur, la vraie API, l'interface construite, un vrai
navigateur (Chromium piloté par Playwright).

  node desktop/e2e/scenario_v01.mjs [--python python3] [--keep]

Prérequis : `cd gramps-web && npm run build` ; un Python où gramps_webapi est
importable (variable RACINES_PYTHON ou --python ; PYTHONPATH transmis) ;
Playwright (`npm i -g playwright` ou NODE_PATH) et son Chromium.

Étapes (une capture 1366×768 par étape dans docs/captures/v0.1-e2e/) :
lanceur --headless sur un dossier vierge → interface sans écran de connexion
→ visite guidée au premier lancement, passée → import du GEDCOM qui imite
ELIE par l'assistant → rapport → arbre (dates et noms à la française) →
fiche → ajout d'une personne → ajout d'une photo → doublons et fusion →
sauvegarder maintenant → restauration → vérification des données →
réimport du même fichier refusé (« Remplacer » / « Annuler »).

Le navigateur est volontairement en anglais (en-US) : Racines doit
s'afficher en français quand même.
*/

import {spawn, execSync} from 'node:child_process'
import {createRequire} from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const SHOTS = path.join(ROOT, 'docs', 'captures', 'v0.1-e2e')
const GEDCOM = path.join(
  ROOT,
  'tools',
  'gedcom-bench',
  'corpus',
  'elie-6.2-ansi-cp1252.ged'
)
const PHOTO = path.join(HERE, 'portrait.png')
const VIEWPORT = {width: 1366, height: 768}

function loadPlaywright() {
  const require = createRequire(import.meta.url)
  try {
    return require('playwright')
  } catch {
    const globalRoot = execSync('npm root -g').toString().trim()
    return require(path.join(globalRoot, 'playwright'))
  }
}

function arg(name, fallback) {
  const i = process.argv.indexOf(name)
  return i > -1 ? process.argv[i + 1] : fallback
}

const python = arg('--python', process.env.RACINES_PYTHON || 'python3')
const keep = process.argv.includes('--keep')

// --- Lanceur ----------------------------------------------------------------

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
    if (proc.exitCode !== null) {
      throw new Error(`le lanceur s'est arrêté :\n${log}`)
    }
    if (Date.now() > deadline) throw new Error('le lanceur ne démarre pas')
    await new Promise(r => setTimeout(r, 300))
  }
  const info = JSON.parse(fs.readFileSync(serverFile, 'utf-8'))
  return {proc, info, log: () => log}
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

// --- Outils -----------------------------------------------------------------

const results = []
let shotNumber = 0

function check(condition, message) {
  if (!condition) throw new Error(message)
}

async function shot(page, name) {
  shotNumber += 1
  const file = `${String(shotNumber).padStart(2, '0')}-${name}.png`
  await page.screenshot({path: path.join(SHOTS, file)})
  return file
}

async function step(page, name, fn) {
  const started = Date.now()
  try {
    await fn()
    const file = await shot(page, name)
    results.push({name, ok: true, file, s: (Date.now() - started) / 1000})
    console.log(`  OK  ${name} (${file})`)
  } catch (error) {
    const file = await shot(page, `${name}-ECHEC`).catch(() => '')
    results.push({name, ok: false, file, error: error.message})
    console.log(`  KO  ${name} : ${error.message}`)
    throw error
  }
}

// Texte visible de la page, à travers les shadow roots (les vues inactives
// de Gramps Web restent dans la page, cachées : on les ignore)
async function pageText(page) {
  return page.evaluate(() => {
    const texts = []
    const walk = root => {
      const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      while (tw.nextNode()) {
        const parent = tw.currentNode.parentElement
        if (parent && parent.checkVisibility()) {
          texts.push(tw.currentNode.textContent)
        }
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
    // la page peut se recharger (connexion locale au démarrage) : on relit
    // le texte au tour suivant au lieu de faire échouer l'étape
    const body = await pageText(page).catch(error => {
      if (/Execution context was destroyed|navigat/i.test(error.message)) {
        return ''
      }
      throw error
    })
    if (typeof text === 'string' ? body.includes(text) : text.test(body)) {
      return body
    }
    if (Date.now() > deadline) {
      throw new Error(`texte attendu absent : ${text}`)
    }
    await page.waitForTimeout(300)
  }
}

// Élément visible portant ce texte (les vues inactives restent dans la page)
function visibleText(page, text) {
  return page.getByText(text).filter({visible: true}).first()
}

function visibleButton(page, name) {
  return page.getByRole('button', {name}).filter({visible: true}).first()
}

async function api(page, method, endpoint, body) {
  return page.evaluate(
    async ([m, e, b]) => {
      const token = localStorage.getItem('access_token')
      const resp = await fetch(e, {
        method: m,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: b ? JSON.stringify(b) : undefined,
      })
      return {status: resp.status, data: await resp.json().catch(() => null)}
    },
    [method, endpoint, body]
  )
}

async function go(page, base, route) {
  await page.evaluate(r => {
    window.history.pushState({}, '', r)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, route)
  await page.waitForTimeout(800)
}

// --- Scénario ---------------------------------------------------------------

async function main() {
  fs.mkdirSync(SHOTS, {recursive: true})
  for (const f of fs.readdirSync(SHOTS)) {
    if (f.endsWith('.png')) fs.rmSync(path.join(SHOTS, f))
  }
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'racines-e2e-'))
  console.log(`Données : ${dataDir}`)
  const launcher = await startLauncher(dataDir)
  const base = launcher.info.url.replace(/\/$/, '')
  console.log(`Serveur : ${base}`)
  const {chromium} = loadPlaywright()
  const browser = await chromium.launch()
  const context = await browser.newContext({
    viewport: VIEWPORT,
    locale: 'en-US',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const state = {}

  try {
    await step(page, 'accueil-et-visite-guidee', async () => {
      await page.goto(`${base}/`)
      await waitForText(page, 'Bienvenue dans Racines')
      const body = await pageText(page)
      check(!/Sign in|Se connecter|Mot de passe/.test(body), 'écran de login')
      check(body.includes('Accueil'), 'accueil en français')
    })

    await step(page, 'visite-passee', async () => {
      await page.getByText('Passer la visite').click()
      await page.waitForTimeout(500)
      const body = await pageText(page)
      check(!body.includes('Bienvenue dans Racines'), 'visite encore visible')
      check(body.includes('Dernière sauvegarde'), 'sauvegarde du démarrage')
    })

    await step(page, 'import-choix-du-fichier', async () => {
      await visibleText(page, 'Importer mon ancien arbre').click()
      await waitForText(page, '1. Choisissez le fichier de votre arbre')
      await page.locator('input[type="file"]').setInputFiles(GEDCOM)
      await page.waitForTimeout(300)
    })

    await step(page, 'import-analyse', async () => {
      await visibleButton(page, 'Continuer').click()
      await waitForText(page, '2. Voici ce que contient votre fichier')
      const body = await pageText(page)
      check(body.includes('ELIE'), "logiciel d'origine reconnu")
    })

    await step(page, 'import-rapport', async () => {
      await visibleButton(page, 'Importer mon arbre').click()
      const body = await waitForText(page, '4. Rapport de migration', 120000)
      check(
        body.includes('Tout votre arbre a été repris'),
        'rapport : rien de perdu'
      )
      const status = await api(page, 'GET', '/api/racines/status')
      check(status.data.people_count === 9, `9 personnes (${status.data.people_count})`)
      const backups = await api(page, 'GET', '/api/racines/backup/list')
      check(
        backups.data.some(b => b.reason === 'avant-import'),
        'sauvegarde avant import'
      )
    })

    await step(page, 'arbre', async () => {
      await visibleText(page, 'Voir mon arbre').click()
      await page.waitForTimeout(4000)
      const body = await pageText(page)
      check(/[A-ZÈ]{3,} [A-Z][a-zé]+/.test(body), 'noms « DUPONT Jean »')
    })

    await step(page, 'liste-des-personnes', async () => {
      await go(page, base, '/people')
      const body = await waitForText(page, 'LEFÈVRE')
      check(body.includes('14 février 1752'), 'date « 14 février 1752 »')
      check(!/\b1752-02-14\b/.test(body), 'pas de date ISO')
    })

    await step(page, 'fiche', async () => {
      await go(page, base, '/person/I0001')
      const body = await waitForText(page, 'LEFÈVRE Jean Baptiste')
      check(body.includes('14 février 1752'), 'naissance en français')
      check(body.includes('pluviôse an VII'), 'décès en calendrier républicain')
    })

    await step(page, 'ajout-personne-formulaire', async () => {
      await visibleText(page, 'Ajouter une personne').click()
      await waitForText(page, 'Nouvelle personne')
      await page.getByLabel('Prénom').filter({visible: true}).first().fill('Marie')
      await page.getByLabel('Nom', {exact: true}).filter({visible: true}).first().fill('Dupont')
      await page.getByLabel('Année').filter({visible: true}).first().fill('1987')
      await page.getByLabel('Mois').filter({visible: true}).first().fill('8')
      await page.getByLabel('Jour').filter({visible: true}).first().fill('1')
      const body = await pageText(page)
      check(!/medium|Étendu|Incrémenté/.test(body), 'jargon dans le formulaire')
    })

    await step(page, 'ajout-photo', async () => {
      // la photo est rattachée à la personne dès sa création
      await page
        .locator('md-outlined-button', {hasText: 'Ajouter une photo ou un document'})
        .first()
        .click()
      await waitForText(page, 'Nouvelle photo')
      await page.waitForTimeout(800)
      await page.locator('input[type="file"]').last().setInputFiles(PHOTO)
      await page.waitForTimeout(1000)
      await shot(page, 'ajout-photo-choisie')
      await visibleButton(page, 'Enregistrer').click()
      await page.waitForTimeout(1000)
    })

    await step(page, 'ajout-personne-fiche', async () => {
      await page
        .locator('md-filled-button', {hasText: 'Ajouter'})
        .filter({visible: true})
        .last()
        .click()
      const body = await waitForText(page, 'DUPONT Marie')
      check(body.includes('1er août 1987'), 'naissance « 1er août 1987 »')
      const status = await api(page, 'GET', '/api/racines/status')
      check(status.data.people_count === 10, '10 personnes')
      const gid = page.url().split('/').pop()
      const res = await api(page, 'GET', `/api/people/?gramps_id=${gid}`)
      check(res.data[0].media_list.length === 1, 'photo rattachée à la fiche')
      const media = await api(page, 'GET', '/api/media/')
      check(media.data.length === 2, `2 photos (${media.data.length})`)
    })

    await step(page, 'doublons', async () => {
      await go(page, base, '/doublons')
      const body = await waitForText(page, /paires? à examiner/)
      check(body.includes('Jean-Baptiste'), 'paire Jean Baptiste / Jean-Baptiste')
    })

    await step(page, 'fusion-choix', async () => {
      await visibleButton(page, 'Ce sont les mêmes').click()
      await waitForText(page, 'Réunir ces deux fiches')
      await page.waitForTimeout(800) // fin de l'ouverture de la fenêtre
    })

    await step(page, 'fusion-faite', async () => {
      await page
        .locator('md-filled-tonal-button', {hasText: 'Garder «'})
        .filter({visible: true})
        .first()
        .click()
      await waitForText(page, 'Les deux fiches ont été réunies.')
      const status = await api(page, 'GET', '/api/racines/status')
      check(status.data.people_count === 9, `9 personnes après fusion`)
      const backups = await api(page, 'GET', '/api/racines/backup/list')
      check(
        backups.data.some(b => b.reason === 'avant-fusion'),
        'sauvegarde avant fusion'
      )
    })

    await step(page, 'sauvegarder-maintenant', async () => {
      await go(page, base, '/sauvegardes')
      await visibleButton(page, 'Sauvegarder maintenant').click()
      await waitForText(page, 'Sauvegarde terminée.')
      const backups = await api(page, 'GET', '/api/racines/backup/list')
      state.manual = backups.data.find(b => b.reason === 'manuelle')
      check(state.manual, 'sauvegarde manuelle listée')
    })

    await step(page, 'restauration-confirmation', async () => {
      // une modification faite après la sauvegarde, que la restauration annule
      const res = await api(page, 'POST', '/api/people/', {
        _class: 'Person',
        gender: 1,
        primary_name: {
          _class: 'Name',
          first_name: 'Erreur',
          surname_list: [{_class: 'Surname', surname: 'Asupprimer'}],
        },
      })
      check(res.status === 201, `personne ajoutée par erreur (${res.status})`)
      const status = await api(page, 'GET', '/api/racines/status')
      check(status.data.people_count === 10, '10 personnes avant restauration')
      await page
        .getByRole('button', {name: /^Restaurer la sauvegarde/})
        .filter({visible: true})
        .first()
        .click()
      await waitForText(page, 'Revenir à cette sauvegarde ?')
      await page.waitForTimeout(800)
    })

    await step(page, 'restauration-faite', async () => {
      await page
        .locator('md-filled-button', {hasText: 'Oui, restaurer'})
        .filter({visible: true})
        .first()
        .click()
      await waitForText(page, 'Votre arbre a été restauré.', 120000)
    })

    await step(page, 'donnees-verifiees', async () => {
      await go(page, base, '/people')
      const body = await waitForText(page, 'DUPONT')
      check(body.includes('LEFÈVRE'), 'personnes importées présentes')
      check(!body.includes('ASUPPRIMER'), 'la personne ajoutée après a disparu')
      const status = await api(page, 'GET', '/api/racines/status')
      check(status.data.people_count === 9, `9 personnes (${status.data.people_count})`)
      const media = await api(page, 'GET', '/api/media/')
      check(media.data.length === 2, 'la photo ajoutée est revenue')
    })

    // revue v0.1, I2 : réimporter le même fichier ne met rien en double
    await step(page, 'reimport-propose-remplacer-ou-annuler', async () => {
      await go(page, base, '/importer')
      // la page garde le rapport du premier import : on repart de zéro
      await visibleButton(page, 'Importer un autre fichier').click()
      await waitForText(page, '1. Choisissez le fichier de votre arbre')
      await page.locator('input[type="file"]').setInputFiles(GEDCOM)
      await visibleButton(page, 'Continuer').click()
      await waitForText(page, '2. Voici ce que contient votre fichier')
      await visibleButton(page, 'Importer mon arbre').click()
      const body = await waitForText(page, 'Ce fichier est déjà dans votre arbre', 60000)
      check(body.includes('mettrait toutes les personnes en double'), 'raison expliquée')
      check(body.includes('Remplacer') && body.includes('Annuler'), 'deux choix')
      await visibleButton(page, 'Annuler').click()
      await waitForText(page, 'Votre arbre «')
      check(new URL(page.url()).pathname === '/', 'retour à l’accueil')
      const status = await api(page, 'GET', '/api/racines/status')
      check(status.data.people_count === 9, `toujours 9 personnes (${status.data.people_count})`)
    })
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
      JSON.stringify(results, null, 2)
    )
    if (failed.length) process.exitCode = 1
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
