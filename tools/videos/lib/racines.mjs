/*
Lance le vrai Racines (lanceur, API, interface construite) sur la famille
fictive et ouvre Chromium. Chaque vidéo part d'une copie neuve du même arbre :
elle peut être réenregistrée seule, dans n'importe quel ordre.
*/

import {spawn, execSync} from 'node:child_process'
import {createRequire} from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {PERSONNES, gedcom, portraitSvg} from './famille.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(HERE, '..', '..', '..')
// L'application filmée : ce dépôt, ou une autre copie (une branche à filmer)
export const APPLICATION = path.resolve(process.env.RACINES_APPLICATION || ROOT)
export const ECRAN = {width: 1280, height: 720}
export const DENSITE = 2

export function loadPlaywright() {
  const require = createRequire(import.meta.url)
  try {
    return require('playwright')
  } catch {
    const globalRoot = execSync('npm root -g').toString().trim()
    return require(path.join(globalRoot, 'playwright'))
  }
}

async function lancer(dataDir, python) {
  const proc = spawn(
    python,
    [
      path.join(APPLICATION, 'desktop', 'racines_launcher.py'),
      '--headless',
      '--no-update-check',
      '--data-dir',
      dataDir,
      '--frontend-dir',
      path.join(APPLICATION, 'gramps-web', 'dist'),
      '--port',
      '0',
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PYTHONPATH: [path.join(APPLICATION, 'gramps-web-api'), process.env.PYTHONPATH]
          .filter(Boolean)
          .join(path.delimiter),
      },
    }
  )
  let log = ''
  proc.stdout.on('data', d => (log += d))
  proc.stderr.on('data', d => (log += d))
  const serverFile = path.join(dataDir, 'cache', 'run', 'serveur.json')
  const fin = Date.now() + 180000
  while (!fs.existsSync(serverFile)) {
    if (proc.exitCode !== null) throw new Error(`lanceur arrêté :\n${log}`)
    if (Date.now() > fin) throw new Error('le lanceur ne démarre pas')
    await new Promise(r => setTimeout(r, 200))
  }
  const {url} = JSON.parse(fs.readFileSync(serverFile, 'utf-8'))
  return {proc, base: url.replace(/\/$/, '')}
}

async function arreter({proc}, dataDir) {
  fs.writeFileSync(path.join(dataDir, 'cache', 'run', 'arreter'), '1')
  await new Promise(resolve => {
    if (proc.exitCode !== null) resolve()
    const t = setTimeout(() => proc.kill(), 30000)
    proc.on('exit', () => {
      clearTimeout(t)
      resolve()
    })
  })
}

export async function api(page, method, endpoint, body) {
  const r = await page.evaluate(
    async ([m, e, b]) => {
      const resp = await fetch(e, {
        method: m,
        headers: {
          Authorization: `Bearer ${localStorage.getItem('access_token')}`,
          'Content-Type': 'application/json',
        },
        body: b ? JSON.stringify(b) : undefined,
      })
      return {status: resp.status, data: await resp.json().catch(() => null)}
    },
    [method, endpoint, body]
  )
  if (r.status >= 400) {
    throw new Error(`${method} ${endpoint} : ${r.status} ${JSON.stringify(r.data)}`)
  }
  return r.data
}

/*
Ouvre Racines. options : vide (arbre vide), doublon (une fiche en double),
visite (laisse la visite guidée du premier lancement).
*/
export async function ouvrir({
  python = process.env.RACINES_PYTHON || 'python3',
  vide = false,
  doublon = false,
  visite = false,
  sansPhotos = [],
} = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'racines-video-'))
  const serveur = await lancer(dataDir, python)
  const {chromium} = loadPlaywright()
  const browser = await chromium.launch()
  const context = await browser.newContext({
    viewport: ECRAN,
    deviceScaleFactor: DENSITE,
    locale: 'fr-FR',
    timezoneId: 'Europe/Paris',
    acceptDownloads: true,
  })
  const page = await context.newPage()
  const fermer = async () => {
    await browser.close()
    await arreter(serveur, dataDir)
    fs.rmSync(dataDir, {recursive: true, force: true})
  }
  try {
    await page.goto(`${serveur.base}/`)
    await page
      .getByText('Bienvenue dans Racines')
      .first()
      .waitFor({timeout: 60000})
    if (!visite) await page.getByText('Passer la visite').click()
    if (!vide) await semer(page, {doublon, sansPhotos})
    await page.goto(`${serveur.base}/`)
    await page.waitForTimeout(1500)
  } catch (e) {
    await fermer()
    throw e
  }
  return {page, context, base: serveur.base, dataDir, fermer}
}

// Importe la famille fictive par le même assistant que l'utilisatrice
async function semer(page, {doublon, sansPhotos}) {
  const fichier = path.join(os.tmpdir(), `famille-valombre-${process.pid}-${Math.random().toString(36).slice(2)}.ged`)
  fs.writeFileSync(fichier, gedcom({doublon}))
  await page.getByText('Importer mon ancien arbre').first().click()
  await page.locator('input[type="file"]').first().setInputFiles(fichier)
  const bouton = nom =>
    page.getByRole('button', {name: nom}).filter({visible: true}).first()
  await bouton('Continuer').click()
  await bouton('Importer mon arbre').click()
  await page.getByText('4. Rapport de migration').waitFor({timeout: 120000})
  fs.rmSync(fichier)
  await portraits(page, sansPhotos)
}

async function portraits(page, sansPhotos) {
  const gens = await api(page, 'GET', '/api/people/')
  let graine = 0
  for (const [id, prenom, nom, sexe] of PERSONNES) {
    graine += 1
    if (sansPhotos.includes(prenom)) continue
    const p = gens.find(
      g =>
        g.primary_name.first_name === prenom &&
        g.primary_name.surname_list[0].surname === nom
    )
    const media = await page.evaluate(
      async svg => {
        const img = new Image()
        img.src = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
        await img.decode()
        const c = document.createElement('canvas')
        c.width = 800
        c.height = 800
        c.getContext('2d').drawImage(img, 0, 0)
        const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9))
        const resp = await fetch('/api/media/', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${localStorage.getItem('access_token')}`,
            'Content-Type': 'image/jpeg',
          },
          body: blob,
        })
        return (await resp.json())[0].new
      },
      portraitSvg(id, sexe, graine)
    )
    await api(page, 'PUT', `/api/media/${media.handle}`, {
      ...media,
      desc: `Portrait de ${prenom} ${nom}`,
    })
    const frais = await api(page, 'GET', `/api/people/${p.handle}`)
    await api(page, 'PUT', `/api/people/${p.handle}`, {
      ...frais,
      _class: 'Person',
      media_list: [{_class: 'MediaRef', ref: media.handle}],
    })
  }
}

// Un fichier photo à choisir (portrait dessiné), et son image pour la fenêtre
export const imageDessinee = (id, sexe, graine) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(portraitSvg(id, sexe, graine)).replace(/'/g, '%27')}`

export async function fichierPhoto(context, chemin, id, sexe, graine) {
  const page = await context.newPage()
  await page.setViewportSize({width: 800, height: 800})
  await page.setContent(
    `<body style="margin:0"><img src="${imageDessinee(id, sexe, graine)}" width="800">`
  )
  await page.screenshot({path: chemin, type: 'jpeg', scale: 'css'})
  await page.close()
}
