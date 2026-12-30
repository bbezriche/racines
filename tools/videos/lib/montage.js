/*
Le montage : dessine chaque image du film (1920×1080) à partir du tournage et
des durées de la voix. Tourne dans Chromium ; piloté par fabriquer.mjs.
*/
const L = 1920
const H = 1080
const FEN = {x: 160, y: 34, w: 1600, h: 900, r: 20}
const K = FEN.w / 1280
const C = {
  papier: '#f4f0e6', papier2: '#e7e6d6', vert: '#2c5b4a', vertFonce: '#1d4035',
  vertClair: '#dfe7e1', rouille: '#c4551f', encre: '#23211d', gris: '#6a665d',
  homme: '#3f8f78', femme: '#c98350', blanc: '#ffffff',
}
const ctx = document.getElementById('c').getContext('2d', {alpha: false})
const images = new Map()
let film

const borne = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const doux = t => { t = borne(t); return t * t * t * (t * (t * 6 - 15) + 10) }
const sortie = t => 1 - (1 - borne(t)) ** 3
const rebond = t => { t = borne(t); return 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2 }
const mix = (a, b, t) => a + (b - a) * t
const police = (t, g = 500) => { ctx.font = `${g} ${t}px Inter` }

function charger(src) {
  if (!images.has(src)) {
    images.set(src, (async () => {
      const img = new Image()
      img.src = src
      await img.decode()
      return createImageBitmap(img)
    })())
  }
  return images.get(src)
}

function rr(x, y, w, h, r) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}

function lignes(texte, largeur) {
  const out = []
  let l = ''
  // les guillemets et les signes doubles ne restent jamais seuls
  texte = texte.replace(/« /g, '«\u00a0').replace(/ ([»:;?!])/g, '\u00a0$1')
  for (const mot of texte.split(' ')) {
    const essai = l ? `${l} ${mot}` : mot
    if (l && ctx.measureText(essai).width > largeur) { out.push(l); l = mot } else l = essai
  }
  out.push(l)
  return out
}

function fond() {
  const g = ctx.createLinearGradient(0, 0, L, H)
  g.addColorStop(0, C.papier)
  g.addColorStop(1, C.papier2)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, L, H)
}

// Le bandeau du bas : numéro et consigne
function bandeau(numero, texte, a) {
  if (!texte) return
  ctx.save()
  ctx.globalAlpha = a
  ctx.translate(0, (1 - a) * 16)
  let t = 42
  police(t, 650)
  while (ctx.measureText(texte).width > 1500) { t -= 1; police(t, 650) }
  const w = ctx.measureText(texte).width + (numero ? 84 : 0)
  let x = (L - w) / 2
  const y = 1004
  if (numero) {
    ctx.fillStyle = C.vert
    ctx.beginPath(); ctx.arc(x + 30, y, 31, 0, 7); ctx.fill()
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    police(34, 700); ctx.fillText(numero, x + 30, y + 2)
    x += 84
  }
  police(t, 650)
  ctx.fillStyle = C.encre; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
  ctx.fillText(texte, x, y + 2)
  ctx.restore()
}

function avancee(p) {
  ctx.fillStyle = '#0000000f'; ctx.fillRect(0, H - 8, L, 8)
  ctx.fillStyle = C.vert; ctx.fillRect(0, H - 8, L * p, 8)
}

function curseur(x, y, appui) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(2.5 - appui * 0.35, 2.5 - appui * 0.35)
  ctx.shadowColor = '#0006'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4
  ctx.beginPath()
  ctx.moveTo(0, 0); ctx.lineTo(0, 17); ctx.lineTo(4.2, 13.2); ctx.lineTo(7, 19.6)
  ctx.lineTo(9.8, 18.4); ctx.lineTo(7, 12.2); ctx.lineTo(12.6, 12.2); ctx.closePath()
  ctx.fillStyle = '#111'; ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.lineWidth = 1.5; ctx.strokeStyle = '#fff'; ctx.lineJoin = 'round'; ctx.stroke()
  ctx.restore()
}

// --- Scènes filmées -----------------------------------------------------------

function camera(cam) {
  // garde l'image dans la fenêtre
  const z = cam.z
  const cx = borne(cam.x, 640 / z, 1280 - 640 / z)
  const cy = borne(cam.y, 360 / z, 720 - 360 / z)
  return {z, cx, cy}
}

const versFenetre = (cam, x, y) => [
  FEN.x + FEN.w / 2 + (x - cam.cx) * cam.z * K,
  FEN.y + FEN.h / 2 + (y - cam.cy) * cam.z * K,
]

async function sceneApp(s, t, echelle = 1) {
  const e = etatApp(s, t)
  const cam = camera(e.cam)
  ctx.save()
  ctx.shadowColor = '#1d403538'; ctx.shadowBlur = 46; ctx.shadowOffsetY = 16
  ctx.fillStyle = '#fff'; rr(FEN.x, FEN.y, FEN.w, FEN.h, FEN.r); ctx.fill()
  ctx.restore()
  ctx.save()
  rr(FEN.x, FEN.y, FEN.w, FEN.h, FEN.r); ctx.clip()
  const [x0, y0] = versFenetre(cam, 0, 0)
  const w = 1280 * cam.z * K
  const h = 720 * cam.z * K
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(await charger(`/plans/${e.avant}`), x0, y0, w, h)
  if (e.fondu > 0 && e.apres !== e.avant) {
    ctx.globalAlpha = e.fondu
    ctx.drawImage(await charger(`/plans/${e.apres}`), x0, y0, w, h)
    ctx.globalAlpha = 1
  }
  if (e.cadre && e.cadreA > 0) {
    const [x, y, cw, ch] = e.cadre
    const [a, b] = versFenetre(cam, x, y)
    const m = (1 - e.cadreA) * 26
    ctx.globalAlpha = e.cadreA
    // liseré blanc : le cadre reste visible sur la barre rouille de l'application
    rr(a - m, b - m, cw * cam.z * K + 2 * m, ch * cam.z * K + 2 * m, 16)
    ctx.shadowColor = '#c4551f66'; ctx.shadowBlur = 18
    ctx.lineWidth = 15; ctx.strokeStyle = C.blanc; ctx.stroke()
    ctx.shadowColor = 'transparent'
    ctx.lineWidth = 7; ctx.strokeStyle = C.rouille; ctx.stroke()
    ctx.globalAlpha = 1; ctx.shadowColor = 'transparent'
  }
  const [px, py] = versFenetre(cam, ...e.curseur)
  if (e.onde > 0 && e.onde < 1) {
    ctx.globalAlpha = 1 - e.onde
    ctx.beginPath(); ctx.arc(px, py, 14 + 62 * sortie(e.onde), 0, 7)
    ctx.lineWidth = 14; ctx.strokeStyle = C.blanc; ctx.stroke()
    ctx.lineWidth = 8; ctx.strokeStyle = C.rouille; ctx.stroke()
    ctx.globalAlpha = 1
  }
  curseur(px, py, e.appui)
  ctx.restore()
}

// L'état de l'écran à l'instant t, en rejouant les actions
function etatApp(s, t) {
  const e = {
    cam: {...s.depart.cam}, curseur: [...s.depart.curseur], avant: s.image,
    apres: s.image, fondu: 0, cadre: null, cadreA: 0, onde: 0, appui: 0,
  }
  for (const a of s.plan) {
    if (t < a.t) break
    const d = t - a.t
    if (a.type === 'image') {
      e.avant = e.apres; e.apres = a.image
      e.fondu = a.fondu ? doux(d / a.fondu) : 1
      if (e.fondu >= 1) e.avant = a.image
    } else if (a.type === 'zoom') {
      const p = doux(d / 0.95)
      e.cam = {x: mix(e.cam.x, a.centre[0], p), y: mix(e.cam.y, a.centre[1], p), z: mix(e.cam.z, a.zoom, p)}
    } else if (a.type === 'curseur') {
      const p = doux(d / a.duree)
      e.curseur = [mix(e.curseur[0], a.point[0], p), mix(e.curseur[1], a.point[1], p)]
    } else if (a.type === 'cadre') {
      if (a.cadre) { e.cadre = a.cadre; e.cadreA = sortie(d / 0.45) } else e.cadreA *= 1 - sortie(d / 0.2)
    } else if (a.type === 'clic') {
      e.onde = borne(d / 0.6)
      e.appui = d < 0.2 ? Math.sin((d / 0.2) * Math.PI) : 0
    }
  }
  return e
}

// --- Le dessin animé de l'arbre ------------------------------------------------

/*
état : {noeuds: {id: {nom, sous, x, y, sexe, portrait, ton, taille}}, liens: [[a, b]],
bandes: [{y, h, texte, ton}], fleche: {x, y1, y2, texte}, note}
Un nœud présent dans deux états glisse de l'un à l'autre ; un nouveau pousse.
*/
async function sceneSchema(s, t) {
  const p = doux(t / 0.9)
  const av = s.avant ?? {noeuds: {}, liens: [], bandes: []}
  const ap = s.etat
  for (const [liste, a] of [[av.bandes ?? [], 1 - p], [ap.bandes ?? [], p]]) {
    for (const [i, b] of liste.entries()) {
      const garde = (av.bandes ?? []).some(x => x.texte === b.texte) && (ap.bandes ?? []).some(x => x.texte === b.texte)
      const alpha = garde ? (liste === ap.bandes ? 1 : 0) : liste === ap.bandes ? doux((t - 0.25 * i) / 0.7) : a
      if (alpha <= 0) continue
      ctx.globalAlpha = alpha
      ctx.fillStyle = {vert: '#d3e2d8', ocre: '#f0ddc6', blanc: '#ffffffb0'}[b.ton ?? 'blanc']
      rr(110, b.y - b.h / 2, 1700, b.h, 26); ctx.fill()
      ctx.fillStyle = b.ton === 'ocre' ? '#8a4a1c' : C.vert
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; police(33, 700)
      const ls = b.texte.split('\n')
      ls.forEach((l, j) => ctx.fillText(l, 146, b.y + (j - (ls.length - 1) / 2) * 42))
      ctx.globalAlpha = 1
    }
  }
  const pos = {}
  let rang = 0
  for (const [id, n] of Object.entries(ap.noeuds)) {
    const o = av.noeuds[id]
    if (o) pos[id] = {...n, x: mix(o.x, n.x, p), y: mix(o.y, n.y, p), a: 1, k: mix(o.taille ?? 1, n.taille ?? 1, p), pale: mix(o.pale ?? 0, n.pale ?? 0, p)}
    else {
      const q = (t - 0.35 - 0.28 * rang) / 0.65
      rang += 1
      pos[id] = {...n, a: borne(q * 2), k: (n.taille ?? 1) * (q <= 0 ? 0 : rebond(q)), pale: n.pale ?? 0}
    }
  }
  for (const [id, o] of Object.entries(av.noeuds)) if (!ap.noeuds[id]) pos[id] = {...o, a: 1 - p, k: o.taille ?? 1, pale: o.pale ?? 0}
  const cle = l => l.join('>')
  const anciens = new Set((av.liens ?? []).map(cle))
  for (const l of ap.liens ?? []) {
    const [a, b] = l.map(i => pos[i])
    if (!a || !b) continue
    const pousse = anciens.has(cle(l)) ? 1 : doux((t - 0.5 - 0.2 * rang) / 0.7) * Math.min(a.a, b.a)
    if (pousse <= 0) continue
    const pale = Math.max(a.pale, b.pale)
    ctx.globalAlpha = 1 - pale * 0.75
    ctx.strokeStyle = l[2] || (ap.accents ?? []).includes(cle(l)) ? C.rouille : '#8d9c90'
    ctx.lineWidth = 6; ctx.lineCap = 'round'
    if (Math.abs(a.y - b.y) < 5) {
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(mix(a.x, b.x, pousse), a.y); ctx.stroke()
    } else {
      // du bas du parent (ou du milieu du couple) au haut de l'enfant
      const c = a.couple && pos[a.couple] ? (a.x + pos[a.couple].x) / 2 : a.x
      const y1 = a.couple ? a.y : a.y + 70 * a.k
      const y2 = b.y - 74 * b.k
      const ym = b.y - 118
      const total = Math.abs(ym - y1) + Math.abs(b.x - c) + Math.abs(y2 - ym)
      ctx.setLineDash([total * pousse, 9999])
      ctx.beginPath(); ctx.moveTo(c, y1); ctx.lineTo(c, ym); ctx.lineTo(b.x, ym); ctx.lineTo(b.x, y2); ctx.stroke()
      ctx.setLineDash([])
    }
    ctx.globalAlpha = 1
  }
  for (const n of Object.values(pos)) {
    if (n.a <= 0 || n.k <= 0) continue
    ctx.save()
    ctx.globalAlpha = n.a * (1 - n.pale * 0.7)
    ctx.translate(n.x, n.y); ctx.scale(n.k, n.k)
    ctx.shadowColor = '#1d403530'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 6
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, 70, 0, 7); ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.save(); ctx.beginPath(); ctx.arc(0, 0, 62, 0, 7); ctx.clip()
    if (n.portrait) ctx.drawImage(await charger(`/portraits/${n.portrait}`), -62, -62, 124, 124)
    else {
      ctx.fillStyle = '#fbeee4'; ctx.fillRect(-62, -62, 124, 124)
      ctx.fillStyle = C.rouille; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      police(70, 600); ctx.fillText(n.signe ?? '+', 0, 4)
    }
    ctx.restore()
    ctx.lineWidth = n.ton === 'accent' ? 9 : 6
    ctx.strokeStyle = n.ton === 'accent' ? C.rouille : n.sexe === 'F' ? C.femme : C.homme
    ctx.beginPath(); ctx.arc(0, 0, 66, 0, 7); ctx.stroke()
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    police(30, 700)
    const w = Math.max(ctx.measureText(n.nom).width, 60) + 34
    const y = 96
    ctx.fillStyle = n.ton === 'accent' ? C.rouille : C.vertFonce
    rr(-w / 2, y - 24, w, 48, 24); ctx.fill()
    ctx.fillStyle = '#fff'; ctx.fillText(n.nom, 0, y + 1)
    if (n.sous) {
      police(27, 600); ctx.fillStyle = n.ton === 'accent' ? C.rouille : C.gris
      ctx.fillText(n.sous, 0, y + 46)
    }
    ctx.restore()
  }
}

// --- Cartons -------------------------------------------------------------------

async function sceneTitre(s, t) {
  // un petit arbre pousse à droite
  const cx = 1450
  const pts = [[cx, 830, 'I11'], [cx - 170, 560, 'I8'], [cx + 170, 560, 'I9'], [cx - 250, 290, 'I6'], [cx - 85, 290, 'I7'], [cx + 170, 290, null]]
  const liens = [[0, 1], [0, 2], [1, 3], [1, 4], [2, 5]]
  ctx.lineCap = 'round'
  for (const [i, [a, b]] of liens.entries()) {
    const q = doux((t - 0.35 - 0.16 * i) / 0.6)
    if (q <= 0 || !pts[b][2]) continue
    ctx.strokeStyle = '#9db1a3'; ctx.lineWidth = 9
    const [x1, y1] = pts[a]; const [x2, y2] = pts[b]; const ym = (y1 + y2) / 2
    const tot = Math.abs(ym - y1) * 2 + Math.abs(x2 - x1)
    ctx.setLineDash([tot * q, 9999]); ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1, ym); ctx.lineTo(x2, ym); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([])
  }
  for (const [i, [x, y, id]] of pts.entries()) {
    const q = (t - 0.15 - 0.2 * i) / 0.6
    if (q <= 0 || !id) continue
    const r = (i ? 78 : 104) * rebond(q)
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, r + 9, 0, 7); ctx.fill()
    ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.clip()
    ctx.drawImage(await charger(`/portraits/${id}.svg`), x - r, y - r, 2 * r, 2 * r); ctx.restore()
  }
  const a = sortie(t / 0.7)
  ctx.globalAlpha = a
  const x = 150 - (1 - a) * 40
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'
  police(34, 650); ctx.fillStyle = C.vert
  ctx.fillText(film.numero ? `Racines · Vidéo ${film.numero}` : 'Racines', x, 330)
  police(92, 750); ctx.fillStyle = C.encre
  const ls = lignes(film.titre, 900)
  ls.forEach((l, i) => ctx.fillText(l, x, 450 + i * 106))
  const b = sortie((t - 0.5) / 0.7)
  ctx.globalAlpha = b
  police(40, 450); ctx.fillStyle = C.gris
  lignes(film.resume, 850).forEach((l, i) => ctx.fillText(l, x, 450 + ls.length * 106 + 6 + i * 56))
  ctx.globalAlpha = 1
}

async function sceneRetenir(s, t, duree) {
  const a = sortie(t / 0.6)
  ctx.globalAlpha = a
  ctx.save()
  ctx.shadowColor = '#1d403530'; ctx.shadowBlur = 50; ctx.shadowOffsetY = 16
  ctx.fillStyle = '#fff'; rr(260, 130 + (1 - a) * 40, 1400, 820, 36); ctx.fill()
  ctx.restore()
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
  police(62, 750); ctx.fillStyle = C.vert; ctx.fillText('À retenir', 360, 240)
  const n = s.lignes.length
  const pas = Math.min(165, 600 / n)
  for (const [i, l] of s.lignes.entries()) {
    const q = sortie((t - 0.5 - (i * (duree - 2.2)) / n) / 0.5)
    if (q <= 0) continue
    ctx.globalAlpha = q
    const y = 370 + i * pas
    ctx.fillStyle = C.vert; ctx.beginPath(); ctx.arc(396, y, 34, 0, 7); ctx.fill()
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; police(36, 700); ctx.fillText(i + 1, 396, y + 2)
    ctx.textAlign = 'left'; ctx.fillStyle = C.encre; police(43, 550)
    const ls = lignes(l, 1120)
    ls.forEach((x, j) => ctx.fillText(x, 460 + (1 - q) * 24, y + 2 + (j - (ls.length - 1) / 2) * 52))
  }
  ctx.globalAlpha = 1
}

// --- Image ----------------------------------------------------------------------

const T = 0.35 // fondu entre deux sortes de scènes

async function dessiner(t) {
  const i = Math.max(0, film.scenes.findLastIndex(s => t >= s.debut))
  const s = film.scenes[i]
  const d = t - s.debut
  fond()
  if (s.type === 'app') await sceneApp(s, d)
  else if (s.type === 'schema') await sceneSchema(s, d)
  else if (s.type === 'titre') await sceneTitre(s, d)
  else await sceneRetenir(s, d, s.duree)
  if (s.consigne) {
    const pareil = film.scenes[i - 1]?.consigne === s.consigne
    bandeau(s.numero, s.consigne, pareil ? 1 : sortie(d / 0.45))
  }
  // voile papier au changement de sorte de scène
  const change = o => !o || o.type !== s.type
  let voile = 0
  if (change(film.scenes[i - 1])) voile = Math.max(voile, 1 - d / T)
  if (change(film.scenes[i + 1])) voile = Math.max(voile, 1 - (s.duree - d) / T)
  if (voile > 0) {
    ctx.globalAlpha = doux(voile); ctx.fillStyle = C.papier; ctx.fillRect(0, 0, L, H - 8); ctx.globalAlpha = 1
  }
  avancee(t / film.duree)
}

window.preparer = async f => {
  film = f
  await document.fonts.load('600 40px Inter')
  await document.fonts.ready
}

window.vignette = async t => { await dessiner(t); return canvasJpeg(0.9) }

async function canvasJpeg(q) {
  const b = await new Promise(r => ctx.canvas.toBlob(r, 'image/jpeg', q))
  return b
}

// Dessine toutes les images et les envoie, dans l'ordre, au serveur
window.tourner = async ips => {
  const total = Math.round(film.duree * ips)
  let envoi = Promise.resolve()
  let courant = null
  for (let n = 0; n < total; n += 1) {
    const t = n / ips
    await dessiner(t)
    const b = await canvasJpeg(0.94)
    await envoi
    envoi = fetch('/image', {method: 'POST', body: b})
    // libère les plans passés
    const i = film.scenes.findLastIndex(s => t >= s.debut)
    if (i !== courant) {
      courant = i
      for (const k of images.keys()) {
        if (k.startsWith('/plans/') && !film.scenes.slice(Math.max(0, i)).some(s => s.image && (`/plans/${s.image}` === k || s.actions.some(a => `/plans/${a.image}` === k)))) {
          images.get(k).then(x => x.close()); images.delete(k)
        }
      }
    }
  }
  await envoi
}
window.pret = true
