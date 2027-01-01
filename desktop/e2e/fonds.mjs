#!/usr/bin/env node
/*
« Fond de l'écran » dans le vrai lanceur : couleurs, images de Racines, photo
de l'utilisatrice, et lisibilité des textes sur chaque fond.

  node desktop/e2e/fonds.mjs [--python python3] [--captures dossier] [--keep]

Vérifie : le choix s'applique aussitôt, survit à un redémarrage de la fenêtre
et à la bascule clair / sombre ; une photo s'ajoute, se recadre et se retire ;
un fichier illisible donne un message en français ; rien ne s'imprime.

Lisibilité : sur chaque écran, le contraste de chaque texte est mesuré sur les
pixels réellement affichés derrière lui. Un texte à moins de 4,5 (3 pour les
grands) sur un fond alors qu'il passe sur le fond d'origine est une erreur.
Les pires cas sont là : une photo à damier noir et blanc, une couleur vive.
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
const keep = process.argv.includes('--keep')
const SHOTS = path.resolve(
  arg('--captures', path.join(ROOT, 'docs', 'captures', 'fonds'))
)
const GEDCOM = path.join(
  ROOT,
  'tools/gedcom-bench/corpus/elie-6.2-ansi-cp1252.ged'
)

function check(condition, message) {
  if (!condition) throw new Error(message)
  console.log(`  OK  ${message}`)
}

async function go(page, route) {
  await page.evaluate(r => {
    window.history.pushState({}, '', r)
    window.dispatchEvent(new PopStateEvent('popstate'))
    window.scrollTo(0, 0)
  }, route)
  await page.waitForTimeout(900)
}

// Une photo fabriquée : damier noir et blanc (le pire pour un texte), ou un
// dégradé
function fakePhoto(page, kind, width, height) {
  return page.evaluate(
    async ([k, w, h]) => {
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const ctx = c.getContext('2d')
      if (k === 'damier') {
        for (let y = 0; y < h; y += 80)
          for (let x = 0; x < w; x += 80) {
            ctx.fillStyle = (x + y) % 160 ? '#000' : '#fff'
            ctx.fillRect(x, y, 80, 80)
          }
      } else {
        const g = ctx.createLinearGradient(0, 0, 0, h)
        g.addColorStop(0, '#203a80')
        g.addColorStop(1, '#f0a030')
        ctx.fillStyle = g
        ctx.fillRect(0, 0, w, h)
      }
      return c.toDataURL('image/jpeg', 0.9).split(',')[1]
    },
    [kind, width, height]
  )
}

// Les textes visibles : leur place, leur couleur, leur taille
function texts(page) {
  return page.evaluate(() => {
    const out = []
    const shown = new Set()
    const walk = root => {
      const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      while (tw.nextNode()) {
        const node = tw.currentNode
        const el = node.parentElement
        const text = node.textContent.trim()
        if (!text || !el || el instanceof SVGElement) continue
        if (!el.checkVisibility({opacityProperty: true})) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        const r = range.getBoundingClientRect()
        const style = getComputedStyle(el)
        // ni hors de la fenêtre, ni caché sous autre chose, ni grisé
        if (r.width < 4 || r.top < 0 || r.left < 0) continue
        if (r.bottom > window.innerHeight || r.right > window.innerWidth)
          continue
        let top = document.elementFromPoint(
          r.left + r.width / 2,
          r.top + r.height / 2
        )
        while (top?.shadowRoot) {
          const inner = top.shadowRoot.elementFromPoint(
            r.left + r.width / 2,
            r.top + r.height / 2
          )
          if (!inner || inner === top) break
          top = inner
        }
        const related = (a, b) => {
          for (let n = b; n; n = n.parentNode ?? n.host)
            if (n === a) return true
          return false
        }
        if (top && !related(top, el) && !related(el, top)) continue
        if (style.pointerEvents === 'none' && el.closest('[disabled]')) continue
        const key = `${text}|${Math.round(r.left)}|${Math.round(r.top)}`
        if (shown.has(key)) continue
        shown.add(key)
        out.push({
          text: text.slice(0, 60),
          box: [r.left, r.top, r.width, r.height],
          color: style.color,
          large:
            parseFloat(style.fontSize) >= 24 ||
            (parseFloat(style.fontSize) >= 18.66 && style.fontWeight >= 700),
        })
      }
      for (const el of root.querySelectorAll('*'))
        if (el.shadowRoot) walk(el.shadowRoot)
    }
    walk(document.body)
    return out
  })
}

// Les textes trop peu contrastés avec les pixels affichés derrière eux. Les
// lettres sont rendues transparentes le temps d'une image de la page.
async function unreadable(page, tool) {
  const all = await texts(page)
  await page.evaluate(() =>
    document.documentElement.style.setProperty(
      '-webkit-text-fill-color',
      'transparent'
    )
  )
  const shot = await page.screenshot()
  await page.evaluate(() =>
    document.documentElement.style.removeProperty('-webkit-text-fill-color')
  )
  const bad = await tool.evaluate(
    async ([png, list]) => {
      const img = new Image()
      img.src = `data:image/png;base64,${png}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const ctx = c.getContext('2d', {willReadFrequently: true})
      ctx.drawImage(img, 0, 0)
      const swatch = document.createElement('canvas').getContext('2d')
      const rgba = color => {
        swatch.clearRect(0, 0, 1, 1)
        swatch.fillStyle = color
        swatch.fillRect(0, 0, 1, 1)
        return swatch.getImageData(0, 0, 1, 1).data
      }
      const lum = ([r, g, b]) => {
        const [x, y, z] = [r, g, b].map(v => {
          const s = v / 255
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * x + 0.7152 * y + 0.0722 * z
      }
      const found = []
      for (const t of list) {
        const [x, y, w, h] = t.box.map(Math.round)
        const {data} = ctx.getImageData(x, y, Math.max(1, w), Math.max(1, h))
        const ink = rgba(t.color)
        const a = ink[3] / 255
        const ratios = []
        for (let i = 0; i < data.length; i += 4) {
          const back = [data[i], data[i + 1], data[i + 2]]
          const front = [0, 1, 2].map(j => {
            const pure = a ? ink[j] : 0
            return pure * a + back[j] * (1 - a)
          })
          const [l1, l2] = [lum(front), lum(back)]
          ratios.push((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05))
        }
        ratios.sort((p, q) => p - q)
        // 3 % de pixels tolérés : un trait ou un bord sous le texte
        const ratio = ratios[Math.floor(ratios.length * 0.03)]
        if (ratio < (t.large ? 3 : 4.5))
          found.push({text: t.text, ratio: Math.round(ratio * 100) / 100})
      }
      return found
    },
    [shot.toString('base64'), all]
  )
  return {bad, count: all.length}
}

const SCREENS = [
  '/',
  '/tree',
  '/people',
  '/plus-outils',
  '/sauvegardes',
  '/settings/user',
  '/medialist',
  '/search',
  '/imprimer',
  '/doublons',
  '/arbres',
  '/events',
  '/new_person',
  '/export',
  '/timeline',
]

function newWindow(browser) {
  return browser.newContext({
    viewport: {width: 1366, height: 768},
    locale: 'fr-FR',
    reducedMotion: 'reduce',
  })
}

// La première visite recharge la page une fois, quand le service worker prend
// la main : on attend une page qui ne bouge plus.
async function openFirst(page, base) {
  let moved = Date.now()
  const note = () => {
    moved = Date.now()
  }
  page.on('framenavigated', note)
  await page.goto(`${base}/`)
  await waitForText(page, 'Votre arbre', 60000)
  while (Date.now() - moved < 4000) await page.waitForTimeout(250)
  page.off('framenavigated', note)
}

async function setBackground(page, choice, dark) {
  await page.evaluate(
    ([c, d]) => {
      const s = JSON.parse(localStorage.getItem('grampsjs_settings')) ?? {}
      s.racinesBackground = c
      s.theme = d ? 'dark' : 'light'
      s.racinesTourDone = true
      localStorage.setItem('grampsjs_settings', JSON.stringify(s))
    },
    [choice, dark]
  )
  await page.reload()
  await page.waitForTimeout(1500)
}

async function main() {
  fs.mkdirSync(SHOTS, {recursive: true})
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'racines-fonds-'))
  const launcher = await startLauncher(dataDir, python)
  const {chromium} = loadPlaywright()
  const browser = await chromium.launch()
  const context = await newWindow(browser)
  const page = await context.newPage()
  const tool = await (await browser.newContext()).newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const shoot = name => page.screenshot({path: path.join(SHOTS, `${name}.png`)})
  const card = page.locator('racines-background-card')
  const settings = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('grampsjs_settings')))
  const shown = () =>
    page.evaluate(() => {
      const root = document.documentElement
      return {
        mode: root.getAttribute('data-racines-fond'),
        surface: root.style.getPropertyValue('--md-sys-color-surface'),
        image: getComputedStyle(document.body, '::before').backgroundImage,
        position: getComputedStyle(document.body, '::before')
          .backgroundPosition,
        veil: root.style.getPropertyValue('--racines-veil-strength'),
      }
    })
  const pick = value =>
    card.locator(`input[value="${value}"]`).check({force: true})
  const theme = async dark => {
    const toggle = page.locator('racines-theme-toggle button').first()
    if (((await toggle.getAttribute('aria-checked')) === 'true') !== dark)
      await toggle.click()
  }
  try {
    await page.goto(`${launcher.base}/`)
    await page.getByText('Passer la visite').click({timeout: 30000})
    await page.evaluate(async b64 => {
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
    const people = await api(page, 'GET', '/api/people/?keys=gramps_id')
    check(people.data.length > 0, 'un arbre est ouvert')
    const someone = people.data[0].gramps_id
    const screens = [
      ...SCREENS,
      `/person/${someone}`,
      `/tree/ancestor/${someone}`,
      '/arbre-complet',
    ]
    await page.reload()

    console.log('Le choix')
    await go(page, '/plus-outils')
    await page
      .getByRole('link', {name: /Réglages/})
      .filter({visible: true})
      .first()
      .click()
    await card.waitFor({timeout: 15000})
    await page.waitForTimeout(600)
    await card.scrollIntoViewIfNeeded()
    check((await shown()).mode === null, 'au départ, le fond d’origine')
    const widths = await card
      .locator('.sample')
      .evaluateAll(all => all.map(el => el.getBoundingClientRect().width))
    check(
      widths.length === 23 && widths.every(w => w > 80),
      '11 couleurs et 12 images à choisir'
    )
    await pick('color:ciel')
    check(
      (await shown()).surface === '#e1eef8',
      'une couleur s’applique aussitôt à toute l’application'
    )
    await pick('wallpaper:collines')
    check(
      (await shown()).image.includes('collines-light.webp'),
      'une image s’affiche aussitôt derrière les pages'
    )
    await page.waitForTimeout(500)
    await page.setViewportSize({width: 1366, height: 1180})
    await page.evaluate(() => window.scrollTo(0, 300))
    await page.waitForTimeout(600)
    await shoot('01-reglages')
    await page.setViewportSize({width: 1366, height: 768})
    await page.reload()
    await page.waitForTimeout(1500)
    check(
      (await shown()).image.includes('collines-light.webp'),
      'le choix est retrouvé à la réouverture'
    )
    await theme(true)
    check(
      (await shown()).image.includes('collines-dark.webp'),
      'l’écran sombre prend la version sombre de l’image'
    )
    await theme(false)

    console.log('Le clavier')
    await card.locator('input[value="wallpaper:collines"]').focus()
    await page.keyboard.press('ArrowRight')
    check(
      (await settings()).racinesBackground.id === 'foret',
      'les flèches passent d’une image à la suivante'
    )

    console.log('Une photo')
    const file = async (name, type, buffer) =>
      card.locator('#file').setInputFiles({name, mimeType: type, buffer})
    const photo = async (kind, w, h) =>
      file(
        `${kind}.jpg`,
        'image/jpeg',
        Buffer.from(await fakePhoto(page, kind, w, h), 'base64')
      )
    await file('texte.jpg', 'image/jpeg', Buffer.from('pas une image'))
    await waitForText(page, 'Racines n’arrive pas à lire cette image')
    check(true, 'un fichier illisible donne un message clair')
    await file('IMG_1.HEIC', '', Buffer.from('x'))
    await waitForText(page, 'format des iPhone')
    check(true, 'une photo HEIC est expliquée')
    await photo('degrade', 4000, 3000)
    await card.locator('.positions').waitFor({timeout: 20000})
    let state = await shown()
    check(
      state.mode === 'photo' && state.image.includes('blob:'),
      'la photo ajoutée devient le fond'
    )
    const size = await page.evaluate(async url => {
      const img = new Image()
      img.src = url.slice(5, -2)
      await img.decode()
      return [img.width, img.height]
    }, state.image)
    check(
      size.join() === '2560,1920',
      'la photo est réduite à la taille d’un écran, sans déformation'
    )
    await card.locator('input[value="top"]').check()
    check(
      (await shown()).position === '50% 0%',
      'on choisit la partie de la photo à garder'
    )
    await page.reload()
    await page.waitForTimeout(1500)
    state = await shown()
    check(
      state.mode === 'photo' &&
        state.image.includes('blob:') &&
        state.position === '50% 0%',
      'la photo est retrouvée à la réouverture'
    )
    await photo('petite', 640, 480)
    await waitForText(page, 'Cette photo est petite')
    check(true, 'une petite photo est signalée')
    await card.locator('button.remove').last().click()
    await page.waitForTimeout(500)
    state = await shown()
    check(
      state.mode === null && state.surface === '#f8f7f4',
      'retirer la photo affichée rend le fond d’origine'
    )
    check(
      (await card.locator('button.remove').count()) === 1,
      'l’autre photo est toujours là'
    )
    await photo('damier', 2400, 1350)
    await card.locator('.positions').waitFor()
    const checkered = (await settings()).racinesBackground

    console.log('L’impression')
    await page.emulateMedia({media: 'print'})
    const printed = await page.evaluate(() => [
      getComputedStyle(document.body, '::before').content,
      getComputedStyle(document.documentElement).getPropertyValue(
        '--racines-page-color'
      ),
    ])
    check(printed[0] === 'none' && !printed[1], 'le fond ne s’imprime pas')
    await page.emulateMedia({media: 'screen'})

    console.log('La lisibilité')
    const set = (choice, dark) => setBackground(page, choice, dark)
    const cases = [
      ['origine', {kind: 'color', id: 'ivoire'}],
      ['damier', checkered],
      ['rouge', {kind: 'custom', color: '#d01030'}],
      ['rose', {kind: 'color', id: 'rose'}],
      ['lavande', {kind: 'wallpaper', id: 'lavande'}],
      ['automne', {kind: 'wallpaper', id: 'automne'}],
    ]
    // chaque fond dans sa propre fenêtre, quatre à la fois ; le damier dans la
    // première, la seule à avoir la photo
    const results = {}
    const queue = [...cases]
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [name, choice] = next
        const own = name === 'damier' ? null : await newWindow(browser)
        const where = own ? await own.newPage() : page
        const look = await (await browser.newContext()).newPage()
        if (own) await openFirst(where, launcher.base)
        results[name] = {}
        for (const dark of [false, true]) {
          await setBackground(where, choice, dark)
          for (const screen of screens) {
            const title = `${dark ? 'sombre' : 'clair'} ${screen}`
            await go(where, screen)
            results[name][title] = {
              ...(await unreadable(where, look)),
              // un coin vide des arbres, pour voir si le fond y paraît
              corner: await where.screenshot({
                clip: {x: 420, y: 620, width: 200, height: 60},
              }),
            }
            if (process.env.TOUT)
              await where.screenshot({
                path: path.join(
                  SHOTS,
                  `z-${name}-${title.replace(/[ /]+/g, '_')}.png`
                ),
              })
          }
        }
        await own?.close()
      }
    }
    await Promise.all([1, 2, 3, 4].map(worker))
    const faults = []
    let measured = 0
    for (const [name] of cases) {
      for (const [key, {bad, count, corner}] of Object.entries(results[name])) {
        measured += count
        if (name === 'origine') continue
        const usual = new Set(results.origine[key].bad.map(b => b.text))
        bad
          .filter(b => !usual.has(b.text))
          .forEach(b =>
            faults.push(`${name} ${key} : « ${b.text} » ${b.ratio}`)
          )
        if (
          /arbre-complet|tree/.test(key) &&
          corner.equals(results.origine[key].corner)
        )
          faults.push(`${name} ${key} : le fond ne se voit pas`)
      }
    }
    faults.forEach(f => console.log(`  !!  ${f}`))
    check(measured > 5000, `${measured} textes mesurés`)
    check(
      faults.length === 0,
      'tous sont aussi lisibles que sur le fond d’origine'
    )

    console.log('Les captures')
    for (const [name, choice, dark, screen] of [
      ['02-accueil-collines', 'collines', false, '/'],
      ['03-accueil-etoiles-sombre', 'etoiles', true, '/'],
      ['04-arbre-feuillage', 'feuillage', false, `/tree/ancestor/${someone}`],
      ['05-tout-l-arbre-carte', 'carte', false, '/arbre-complet'],
      ['06-fiche-mer', 'mer', false, `/person/${someone}`],
    ]) {
      await set({kind: 'wallpaper', id: choice}, dark)
      await go(page, screen)
      await page.waitForTimeout(900)
      await shoot(name)
    }

    console.log('Aucun arbre ouvert')
    await set({kind: 'wallpaper', id: 'chene'}, false)
    await page.locator('racines-file-menu').first().click()
    await page
      .getByText('Fermer cet arbre')
      .filter({visible: true})
      .first()
      .click()
    await waitForText(page, /Vos arbres|Ouvrir un fichier/)
    await page.waitForTimeout(1200)
    check(
      (await shown()).image.includes('chene-light.webp'),
      'le fond reste quand l’arbre est fermé'
    )
    await shoot('07-aucun-arbre')
    const closed = await unreadable(page, tool)
    await set({kind: 'color', id: 'ivoire'}, false)
    const before = new Set((await unreadable(page, tool)).bad.map(b => b.text))
    const worse = closed.bad.filter(b => !before.has(b.text))
    check(
      closed.count > 5 && worse.length === 0,
      `et les textes y restent lisibles ${worse.map(b => b.text)}`
    )
    check(errors.length === 0, `aucune erreur dans la page ${errors.join()}`)
    console.log('\nTout est bon.')
  } catch (e) {
    await shoot('echec').catch(() => {})
    console.error(`\nÉCHEC : ${e.message}`)
    process.exitCode = 1
  } finally {
    await browser.close()
    await stopLauncher(launcher, dataDir)
    if (!keep) fs.rmSync(dataDir, {recursive: true, force: true})
  }
}

main()
