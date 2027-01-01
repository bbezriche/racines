#!/usr/bin/env node
/*
Ouvre la page des vidéos et vérifie que chacune se lit, avec ses sous-titres.

  node tools/videos/verifier.mjs                                     # videos/
  node tools/videos/verifier.mjs https://bbezriche.github.io/racines/  # en ligne
  … --captures DOSSIER                                                # et des images
*/

import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {loadPlaywright} from './lib/racines.mjs'

const ICI = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const i = args.indexOf('--captures')
const captures = i > -1 ? args.splice(i, 2)[1] : ''
const adresse = args[0] ?? pathToFileURL(path.join(ICI, '../../videos/index.html')).href
const attendues = fs
  .readdirSync(path.join(ICI, 'scenarios'))
  .map(f => path.basename(f, '.mjs'))
  .sort()

const verifier = (condition, message) => {
  if (!condition) throw new Error(message)
  console.log(`  OK  ${message}`)
}

// '' quand la vidéo avance et a ses sous-titres, sinon ce qui cloche
const lecture = (page, id) =>
  page
    .waitForFunction(
      voulue => {
        const v = document.querySelector('video')
        if (v.error) return v.error.message || 'illisible'
        return v.src.endsWith(`/${voulue}.mp4`) && v.currentTime > 0.2 && v.textTracks[0].cues.length > 3 && 'ok'
      },
      id,
      {timeout: 20000}
    )
    .then(h => h.jsonValue())
    .then(r => (r === 'ok' ? '' : r), () => 'elle n’avance pas')

const navigateur = await loadPlaywright().chromium.launch()
try {
  const page = await navigateur.newPage({viewport: {width: 1366, height: 768}})
  const erreurs = []
  page.on('pageerror', e => erreurs.push(e.message))
  page.on('requestfailed', r => r.failure()?.errorText !== 'net::ERR_ABORTED' && erreurs.push(`${r.url()} ${r.failure()?.errorText}`))
  page.on('response', r => r.status() >= 400 && erreurs.push(`${r.status()} ${r.url()}`))
  await page.goto(`${adresse}#10-sauvegarder`)
  await page.locator('h1', {hasText: 'Sauvegarder'}).waitFor()
  verifier(true, 'l’adresse d’une vidéo ouvre cette vidéo')
  const ids = await page.evaluate(() => [...document.querySelectorAll('.liste img')].map(x => x.getAttribute('src').slice(7, -4)))
  verifier([...ids].sort().join() === attendues.join(), `les ${attendues.length} vidéos sont dans la liste`)
  for (const id of ids) {
    await page.locator(`.liste button:has(img[src="images/${id}.jpg"])`).click()
    const souci = await lecture(page, id)
    verifier(!souci, souci ? `${id} : ${souci}` : id)
  }
  if (captures) {
    fs.mkdirSync(captures, {recursive: true})
    await page.screenshot({path: path.join(captures, 'page.png')})
  }
  for (const width of [1366, 1000, 390]) {
    await page.setViewportSize({width, height: 768})
    const debord = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    verifier(debord <= 0, `rien ne dépasse sur ${width} pixels de large`)
  }
  verifier(!erreurs.length, `aucune erreur${erreurs.map(e => `\n      ${e}`).join('')}`)
} finally {
  await navigateur.close()
}
