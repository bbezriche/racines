#!/usr/bin/env node
/*
Fabrique les fonds d'écran de Racines dans gramps-web/images/fonds/ :

  node tools/fonds-ecran/generer.mjs [nom…]

Pour chaque scène de scenes.mjs, en clair et en sombre : l'image (WebP,
2560 × 1440) et sa vignette (320 × 180). Écrit aussi, dans
gramps-web/src/RacinesWallpaperTones.js, le ton le plus sombre et le plus
clair de chaque image : Racines en déduit le voile à poser sous l'arbre pour
que les textes restent lisibles (voir RacinesBackground.js).

Demande Playwright et Chromium, comme les essais de bout en bout.
*/

import fs from 'node:fs'
import path from 'node:path'
import {ROOT, loadPlaywright} from '../../desktop/e2e/outils.mjs'
import {SCENES, svg} from './scenes.mjs'

const SORTIE = path.join(ROOT, 'gramps-web', 'images', 'fonds')
const TONS = path.join(ROOT, 'gramps-web', 'src', 'RacinesWallpaperTones.js')

const demandes = process.argv.slice(2)
const noms = demandes.length ? demandes : Object.keys(SCENES)
fs.mkdirSync(SORTIE, {recursive: true})

const {measureTones} = await import(
  '../../gramps-web/src/RacinesBackgroundTones.js'
)
const anciens = fs.existsSync(TONS) ? (await import(TONS)).WALLPAPER_TONES : {}
const tons = {...anciens}

const {chromium} = loadPlaywright()
const browser = await chromium.launch()

async function fabriquer(nom) {
  const page = await browser.newPage()
  tons[nom] = {}
  for (const theme of ['light', 'dark']) {
    const {images, pixels} = await page.evaluate(async source => {
      const img = new Image()
      img.src = URL.createObjectURL(new Blob([source], {type: 'image/svg+xml'}))
      await img.decode()
      const dessine = (w, h) => {
        const c = document.createElement('canvas')
        c.width = w
        c.height = h
        const ctx = c.getContext('2d')
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(img, 0, 0, w, h)
        return c
      }
      const images = [
        dessine(2560, 1440).toDataURL('image/webp', 0.8),
        dessine(320, 180).toDataURL('image/webp', 0.8),
      ]
      const petit = dessine(96, 54)
      const {data} = petit.getContext('2d').getImageData(0, 0, 96, 54)
      return {images, pixels: [...data]}
    }, svg(nom, theme === 'dark'))
    images.forEach((donnees, i) => {
      const fichier = `${nom}-${theme}${i ? '-vignette' : ''}.webp`
      const octets = Buffer.from(donnees.split(',')[1], 'base64')
      fs.writeFileSync(path.join(SORTIE, fichier), octets)
      console.log(`${fichier} : ${Math.round(octets.length / 1024)} Ko`)
    })
    tons[nom][theme] = measureTones(pixels)
  }
  await page.close()
}

await Promise.all(noms.map(fabriquer))
await browser.close()

const lignes = Object.keys(SCENES)
  .filter(nom => tons[nom])
  .map(nom => {
    const t = theme =>
      `${theme}: {low: '${tons[nom][theme].low}', high: '${tons[nom][theme].high}', average: '${tons[nom][theme].average}'}`
    return `  ${nom}: {\n    ${t('light')},\n    ${t('dark')},\n  },`
  })
fs.writeFileSync(
  TONS,
  `// Écrit par tools/fonds-ecran/generer.mjs : ne pas modifier à la main.\n// Les tons extrêmes et la couleur moyenne de chaque fond d'écran.\nexport const WALLPAPER_TONES = {\n${lignes.join(
    '\n'
  )}\n}\n`
)
