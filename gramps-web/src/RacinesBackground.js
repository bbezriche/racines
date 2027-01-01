/*
The background of Racines: a plain colour, one of the wallpapers that come
with Racines, or a photo of the user.

A colour on which the texts stay readable simply becomes the surface colour of
the app. Anything else (a wallpaper, a photo, a strong colour) fills the window
behind the app, and the texts get a surface of their own:
- the pages lie on a sheet in the usual surface colour;
- the trees, whose cards are opaque, let the picture through a veil that is
  just strong enough for the lines and titles drawn on it.

theme.js calls applyRacinesBackground() each time it sets the colours, so the
background follows the light and dark themes. See docs/adr/0015.
*/

import {RACINES_SURFACES, contrastRatio} from './RacinesTheme.js'
import {WALLPAPER_TONES} from './RacinesWallpaperTones.js'
import {photoUrl} from './RacinesPhotos.js'

// The contrast of texts that WCAG 2.2 AA asks for
export const MIN_CONTRAST = 4.5

// The least contrasted text colours that lie right on the background, as in
// RacinesTheme.js
const TEXTS = {
  light: ['#1c201e', '#4a514d', '#5b625e'],
  dark: ['#e6e9e6', '#bac2bd', '#b0b8b3'],
}

export const DEFAULT_BACKGROUND = {kind: 'color', id: 'ivoire'}

// Every colour has a light and a dark version, for the two themes
export const BACKGROUND_COLORS = {
  ivoire: {
    label: 'Ivoire',
    light: RACINES_SURFACES.light.surface,
    dark: RACINES_SURFACES.dark.surface,
  },
  blanc: {label: 'Blanc', light: '#ffffff', dark: '#000000'},
  perle: {label: 'Gris perle', light: '#eceef0', dark: '#1d2023'},
  ciel: {label: 'Bleu ciel', light: '#e1eef8', dark: '#0f1d2b'},
  eau: {label: 'Vert d’eau', light: '#dcf1ec', dark: '#0b2322'},
  sauge: {label: 'Sauge', light: '#e5eddd', dark: '#18231a'},
  miel: {label: 'Miel', light: '#fbefcf', dark: '#271f0c'},
  peche: {label: 'Pêche', light: '#fde8da', dark: '#2a1a12'},
  rose: {label: 'Rose poudré', light: '#fae5ea', dark: '#2a161d'},
  lavande: {label: 'Lavande', light: '#ebe6f8', dark: '#1d1830'},
}

export const WALLPAPERS = {
  collines: 'Collines',
  foret: 'Forêt',
  mer: 'Bord de mer',
  lavande: 'Champ de lavande',
  chene: 'Grand arbre',
  feuillage: 'Feuillage',
  automne: 'Feuilles d’automne',
  etoiles: 'Ciel étoilé',
  aquarelle: 'Aquarelle',
  papier: 'Vieux papier',
  carte: 'Carte ancienne',
  lin: 'Toile de lin',
}

// Which part of a photo stays in view when it is cut to fit the window
export const PHOTO_POSITIONS = {
  top: 'Le haut',
  center: 'Le milieu',
  bottom: 'Le bas',
}

const HEX = /^#[0-9a-f]{6}$/i

export function wallpaperUrl(id, isDark, thumbnail = false) {
  return `/images/fonds/${id}-${isDark ? 'dark' : 'light'}${
    thumbnail ? '-vignette' : ''
  }.webp`
}

// The choice in a known form; anything unknown gives the default
export function cleanBackground(choice) {
  const {kind, id} = choice ?? {}
  const known = (table, key) => Object.prototype.hasOwnProperty.call(table, key)
  if (kind === 'color' && known(BACKGROUND_COLORS, id)) return {kind, id}
  if (kind === 'wallpaper' && known(WALLPAPERS, id)) return {kind, id}
  if (kind === 'custom' && HEX.test(choice.color)) {
    return {kind, color: choice.color.toLowerCase()}
  }
  if (kind === 'photo' && typeof id === 'string' && id) {
    const tones = choice.tones ?? {}
    return {
      kind,
      id,
      position: known(PHOTO_POSITIONS, choice.position)
        ? choice.position
        : 'center',
      // without its tones, the photo is taken to be as contrasted as can be
      tones: {
        low: HEX.test(tones.low) ? tones.low : '#000000',
        high: HEX.test(tones.high) ? tones.high : '#ffffff',
        average: HEX.test(tones.average) ? tones.average : '#808080',
      },
    }
  }
  return {...DEFAULT_BACKGROUND}
}

export function isDefaultBackground(choice) {
  const {kind, id} = cleanBackground(choice)
  return kind === DEFAULT_BACKGROUND.kind && id === DEFAULT_BACKGROUND.id
}

// `share` of the colour `over` laid on the colour `under`
export function mixColors(over, under, share) {
  const part = (hex, i) => parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16)
  return `#${[0, 1, 2]
    .map(i =>
      Math.round(part(over, i) * share + part(under, i) * (1 - share))
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`
}

export function isReadableOn(color, isDark) {
  return TEXTS[isDark ? 'dark' : 'light'].every(
    text => contrastRatio(text, color) >= MIN_CONTRAST
  )
}

// How much of the surface colour to lay on a picture, in percent, for the
// texts to be readable on its darkest and on its lightest tones
export function veilStrength({low, high}, surface, isDark) {
  for (let percent = 15; percent < 100; percent += 1) {
    if (
      [low, high].every(tone =>
        isReadableOn(mixColors(surface, tone, percent / 100), isDark)
      )
    ) {
      return percent
    }
  }
  return 100
}

// What to show for a choice: {surface} for a plain colour, or the colour and
// the picture behind the app with the strength of the veil
export function resolveBackground(choice, isDark) {
  const clean = cleanBackground(choice)
  const theme = isDark ? 'dark' : 'light'
  const {surface} = RACINES_SURFACES[theme]
  if (clean.kind === 'color') {
    return {surface: BACKGROUND_COLORS[clean.id][theme]}
  }
  if (clean.kind === 'custom') {
    const {color} = clean
    if (isReadableOn(color, isDark)) return {surface: color}
    return {
      behind: color,
      veil: veilStrength({low: color, high: color}, surface, isDark),
    }
  }
  if (clean.kind === 'wallpaper') {
    const tones = WALLPAPER_TONES[clean.id][theme]
    return {
      behind: tones.average,
      image: wallpaperUrl(clean.id, isDark),
      veil: veilStrength(tones, surface, isDark),
    }
  }
  return {
    behind: clean.tones.average,
    photo: clean.id,
    position: clean.position,
    veil: veilStrength(clean.tones, surface, isDark),
  }
}

// The choice kept in the settings of this device
export function storedBackground() {
  try {
    return JSON.parse(localStorage.getItem('grampsjs_settings'))
      ?.racinesBackground
  } catch (e) {
    return undefined
  }
}

// The rules for a picture behind the app. The picture has its own layer
// rather than `background-attachment: fixed`, which redraws the whole page
// at each step of a scroll.
export function racinesBackgroundStyles() {
  return `
@media screen {
  :root[data-racines-fond] {
    background-color: var(--racines-behind-color);
    --racines-shell-color: transparent;
    --racines-page-color: var(--md-sys-color-surface);
    --racines-page-padding: 20px 28px 32px;
    --racines-page-radius: 20px;
    --racines-page-shadow: var(--racines-shadow-2);
    --racines-hero-padding: 20px 28px 4px;
    --racines-hero-margin: 0 0 20px;
    --racines-veil-color: color-mix(
      in srgb,
      var(--md-sys-color-surface) var(--racines-veil-strength),
      transparent
    );
  }

  :root[data-racines-fond] body {
    background-color: transparent;
  }

  :root[data-racines-fond] body::before {
    content: '';
    position: fixed;
    inset: 0;
    z-index: -1;
    background-image: var(--racines-behind-image, none);
    background-position: center var(--racines-behind-position, center);
    background-size: cover;
    background-repeat: no-repeat;
    pointer-events: none;
  }
}

@media screen and (max-width: 768px) {
  :root[data-racines-fond] {
    --racines-page-padding: 12px 14px 24px;
    --racines-hero-padding: 14px 16px 2px;
  }
}

/* the high contrast themes of Windows: no picture */
@media (forced-colors: active) {
  :root[data-racines-fond] body::before {
    display: none;
  }
}
`
}

let installed = false

function installStyles(doc) {
  if (installed || !doc?.adoptedStyleSheets) return
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(racinesBackgroundStyles())
  doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
  installed = true
}

// Counts the calls, so that a photo that loads late does not replace a later
// choice
let turn = 0

function paintPlain(root, surface, isDark) {
  root.removeAttribute('data-racines-fond')
  root.style.removeProperty('--racines-behind-image')
  root.style.setProperty('--md-sys-color-background', surface)
  root.style.setProperty('--md-sys-color-surface', surface)
  // the side bar stands out a little from the page, as it does by default
  if (surface === RACINES_SURFACES[isDark ? 'dark' : 'light'].surface) {
    root.style.removeProperty('--racines-sidebar-color')
  } else {
    root.style.setProperty(
      '--racines-sidebar-color',
      isDark
        ? mixColors('#ffffff', surface, 0.03)
        : mixColors('#000000', surface, 0.035)
    )
  }
}

// Sets the background, after applyRacinesSurfaces() has set the usual
// surfaces. Returns a promise that is fulfilled once a photo is in place.
export async function applyRacinesBackground(
  root,
  isDark,
  choice = storedBackground()
) {
  turn += 1
  const mine = turn
  installStyles(root.ownerDocument)
  const found = resolveBackground(choice, isDark)
  const usual = RACINES_SURFACES[isDark ? 'dark' : 'light'].surface
  if (found.surface) {
    paintPlain(root, found.surface, isDark)
    return
  }
  paintPlain(root, usual, isDark)
  root.setAttribute('data-racines-fond', found.photo ? 'photo' : 'image')
  root.style.setProperty('--racines-behind-color', found.behind)
  root.style.setProperty('--racines-veil-strength', `${found.veil}%`)
  root.style.setProperty(
    '--racines-behind-position',
    found.position ?? 'center'
  )
  if (found.image) {
    root.style.setProperty('--racines-behind-image', `url("${found.image}")`)
  }
  if (!found.photo) return
  const url = await photoUrl(found.photo).catch(() => '')
  if (mine !== turn) return
  if (url) {
    root.style.setProperty('--racines-behind-image', `url("${url}")`)
  } else {
    // the photo is no longer on this computer: the usual look
    paintPlain(root, usual, isDark)
  }
}
