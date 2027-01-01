/*
« Imprimer une branche »: the choices, the request to the server and the
drawing of the sheets.

The server lays the sheets out (/api/racines/print/preview) as simple items
in millimetres; the PDF is made of the very same items. The preview and the
printer therefore only draw what they are given, in the same font.
*/

import {__APIHOST__} from './api.js'
import {
  DEFAULT_CERTIFIED_COLOR,
  certifiedColor,
  plainColor,
} from './RacinesBubbleColors.js'
import {printAtFullSize} from './RacinesZoom.js'

export const PRINT_FONT = 'Racines Impression'
const SVG = 'http://www.w3.org/2000/svg'
const MM_PER_POINT = 25.4 / 72

export const DIRECTIONS = [
  ['ancetres', 'Ses ancêtres', 'Parents, grands-parents…'],
  ['descendants', 'Ses descendants', 'Enfants, petits-enfants…'],
  ['les-deux', 'Les deux', 'Ancêtres, puis descendants'],
]

export const SIDES = [
  ['tous', 'Les deux côtés'],
  ['pere', 'Seulement le côté du père'],
  ['mere', 'Seulement le côté de la mère'],
]

// Protected by default: a printed tree is handed around in the family
export const LIVING = [
  [
    'masquer',
    'Les masquer (conseillé)',
    'La case indique « Personne vivante », sans nom ni date.',
  ],
  ['nom', 'Leur nom seulement', 'Sans dates, ni lieux, ni photo.'],
  [
    'tout',
    'Tout imprimer',
    'À garder pour vous : ne distribuez pas ces pages.',
  ],
]

export const MIN_PER_PAGE = 2

export const DEFAULT_CHOICES = {
  direction: 'ancetres',
  side: 'tous',
  generations: 0,
  perPage: 4,
  paper: 'a4',
  orientation: 'paysage',
  living: 'masquer',
  includePrivate: false,
  details: true,
  photos: true,
  numbers: true,
  title: '',
}

// The choices kept from one time to the next: the sheet and what the boxes
// say. Never the living and private people, which stay protected each time.
const REMEMBERED = [
  'perPage',
  'paper',
  'orientation',
  'details',
  'photos',
  'numbers',
]

export function rememberedChoices(choices) {
  return Object.fromEntries(REMEMBERED.map(key => [key, choices[key]]))
}

export function initialChoices(settings) {
  const saved = settings?.racinesPrint ?? {}
  const known = REMEMBERED.filter(
    key => typeof saved[key] === typeof DEFAULT_CHOICES[key]
  )
  return {
    ...DEFAULT_CHOICES,
    ...Object.fromEntries(known.map(key => [key, saved[key]])),
  }
}

// On paper, the bubbles have the colours chosen for the certified people and for
// the others as soon as one of the two is chosen; else they stay white
function groupColors(settings) {
  const certified = certifiedColor(settings)
  const plain = plainColor(settings)
  return plain || certified !== DEFAULT_CERTIFIED_COLOR
    ? {certified_color: certified, plain_color: plain}
    : {}
}

export function printQuery(person, choices, settings = {}) {
  const flag = value => (value ? '1' : '0')
  return new URLSearchParams({
    person,
    direction: choices.direction,
    side: choices.direction === 'descendants' ? 'tous' : choices.side,
    generations: choices.generations,
    per_page: choices.perPage,
    paper: choices.paper,
    orientation: choices.orientation,
    living: choices.living,
    private: flag(choices.includePrivate),
    details: flag(choices.details),
    photos: flag(choices.photos),
    numbers: flag(choices.numbers),
    title: choices.title.trim(),
    ...groupColors(settings),
  }).toString()
}

// The address of the screen for a person, from a chart of the tree view
export function printPath(grampsId, chart = '') {
  const direction = {
    ancestor: 'ancetres',
    fan: 'ancetres',
    descendant: 'descendants',
    hourglass: 'les-deux',
  }[chart]
  return ['imprimer', grampsId, grampsId && direction].filter(Boolean).join('/')
}

const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`

export function summaryText(summary) {
  return `${plural(summary.pages, 'page', 'pages')}, ${plural(
    summary.people,
    'personne',
    'personnes'
  )}`
}

// What the user should know before printing, as short sentences
export function printRemarks({summary, per_page: perPage}, choices) {
  const remarks = []
  const n = summary.living_masked
  if (n && choices.living === 'masquer') {
    remarks.push(
      n > 1
        ? `${n} personnes vivantes sont masquées.`
        : '1 personne vivante est masquée.'
    )
  } else if (n) {
    remarks.push(
      n > 1
        ? `${n} personnes vivantes : leur nom seulement.`
        : '1 personne vivante : son nom seulement.'
    )
  }
  const p = summary.private_masked
  if (p) {
    remarks.push(
      p > 1
        ? `${p} personnes marquées « privé » sont masquées.`
        : '1 personne marquée « privé » est masquée.'
    )
  }
  if (summary.shortened) {
    remarks.push(
      'Pour que tout tienne, certaines pages n’indiquent que les années. Pour les dates et les lieux complets, choisissez moins de générations par page.'
    )
  }
  if (perPage < choices.perPage) {
    remarks.push(
      `${perPage} générations par page au plus sur cette feuille : au-delà, les noms seraient illisibles.`
    )
  }
  return remarks
}

// --- Drawing ---------------------------------------------------------------

function svgElement(name, attributes = {}) {
  const el = document.createElementNS(SVG, name)
  for (const [key, value] of Object.entries(attributes)) {
    el.setAttribute(key, value)
  }
  return el
}

const draw = {
  rect: item =>
    svgElement('rect', {
      x: item.x,
      y: item.y,
      width: item.w,
      height: item.h,
      rx: item.r,
      fill: item.fill,
      ...(item.stroke ? {stroke: item.stroke, 'stroke-width': 0.2} : {}),
    }),
  line: item =>
    svgElement('polyline', {
      points: item.points.map(p => p.join(',')).join(' '),
      fill: 'none',
      stroke: item.color,
      'stroke-width': item.sw,
    }),
  text: item => {
    const el = svgElement('text', {
      x: item.x,
      y: item.y,
      fill: item.color,
      'font-size': (item.size * MM_PER_POINT).toFixed(4),
      'font-weight': item.bold ? 600 : 400,
      'text-anchor': item.anchor,
    })
    // names come from the tree: always as text, never as markup
    el.textContent = item.text
    return el
  },
  image: (item, images) =>
    svgElement('image', {
      x: item.x,
      y: item.y,
      width: item.w,
      height: item.h,
      href: images[item.image] ?? '',
    }),
}

// A sheet as an SVG element, in millimetres
export function sheetSvg(doc, page) {
  const svg = svgElement('svg', {
    viewBox: `0 0 ${doc.width} ${doc.height}`,
    role: 'img',
    'aria-label': `Page ${page.number} : ${page.title}`,
    'font-family': `'${PRINT_FONT}', sans-serif`,
  })
  svg.append(
    svgElement('rect', {width: doc.width, height: doc.height, fill: '#ffffff'})
  )
  for (const item of page.items) {
    const el = draw[item.t](item, doc.images)
    if (item.page) {
      el.dataset.page = item.page
    }
    svg.append(el)
  }
  return svg
}

// Fills a document with the sheets, one per page of paper
export function writeSheets(target, doc) {
  target.documentElement.lang = 'fr'
  // the name offered by « Microsoft Print to PDF »
  target.title = doc.file_name.replace(/\.pdf$/, '')
  const style = target.createElement('style')
  const face = (file, weight) =>
    `@font-face{font-family:'${PRINT_FONT}';font-weight:${weight};src:url('${
      new URL(`fonts/RacinesImpression-${file}.woff2`, document.baseURI).href
    }') format('woff2')}`
  // a hair shorter than the paper: rounding must not add a blank page
  style.textContent = `${face('Regular', 400)}${face('SemiBold', 600)}
    @page{size:${doc.width}mm ${doc.height}mm;margin:0}
    html,body{margin:0;padding:0;background:#fff}
    svg{display:block;width:${doc.width}mm;height:${doc.height - 0.1}mm;
      break-after:page;break-inside:avoid;
      -webkit-print-color-adjust:exact;print-color-adjust:exact}
    svg:last-child{break-after:auto}`
  target.head.append(style)
  target.body.append(
    ...doc.pages.map(page => target.importNode(sheetSvg(doc, page), true))
  )
}

// Prints the sheets themselves from a hidden frame: neither the menus nor the
// colours of the screen are printed
export async function printSheets(doc) {
  document.getElementById('racines-print-frame')?.remove()
  const frame = document.createElement('iframe')
  frame.id = 'racines-print-frame'
  frame.title = 'Impression'
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  frame.style.cssText =
    'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none'
  document.body.append(frame)
  writeSheets(frame.contentDocument, doc)
  await Promise.all(
    [400, 600].map(weight =>
      frame.contentDocument.fonts
        .load(`${weight} 10px '${PRINT_FONT}'`)
        .catch(() => {})
    )
  )
  frame.contentWindow.focus()
  printAtFullSize(frame.contentWindow)
}

// The PDF file as {blob, fileName}, or {error}
export async function fetchPdf(appState, query, fetchFn = window.fetch) {
  const failed = {
    error: 'Le PDF n’a pas pu être préparé. Réessayez dans un instant.',
  }
  try {
    await appState.refreshTokenIfNeeded()
    const token = localStorage.getItem('access_token')
    const response = await fetchFn.call(
      window,
      `${__APIHOST__}/api/racines/print/pdf?${query}`,
      {headers: token ? {Authorization: `Bearer ${token}`} : {}}
    )
    if (!response.ok) {
      const body = await response.json().catch(() => null)
      return {error: body?.error?.message || failed.error}
    }
    return {blob: await response.blob()}
  } catch {
    return failed
  }
}

export function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  // the browser reads the file after the click
  window.setTimeout(() => URL.revokeObjectURL(url), 60000)
}
