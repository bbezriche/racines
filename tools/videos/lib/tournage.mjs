/*
Le tournage : chaque scénario joue les vraies actions dans le vrai Racines et
note ce qui se passe (images, curseur, clics, zooms). Aucune durée n'est fixée
ici : c'est le montage qui cale les actions sur la voix.
*/

import fs from 'node:fs'
import path from 'node:path'
import {ECRAN} from './racines.mjs'

const pause = ms => new Promise(r => setTimeout(r, ms))

export class Tournage {
  constructor(page, dossier, infos) {
    this.page = page
    this.dossier = dossier
    this.n = 0
    this.derniere = null
    this.film = {...infos, scenes: []}
    this.scene = null
    page.setDefaultTimeout(10000)
  }

  // --- Scènes ----------------------------------------------------------------

  // Une étape filmée dans Racines. consigne : la ligne écrite en bas de
  // l'image ; voix : ce qui est dit ; jouer : les actions.
  async etape(consigne, voix, jouer = async () => {}, options = {}) {
    this.scene = {type: 'app', consigne, voix, actions: [], ...options}
    this.film.scenes.push(this.scene)
    if (!this.derniere) await this.capturer()
    this.scene.image = this.derniere
    try {
      await jouer(this)
    } catch (e) {
      await this.page
        .screenshot({path: path.join(this.dossier, 'ECHEC.png'), scale: 'css'})
        .catch(() => {})
      throw new Error(`« ${consigne} » : ${e.message}`)
    }
  }

  // Dessin animé de l'arbre (voir montage.html)
  schema(consigne, voix, etat) {
    this.film.scenes.push({type: 'schema', consigne, voix, etat})
  }

  titre(voix) {
    this.film.scenes.push({type: 'titre', voix})
  }

  retenir(voix, lignes) {
    this.film.scenes.push({type: 'retenir', voix, lignes})
  }

  // --- Images ----------------------------------------------------------------

  // Attend que l'écran ne bouge plus
  async stable(max = 6000) {
    const fin = Date.now() + max
    let avant = null
    let pareil = 0
    while (Date.now() < fin) {
      const img = await this.page.screenshot({
        type: 'jpeg',
        quality: 40,
        scale: 'css',
      })
      pareil = avant && img.equals(avant) ? pareil + 1 : 0
      if (pareil >= 2) return
      avant = img
      await pause(120)
    }
  }

  async capturer(fondu = 0.28, duree = fondu) {
    this.n += 1
    const nom = `${String(this.n).padStart(4, '0')}.jpg`
    await this.page.screenshot({
      path: path.join(this.dossier, nom),
      type: 'jpeg',
      quality: 93,
    })
    this.derniere = nom
    if (this.scene) this.scene.actions.push({type: 'image', image: nom, fondu, duree})
    return nom
  }

  // Prépare l'écran suivant hors caméra, puis fondu
  async voir(fn, fondu = 0.5) {
    if (fn) await fn(this.page)
    await this.stable()
    await this.capturer(fondu)
  }

  // --- Gestes ----------------------------------------------------------------

  async boite(cible) {
    if (Array.isArray(cible)) {
      const [x, y, w = 0, h = 0] = cible
      return {x: x - w / 2, y: y - h / 2, width: w, height: h}
    }
    if ('width' in cible) return cible
    await cible.waitFor({state: 'visible'})
    // un bouton ou un champ Material : on entoure le composant entier
    const b = await cible.evaluate(e => {
      let n = e
      for (let h = e.getRootNode().host; h; h = h.getRootNode().host) {
        if (!h.tagName.startsWith('MD-')) break
        n = h
      }
      const r = n.getBoundingClientRect()
      return {x: r.x, y: r.y, width: r.width, height: r.height}
    })
    const hors =
      b.y + b.height / 2 < 0 ||
      b.y + b.height / 2 > ECRAN.height ||
      b.x + b.width / 2 > ECRAN.width
    if (hors) throw new Error('élément hors de l’écran : utiliser defilerVers')
    return b
  }

  cadre(b, marge = 6) {
    return [b.x - marge, b.y - marge, b.width + 2 * marge, b.height + 2 * marge]
  }

  // Le curseur va sur l'élément, qui s'entoure d'un trait
  async pointer(cible, {zoom = 1.45, entoure = true, duree = 0.9} = {}) {
    if (cible.waitFor) {
      // un élément plus bas dans la page : on y descend d'abord
      await cible.waitFor({state: 'visible'})
      const {y, height} = await cible.boundingBox()
      if (y + height / 2 < 70 || y + height / 2 > ECRAN.height - 40) {
        if (y > 0) await this.defilerVers(cible)
      }
    }
    const b = await this.boite(cible)
    const point = [b.x + b.width / 2, b.y + b.height / 2]
    if (zoom) this.scene.actions.push({type: 'zoom', centre: point, zoom})
    if (entoure) this.scene.actions.push({type: 'cadre', cadre: this.cadre(b)})
    this.scene.actions.push({type: 'curseur', point, duree})
    await this.page.mouse.move(point[0], point[1])
    return point
  }

  montrer(cible, options = {}) {
    return this.pointer(cible, options)
  }

  async clic(cible, {fondu = 0.28, garder = false, apres, rester = garder, ...options} = {}) {
    const [x, y] = await this.pointer(cible, options)
    this.scene.actions.push({type: 'pause', duree: 0.35}, {type: 'clic', duree: 0.25})
    await this.page.mouse.click(x, y)
    if (apres) await apres()
    await this.stable()
    if (!garder) this.scene.actions.push({type: 'cadre', cadre: null})
    if (!rester) this.scene.actions.push({type: 'zoom', centre: [640, 360], zoom: 1})
    await this.capturer(fondu, rester ? fondu : 0.95)
  }

  // Un clic montré, mais pas joué : il ouvrirait une fenêtre de Windows
  // Pose la souris sur un point de l'écran, sans cliquer
  async survoler(x, y, {zoom = 1.3, attente = 900} = {}) {
    this.scene.actions.push({type: 'curseur', point: [x, y], duree: 0.9})
    await this.page.mouse.move(x - 3, y, {steps: 6})
    await this.page.mouse.move(x, y)
    await pause(attente)
    await this.stable()
    await this.capturer(0.25, 0.4)
    if (zoom) this.scene.actions.push({type: 'zoom', centre: [x, y], zoom})
  }

  async clicSansEffet(cible, options = {}) {
    await this.pointer(cible, options)
    this.scene.actions.push(
      {type: 'pause', duree: 0.35},
      {type: 'clic', duree: 0.4},
      {type: 'cadre', cadre: null},
      {type: 'zoom', centre: [640, 360], zoom: 1}
    )
  }

  // Entoure sans cliquer ; null efface
  async entourer(cible, {zoom, duree = 0.8} = {}) {
    const b = cible && (await this.boite(cible))
    if (b && zoom) {
      this.scene.actions.push({
        type: 'zoom',
        centre: [b.x + b.width / 2, b.y + b.height / 2],
        zoom,
      })
    }
    this.scene.actions.push({type: 'cadre', cadre: b && this.cadre(b), duree})
  }

  attendre(duree) {
    this.scene.actions.push({type: 'pause', duree})
  }

  large() {
    this.scene.actions.push({type: 'zoom', centre: [640, 360], zoom: 1, duree: 0.6})
  }

  async taper(cible, texte, options = {}) {
    await this.clic(cible, {garder: true, ...options})
    for (const c of texte) {
      await this.page.keyboard.type(c)
      await this.capturer(0, 0.12)
    }
    await this.stable(options.stable ?? 2500)
    this.scene.actions.push({type: 'cadre', cadre: null})
    await this.capturer(0.2)
  }

  // Fait défiler jusqu'à ce que l'élément soit à la hauteur voulue
  async defilerVers(cible, {y = 380, pas = 14, sur = [760, 420]} = {}) {
    await cible.waitFor({state: 'attached'})
    const b = await cible.boundingBox()
    const total = b.y + b.height / 2 - y
    if (Math.abs(total) < 30) return
    await this.page.mouse.move(...sur)
    this.scene.actions.push(
      {type: 'zoom', centre: [640, 360], zoom: 1},
      {type: 'curseur', point: sur, duree: 0.5}
    )
    let fait = 0
    for (let i = 1; i <= pas; i += 1) {
      const t = i / pas
      const vise = total * t * t * (3 - 2 * t)
      await this.page.mouse.wheel(0, vise - fait)
      fait = vise
      await pause(60)
      await this.capturer(0, 0.06)
    }
    await this.stable(2500)
    await this.capturer(0.1)
  }

  // La fenêtre « Ouvrir » de Windows n'appartient pas à la page : on la
  // dessine par-dessus la dernière image, puis on donne le fichier à Racines.
  async choisirFichier(entree, {fichiers, choisi, chemin, dossier = 'Images'}) {
    const fond = fs.readFileSync(path.join(this.dossier, this.derniere))
    const autre = await this.page.context().newPage()
    const page = this.page
    await autre.setContent(fenetreOuvrir({fond, fichiers, dossier}))
    this.page = autre
    await this.stable()
    await this.capturer(0.35)
    await this.clic(autre.locator(`[data-nom="${choisi}"]`))
    await this.clic(autre.locator('#ouvrir'))
    this.page = page
    await autre.close()
    await entree.setInputFiles(chemin)
    await pause(600)
    await this.stable()
    await this.capturer(0.35)
  }

  finir() {
    fs.writeFileSync(
      path.join(this.dossier, 'film.json'),
      JSON.stringify(this.film, null, 1)
    )
    return this.film
  }
}

function fenetreOuvrir({fond, fichiers, dossier}) {
  const cases = fichiers
    .map(
      f => `<button data-nom="${f.nom}" class="f">${
        f.image
          ? `<span class="v" style="background-image:url('${f.image}')"></span>`
          : `<span class="v doc">${f.ext ?? ''}</span>`
      }<span>${f.nom}</span></button>`
    )
    .join('')
  return `<!doctype html><meta charset="utf-8"><style>
  body{margin:0;width:1280px;height:720px;font:15px "Segoe UI",Inter,sans-serif;color:#1c1c1c;
    background:url(data:image/jpeg;base64,${fond.toString('base64')}) 0 0/1280px 720px}
  .w{position:absolute;left:240px;top:110px;width:800px;height:490px;background:#fff;border-radius:9px;
    box-shadow:0 24px 70px #0007,0 0 0 1px #0002;display:flex;flex-direction:column;overflow:hidden}
  .t{padding:11px 16px;background:#f3f3f3;display:flex;justify-content:space-between}
  .c{padding:10px 16px;border-bottom:1px solid #e4e4e4;color:#444}
  .m{flex:1;display:flex}.g{width:150px;border-right:1px solid #e4e4e4;padding:12px 8px;line-height:2.2}
  .g b{display:block;background:#dcebf9;border-radius:5px;padding:0 10px;font-weight:500}.g span{display:block;padding:0 10px}
  .l{flex:1;display:flex;flex-wrap:wrap;gap:12px;padding:18px;align-content:flex-start}
  .f{border:1px solid transparent;background:none;border-radius:6px;width:140px;padding:10px 6px;font:inherit;display:flex;flex-direction:column;align-items:center;gap:8px}
  .f.on{background:#cce4f7;border-color:#99c9ef}
  .v{width:104px;height:104px;background-size:cover;border-radius:4px;display:block}
  .doc{background:#eef2ee;border:1px solid #cdd8cf;display:grid;place-items:center;font-weight:600;color:#2c5b4a;font-size:20px;box-sizing:border-box}
  .p{padding:14px 16px;background:#f3f3f3;display:flex;gap:10px;align-items:center;justify-content:flex-end}
  .n{flex:1;border:1px solid #bbb;background:#fff;border-radius:4px;padding:6px 10px;height:20px}
  .p button{font:inherit;padding:7px 26px;border-radius:5px;border:1px solid #c4c4c4;background:#fff}#ouvrir{background:#0067c0;color:#fff;border-color:#0067c0}
  </style><div class="w"><div class="t"><span>Ouvrir</span><span>✕</span></div><div class="c">Ce PC › ${dossier}</div>
  <div class="m"><div class="g">${['Bureau', 'Documents', 'Images', 'Téléchargements']
    .map(d => (d === dossier ? `<b>${d}</b>` : `<span>${d}</span>`))
    .join('')}</div><div class="l">${cases}</div></div>
  <div class="p"><span>Nom du fichier :</span><span class="n"></span><button id="ouvrir">Ouvrir</button><button>Annuler</button></div></div>
  <script>for(const b of document.querySelectorAll('.f'))b.onclick=()=>{document.querySelectorAll('.f').forEach(x=>x.classList.remove('on'));b.classList.add('on');document.querySelector('.n').textContent=b.dataset.nom}</script>`
}
