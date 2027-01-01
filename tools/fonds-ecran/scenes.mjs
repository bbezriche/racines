/*
Les fonds d'écran de Racines, dessinés par programme : chaque scène rend le
SVG d'une image de 2560 × 1440, en version claire et en version sombre. Le
hasard est toujours le même (graine fixe) : relancer l'outil redonne les mêmes
images. Aucune image extérieure, donc aucun droit à demander.
*/

const W = 2560
const H = 1440

// Un hasard qui se répète à l'identique (mulberry32)
function alea(graine) {
  let a = graine
  return (min = 0, max = 1) => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return min + (((t ^ (t >>> 14)) >>> 0) / 4294967296) * (max - min)
  }
}

const n = v => Math.round(v * 10) / 10

function rvb(hex) {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
}

function melange(a, b, t) {
  const [x, y] = [rvb(a), rvb(b)]
  return `#${x
    .map((v, i) =>
      Math.round(v + (y[i] - v) * t)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`
}

function degrade(id, couleurs, attributs = 'x1="0" y1="0" x2="0" y2="1"') {
  const arrets = couleurs.map(
    ([place, couleur, opacite = 1]) =>
      `<stop offset="${place}" stop-color="${couleur}" stop-opacity="${opacite}"/>`
  )
  return `<linearGradient id="${id}" ${attributs}>${arrets.join(
    ''
  )}</linearGradient>`
}

function halo(id, couleur, force = 1) {
  return `<radialGradient id="${id}"><stop offset="0" stop-color="${couleur}" stop-opacity="${force}"/><stop offset="1" stop-color="${couleur}" stop-opacity="0"/></radialGradient>`
}

const plein = fond => `<rect width="${W}" height="${H}" fill="${fond}"/>`

// Une ligne de crête : somme de quelques ondes, fermée par le bas
function crete(r, y, hauteur, longueur) {
  const ondes = [1, 2.1, 4.3, 8.7].map((f, i) => ({
    f: (f * Math.PI * 2) / longueur,
    a: hauteur / 2 ** i,
    p: r(0, Math.PI * 2),
  }))
  return x => y + ondes.reduce((s, {f, a, p}) => s + Math.sin(x * f + p) * a, 0)
}

function sousLaCourbe(courbe, pas = 20) {
  let d = `M0 ${H}`
  for (let x = 0; x <= W; x += pas) d += `L${x} ${n(courbe(x))}`
  return `${d}L${W} ${H}Z`
}

function collines(sombre) {
  const r = alea(7)
  const ciel = sombre
    ? ['#0f1f2b', '#1d3742', '#3b5550']
    : ['#bfdbe3', '#e6ece0', '#f8e7c9']
  const loin = sombre ? '#33504f' : '#bdd2c6'
  const pres = sombre ? '#0c1a16' : '#4f7f66'
  const brume = sombre ? '#4c6a66' : '#fbf3df'
  let defs =
    degrade('ciel', [
      [0, ciel[0]],
      [0.45, ciel[1]],
      [0.75, ciel[2]],
    ]) + halo('soleil', sombre ? '#cfe0d8' : '#fff6da', sombre ? 0.35 : 0.95)
  let corps = plein('url(#ciel)')
  corps += `<circle cx="1830" cy="520" r="620" fill="url(#soleil)"/>`
  corps += `<circle cx="1830" cy="520" r="74" fill="${
    sombre ? '#dfe9e2' : '#fffaf0'
  }" opacity="${sombre ? 0.8 : 0.9}"/>`
  const rangs = 7
  for (let i = 0; i < rangs; i++) {
    const t = i / (rangs - 1)
    const c = crete(r, 690 + t * 560, 34 + t * 46, 1700 - t * 300)
    const teinte = melange(loin, pres, t ** 1.15)
    defs += degrade(
      `c${i}`,
      [
        [0, teinte],
        [1, melange(teinte, brume, 0.55)],
      ],
      `gradientUnits="userSpaceOnUse" x1="0" y1="${n(
        640 + t * 540
      )}" x2="0" y2="${n(980 + t * 620)}"`
    )
    corps += `<path d="${sousLaCourbe(c)}" fill="url(#c${i})"/>`
  }
  return {defs, corps}
}

function sapin(x, base, h, r) {
  const etages = 9
  const larg = h * 0.21
  let gauche = ''
  let droite = ''
  for (let i = 1; i <= etages; i++) {
    const t = i / etages
    const y = base - h + h * 0.94 * t
    const l = larg * t ** 0.85 * r(0.85, 1.12)
    gauche += `L${n(x - l)} ${n(y)}L${n(x - l * 0.45)} ${n(y - h * 0.018)}`
    droite = `L${n(x + l * 0.45)} ${n(y - h * 0.018)}L${n(x + l)} ${n(
      y
    )}${droite}`
  }
  return `M${n(x)} ${n(base - h)}${gauche}L${n(x - h * 0.012)} ${base + 60}L${n(
    x + h * 0.012
  )} ${base + 60}${droite}Z`
}

function foret(sombre) {
  const r = alea(21)
  const haut = sombre ? '#15262a' : '#dfe9e6'
  const bas = sombre ? '#32484a' : '#f4f3ea'
  const loin = sombre ? '#2c4344' : '#c3d5cf'
  const pres = sombre ? '#08110f' : '#3f6a5b'
  let defs =
    degrade('ciel', [
      [0, haut],
      [0.7, bas],
    ]) + halo('lueur', sombre ? '#7d9c98' : '#ffffff', sombre ? 0.35 : 0.9)
  let corps = `${plein(
    'url(#ciel)'
  )}<ellipse cx="900" cy="560" rx="1100" ry="520" fill="url(#lueur)"/>`
  const rangs = 5
  for (let i = 0; i < rangs; i++) {
    const t = i / (rangs - 1)
    const sol = crete(r, 840 + t * 480, 30 + 30 * t, 1900)
    const h = 210 + t * 430
    const teinte = melange(loin, pres, t ** 1.2)
    let d = ''
    for (let x = -40; x < W + 60; x += h * r(0.13, 0.3)) {
      d += sapin(x, sol(x) + 30, h * r(0.55, 1.12), r)
    }
    defs += degrade(
      `f${i}`,
      [
        [0, teinte],
        [1, melange(teinte, bas, 0.72 - t * 0.35)],
      ],
      `gradientUnits="userSpaceOnUse" x1="0" y1="${n(
        860 + t * 480 - h * 0.7
      )}" x2="0" y2="${n(1010 + t * 560)}"`
    )
    // le sol à part : réunis dans un seul tracé, sol et sapins se trouent
    corps += `<path d="${d}" fill="url(#f${i})"/><path d="${sousLaCourbe(
      sol
    )}" fill="url(#f${i})"/>`
  }
  return {defs, corps}
}

function mer(sombre) {
  const r = alea(5)
  const c = sombre
    ? {
        ciel: ['#101a30', '#27355a', '#6a5470'],
        eau: ['#3a3e60', '#0c1526'],
        astre: '#f3dfc8',
        sable: '#151c2b',
      }
    : {
        ciel: ['#a9d2e6', '#dcecee', '#fde6cf'],
        eau: ['#bfe0e2', '#5fa6b8'],
        astre: '#fffaf0',
        sable: '#f3e3c6',
      }
  const defs =
    degrade('ciel', [
      [0, c.ciel[0]],
      [0.6, c.ciel[1]],
      [1, c.ciel[2]],
    ]) +
    degrade('eau', [
      [0, c.eau[0]],
      [1, c.eau[1]],
    ]) +
    halo('astre', c.astre, sombre ? 0.5 : 1)
  const horizon = 780
  let corps = `<rect width="${W}" height="${horizon}" fill="url(#ciel)"/><rect y="${horizon}" width="${W}" height="${
    H - horizon
  }" fill="url(#eau)"/>`
  corps += `<circle cx="760" cy="640" r="560" fill="url(#astre)"/><circle cx="760" cy="640" r="66" fill="${c.astre}" opacity=".92"/>`
  // l'eau repasse devant le halo, puis les reflets
  corps += `<rect y="${horizon}" width="${W}" height="${
    H - horizon
  }" fill="url(#eau)" opacity=".82"/>`
  for (let i = 0; i < 520; i++) {
    const t = r() ** 1.5
    const y = horizon + 6 + t * (H - horizon - 190)
    const ecart = 40 + t * 330
    const proche = i < 300
    const x = proche ? 760 + (r() + r() - 1) * ecart : r(0, W)
    const l = (18 + t * 120) * r(0.4, 1.2)
    corps += `<rect x="${n(x - l / 2)}" y="${n(y)}" width="${n(l)}" height="${n(
      1.5 + t * 4
    )}" rx="2" fill="${c.astre}" opacity="${n(
      (proche ? 0.6 : 0.2) * r(0.3, 1)
    )}"/>`
  }
  const plage = crete(r, 1310, 26, 2600)
  corps += `<path d="${sousLaCourbe(x => plage(x) - 16)}" fill="${
    c.astre
  }" opacity="${sombre ? 0.22 : 0.75}"/>`
  corps += `<path d="${sousLaCourbe(plage)}" fill="${c.sable}"/>`
  return {defs, corps}
}

function lavande(sombre) {
  const r = alea(33)
  const c = sombre
    ? {
        ciel: ['#171a35', '#3a3358', '#7a5a6e'],
        mont: '#2a2848',
        clair: '#5b4c86',
        fonce: '#1a1633',
        terre: '#231d38',
      }
    : {
        ciel: ['#c9dcf2', '#ece4f0', '#fde5d4'],
        mont: '#b9b9dd',
        clair: '#b9a3dc',
        fonce: '#7f67b5',
        terre: '#d9cfc0',
      }
  const defs =
    degrade('ciel', [
      [0, c.ciel[0]],
      [0.6, c.ciel[1]],
      [1, c.ciel[2]],
    ]) + halo('soleil', sombre ? '#f4c9b0' : '#fff7ea', sombre ? 0.4 : 1)
  const horizon = 690
  let corps = `<rect width="${W}" height="${horizon + 10}" fill="url(#ciel)"/>`
  corps += `<circle cx="1280" cy="650" r="620" fill="url(#soleil)"/>`
  const m = crete(r, 600, 46, 1500)
  corps += `<path d="${sousLaCourbe(m)}" fill="${c.mont}" opacity=".6"/>`
  const m2 = crete(r, 650, 24, 1100)
  corps += `<path d="${sousLaCourbe(m2)}" fill="${c.mont}"/>`
  corps += `<rect y="${horizon}" width="${W}" height="${H}" fill="${c.terre}"/>`
  // les rangs, qui partent tous du même point de l'horizon
  const fuite = 1280
  for (let i = -15; i <= 15; i++) {
    const bas = fuite + i * 330
    const demi = 125
    corps += `<path d="M${n(fuite + i * 22 - 7)} ${horizon}L${n(
      bas - demi
    )} ${H}L${n(bas + demi)} ${H}L${n(
      fuite + i * 22 + 7
    )} ${horizon}Z" fill="${melange(c.clair, c.fonce, 0.55)}"/>`
  }
  const brins = []
  for (let i = 0; i < 9000; i++) {
    const t = r() ** 1.7
    const rang = Math.floor(r(-15, 16))
    const y = horizon + t * (H - horizon + 40)
    const centre = fuite + rang * (22 + 308 * t)
    const x = centre + (r() + r() - 1) * (8 + 130 * t)
    if (x < -20 || x > W + 20) continue
    brins.push({x, y, t, h: 4 + 46 * t, c: r()})
  }
  brins.sort((a, b) => a.y - b.y)
  for (const b of brins) {
    corps += `<ellipse cx="${n(b.x)}" cy="${n(b.y - b.h / 2)}" rx="${n(
      1.2 + b.t * 6
    )}" ry="${n(b.h / 2)}" fill="${melange(
      c.fonce,
      c.clair,
      b.c
    )}" opacity=".85"/>`
  }
  return {defs, corps}
}

// Une feuille, pointe en haut, tige à l'origine
function feuille(l, large = 0.32) {
  const w = l * large
  return `M0 0C${n(-w)} ${n(-l * 0.25)} ${n(-w * 0.9)} ${n(-l * 0.72)} 0 ${n(
    -l
  )}C${n(w * 0.9)} ${n(-l * 0.72)} ${n(w)} ${n(-l * 0.25)} 0 0Z`
}

function rameau(r, x, y, angle, long, couleurs, nervure) {
  let s = `<g transform="translate(${n(x)} ${n(y)}) rotate(${n(angle)})">`
  const courbe = r(-90, 90)
  s += `<path d="M0 0Q${n(courbe)} ${n(
    -long / 2
  )} 0 ${-long}" fill="none" stroke="${
    couleurs[0]
  }" stroke-width="5" stroke-linecap="round"/>`
  const nombre = Math.round(long / 62)
  for (let i = 1; i <= nombre; i++) {
    const t = i / nombre
    const px = 2 * (1 - t) * t * courbe
    const taille = 190 * (1 - t * 0.55) * r(0.85, 1.1)
    for (const cote of i === nombre ? [0] : [-1, 1]) {
      const teinte = couleurs[Math.floor(r(0, couleurs.length))]
      s += `<g transform="translate(${n(px)} ${n(-long * t)}) rotate(${n(
        cote * r(48, 64)
      )})"><path d="${feuille(taille)}" fill="${teinte}"/><path d="M0 0L0 ${n(
        -taille * 0.9
      )}" stroke="${nervure}" stroke-width="2" opacity=".55"/></g>`
    }
  }
  return `${s}</g>`
}

function feuillage(sombre) {
  const r = alea(12)
  const fond = sombre ? '#14201b' : '#eef2e6'
  const loin = sombre ? ['#1d2e26', '#21352c'] : ['#dbe5d0', '#d3dfc8']
  const pres = sombre
    ? ['#2c4a3b', '#35594a', '#254034', '#3f6450']
    : ['#8fb394', '#a7c3a0', '#7aa285', '#bccfa9']
  const nervure = sombre ? '#5a8570' : '#e9f0dd'
  let corps = plein(fond)
  for (let i = 0; i < 20; i++) {
    corps += rameau(
      r,
      r(0, W),
      r(200, H + 200),
      r(-60, 60),
      r(380, 680),
      loin,
      fond
    )
  }
  const bord = [
    [-40, 1500, 28, 980],
    [330, 1520, -6, 640],
    [-60, 820, 62, 620],
    [-50, 330, 104, 600],
    [330, -60, 158, 520],
    [2620, 1500, -28, 960],
    [2250, 1530, 8, 660],
    [2620, 860, -66, 640],
    [2610, 250, -112, 700],
    [2200, -60, -160, 560],
    [820, 1530, 14, 400],
    [1720, 1530, -12, 430],
  ]
  for (const [x, y, a, l] of bord) corps += rameau(r, x, y, a, l, pres, nervure)
  return {defs: '', corps}
}

function papier(sombre) {
  const r = alea(44)
  const c = sombre
    ? {fond: '#2b2419', clair: '#3b3122', tache: '#1a150d', bord: '#120e08'}
    : {fond: '#efe1c3', clair: '#f8efd9', tache: '#cfae7a', bord: '#b58b52'}
  const fibre = (id, f, oct, graine, teinte, force) => {
    const [a, b, d] = rvb(teinte).map(v => v / 255)
    return `<filter id="${id}" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="${f}" numOctaves="${oct}" seed="${graine}"/><feColorMatrix values="0 0 0 0 ${a} 0 0 0 0 ${b} 0 0 0 0 ${d} ${force} 0 0 0 ${n(
      -force * 0.42
    )}"/></filter>`
  }
  const defs =
    fibre('nuage', '0.0016 0.0022', 5, 3, c.tache, 1.7) +
    fibre('clair', '0.0021 0.0014', 4, 9, c.clair, 2.2) +
    fibre('fibre', '0.012 0.16', 3, 5, c.tache, 0.75) +
    `<radialGradient id="bord" cx=".5" cy=".5" r=".72"><stop offset=".62" stop-color="${
      c.bord
    }" stop-opacity="0"/><stop offset="1" stop-color="${
      c.bord
    }" stop-opacity="${sombre ? 0.85 : 0.6}"/></radialGradient>` +
    halo('tache', c.tache, 0.35)
  let corps = plein(c.fond)
  for (const f of ['nuage', 'clair', 'fibre'])
    corps += `<rect width="${W}" height="${H}" filter="url(#${f})"/>`
  for (let i = 0; i < 9; i++)
    corps += `<circle cx="${n(r(0, W))}" cy="${n(r(0, H))}" r="${n(
      r(60, 260)
    )}" fill="url(#tache)"/>`
  // les plis d'une feuille longtemps gardée pliée en six
  for (const x of [853, 1707])
    corps += `<path d="M${x} 0L${x + 3} ${H}" stroke="${
      c.bord
    }" stroke-width="2.5" opacity=".3"/><path d="M${x + 4} 0L${
      x + 7
    } ${H}" stroke="${c.clair}" stroke-width="3" opacity=".55"/>`
  corps += `<path d="M0 720L${W} 716" stroke="${c.bord}" stroke-width="2.5" opacity=".3"/><path d="M0 724L${W} 720" stroke="${c.clair}" stroke-width="3" opacity=".55"/>`
  corps += `<rect width="${W}" height="${H}" fill="url(#bord)"/>`
  return {defs, corps}
}

function lin(sombre) {
  const r = alea(3)
  const c = sombre
    ? {fond: '#262b2e', clair: '#3a4246', fonce: '#15191b'}
    : {fond: '#dcd6c9', clair: '#f3efe6', fonce: '#b9b09d'}
  const defs = `<radialGradient id="jour" cx=".3" cy=".15" r="1.1"><stop offset="0" stop-color="#fff" stop-opacity="${
    sombre ? 0.1 : 0.5
  }"/><stop offset="1" stop-color="#000" stop-opacity="${
    sombre ? 0.35 : 0.1
  }"/></radialGradient>`
  let corps = plein(c.fond)
  // fils de trame et de chaîne, chacun un peu différent
  for (const sens of ['h', 'v']) {
    const fin = sens === 'h' ? H : W
    for (let p = 0; p < fin; p += 5) {
      const ep = r(1.4, 3.4)
      const teinte = r() > 0.5 ? c.clair : c.fonce
      const place =
        sens === 'h'
          ? `x="0" y="${p}" width="${W}" height="${n(ep)}"`
          : `x="${p}" y="0" width="${n(ep)}" height="${H}"`
      corps += `<rect ${place} fill="${teinte}" opacity="${
        n(r(0.1, 0.5) * 10) / 10
      }"/>`
    }
  }
  corps += `<rect width="${W}" height="${H}" fill="url(#jour)"/>`
  return {defs, corps}
}

function aquarelle(sombre) {
  const r = alea(18)
  const fond = sombre ? '#171a24' : '#fbf8f2'
  const teintes = sombre
    ? ['#284a66', '#4a3a6b', '#6a3a58', '#27595a', '#35406f']
    : ['#a8d3e6', '#c9bdea', '#f4bfc7', '#b5e0d2', '#fbdcae']
  let defs = `<filter id="eau" x="-30%" y="-30%" width="160%" height="160%"><feTurbulence type="fractalNoise" baseFrequency="0.0035" numOctaves="5" seed="4" result="t"/><feDisplacementMap in="SourceGraphic" in2="t" scale="330" xChannelSelector="R" yChannelSelector="G"/><feGaussianBlur stdDeviation="5"/></filter>
<filter id="grain" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.006" numOctaves="4" seed="8"/><feColorMatrix values="0 0 0 0 ${
    sombre ? 0.07 : 1
  } 0 0 0 0 ${sombre ? 0.08 : 1} 0 0 0 0 ${
    sombre ? 0.12 : 1
  } 2.4 0 0 0 -1.05"/></filter>`
  let corps = plein(fond)
  const places = [
    [300, 260, 430],
    [980, 120, 380],
    [1750, 240, 470],
    [2380, 620, 430],
    [2050, 1180, 480],
    [1250, 1300, 420],
    [480, 1120, 500],
    [60, 720, 330],
  ]
  places.forEach(([x, y, t], i) => {
    const teinte = teintes[i % teintes.length]
    defs += `<radialGradient id="a${i}"><stop offset="0" stop-color="${teinte}" stop-opacity=".55"/><stop offset=".82" stop-color="${teinte}" stop-opacity=".8"/><stop offset=".93" stop-color="${teinte}"/><stop offset="1" stop-color="${teinte}" stop-opacity="0"/></radialGradient>`
    corps += `<g filter="url(#eau)" opacity=".8"><ellipse cx="${x + 80}" cy="${
      y + 80
    }" rx="${n(t * r(1, 1.35))}" ry="${n(
      t * r(0.75, 1)
    )}" fill="url(#a${i})"/></g>`
  })
  corps += `<rect width="${W}" height="${H}" filter="url(#grain)"/>`
  return {defs, corps}
}

function etoiles(sombre) {
  const r = alea(77)
  const c = sombre
    ? {
        ciel: ['#070d22', '#14204a', '#3a3a70'],
        etoile: '#ffffff',
        sol: '#050916',
      }
    : {
        ciel: ['#8fb0dc', '#c4cdeb', '#f6dfe0'],
        etoile: '#ffffff',
        sol: '#7486b4',
      }
  const defs =
    degrade('ciel', [
      [0, c.ciel[0]],
      [0.55, c.ciel[1]],
      [1, c.ciel[2]],
    ]) +
    `<filter id="voie" x="-20%" y="-60%" width="140%" height="220%"><feTurbulence type="fractalNoise" baseFrequency="0.003 0.007" numOctaves="5" seed="6" result="t"/><feDisplacementMap in="SourceGraphic" in2="t" scale="260"/><feGaussianBlur stdDeviation="38"/></filter>` +
    halo('eclat', c.etoile, 0.8)
  let corps = plein('url(#ciel)')
  corps += `<g transform="rotate(-24 1280 620)"><ellipse cx="1280" cy="560" rx="1750" ry="150" fill="${
    sombre ? '#7f8fd0' : '#ffffff'
  }" opacity="${sombre ? 0.32 : 0.55}" filter="url(#voie)"/></g>`
  const pente = Math.tan((-24 * Math.PI) / 180)
  for (let i = 0; i < 1500; i++) {
    const voie = i < 700
    const x = r(0, W)
    const y = voie
      ? 590 + (x - 1280) * pente + (r() + r() + r() - 1.5) * 330
      : r(0, 1220)
    if (y < 0 || y > 1230) continue
    corps += `<circle cx="${n(x)}" cy="${n(y)}" r="${n(
      0.8 + r() ** 5 * 3
    )}" fill="${c.etoile}" opacity="${n(r(0.3, 1) * 10) / 10}"/>`
  }
  for (let i = 0; i < 16; i++) {
    const [x, y, t] = [r(60, W - 60), r(40, 950), r(14, 30)]
    corps += `<circle cx="${n(x)}" cy="${n(y)}" r="${n(
      t
    )}" fill="url(#eclat)"/><circle cx="${n(x)}" cy="${n(y)}" r="${n(
      t / 7
    )}" fill="${c.etoile}"/>`
  }
  const loin = crete(r, 1200, 40, 1700)
  const sol = crete(r, 1290, 34, 1300)
  corps += `<path d="${sousLaCourbe(loin)}" fill="${melange(
    c.sol,
    c.ciel[2],
    0.45
  )}"/><path d="${sousLaCourbe(sol)}" fill="${c.sol}"/>`
  return {defs, corps}
}

function carte(sombre) {
  const r = alea(63)
  const c = sombre
    ? {fond: '#1f2a2c', trait: '#5f7c78', eau: '#1a3a46', encre: '#b9a77c'}
    : {fond: '#f1e8d2', trait: '#b99a68', eau: '#bcd7d2', encre: '#7d5a34'}
  // un relief lisse, dont on suit les courbes de niveau (marching squares)
  const bosses = Array.from({length: 22}, () => ({
    x: r(-200, W + 200),
    y: r(-200, H + 200),
    s: r(200, 460),
    a: r(-0.7, 1),
  }))
  const relief = (x, y) =>
    bosses.reduce(
      (s, b) =>
        s +
        b.a * Math.exp(-((x - b.x) ** 2 + (y - b.y) ** 2) / (2 * b.s * b.s)),
      0
    )
  const pas = 12
  const cols = Math.ceil(W / pas) + 1
  const ligs = Math.ceil(H / pas) + 1
  const g = Array.from({length: ligs}, (_, j) =>
    Array.from({length: cols}, (_, i) => relief(i * pas, j * pas))
  )
  const niveau = v => {
    let d = ''
    for (let j = 0; j < ligs - 1; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const coins = [g[j][i], g[j][i + 1], g[j + 1][i + 1], g[j + 1][i]]
        const pts = []
        const coupe = (a, b, xa, ya, xb, yb) => {
          if (a > v === b > v) return
          const t = (v - a) / (b - a)
          pts.push([
            (i + xa + (xb - xa) * t) * pas,
            (j + ya + (yb - ya) * t) * pas,
          ])
        }
        coupe(coins[0], coins[1], 0, 0, 1, 0)
        coupe(coins[1], coins[2], 1, 0, 1, 1)
        coupe(coins[2], coins[3], 1, 1, 0, 1)
        coupe(coins[3], coins[0], 0, 1, 0, 0)
        for (let p = 0; p + 1 < pts.length; p += 2)
          d += `M${n(pts[p][0])} ${n(pts[p][1])}L${n(pts[p + 1][0])} ${n(
            pts[p + 1][1]
          )}`
      }
    }
    return d
  }
  let corps = plein(c.fond)
  // l'eau, sous le niveau le plus bas
  let eau = ''
  for (let j = 0; j < ligs; j++)
    for (let i = 0; i < cols; i++)
      if (g[j][i] < -0.3) eau += `M${i * pas - 7} ${j * pas - 7}h14v14h-14z`
  const defs = `<filter id="doux"><feGaussianBlur stdDeviation="5"/></filter>`
  corps += `<path d="${eau}" fill="${c.eau}" filter="url(#doux)"/>`
  for (let k = 0; k < 24; k++) {
    const v = -0.9 + k * 0.1
    corps += `<path d="${niveau(v)}" fill="none" stroke="${
      c.trait
    }" stroke-width="${k % 5 === 1 ? 3 : 1.5}" opacity="${
      k % 5 === 1 ? 0.85 : 0.55
    }" stroke-linecap="round"/>`
  }
  // la rose des vents
  const pointe = (a, l, w) =>
    `<g transform="rotate(${a})"><path d="M0 ${-l}L${w} ${-w}L0 0Z" fill="${
      c.encre
    }"/><path d="M0 ${-l}L${-w} ${-w}L0 0Z" fill="${c.fond}" stroke="${
      c.encre
    }" stroke-width="2"/></g>`
  corps += `<g transform="translate(2220 1110)" opacity=".8"><circle r="150" fill="${
    c.fond
  }" opacity=".75"/><circle r="150" fill="none" stroke="${
    c.encre
  }" stroke-width="3"/><circle r="138" fill="none" stroke="${
    c.encre
  }" stroke-width="1.5"/>${[45, 135, 225, 315]
    .map(a => pointe(a, 118, 20))
    .join('')}${[0, 90, 180, 270].map(a => pointe(a, 196, 27)).join('')}</g>`
  return {defs, corps}
}

function chene(sombre) {
  const r = alea(1907)
  const c = sombre
    ? {
        ciel: ['#14222b', '#2c4145', '#6b6a55'],
        tronc: '#0b0f0d',
        feuilles: ['#1d3a2c', '#274a37', '#335a41', '#17301f'],
        sol: '#0f1b15',
      }
    : {
        ciel: ['#cfe3e6', '#eef0e0', '#fbe9c8'],
        tronc: '#5f4a38',
        feuilles: ['#7fa77c', '#98b98a', '#6a956f', '#b3c98f'],
        sol: '#a9c295',
      }
  const defs =
    degrade('ciel', [
      [0, c.ciel[0]],
      [0.6, c.ciel[1]],
      [1, c.ciel[2]],
    ]) + halo('jour', sombre ? '#d9cf9f' : '#fffbea', sombre ? 0.35 : 1)
  let bois = ''
  const bouts = []
  const pousse = (x, y, angle, long, ep, niveau) => {
    const x2 = x + Math.sin(angle) * long
    const y2 = y - Math.cos(angle) * long
    const pli = r(-0.16, 0.16) * long
    bois += `<path d="M${n(x)} ${n(y)}Q${n((x + x2) / 2 + pli)} ${n(
      (y + y2) / 2
    )} ${n(x2)} ${n(y2)}" stroke="${c.tronc}" stroke-width="${n(
      ep
    )}" fill="none" stroke-linecap="round"/>`
    if (niveau >= 3) bouts.push([x2, y2, niveau])
    if (niveau >= 8) return
    const enfants = niveau < 2 ? 3 : 2
    for (let i = 0; i < enfants; i++) {
      const ecart = (i / (enfants - 1) - 0.5) * r(0.95, 1.35)
      // les branches s'étalent, sans retomber
      const a = Math.max(-1.62, Math.min(1.62, angle + ecart + r(-0.16, 0.16)))
      pousse(x2, y2, a, long * r(0.72, 0.86), ep * 0.64, niveau + 1)
    }
  }
  const pied = [1640, 1230]
  pousse(pied[0], pied[1], -0.03, 230, 92, 0)
  let corps = plein('url(#ciel)')
  corps += `<circle cx="900" cy="760" r="900" fill="url(#jour)"/>`
  const loin = crete(r, 1080, 30, 1900)
  corps += `<path d="${sousLaCourbe(loin)}" fill="${melange(
    c.sol,
    c.ciel[1],
    0.6
  )}"/>`
  const masse = (nombre, tmin, tmax, op) => {
    let s = ''
    for (let i = 0; i < nombre; i++) {
      const [x, y] = bouts[Math.floor(r(0, bouts.length))]
      const a = r(0, Math.PI * 2)
      const d = r() * 62
      s += `<path transform="translate(${n(x + Math.cos(a) * d)} ${n(
        y + Math.sin(a) * d
      )}) rotate(${n(r(0, 360))})" d="${feuille(r(tmin, tmax), 0.42)}" fill="${
        c.feuilles[Math.floor(r(0, c.feuilles.length))]
      }" opacity="${op}"/>`
    }
    return s
  }
  corps += masse(2600, 34, 60, 0.75)
  corps += bois
  corps += `<path d="M1556 1260Q1596 1215 1602 1090L1670 1090Q1682 1215 1725 1260Z" fill="${c.tronc}"/>`
  corps += masse(5200, 20, 40, 0.92)
  const sol = crete(r, 1262, 16, 2400)
  corps += `<path d="${sousLaCourbe(sol)}" fill="${c.sol}"/>`
  return {defs, corps}
}

// Une feuille d'érable simplifiée, centrée sur l'origine
const ERABLE =
  'M0 -50L9 -33L22 -39L19 -19L40 -24L34 -11L47 -2L26 13L29 24L4 19L3 46L-3 46L-4 19L-29 24L-26 13L-47 -2L-34 -11L-40 -24L-19 -19L-22 -39L-9 -33Z'

function automne(sombre) {
  const r = alea(1011)
  const c = sombre
    ? {
        fond: ['#1d1512', '#33221a'],
        feuilles: ['#8a3f1f', '#a55a24', '#7a2c1c', '#b07a2e', '#5d3a20'],
      }
    : {
        fond: ['#fbf1e0', '#f6dfc0'],
        feuilles: ['#dd8a4f', '#e9ae5e', '#c9663f', '#f0c987', '#b98150'],
      }
  const defs =
    degrade('fond', [
      [0, c.fond[0]],
      [1, c.fond[1]],
    ]) +
    `<filter id="flou" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="7"/></filter>`
  let corps = plein('url(#fond)')
  const pose = (nombre, tmin, tmax, op, bas) => {
    let s = ''
    for (let i = 0; i < nombre; i++) {
      const y = bas ? H + 40 - r() ** 2.2 * 430 : r(-40, H)
      const t = r(tmin, tmax)
      const teinte = c.feuilles[Math.floor(r(0, c.feuilles.length))]
      const forme =
        r() > 0.35
          ? `<path d="${ERABLE}" fill="${teinte}"/><path d="M0 -38L0 44M0 16L-30 -2M0 16L30 -2" stroke="${c.fond[1]}" stroke-width="1.4" opacity=".5" fill="none"/>`
          : `<path transform="translate(0 50)" d="${feuille(
              100,
              0.36
            )}" fill="${teinte}"/><path d="M0 46L0 -40" stroke="${
              c.fond[1]
            }" stroke-width="1.6" opacity=".5"/>`
      s += `<g transform="translate(${n(r(-20, W + 20))} ${n(y)}) rotate(${n(
        r(0, 360)
      )}) scale(${n(t * 10) / 10} ${
        n(t * r(0.6, 1) * 10) / 10
      })" opacity="${op}">${forme}</g>`
    }
    return s
  }
  corps += `<g filter="url(#flou)">${pose(34, 0.9, 1.9, 0.35)}</g>`
  corps += pose(40, 0.6, 1.2, 0.85)
  corps += pose(330, 0.9, 1.7, 0.96, true)
  return {defs, corps}
}

export const SCENES = {
  collines,
  foret,
  mer,
  lavande,
  chene,
  feuillage,
  automne,
  etoiles,
  aquarelle,
  papier,
  carte,
  lin,
}

export function svg(nom, sombre) {
  const {defs, corps} = SCENES[nom](sombre)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs}</defs>${corps}</svg>`
}
