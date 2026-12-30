#!/usr/bin/env node
/*
« Imprimer une branche », dans le vrai lanceur et un vrai navigateur, sur un
gros arbre réel (royal92.ged, 3 010 personnes).

  node desktop/e2e/impression.mjs [--python python3] [--keep]

Mêmes prérequis que scenario_v01.mjs, plus poppler (pdftotext, pdfinfo) pour
relire le PDF s'il est installé. Vérifie : l'accès depuis l'arbre et depuis
une fiche, l'aperçu, les générations par page, les personnes vivantes
masquées par défaut dans l'aperçu, le PDF et la page imprimée, le fichier
enregistré, et que l'aperçu et le PDF disent la même chose. Captures dans
docs/captures/impression/.
*/

import {spawn, spawnSync, execSync} from 'node:child_process'
import {createRequire} from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const SHOTS = path.join(ROOT, 'docs', 'captures', 'impression')
const GEDCOM = path.join(ROOT, 'tools', 'gedcom-bench', 'reel', 'royal92.ged')

function arg(name, fallback) {
  const i = process.argv.indexOf(name)
  return i > -1 ? process.argv[i + 1] : fallback
}
const python = arg('--python', process.env.RACINES_PYTHON || 'python3')
const keep = process.argv.includes('--keep')

function loadPlaywright() {
  const require = createRequire(import.meta.url)
  try {
    return require('playwright')
  } catch {
    const globalRoot = execSync('npm root -g').toString().trim()
    return require(path.join(globalRoot, 'playwright'))
  }
}

function check(condition, message) {
  if (!condition) throw new Error(message)
  console.log(`  OK  ${message}`)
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

async function go(page, route) {
  await page.evaluate(r => {
    window.history.pushState({}, '', r)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, route)
}

async function main() {
  fs.mkdirSync(SHOTS, {recursive: true})
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'racines-impression-'))
  const launcher = await startLauncher(dataDir)
  const base = launcher.info.url.replace(/\/$/, '')
  const {chromium} = loadPlaywright()
  const browser = await chromium.launch()
  const context = await browser.newContext({
    viewport: {width: 1366, height: 768},
    locale: 'en-US',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  let shots = 0
  const shoot = name => {
    shots += 1
    return page.screenshot({
      path: path.join(SHOTS, `${String(shots).padStart(2, '0')}-${name}.png`),
    })
  }
  const view = page.locator('racines-view-print')
  const count = view.locator('.count')
  // l'aperçu est prêt : plus de travail en cours, et une feuille dessinée
  const ready = async () => {
    await page.waitForTimeout(300)
    await view.locator('.sheets[aria-busy="false"]').waitFor({timeout: 30000})
    await view.locator('.sheet svg').first().waitFor({timeout: 30000})
  }
  const sheetText = () =>
    view
      .locator('.sheet svg text')
      .evaluateAll(all => all.map(t => t.textContent).join('\n'))
  try {
    await page.goto(`${base}/`)
    await page.getByText('Passer la visite').click({timeout: 30000})
    await page.evaluate(
      async b64 => {
        const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
        const form = new FormData()
        form.append('file', new Blob([bytes]), 'royal92.ged')
        await fetch('/api/racines/gedcom/import', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${localStorage.getItem('access_token')}`,
          },
          body: form,
        })
      },
      fs.readFileSync(GEDCOM).toString('base64')
    )
    const find = name =>
      page.evaluate(async n => {
        const r = await fetch(
          '/api/people/?profile=self&keys=gramps_id,profile&locale=fr',
          {
            headers: {
              Authorization: `Bearer ${localStorage.getItem('access_token')}`,
            },
          }
        )
        return (await r.json()).find(p => p.profile.name_given === n).gramps_id
      }, name)
    const william = await find('William Arthur Philip')
    const victoria = await find('Victoria')
    await page.reload()

    // depuis l'arbre
    await go(page, `/tree/ancestor/${william}`)
    await page.locator('#btn-print').click({timeout: 30000})
    await ready()
    check(
      page.url().endsWith(`/imprimer/${william}/ancetres`),
      "le bouton « Imprimer » de l'arbre ouvre l'écran, sur la même personne"
    )
    let text = await sheetText()
    check(text.includes('Personne vivante'), 'les vivants sont masqués')
    check(
      !/William Arthur|Charles Philip|Diana|1982|1948/i.test(text),
      'aucun nom de personne vivante dans l’aperçu'
    )
    await shoot('ancetres-vivants-masques')

    await view.locator('#generations').selectOption('5')
    await view.locator('#more').click()
    await ready()
    check(
      (await view.locator('#per-page').textContent()) === '5' &&
        (await count.textContent()).startsWith('1 page,'),
      '5 générations par page : tout tient sur une feuille'
    )
    const columns = await view
      .locator('.sheet svg')
      .first()
      .locator('rect[stroke]')
      .evaluateAll(all => new Set(all.map(r => r.getAttribute('x'))).size)
    check(columns === 5, 'la feuille montre bien 5 générations')
    await shoot('cinq-generations-par-page')

    for (let i = 0; i < 3; i++) await view.locator('#less').click()
    await ready()
    check(
      Number((await count.textContent()).match(/^\d+/)[0]) > 1,
      '2 générations par page : la branche se répartit sur plusieurs feuilles'
    )
    await shoot('deux-generations-par-page')

    // toute la descendance de Victoria, dans un PDF
    await go(page, `/person/${victoria}`)
    await page
      .getByRole('button', {name: 'Imprimer sa branche'})
      .filter({visible: true})
      .first()
      .click({timeout: 30000})
    await ready()
    await view.locator('input[value="descendants"]').check()
    await view.locator('#generations').selectOption('0')
    await view.locator('#more').click()
    await view.locator('#more').click()
    await ready()
    await shoot('descendants-toute-la-branche')
    const pages = Number((await count.textContent()).match(/^\d+/)[0])
    check(pages > 10, `toute la descendance de Victoria : ${pages} pages`)
    // un renvoi mène à sa page
    await view.locator('.sheet svg text[data-page]').first().click()
    await page.waitForTimeout(400)
    check(
      (await view
        .locator('.sheets')
        .evaluate(el => el.scrollTop)) > 200,
      'un clic sur un renvoi mène à la page indiquée'
    )
    await shoot('renvoi-suivi')

    const waiting = page.waitForEvent('download')
    await view.locator('#save').click()
    const download = await waiting
    check(
      download.suggestedFilename() === 'Descendants-de-HANOVER-Victoria.pdf',
      `nom du fichier : ${download.suggestedFilename()}`
    )
    const pdf = path.join(dataDir, 'branche.pdf')
    await download.saveAs(pdf)
    check(
      fs.readFileSync(pdf).subarray(0, 5).toString() === '%PDF-',
      'le fichier est un PDF'
    )
    await view.getByText('dossier Téléchargements').waitFor()
    await shoot('pdf-enregistre')
    if (spawnSync('pdftotext', ['-v']).status !== null) {
      const info = execSync(`pdfinfo "${pdf}"`).toString()
      check(
        Number(info.match(/Pages:\s+(\d+)/)[1]) === pages,
        'le PDF a autant de pages que l’aperçu'
      )
      const words = s => s.replace(/\s+/g, ' ').trim()
      const first = words(
        execSync(`pdftotext -f 1 -l 1 -layout "${pdf}" -`).toString()
      )
      await view.locator('.sheets').evaluate(el => (el.scrollTop = 0))
      await view.locator('.sheet[data-i="0"] svg').waitFor()
      const items = await view
        .locator('.sheet[data-i="0"] svg text')
        .evaluateAll(all => all.map(t => t.textContent))
      const lost = items.filter(t => !first.includes(words(t)))
      check(
        items.length > 20 && lost.length === 0,
        `tout le texte de l'aperçu est dans le PDF ${lost.slice(0, 3)}`
      )
    }

    // « Imprimer » : les feuilles seules, à leur taille, dans une page à part
    await page.evaluate(() => {
      const create = document.createElement.bind(document)
      window.racinesPrinted = 0
      document.createElement = (...args) => {
        const el = create(...args)
        if (args[0] === 'iframe') {
          queueMicrotask(() => {
            if (el.contentWindow)
              el.contentWindow.print = () => (window.racinesPrinted += 1)
          })
        }
        return el
      }
    })
    await view.locator('#print').click()
    await page.waitForFunction(() => window.racinesPrinted === 1)
    const markup = await page.evaluate(
      () =>
        document.getElementById('racines-print-frame').contentDocument
          .documentElement.outerHTML
    )
    const paper = await context.newPage()
    await paper.goto(`${base}/fonts/fonts.css`)
    await paper.setContent(markup)
    await paper.evaluate(() => document.fonts.ready)
    const printed = path.join(dataDir, 'imprimante.pdf')
    await paper.pdf({path: printed, preferCSSPageSize: true})
    await paper.close()
    if (spawnSync('pdfinfo', ['-v']).status !== null) {
      const info = execSync(`pdfinfo "${printed}"`).toString()
      check(
        Number(info.match(/Pages:\s+(\d+)/)[1]) === pages,
        'l’imprimante reçoit une feuille par page, sans page blanche'
      )
      check(/A4/.test(info), 'sur du A4')
    }
    if (keep) fs.copyFileSync(printed, path.join(os.tmpdir(), 'imprimante.pdf'))
    if (keep) fs.copyFileSync(pdf, path.join(os.tmpdir(), 'branche.pdf'))

    await view.locator('#more').click()
    await ready()
    await view.locator('input[value="portrait"]').check()
    await ready()
    await view.getByText('par page au plus sur cette feuille').waitFor()
    check(true, 'feuille debout : le maximum lisible est expliqué')
    await shoot('feuille-debout')
    await page.locator('racines-theme-toggle button').first().click()
    await page.waitForTimeout(500)
    await shoot('ecran-sombre')
    check(errors.length === 0, `aucune erreur dans la page ${errors}`)
    console.log('Impression : tout est vérifié.')
  } catch (error) {
    await shoot('ECHEC').catch(() => {})
    console.error(`  KO  ${error.message}`, errors)
    process.exitCode = 1
  } finally {
    await browser.close()
    await stopLauncher(launcher, dataDir)
    if (!keep) fs.rmSync(dataDir, {recursive: true, force: true})
  }
}

main()
