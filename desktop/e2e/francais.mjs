#!/usr/bin/env node
/*
Racines doit être 100 % en français. Ce parcours ouvre chaque écran de
l'application (avec un navigateur en anglais, pour vérifier que la langue
ne dépend pas du système), en thème clair puis sombre, et relève tout texte
visible, infobulle, étiquette ou texte d'aide qui contient de l'anglais.

  node desktop/e2e/francais.mjs [--python python3] [--keep] [--rapport f.json]
                                [--captures dossier] [--serveur-anglais]
                                [--ecrans EXPRESSION]

--ecrans : seulement les écrans dont le nom répond à cette expression (par
exemple « ^fiche- »), pour vérifier une correction sans tout refaire.

--serveur-anglais : le serveur répond en anglais aux demandes de traduction
(catalogue de Gramps introuvable, comme sur certains PC) ; l'interface doit
rester en français grâce à sa copie des traductions.

Vérifie aussi que la bascule clair / sombre est là, dans le bon état, sur
chaque écran (elle sert à passer en sombre pour le second tour).

Sortie : la liste des textes anglais par écran ; code 1 s'il en reste ou si
la bascule manque. Captures 1366×768 (clair et sombre, ~200) dans le dossier
--captures (par défaut un dossier temporaire) ; une sélection est gardée dans
docs/captures/francais/.
*/

import {spawn, execSync} from 'node:child_process'
import {createRequire} from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const GEDCOM = path.join(
  ROOT,
  'tools',
  'gedcom-bench',
  'corpus',
  'elie-6.2-ansi-cp1252.ged'
)

function arg(name, fallback) {
  const i = process.argv.indexOf(name)
  return i > -1 ? process.argv[i + 1] : fallback
}
const python = arg('--python', process.env.RACINES_PYTHON || 'python3')
const rapport = arg('--rapport', null)
const only = arg('--ecrans', '') && new RegExp(arg('--ecrans', ''))
const keep = process.argv.includes('--keep')
// Pire des cas : le serveur ne trouve pas le catalogue français de Gramps et
// renvoie les textes en anglais (ce qui arrivait sur un PC Windows)
const serverEnglish = process.argv.includes('--serveur-anglais')
// ~200 captures (55 écrans, clair et sombre) : hors du dépôt par défaut
const SHOTS = path.resolve(
  arg('--captures', path.join(os.tmpdir(), 'racines-captures-francais'))
)

// Mots anglais courants qui n'existent pas (ou pas sous cette forme) en
// français. Un texte qui en contient un est signalé.
const ENGLISH = new Set(
  `the and of to with your you this that these those from for into is are
  was were be been has have had not no yes add edit delete remove new show
  hide select search settings people person family families events event
  places place sources repositories repository citations media notes note
  name names first last given surname birth death date dates marriage
  children child parents parent father mother husband wife spouse home
  back next previous save cancel close open create update change changes
  all none any some more less other others view list tree chart charts
  filter filters sort order by on off in at as or if when then there here
  user users password login logout sign account settings language theme
  dark light system default custom help about version error warning
  loading please wait try again done task tasks blog post posts map maps
  report reports export import download upload file files type types
  title description value values private public living unknown male female
  ancestors descendants generations generation relationship relationships
  timeline summary details detail options option apply reset clear copy
  link links unlink share bookmark bookmarks recent history revision
  revisions merge split find found results result page pages item items
  attribute attributes address addresses association associations tag
  tags role roles object objects reference references count total of
  which what who where how why can could should would will may must
  please only also still yet just about after before between since until
  without within over under up down left right top bottom first last
  small medium large color colour colors show hide enable disable enabled
  disabled allow allowed permission permissions owner editor member guest
  welcome hello thanks thank sorry plugin plugins board done feature
  features media upload uploads browse dashboard`.split(/\s+/)
)
// Plus les ~2 400 mots que seul l'anglais connaît, tirés des catalogues de
// Gramps et de l'interface (voir mots_anglais.py)
for (const w of JSON.parse(
  fs.readFileSync(path.join(HERE, 'mots-anglais.json'), 'utf-8')
))
  ENGLISH.add(w)

// mots identiques en français (ou noms propres), à ne pas signaler
const SAME = new Set(
  `date dates note notes type types total options option description
  version page pages photo photos format code message source sources
  citation citations global navigation zoom film album archive audio
  collection confirmation divorce immigration magazine normal ordination
  parent province religion village internet latitude longitude image
  images documentation forum action actions menu ok gedcom pdf csv ftp
  wikidata openstreetmap gramps racines elie geneanet descendants parents
  public import associations file civil association change`.split(/\s+/)
)

function englishWords(text) {
  // un chemin de fichier (« C:\\Users\\… », « /Users/… ») est une donnée
  if (/^([A-Za-z]:\\|\/)\S+$/.test(text.trim())) return []
  // un identifiant (« be865b74-4a7c-… ») aussi
  if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(text.trim()))
    return []
  // le nom d'un disque (« D:\\ Temporary Storage », « E:\\ SanDisk ») est
  // choisi par Windows ou le fabricant : une donnée, pas un texte de Racines
  const words = text
    .replace(/\b[A-Za-z]:\\.*$/, '')
    .replace(/Côte-d['’]Or/g, '') // le département
    .toLowerCase()
    .replace(/[’']/g, ' ')
    .split(/[^a-zàâäçéèêëîïôöùûüÿœæ]+/)
    .filter(Boolean)
  return words.filter(w => ENGLISH.has(w) && !SAME.has(w))
}

function loadPlaywright() {
  const require = createRequire(import.meta.url)
  try {
    return require('playwright')
  } catch {
    const globalRoot = execSync('npm root -g').toString().trim()
    return require(path.join(globalRoot, 'playwright'))
  }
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

// Textes visibles et attributs lisibles (infobulles, étiquettes, aide),
// à travers les shadow roots. Les vues inactives, cachées, sont ignorées.
async function visibleTexts(page) {
  return page.evaluate(() => {
    const out = new Set()
    const ATTRS = [
      'title',
      'aria-label',
      'placeholder',
      'label',
      'supporting-text',
      'headline',
    ]
    const seen = el => {
      try {
        return el.checkVisibility()
      } catch {
        return false
      }
    }
    const walk = root => {
      const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      while (tw.nextNode()) {
        const parent = tw.currentNode.parentElement
        const text = tw.currentNode.textContent.replace(/\s+/g, ' ').trim()
        if (!text || !parent || !seen(parent)) continue
        if (['SCRIPT', 'STYLE'].includes(parent.tagName)) continue
        // les icônes Material sont des ligatures (« arrow_back »)
        if (
          parent.closest(
            'md-icon, .material-icons, .material-symbols-outlined, mwc-icon'
          )
        )
          continue
        out.add(text)
      }
      for (const el of root.querySelectorAll('*')) {
        if (seen(el)) {
          for (const a of ATTRS) {
            const v = el.getAttribute(a)
            if (v && v.trim()) out.add(v.trim())
          }
        }
        if (el.shadowRoot) walk(el.shadowRoot)
      }
    }
    walk(document.body)
    return [...out]
  })
}

async function go(page, route) {
  await page.evaluate(r => {
    window.history.pushState({}, '', r)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, route)
  await page.waitForTimeout(1500)
}

// Clique tour à tour sur chaque onglet visible de l'écran (à travers les
// shadow roots) et relève chaque onglet.
async function visitTabs(page, record, name, theme, dialogs = false) {
  const count = await page.evaluate(() => {
    const tabs = []
    const walk = root => {
      for (const el of root.querySelectorAll('*')) {
        try {
          if (
            /^MD-(PRIMARY|SECONDARY)-TAB$/.test(el.tagName) &&
            el.checkVisibility()
          )
            tabs.push(el)
        } catch {}
        if (el.shadowRoot) walk(el.shadowRoot)
      }
    }
    walk(document.body)
    window.__racinesTabs = tabs
    return tabs.length
  })
  for (let i = 0; i < Math.min(count, 20); i++) {
    await page.evaluate(j => window.__racinesTabs[j]?.click(), i)
    await page.waitForTimeout(700)
    await record(`${name}-onglet${i + 1}`, `${theme}-${name}-onglet${i + 1}`)
    if (dialogs) await visitDialogs(page, record, `${name}-onglet${i + 1}`)
  }
  if (dialogs && count === 0) await visitDialogs(page, record, name)
}

// Ouvre chaque liste déroulante visible et relève ses choix
async function openSelects(page, record, name) {
  const count = await page.evaluate(() => {
    const selects = []
    const walk = root => {
      for (const el of root.querySelectorAll('*')) {
        try {
          if (
            /^MD-(FILLED|OUTLINED)-SELECT$/.test(el.tagName) &&
            el.checkVisibility()
          )
            selects.push(el)
        } catch {}
        if (el.shadowRoot) walk(el.shadowRoot)
      }
    }
    walk(document.body)
    window.__racinesSelects = selects
    return selects.length
  })
  for (let i = 0; i < Math.min(count, 10); i++) {
    await page.evaluate(j => {
      const el = window.__racinesSelects[j]
      el?.focus()
      el?.click()
    }, i)
    await page.waitForTimeout(700)
    await record(`${name}-liste${i + 1}`, null)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
  }
}

// En modification, ouvre tour à tour chaque fenêtre des boutons « + »,
// « crayon »… de l'onglet (ajouter un nom, un évènement, un enfant…), la
// relève puis la referme.
async function visitDialogs(page, record, name) {
  const count = await page.evaluate(() => {
    const buttons = []
    const walk = root => {
      for (const el of root.querySelectorAll('*')) {
        try {
          if (
            el.tagName === 'MD-ICON-BUTTON' &&
            el.classList.contains('edit') &&
            !el.disabled &&
            // ni « Enlever » ni « Supprimer » : on relève, on ne casse rien
            !/Enlever|Supprimer/.test(el.getAttribute('title') ?? '') &&
            el.checkVisibility()
          )
            buttons.push(el)
        } catch {}
        if (el.shadowRoot) walk(el.shadowRoot)
      }
    }
    walk(document.body)
    window.__racinesButtons = buttons
    return buttons.length
  })
  for (let i = 0; i < Math.min(count, 8); i++) {
    await page.evaluate(j => window.__racinesButtons[j]?.click(), i)
    await page.waitForTimeout(900)
    await record(`${name}-fenetre${i + 1}`, null)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)
  }
}

// Clique sur un élément visible trouvé à travers les shadow roots
async function clickDeep(page, selector) {
  return page.evaluate(sel => {
    let found = null
    const walk = root => {
      for (const el of root.querySelectorAll('*')) {
        try {
          if (!found && el.matches(sel) && el.checkVisibility()) found = el
        } catch {}
        if (el.shadowRoot) walk(el.shadowRoot)
      }
    }
    walk(document.body)
    if (found) found.click()
    return !!found
  }, selector)
}

// Le menu « Fichier » et ses fenêtres
const fileMenu = {
  async open(page) {
    await page
      .locator('racines-file-menu #button-file')
      .filter({visible: true})
      .click()
    await page.waitForTimeout(600)
  },
  async choose(page, id) {
    await this.open(page)
    await page.locator(`racines-file-menu #item-${id}`).click()
    await page.waitForTimeout(800)
  },
}

async function visitFileMenu(page, record, theme) {
  const close = async () => {
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
  }
  await fileMenu.open(page)
  await record('menu-fichier', `${theme}-menu-fichier`)
  await close()
  await fileMenu.choose(page, 'new')
  await clickDeep(page, '#save-name') // sans nom : le message
  await page.waitForTimeout(300)
  await record('fenetre-nouvel-arbre', `${theme}-fenetre-nouvel-arbre`)
  await close()
  await fileMenu.choose(page, 'rename')
  await record('fenetre-renommer-arbre', `${theme}-fenetre-renommer-arbre`)
  await close()
  await go(page, '/arbres')
  await page
    .getByRole('button', {name: /^Supprimer l’arbre/})
    .last()
    .click()
  await page.waitForTimeout(700)
  await record('fenetre-supprimer-arbre', `${theme}-fenetre-supprimer-arbre`)
  await close()
}

// L'écran sans arbre ouvert, la réunion de deux arbres et son bilan : la page
// se recharge, on finit donc par là
async function visitTrees(page, record) {
  const button = name =>
    page.getByRole('button', {name}).filter({visible: true}).first()
  await go(page, '/')
  await fileMenu.choose(page, 'close')
  await page.getByText('Aucun arbre n’est ouvert').waitFor({timeout: 30000})
  await page.waitForTimeout(1000)
  await record('arbre-ferme', 'sombre-arbre-ferme')
  await fileMenu.choose(page, 'merge')
  await page.waitForTimeout(1000)
  for (const name of ['Côté père', 'Côté mère']) {
    await page.getByRole('checkbox', {name}).click()
  }
  await record('reunir-choix', null)
  await button('Chercher les personnes en commun').click()
  await page
    .getByText('Reconnues dans les deux arbres')
    .waitFor({timeout: 30000})
  await record('reunir-verifier', 'sombre-reunir-verifier')
  await page.getByText('Ajouter une personne en commun').click()
  await page.locator('racines-person-picker input').first().fill('gar')
  await page.waitForTimeout(1200)
  await record('reunir-ajouter', 'sombre-reunir-ajouter')
  await button('Réunir les deux arbres').click()
  await page
    .getByText('Vos deux arbres sont réunis dans')
    .waitFor({timeout: 60000})
  await record('reunir-bilan', 'sombre-reunir-bilan')
}

async function api(page, endpoint) {
  return page.evaluate(async e => {
    const token = localStorage.getItem('access_token')
    const resp = await fetch(e, {
      headers: {Authorization: `Bearer ${token}`},
    })
    return resp.json()
  }, endpoint)
}

async function main() {
  fs.mkdirSync(SHOTS, {recursive: true})
  for (const f of fs.readdirSync(SHOTS)) {
    if (f.endsWith('.png')) fs.rmSync(path.join(SHOTS, f))
  }
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'racines-fr-'))
  const launcher = await startLauncher(dataDir)
  const base = launcher.info.url.replace(/\/$/, '')
  const {chromium} = loadPlaywright()
  const browser = await chromium.launch()
  const context = await browser.newContext({
    viewport: {width: 1366, height: 768},
    locale: 'en-US',
    reducedMotion: 'reduce',
  })
  // relevé des textes demandés à la traduction sans en avoir une, même ceux
  // d'un écran qui n'est pas affiché (voir GrampsjsAppStateMixin._)
  await context.addInitScript(() => {
    window.__racinesMissing = new Set()
  })
  if (serverEnglish) {
    await context.route('**/api/translations/**', async route => {
      const response = await route.fetch()
      const body = await response.json()
      const english = Array.isArray(body)
        ? body.map(t => ({...t, translation: t.original}))
        : body
      await route.fulfill({response, json: english})
    })
  }
  const page = await context.newPage()
  const missing = new Set()
  const collectMissing = async () => {
    const keys = await page
      .evaluate(() => [...(window.__racinesMissing ?? [])])
      .catch(() => [])
    keys.forEach(k => missing.add(k))
  }
  const findings = {}
  const allTexts = {}
  const errors = []
  const toggleProblems = []
  page.on('pageerror', e => errors.push(e.message))
  try {
    await page.goto(`${base}/`)
    await page.waitForTimeout(3000)
    // l'accueil avec la visite guidée, avant de la passer
    const record = async (name, shotName = name) => {
      const texts = await visibleTexts(page)
      for (const t of texts) {
        allTexts[t] = allTexts[t] || name
        const words = englishWords(t)
        if (words.length) {
          findings[t] = findings[t] || {
            mots: [...new Set(words)],
            ecrans: [],
          }
          if (!findings[t].ecrans.includes(name)) findings[t].ecrans.push(name)
        }
      }
      if (shotName)
        await page.screenshot({path: path.join(SHOTS, `${shotName}.png`)})
    }
    await record('accueil-visite')
    await page
      .getByText('Passer la visite')
      .click()
      .catch(() => {})
    await page.waitForTimeout(500)
    // un arbre avec sources, notes, médias : l'imitation ELIE
    const ged = fs.readFileSync(GEDCOM)
    await page.evaluate(
      async ([b64, name]) => {
        const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
        const form = new FormData()
        form.append('file', new Blob([bytes]), name)
        const token = localStorage.getItem('access_token')
        await fetch('/api/racines/gedcom/import', {
          method: 'POST',
          headers: {Authorization: `Bearer ${token}`},
          body: form,
        })
      },
      [ged.toString('base64'), 'elie.ged']
    )
    // un deuxième arbre, pour « Vos arbres » et « Réunir deux arbres » ; on
    // revient ensuite au premier
    const [pere, mere] = ['cote-pere', 'cote-mere'].map(f =>
      fs.readFileSync(path.join(HERE, 'arbres', `${f}.ged`), 'utf-8')
    )
    await page.evaluate(
      async files => {
        const send = async (token, url, body) => {
          const resp = await fetch(url, {
            method: 'POST',
            headers: {Authorization: `Bearer ${token}`},
            body,
          })
          if (!resp.ok) throw new Error(`${url} : ${await resp.text()}`)
          return (await resp.json()).tokens.access_token
        }
        let token = localStorage.getItem('access_token')
        const list = await fetch('/api/racines/trees', {
          headers: {Authorization: `Bearer ${token}`},
        })
        const [first] = await list.json()
        for (const [name, text] of files) {
          const form = new FormData()
          form.append('file', new Blob([text]), `${name}.ged`)
          token = await send(token, '/api/racines/trees/open-file', form)
        }
        await send(token, `/api/racines/trees/${first.id}/open`)
      },
      [
        ['Côté père', pere],
        ['Côté mère', mere],
      ]
    )
    await page.reload()
    await page.waitForTimeout(3000)
    // une personne de départ, pour que l'arbre et ses vues soient remplis
    await page.evaluate(() =>
      document
        .querySelector('gramps-js')
        ?.appState?.updateSettings({homePerson: 'I0001'}, true)
    )
    await page.reload()
    await page.waitForTimeout(3000)

    const first = async (endpoint, fallback) => {
      const data = await api(page, endpoint)
      return (Array.isArray(data) && data[0]?.gramps_id) || fallback
    }
    const ids = {
      person: await first('/api/people/?keys=gramps_id&pagesize=1', 'I0001'),
      family: await first('/api/families/?keys=gramps_id&pagesize=1', 'F0001'),
      event: await first('/api/events/?keys=gramps_id&pagesize=1', 'E0001'),
      place: await first('/api/places/?keys=gramps_id&pagesize=1', 'P0001'),
      source: await first('/api/sources/?keys=gramps_id&pagesize=1', 'S0001'),
      citation: await first(
        '/api/citations/?keys=gramps_id&pagesize=1',
        'C0001'
      ),
      repository: await first(
        '/api/repositories/?keys=gramps_id&pagesize=1',
        'R0001'
      ),
      note: await first('/api/notes/?keys=gramps_id&pagesize=1', 'N0001'),
      media: await first('/api/media/?keys=gramps_id&pagesize=1', 'O0001'),
    }
    const routes = [
      ['accueil', '/'],
      ['arbre', '/tree'],
      ['arbre-complet', '/arbre-complet'],
      ['personnes', '/people'],
      ['familles', '/families'],
      ['evenements', '/events'],
      ['lieux', '/places'],
      ['sources', '/sources'],
      ['citations', '/citations'],
      ['depots', '/repositories'],
      ['notes', '/notes'],
      ['photos', '/medialist'],
      ['recherche', '/search'],
      ['carte', '/map'],
      ['frise', '/timeline'],
      ['rapports', '/reports'],
      ['signets', '/bookmarks'],
      ['recents', '/recent'],
      ['historique', '/revisions'],
      ['taches', '/tasks'],
      ['blog', '/blog'],
      ['notifications', '/notifications'],
      ['tableau-de-bord', '/dashboard'],
      ['plus-outils', '/plus-outils'],
      ['sauvegardes', '/sauvegardes'],
      ['doublons', '/doublons'],
      ['certifiees', '/certifiees'],
      ['lieux-carte', '/lieux-carte'],
      ['imprimer', `/imprimer/${ids.person}/les-deux`],
      ['imprimer-sans-personne', '/imprimer'],
      ['import', '/importer'],
      ['ouvrir', '/ouvrir'],
      ['vos-arbres', '/arbres'],
      ['reunir', '/reunir'],
      ['export', '/export'],
      ['aide', '/help'],
      ['reglages', '/settings'],
      ['reglages-administration', '/settings/administration'],
      ['reglages-utilisateurs', '/settings/users'],
      ['reglages-extensions', '/settings/plugins'],
      ['reglages-infos', '/settings/info'],
      ['fiche-personne', `/person/${ids.person}`],
      ['fiche-famille', `/family/${ids.family}`],
      ['fiche-evenement', `/event/${ids.event}`],
      ['fiche-lieu', `/place/${ids.place}`],
      ['fiche-source', `/source/${ids.source}`],
      ['fiche-citation', `/citation/${ids.citation}`],
      ['fiche-depot', `/repository/${ids.repository}`],
      ['fiche-note', `/note/${ids.note}`],
      ['fiche-photo', `/media/${ids.media}`],
      ['nouvelle-personne', '/new_person'],
      ['nouvelle-famille', '/new_family'],
      ['nouvel-evenement', '/new_event'],
      ['nouveau-lieu', '/new_place'],
      ['nouvelle-source', '/new_source'],
      ['nouvelle-citation', '/new_citation'],
      ['nouveau-depot', '/new_repository'],
      ['nouvelle-note', '/new_note'],
      ['nouvelle-photo', '/new_media'],
      ['nouvelle-tache', '/new_task'],
    ].filter(([name]) => !only || only.test(name))
    for (const theme of ['clair', 'sombre']) {
      if (theme === 'sombre') {
        // la vraie bascule de la barre du haut, comme l'utilisatrice
        await page.locator('racines-theme-toggle button').first().click()
        await page.waitForTimeout(500)
      }
      const wanted = theme === 'sombre' ? 'dark' : 'light'
      for (const [name, route] of routes) {
        await go(page, route)
        await record(name, `${theme}-${name}`)
        // la bascule est là sur chaque écran, dans le bon état
        const toggle = page
          .locator('racines-theme-toggle button')
          .filter({visible: true})
        const state = (await toggle.count())
          ? await toggle.first().getAttribute('data-theme')
          : null
        if (state !== wanted)
          toggleProblems.push(
            `${theme}-${name} : bascule ${state ?? 'absente'}`
          )
        if (theme === 'clair') {
          await visitTabs(page, record, name, theme)
          // formulaires : listes déroulantes (types d'évènement, de lieu…)
          // et options cachées de la date
          if (name.startsWith('nouv')) {
            await openSelects(page, record, name)
            const more = page
              .getByText("Plus d'options")
              .filter({visible: true})
            if (await more.count()) {
              await more.first().click()
              await page.waitForTimeout(600)
              await record(`${name}-options`, null)
              await openSelects(page, record, `${name}-options`)
            }
          }
          // le clic droit sur une bulle et ses fenêtres
          if (name === 'arbre') {
            const tools = page
              .locator('racines-bubble-tools')
              .filter({has: page.locator('#menu')})
            const choose = async id => {
              await page
                .locator('.person-card')
                .filter({visible: true})
                .first()
                .click({button: 'right'})
              await page.locator('#menu').filter({visible: true}).waitFor()
              if (!id) return
              await tools.locator(`#${id}`).click()
              await page.waitForTimeout(1200)
            }
            await choose()
            await record('bulle-menu', `${theme}-bulle-menu`)
            await page.keyboard.press('Escape')
            for (const [id, screen] of [
              ['edit', 'bulle-modifier'],
              ['choose-content', 'bulle-contenu'],
              ['remove', 'personne-supprimer'],
            ]) {
              await choose(id)
              await record(screen, `${theme}-${screen}`)
              if (id === 'edit') await openSelects(page, record, screen)
              await page.keyboard.press('Escape')
              await page.waitForTimeout(500)
            }
          }
          // l'arbre entier : panneau d'une personne, puis de plusieurs
          if (name === 'arbre-complet') {
            const find = page.getByRole('combobox', {
              name: 'Trouver une personne',
            })
            const visit = async label => {
              await find.fill('a')
              await page.waitForTimeout(300)
              await record(`${name}-recherche`, null)
              for (let i = 0; i < label.length; i++)
                await page.keyboard.press('ArrowDown')
              await page.keyboard.press('Enter')
              await page.waitForTimeout(900)
              await record(`${name}-${label}`, `${theme}-${name}-${label}`)
            }
            await visit('une')
            await page
              .getByText('Choisir plusieurs personnes')
              .filter({visible: true})
              .first()
              .click()
            await visit('deux')
            const map = await page.locator('#page').boundingBox()
            await page.mouse.move(map.x + 30, map.y + map.height / 2)
            await page.waitForTimeout(300)
            await record(`${name}-echelle`, `${theme}-${name}-echelle`)
          }
          // fiches : le mode modification et ses onglets
          if (name.startsWith('fiche-')) {
            if (await clickDeep(page, 'md-fab')) {
              await page.waitForTimeout(1000)
              await record(`${name}-modifier`, `${theme}-${name}-modifier`)
              await visitTabs(page, record, `${name}-modifier`, theme, true)
            }
            await page.keyboard.press('Escape')
          }
        }
      }
      // menus de la barre du haut
      await go(page, '/')
      if (
        await clickDeep(
          page,
          'md-filled-button.add-button, #add-button, [aria-label="Ajouter"]'
        )
      ) {
        await page.waitForTimeout(600)
        await record('menu-ajouter', `${theme}-menu-ajouter`)
        await page.keyboard.press('Escape')
      }
      await visitFileMenu(page, record, theme)
      if (theme === 'clair') {
        // menu du compte (réglages, déconnexion…)
        if (
          await clickDeep(
            page,
            'grampsjs-settings-menu md-icon-button, #button-settings'
          )
        ) {
          await page.waitForTimeout(600)
          await record('menu-compte', null)
          await page.keyboard.press('Escape')
        }
        // filtres d'une liste
        await go(page, '/people')
        const filtrer = page.getByText('Filtrer').filter({visible: true})
        if (await filtrer.count()) {
          await filtrer.first().click()
          await page.waitForTimeout(800)
          await record('personnes-filtres', `${theme}-personnes-filtres`)
          await openSelects(page, record, 'personnes-filtres')
          await page.keyboard.press('Escape')
        }
        // personnaliser l'arbre
        await go(page, '/tree')
        const perso = page.getByText('Personnaliser').filter({visible: true})
        if (await perso.count()) {
          await perso.first().click()
          await page.waitForTimeout(800)
          await record('arbre-personnaliser', `${theme}-arbre-personnaliser`)
          await openSelects(page, record, 'arbre-personnaliser')
          await page.keyboard.press('Escape')
        }
      }
      // les onglets de l'arbre
      await go(page, '/tree')
      for (const tab of [
        'Arbre des descendants',
        'Sablier',
        'Graphique relationnel',
        'Roue',
        'Durées de vie',
      ]) {
        const el = page.getByText(tab).filter({visible: true}).first()
        if (await el.count()) {
          await el.click()
          await page.waitForTimeout(1500)
          await record(
            `arbre-${tab}`,
            `${theme}-arbre-${tab.replace(/\s+/g, '-')}`
          )
        }
      }
    }
    await collectMissing()
    await visitTrees(page, record)
  } finally {
    await collectMissing()
    await browser.close()
    await stopLauncher(launcher, dataDir)
    if (!keep) fs.rmSync(dataDir, {recursive: true, force: true})
  }
  for (const key of missing) {
    const words = englishWords(key)
    if (words.length && !findings[key])
      findings[key] = {
        mots: [...new Set(words)],
        ecrans: ['(sans traduction)'],
      }
  }
  const list = Object.entries(findings).sort(
    (a, b) => b[1].ecrans.length - a[1].ecrans.length
  )
  for (const [text, info] of list) {
    console.log(
      `  EN  « ${text.slice(0, 120)} » (${info.mots.join(', ')}) — ${info.ecrans
        .slice(0, 4)
        .join(', ')}${info.ecrans.length > 4 ? '…' : ''}`
    )
  }
  console.log(`\n${list.length} texte(s) en anglais.`)
  if (errors.length) console.log('Erreurs JS :', errors.slice(0, 10))
  if (rapport) {
    fs.writeFileSync(rapport, JSON.stringify(Object.fromEntries(list), null, 1))
    fs.writeFileSync(
      rapport.replace(/\.json$/, '-tous.json'),
      JSON.stringify(allTexts, null, 1)
    )
  }
  if (toggleProblems.length)
    console.log('Bascule clair/sombre :', toggleProblems)
  if (list.length || toggleProblems.length) process.exitCode = 1
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
