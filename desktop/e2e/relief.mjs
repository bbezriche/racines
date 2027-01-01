#!/usr/bin/env node
/*
Le relief des boutons dans le vrai lanceur : sur chaque écran, en clair et en
sombre, chaque bouton visible est en relief (et s'enfonce quand on appuie).

  node desktop/e2e/relief.mjs [--python python3] [--captures dossier]

Un bouton plat est une erreur, sauf s'il est désactivé ou s'il fait partie des
exceptions de FLAT : les lignes des listes et des menus, les titres de colonnes
et la petite croix des champs ne sont pas dessinés comme des boutons.
*/

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  ROOT,
  api,
  arg,
  check,
  loadPlaywright,
  startLauncher,
  stopLauncher,
} from './outils.mjs'

const python = arg('--python', process.env.RACINES_PYTHON || 'python3')
const SHOTS = path.resolve(
  arg('--captures', path.join(os.tmpdir(), 'racines-captures-relief'))
)
const GEDCOM = path.join(
  ROOT,
  'tools/gedcom-bench/corpus/elie-6.2-ansi-cp1252.ged'
)

// Ce qui se clique sans être dessiné comme un bouton
const FLAT = [
  'md-menu-item',
  'md-list-item',
  'md-primary-tab',
  'md-switch',
  'md-checkbox',
  'md-radio',
  'md-input-chip',
  'md-filled-select',
  'md-outlined-select',
  '[slot="trailing-icon"]',
  'racines-theme-toggle', // la pilule a déjà son propre relief
  'racines-person-picker li',
  '.panel li',
  '.sort-header',
  '.group-toggle',
  '.tile[role], .media-list-item', // les vignettes des photos
]

const SCREENS = {
  accueil: '/',
  arbre: '/tree',
  'tout-l-arbre': '/arbre-complet',
  personnes: '/people',
  recherche: '/search',
  photos: '/medialist',
  imprimer: '/imprimer',
  'nouvelle-personne': '/new_person',
  sauvegardes: '/sauvegardes',
  'plus-outils': '/plus-outils',
  doublons: '/doublons',
  certifiees: '/certifiees',
  reunir: '/reunir',
  importer: '/importer',
  arbres: '/arbres',
  carte: '/map',
  evenements: '/events',
  'frise-du-temps': '/timeline',
  exporter: '/export',
  reglages: '/settings/user',
  taches: '/tasks',
  rapports: '/reports',
}

// Les boutons visibles et s'ils sont en relief, à travers les shadow roots
function buttons(page) {
  return page.evaluate(flat => {
    const out = []
    // des composants ont une propriété « matches » à eux
    const is = (el, sel) => Element.prototype.matches.call(el, sel)
    const inFlat = el => {
      for (let n = el; n; n = n.parentNode ?? n.host)
        if (n instanceof Element && flat.some(f => is(n, f))) return true
      return false
    }
    const walk = root => {
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) walk(el.shadowRoot)
        const isButton =
          is(el, 'button, [role="button"], a.r-tile, a.button') ||
          (is(el, 'a') && el.closest('nav'))
        if (!isButton || !el.checkVisibility() || inFlat(el)) continue
        const r = el.getBoundingClientRect()
        if (r.width < 4 || r.height < 4) continue
        if (is(el, ':disabled, [aria-disabled="true"]')) continue
        // les boutons Material dessinent leur surface à côté du bouton
        const surface =
          (el.getRootNode() instanceof ShadowRoot &&
            /^md-/.test(el.getRootNode().host.localName) &&
            el.getRootNode().querySelector('.background, .container')) ||
          el
        const style = getComputedStyle(
          surface,
          is(surface, '.icon-button, .container') ? '::before' : null
        )
        out.push({
          name: (el.ariaLabel || el.textContent).trim().slice(0, 40),
          tag: (el.getRootNode().host ?? el).localName,
          raised:
            style.boxShadow.includes('inset') &&
            style.backgroundImage.includes('gradient'),
        })
      }
    }
    walk(document.body)
    return out
  }, FLAT)
}

async function main() {
  fs.mkdirSync(SHOTS, {recursive: true})
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'racines-relief-'))
  const launcher = await startLauncher(dataDir, python)
  const browser = await loadPlaywright().chromium.launch()
  const context = await browser.newContext({
    viewport: {width: 1366, height: 768},
    deviceScaleFactor: 2,
    locale: 'fr-FR',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const flat = []
  let total = 0
  try {
    await page.goto(`${launcher.base}/`)
    await page.getByText('Passer la visite').click({timeout: 60000})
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
    const people = (await api(page, 'GET', '/api/people/?keys=gramps_id')).data
    check(people.length > 0, 'un arbre est ouvert')
    const screens = {...SCREENS, fiche: `/person/${people[0].gramps_id}`}

    for (const theme of ['light', 'dark']) {
      await page.evaluate(t => {
        const s = JSON.parse(localStorage.getItem('grampsjs_settings')) ?? {}
        localStorage.setItem(
          'grampsjs_settings',
          JSON.stringify({...s, theme: t, racinesTourDone: true})
        )
      }, theme)
      await page.goto(`${launcher.base}/`)
      await page.waitForTimeout(1500)
      for (const [name, route] of Object.entries(screens)) {
        await page.evaluate(r => {
          window.history.pushState({}, '', r)
          window.dispatchEvent(new PopStateEvent('popstate'))
          window.scrollTo(0, 0)
        }, route)
        await page.waitForTimeout(900)
        const found = await buttons(page)
        total += found.length
        check(found.length > 5, `${name} : des boutons à l'écran`)
        const bad = found.filter(b => !b.raised)
        flat.push(...bad.map(b => `${theme} ${name} : ${b.tag} « ${b.name} »`))
        await page.screenshot({path: path.join(SHOTS, `${name}-${theme}.png`)})
      }
    }

    // Sous le doigt, le bouton s'enfonce, puis ressort
    await page.goto(`${launcher.base}/`)
    const tile = page.locator('racines-view-home a.r-tile').first()
    await tile.waitFor()
    await page.waitForTimeout(800)
    const shadow = () => tile.evaluate(el => getComputedStyle(el).boxShadow)
    const before = await shadow()
    const box = await tile.boundingBox()
    await page.mouse.move(box.x + 30, box.y + 20)
    await page.mouse.down()
    await page.waitForTimeout(400)
    check((await shadow()) !== before, 'le bouton s’enfonce')
    await page.mouse.move(5, 5)
    await page.mouse.up()
    await page.waitForTimeout(400)
    check((await shadow()) === before, 'le bouton ressort')
  } finally {
    await browser.close()
    await stopLauncher(launcher, dataDir)
    fs.rmSync(dataDir, {recursive: true, force: true})
  }
  for (const line of [...new Set(flat)]) console.log(`  PLAT  ${line}`)
  for (const e of errors) console.log(`  ERREUR  ${e}`)
  check(!flat.length, `${flat.length} bouton(s) sans relief`)
  check(!errors.length, 'aucune erreur dans la page')
  console.log(`  OK  ${total} boutons en relief, en clair et en sombre`)
}

main().catch(e => {
  console.error(e.message)
  process.exit(1)
})
