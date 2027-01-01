#!/usr/bin/env node
/*
Fabrique les vidéos tutoriels de Racines.

  node tools/videos/fabriquer.mjs                 toutes les vidéos
  node tools/videos/fabriquer.mjs 03 05           seulement celles-ci
  --tourner | --monter    une seule des deux moitiés
  --page                  refait seulement la page index.html
  --apercu                monte seulement une planche (rapide, sans vidéo)
  --planche               en plus, une planche d'images par vidéo (relecture)
  --sortie DOSSIER        (défaut : tools/videos/sortie)
  --travail DOSSIER       (défaut : tools/videos/travail)
  --paralleles N          (défaut : 3 ; compter 2 Go de mémoire chacun)

RACINES_APPLICATION=/chemin filme une autre copie du dépôt (une branche).

Prérequis : `cd gramps-web && npm run build`, Playwright, ffmpeg, un Python
avec gramps_webapi (RACINES_PYTHON) et un Python avec kokoro-onnx et soundfile
(RACINES_PYTHON_VOIX). Voir tools/videos/README.md.
*/

import {execFileSync, spawn} from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {PERSONNES, portraitSvg} from './lib/famille.mjs'
import {APPLICATION, ROOT, loadPlaywright, ouvrir} from './lib/racines.mjs'
import {ecrirePage} from './lib/page.mjs'
import {Tournage} from './lib/tournage.mjs'

const ICI = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const option = (nom, defaut) => {
  const i = args.indexOf(nom)
  return i > -1 ? args.splice(i, 2)[1] : defaut
}
const drapeau = nom => {
  const i = args.indexOf(nom)
  if (i > -1) args.splice(i, 1)
  return i > -1
}
const SORTIE = path.resolve(option('--sortie', path.join(ICI, 'sortie')))
const TRAVAIL = path.resolve(option('--travail', path.join(ICI, 'travail')))
const PARALLELES = Number(option('--paralleles', 3))
const seulTourner = drapeau('--tourner')
const seulePage = drapeau('--page')
const seulMonter = drapeau('--monter') || seulePage
const planche = drapeau('--planche')
const apercu = drapeau('--apercu')
const IPS = 30
const PY_VOIX = process.env.RACINES_PYTHON_VOIX || 'python3'
const VOIX = path.join(TRAVAIL, 'voix')
const empreinte = t => crypto.createHash('sha1').update(t).digest('hex').slice(0, 16)

async function enParallele(liste, n, fn) {
  const file = [...liste]
  const erreurs = []
  await Promise.all(
    Array.from({length: n}, async () => {
      while (file.length) {
        const x = file.shift()
        try {
          await fn(x)
        } catch (e) {
          erreurs.push(`${x.id} : ${e.message}`)
          console.log(`  KO  ${x.id} ${e.message}`)
        }
      }
    })
  )
  if (erreurs.length) throw new Error(`${erreurs.length} vidéo(s) en échec`)
}

// --- Tournage -------------------------------------------------------------------

// Une fonction qui n'est pas encore dans l'application filmée
const possible = sc => !sc.exige || fs.existsSync(path.join(APPLICATION, sc.exige))

async function tourner(sc) {
  const dossier = path.join(TRAVAIL, sc.id)
  fs.rmSync(dossier, {recursive: true, force: true})
  fs.mkdirSync(dossier, {recursive: true})
  const infos = {id: sc.id, numero: sc.numero, titre: sc.titre, resume: sc.resume}
  const debut = Date.now()
  if (sc.sansApplication) {
    const v = new Tournage({setDefaultTimeout() {}}, dossier, infos)
    await sc.jouer(v)
    v.finir()
  } else {
    const r = await ouvrir(sc.arbre)
    try {
      const v = new Tournage(r.page, dossier, infos)
      await sc.jouer(v, r)
      v.finir()
    } finally {
      await r.fermer()
    }
  }
  console.log(`  tournée  ${sc.id} (${Math.round((Date.now() - debut) / 1000)} s)`)
}

// --- Voix et minutage --------------------------------------------------------------

function wav(fichier) {
  const b = fs.readFileSync(fichier)
  let o = 12
  let hz = 0
  while (o < b.length) {
    const id = b.toString('ascii', o, o + 4)
    const n = b.readUInt32LE(o + 4)
    if (id === 'fmt ') hz = b.readUInt32LE(o + 12)
    if (id === 'data') {
      const d = b.subarray(o + 8, o + 8 + n)
      return {hz, son: new Int16Array(d.buffer.slice(d.byteOffset, d.byteOffset + n))}
    }
    o += 8 + n + (n % 2)
  }
  throw new Error(`son illisible : ${fichier}`)
}

function minuter(film) {
  let t = 0
  let cam = {x: 640, y: 360, z: 1}
  let curseur = [900, 560]
  let numero = 0
  let avant = null
  for (const s of film.scenes) {
    s.son = s.voix ? wav(path.join(VOIX, `${empreinte(s.voix)}.wav`)) : null
    const voix = s.son ? s.son.son.length / s.son.hz : 0
    s.debut = t
    s.retardVoix = s.type === 'titre' ? 0.5 : 0.25
    let gestes = 0
    if (s.type === 'app') {
      s.depart = {cam: {...cam}, curseur: [...curseur]}
      gestes = s.actions.reduce((n, a) => n + (a.duree ?? 0), 0)
      const jeu = Math.max(0, voix - gestes)
      let h = 0.25 + Math.min(jeu * (s.elan ?? 0.45), 3.5)
      const deb = h
      s.plan = s.actions.map(a => {
        const x = {...a, t: h}
        h += a.duree ?? 0
        if (a.type === 'zoom') cam = {x: a.centre[0], y: a.centre[1], z: a.zoom}
        if (a.type === 'curseur') curseur = a.point
        return x
      })
      s.clics = s.plan.filter(a => a.type === 'clic').map(a => a.t)
      gestes = deb + gestes
    }
    if (s.type === 'schema') {
      s.avant = avant
      avant = s.etat
    } else avant = null
    if (s.type === 'app' && s.consigne && s.compte !== false) s.numero = numero += 1
    s.duree = Math.max(voix + s.retardVoix + 0.55, gestes + 0.7, 1.5)
    if (s.type === 'retenir') s.duree += 1.2
    t += s.duree
  }
  film.duree = t
}

// Voix et petits clics sur une seule piste
function mixer(film, sortie) {
  const hz = 24000
  const piste = new Float32Array(Math.ceil((film.duree + 0.2) * hz))
  for (const s of film.scenes) {
    if (s.son) {
      if (s.son.hz !== hz) throw new Error('la voix doit être en 24 kHz')
      const o = Math.round((s.debut + s.retardVoix) * hz)
      s.son.son.forEach((v, i) => (piste[o + i] += v / 32768))
    }
    for (const c of s.clics ?? []) {
      const o = Math.round((s.debut + c) * hz)
      for (let i = 0; i < hz * 0.03; i += 1) {
        piste[o + i] += 0.16 * Math.exp(-i / 90) * Math.sin(i * 0.62)
      }
    }
  }
  const pcm = Int16Array.from(piste, v => Math.max(-1, Math.min(1, v)) * 32767)
  fs.writeFileSync(sortie, Buffer.from(pcm.buffer))
}

const horloge = t => {
  const ms = Math.round(t * 1000)
  const p = (n, l = 2) => String(n).padStart(l, '0')
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}.${p(ms % 1000, 3)}`
}

function sousTitres(film) {
  const l = ['WEBVTT', '']
  for (const s of film.scenes) {
    if (!s.voix) continue
    const phrases = s.voix.match(/[^.!?]+[.!?]+/g)?.map(x => x.trim()) ?? [s.voix]
    const voix = s.son.son.length / s.son.hz
    const total = phrases.reduce((n, p) => n + p.length, 0)
    let t = s.debut + s.retardVoix
    for (const p of phrases) {
      const d = (voix * p.length) / total
      l.push(`${horloge(t)} --> ${horloge(t + d)}`, p, '')
      t += d
    }
  }
  return l.join('\n')
}

// --- Montage ---------------------------------------------------------------------

const TYPES = {'.html': 'text/html', '.js': 'text/javascript', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2'}

async function servir(dossier, ff) {
  const serveur = http.createServer((req, res) => {
    if (req.method === 'POST') {
      const morceaux = []
      req.on('data', d => morceaux.push(d))
      req.on('end', () => {
        const fin = () => res.end('ok')
        if (ff.stdin.write(Buffer.concat(morceaux))) fin()
        else ff.stdin.once('drain', fin)
      })
      return
    }
    const [, premier, ...reste] = req.url.split('/')
    const nom = path.basename(reste.join('/'))
    let corps
    if (premier === 'plans') corps = fs.readFileSync(path.join(dossier, nom))
    else if (premier === 'fonts') corps = fs.readFileSync(path.join(ROOT, 'gramps-web', 'fonts', nom))
    else if (premier === 'portraits') {
      const i = PERSONNES.findIndex(p => p[0] === nom.replace('.svg', ''))
      corps = portraitSvg(PERSONNES[i][0], PERSONNES[i][3], i + 1)
    } else if (premier === 'montage.html' || premier === 'montage.js') {
      corps = fs.readFileSync(path.join(ICI, 'lib', premier))
    } else {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, {'Content-Type': TYPES[path.extname(nom || premier)] ?? 'text/plain'})
    res.end(corps)
  })
  await new Promise(r => serveur.listen(0, '127.0.0.1', r))
  return serveur
}

// Une image par scène, sans passer par la vidéo
async function feuille(sc, film) {
  const dossier = path.join(TRAVAIL, sc.id)
  const vues = path.join(dossier, 'vues')
  fs.rmSync(vues, {recursive: true, force: true})
  fs.mkdirSync(vues)
  const serveur = await servir(dossier)
  const browser = await loadPlaywright().chromium.launch()
  try {
    const page = await browser.newPage({viewport: {width: 960, height: 540}})
    await page.goto(`http://127.0.0.1:${serveur.address().port}/montage.html`)
    await page.waitForFunction(() => window.pret)
    await page.evaluate(f => window.preparer(f), {
      ...film,
      scenes: film.scenes.map(({son: _s, ...s}) => s),
    })
    let n = 0
    for (const s of film.scenes) {
      // juste avant le clic, puis à la fin de la scène
      const clic = s.clics?.[0]
      const instants = clic ? [s.debut + clic - 0.02, s.debut + s.duree - 0.45] : [s.debut + s.duree - 0.45]
      for (const t of instants) {
        n += 1
        await page.evaluate(x => window.vignette(x), t)
        await page.locator('canvas').screenshot({path: path.join(vues, `${String(n).padStart(3, '0')}.png`)})
      }
    }
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', path.join(vues, '%03d.png'), '-vf', `scale=800:-1,tile=4x${Math.ceil(n / 4)}`, '-frames:v', '1', '-q:v', '4', path.join(TRAVAIL, `planche-${sc.id}.jpg`)])
  } finally {
    await browser.close()
    serveur.closeAllConnections()
    serveur.close()
  }
  console.log(`  aperçu   ${sc.id} : ${Math.round(film.duree)} s`)
}

async function monter(sc) {
  const debut = Date.now()
  const dossier = path.join(TRAVAIL, sc.id)
  const film = JSON.parse(fs.readFileSync(path.join(dossier, 'film.json'), 'utf-8'))
  minuter(film)
  if (apercu) return feuille(sc, film)
  const son = path.join(dossier, 'son.pcm')
  mixer(film, son)
  fs.mkdirSync(SORTIE, {recursive: true})
  const mp4 = path.join(SORTIE, `${sc.id}.mp4`)
  fs.writeFileSync(path.join(SORTIE, `${sc.id}.vtt`), sousTitres(film))
  const ff = spawn(
    'ffmpeg',
    ['-v', 'error', '-y', '-f', 'mjpeg', '-framerate', String(IPS), '-i', '-',
      '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', son,
      '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '30', '-threads', '3', '-tune', 'animation', '-pix_fmt', 'yuv420p',
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      '-g', '300', '-af', 'loudnorm=I=-17:TP=-1.5:LRA=9', '-ar', '48000', '-c:a', 'aac', '-b:a', '64k',
      '-metadata', `title=${film.titre}`, '-metadata:s:a:0', 'language=fra',
      '-movflags', '+faststart', '-shortest', mp4],
    {stdio: ['pipe', 'inherit', 'inherit']}
  )
  const fini = new Promise((ok, ko) => ff.on('exit', c => (c ? ko(new Error(`ffmpeg ${c}`)) : ok())))
  fini.catch(() => {})
  const serveur = await servir(dossier, ff)
  const browser = await loadPlaywright().chromium.launch()
  try {
    const page = await browser.newPage()
    page.on('pageerror', e => console.log(`  montage ${sc.id} : ${e.message}`))
    await page.goto(`http://127.0.0.1:${serveur.address().port}/montage.html`)
    await page.waitForFunction(() => window.pret)
    const leger = {...film, scenes: film.scenes.map(({son: _s, ...s}) => s)}
    await page.evaluate(f => window.preparer(f), leger)
    await page.evaluate(n => window.tourner(n), IPS)
    ff.stdin.end()
    await fini
  } finally {
    await browser.close()
    serveur.closeAllConnections()
    serveur.close()
  }
  if (planche) {
    // une image vers la fin de chaque scène
    const t = film.scenes.map(s => Math.floor((s.debut + s.duree - 0.45) * IPS))
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp4, '-vf',
      `select='${t.map(n => `eq(n,${n})`).join('+')}',scale=960:-1,tile=3x${Math.ceil(t.length / 3)}`,
      '-frames:v', '1', '-q:v', '4', path.join(TRAVAIL, `planche-${sc.id}.jpg`)])
  }
  const mo = (fs.statSync(mp4).size / 1e6).toFixed(1)
  console.log(`  montée   ${sc.id} : ${Math.round(film.duree)} s, ${mo} Mo (${Math.round((Date.now() - debut) / 1000)} s de calcul)`)
  return film
}

// --- Tout --------------------------------------------------------------------------

const tous = []
for (const f of fs.readdirSync(path.join(ICI, 'scenarios')).sort()) {
  if (!f.endsWith('.mjs')) continue
  const {default: sc} = await import(pathToFileURL(path.join(ICI, 'scenarios', f)))
  tous.push({id: f.replace('.mjs', ''), numero: f.slice(0, 2).replace(/^0(?=.)/, ''), ...sc})
}
const choisis = args.length ? tous.filter(s => args.some(a => s.id.startsWith(a))) : tous
if (!choisis.length) throw new Error(`aucun scénario pour ${args.join(' ')}`)

if (!seulMonter) {
  for (const sc of choisis.filter(x => !possible(x))) console.log(`  absente de l'application : ${sc.id}`)
  await enParallele(choisis.filter(possible), PARALLELES, tourner)
}
if (!seulTourner) {
  const textes = {}
  const tournes = choisis.filter(sc => fs.existsSync(path.join(TRAVAIL, sc.id, 'film.json')))
  for (const sc of tournes) {
    const film = JSON.parse(fs.readFileSync(path.join(TRAVAIL, sc.id, 'film.json'), 'utf-8'))
    for (const s of film.scenes) if (s.voix) textes[empreinte(s.voix)] = s.voix
  }
  const liste = path.join(TRAVAIL, 'textes.json')
  fs.writeFileSync(liste, JSON.stringify(textes))
  execFileSync(PY_VOIX, [path.join(ICI, 'lib', 'voix.py'), liste, VOIX], {stdio: 'inherit'})
  if (!seulePage) await enParallele(tournes, PARALLELES, monter)
  if (!apercu) {
    // la page présente toutes les vidéos déjà montées, pas seulement celles-ci
    const films = {}
    for (const sc of tous) {
      const film = path.join(TRAVAIL, sc.id, 'film.json')
      if (!fs.existsSync(film) || !fs.existsSync(path.join(SORTIE, `${sc.id}.mp4`))) continue
      films[sc.id] = {...JSON.parse(fs.readFileSync(film, 'utf-8')), vignette: sc.vignette, cadrage: sc.cadrage}
      minuter(films[sc.id])
    }
    ecrirePage(films, SORTIE, ICI, ROOT)
    console.log(`  page     ${path.join(SORTIE, 'index.html')} (${Object.keys(films).length} vidéos)`)
  }
}
