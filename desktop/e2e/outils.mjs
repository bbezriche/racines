/*
Outils communs des scénarios de bout en bout : le vrai lanceur, Playwright,
le texte visible à travers les shadow roots.
*/

import {spawn, execSync} from 'node:child_process'
import {createRequire} from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

export const HERE = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(HERE, '..', '..')

export function loadPlaywright() {
  const require = createRequire(import.meta.url)
  try {
    return require('playwright')
  } catch {
    const globalRoot = execSync('npm root -g').toString().trim()
    return require(path.join(globalRoot, 'playwright'))
  }
}

export function arg(name, fallback) {
  const i = process.argv.indexOf(name)
  return i > -1 ? process.argv[i + 1] : fallback
}

// appDir : dossier « app » assemblé, sinon le lanceur et l'interface du dépôt
export async function startLauncher(dataDir, python, appDir) {
  const serverFile = path.join(dataDir, 'cache', 'run', 'serveur.json')
  fs.rmSync(serverFile, {force: true})
  const proc = spawn(
    python,
    [
      path.join(appDir ?? path.join(ROOT, 'desktop'), 'racines_launcher.py'),
      '--headless',
      '--no-update-check',
      '--data-dir',
      dataDir,
      '--frontend-dir',
      appDir
        ? path.join(appDir, 'frontend')
        : path.join(ROOT, 'gramps-web', 'dist'),
      '--port',
      '0',
    ],
    {stdio: ['ignore', 'pipe', 'pipe']}
  )
  let log = ''
  proc.stdout.on('data', d => (log += d))
  proc.stderr.on('data', d => (log += d))
  const deadline = Date.now() + 180000
  while (!fs.existsSync(serverFile)) {
    if (proc.exitCode !== null) {
      throw new Error(`le lanceur s'est arrêté :\n${log}`)
    }
    if (Date.now() > deadline) throw new Error('le lanceur ne démarre pas')
    await new Promise(r => setTimeout(r, 300))
  }
  const info = JSON.parse(fs.readFileSync(serverFile, 'utf-8'))
  return {proc, base: info.url.replace(/\/$/, ''), log: () => log}
}

export async function stopLauncher(launcher, dataDir) {
  const stop = path.join(dataDir, 'cache', 'run', 'arreter')
  fs.mkdirSync(path.dirname(stop), {recursive: true})
  fs.writeFileSync(stop, '1')
  await new Promise(resolve => {
    if (launcher.proc.exitCode !== null) {
      resolve()
      return
    }
    const timer = setTimeout(() => {
      launcher.proc.kill()
      resolve()
    }, 60000)
    launcher.proc.on('exit', () => {
      // sans quoi node attendrait la minute entière avant de se terminer
      clearTimeout(timer)
      resolve()
    })
  })
}

export function check(condition, message) {
  if (!condition) throw new Error(message)
}

// Texte visible de la page, à travers les shadow roots (les vues inactives
// de Gramps Web restent dans la page, cachées : on les ignore)
export async function pageText(page) {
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

export async function waitForText(page, text, timeout = 30000) {
  const deadline = Date.now() + timeout
  let body = ''
  for (;;) {
    // la page peut être en train de se recharger (changement d'arbre)
    body = await pageText(page).catch(() => '')
    if (typeof text === 'string' ? body.includes(text) : text.test(body)) {
      return body
    }
    if (Date.now() > deadline) {
      throw new Error(
        `texte attendu absent : ${text}\n    page : ${body.slice(0, 600)}`
      )
    }
    await new Promise(r => setTimeout(r, 200))
  }
}

export function button(page, name) {
  return page.getByRole('button', {name}).filter({visible: true}).first()
}

export async function api(page, method, endpoint, body) {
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
