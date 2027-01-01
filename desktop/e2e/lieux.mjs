#!/usr/bin/env node
/*
Les lieux de l'arbre sur la carte, dans le vrai lanceur, sur une famille
inventée (les communes, elles, existent).

  node desktop/e2e/lieux.mjs [--python python3] [--captures dossier]
      [--fond style.json]   un fond de carte MapLibre local, sans Internet

Vérifie : à l'ouverture d'un fichier, les communes sont placées sans rien
saisir, même mal écrites ; la carte s'ouvre sur la famille et dit ce qui reste
à vérifier ; un clic répond à un doute ; une commune se cherche au clavier ;
« Annuler » revient en arrière ; un lieu ajouté dans une fiche se place à la
prochaine ouverture de la carte ; rien ne part sur Internet pour cela. Environ
une minute.
*/

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  ROOT,
  api,
  arg,
  loadPlaywright,
  startLauncher,
  stopLauncher,
  waitForText,
} from './outils.mjs'

const python = arg('--python', process.env.RACINES_PYTHON || 'python3')
const SHOTS = path.resolve(
  arg('--captures', path.join(ROOT, 'docs', 'captures', 'lieux'))
)

// prénom, nom, lieu de naissance, lieu de décès
const PEOPLE = [
  ['Jean', 'MOREL', 'Millam', 'Merckeghem'],
  ['Marie', 'DUBOIS', 'Cassel', 'Millam'],
  ['Paul', 'MOREL', 'Ledrinhem', 'Bailleul'],
  ['Louise', 'PETIT', 'Holque ou Watten', 'Hazebrouck'],
  ['Pierre', 'MOREL', 'Esquelbecq', 'Dunkerque'],
  ['Anne', 'LEROY', 'Poperinge, Belgique', 'Ypres'],
  ['Jules', 'MOREL', 'Bollezeele', 'Lille'],
  ['Rose', 'GARNIER', 'Ferme des Morel', 'Wormhout'],
  ['Henri', 'MOREL', 'Saint-Omer', 'Québec, Canada'],
]

const GEDCOM = [
  '0 HEAD',
  '1 SOUR ESSAI',
  '1 GEDC',
  '2 VERS 5.5.1',
  '2 FORM LINEAGE-LINKED',
  '1 CHAR UTF-8',
  ...PEOPLE.flatMap(([first, last, birth, death], i) => [
    `0 @I${i + 1}@ INDI`,
    `1 NAME ${first} /${last}/`,
    '1 BIRT',
    `2 DATE ${1700 + i * 15}`,
    `2 PLAC ${birth}`,
    '1 DEAT',
    `2 DATE ${1765 + i * 15}`,
    `2 PLAC ${death}`,
  ]),
  ...[1, 3, 5, 7].flatMap((i, n) => [
    `0 @F${n + 1}@ FAM`,
    `1 HUSB @I${i}@`,
    `1 WIFE @I${i + 1}@`,
    `1 CHIL @I${i + 2}@`,
  ]),
  '0 TRLR',
  '',
].join('\n')

function check(condition, message) {
  if (!condition) throw new Error(message)
  console.log(`  OK  ${message}`)
}

async function main() {
  fs.mkdirSync(SHOTS, {recursive: true})
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'racines-lieux-'))
  const launcher = await startLauncher(dataDir, python)
  const browser = await loadPlaywright().chromium.launch()
  const context = await browser.newContext({
    viewport: {width: 1366, height: 768},
    deviceScaleFactor: 2,
    locale: 'fr-FR',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  // tout ce qui sort du PC : les fonds de carte, jamais un nom de lieu
  const outside = []
  page.on('request', r => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(launcher.base)) {
      outside.push(decodeURIComponent(r.url()) + (r.postData() ?? ''))
    }
  })
  const background = arg('--fond')
  if (background) {
    await context.route('https://tiles.openfreemap.org/**', route =>
      route.fulfill({path: background, contentType: 'application/json'})
    )
  }
  const shoot = name => page.screenshot({path: path.join(SHOTS, `${name}.png`)})
  const go = async route => {
    await page.evaluate(r => {
      window.history.pushState({}, '', r)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }, route)
    await page.waitForTimeout(900)
  }
  const points = async () => {
    const all = await api(page, 'GET', '/api/places/coordinates/')
    return Object.fromEntries(
      (all.data ?? all)
        .filter(p => p.lat != null)
        .map(p => [p.name, [p.lat, p.long]])
    )
  }
  const near = (point, lat, long) =>
    Boolean(point) && Math.hypot(point[0] - lat, point[1] - long) < 0.05
  const screen = () => page.locator('racines-view-places')
  const card = name => screen().locator('article').filter({hasText: name})

  try {
    await page.goto(`${launcher.base}/`)
    await page.getByText('Passer la visite').click({timeout: 60000})

    console.log('Ouverture du fichier')
    await page.evaluate(async text => {
      const body = new FormData()
      body.append('file', new Blob([text]), 'famille.ged')
      await fetch('/api/racines/gedcom/import', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('access_token')}`,
        },
        body,
      })
    }, GEDCOM)
    await page.reload()
    await page.waitForTimeout(1500)
    let placed = await points()
    check(near(placed.Millam, 50.85, 2.25), 'Millam est placé tout seul')
    check(near(placed.Cassel, 50.8, 2.49), 'Cassel est celui du Nord')
    check(near(placed.Ledrinhem, 50.82, 2.44), '« Ledrinhem » est Ledringhem')
    check(near(placed.Ypres, 50.85, 2.89), 'Ypres est en Belgique')
    check(Object.keys(placed).length === 15, `15 lieux sur 17 sont placés (${Object.keys(placed).join(', ')})`)

    console.log('Carte')
    await go('/map')
    await waitForText(page, '2 lieux à vérifier')
    await page.waitForTimeout(2500)
    const zoom = await page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('grampsjs_map_viewport'))
      return Object.values(saved)[0].zoom
    })
    check(zoom > 5, `la carte s'ouvre sur la famille (zoom ${zoom.toFixed(1)})`)
    await shoot('01-carte')

    console.log('Lieux à vérifier')
    await page.getByText('2 lieux à vérifier').first().click()
    await card('Holque ou Watten').waitFor()
    await shoot('02-a-verifier')
    await card('Holque ou Watten').getByText('Watten (Nord)').click()
    await waitForText(page, 'est sur la carte : Watten (Nord)')
    await waitForText(page, '1 lieu à vérifier')
    placed = await points()
    check(near(placed['Holque ou Watten'], 50.83, 2.21), 'un clic le place')
    await screen().getByText('Annuler').click()
    await card('Holque ou Watten').waitFor()
    check(!(await points())['Holque ou Watten'], '« Annuler » le retire')

    const field = card('Ferme des Morel').getByLabel('Nom de la commune')
    await field.focus()
    await page.keyboard.type('wormh', {delay: 40})
    const answer = card('Ferme des Morel').getByText('Wormhout (Nord)')
    await answer.waitFor()
    await shoot('03-recherche')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await waitForText(page, '« Ferme des Morel » est sur la carte')
    check(
      near((await points())['Ferme des Morel'], 50.88, 2.47),
      'une commune se cherche et se choisit au clavier'
    )
    await card('Holque ou Watten').getByText('Holque (Nord)').click()
    await waitForText(page, 'Rien à vérifier')
    await screen().locator('summary').first().click()
    await waitForText(page, 'orthographe proche')
    await shoot('04-places')

    console.log('Un lieu ajouté dans une fiche')
    const added = async (endpoint, object) => {
      const {data} = await api(page, 'POST', endpoint, object)
      return data[0].new.handle
    }
    const town = await added('/api/places/', {
      _class: 'Place',
      name: {_class: 'PlaceName', value: 'Bergues'},
    })
    const event = await added('/api/events/', {
      _class: 'Event',
      type: 'Residence',
      place: town,
    })
    const {data: people} = await api(page, 'GET', '/api/people/')
    const jean = people.find(p => p.primary_name.first_name === 'Jean')
    jean.event_ref_list.push({_class: 'EventRef', ref: event, role: 'Primary'})
    const saved = await api(page, 'PUT', `/api/people/${jean.handle}`, jean)
    check(saved.status === 200, 'une résidence à Bergues est ajoutée à Jean')
    await go('/map')
    await waitForText(page, '1 lieu vient d’être placé sur la carte')
    check(near((await points()).Bergues, 50.97, 2.43), 'il se place tout seul')
    await page.waitForTimeout(1500)
    await shoot('05-carte-ajout')

    console.log('Thème sombre')
    await page.locator('racines-theme-toggle').first().click()
    await page.waitForTimeout(1200)
    await shoot('06-carte-sombre')
    await go('/lieux-carte')
    await shoot('07-places-sombre')

    const names = [...new Set(PEOPLE.flatMap(p => p.slice(1)))]
    check(
      !outside.some(u => names.some(n => u.includes(n))),
      `aucun nom ne part sur Internet (${outside.length} demandes de fond de carte)`
    )
    check(errors.length === 0, `aucune erreur dans la page ${errors.join(' ; ')}`)
  } catch (e) {
    await shoot('echec').catch(() => {})
    console.error(launcher.log().split('\n').slice(-90).join('\n'))
    throw e
  } finally {
    await browser.close()
    await stopLauncher(launcher, dataDir)
    fs.rmSync(dataDir, {recursive: true, force: true})
  }
}

main()
  .then(() => console.log('Lieux sur la carte : tout fonctionne.'))
  .catch(e => {
    console.error(e)
    process.exit(1)
  })
