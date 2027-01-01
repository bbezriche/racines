/*
Racines design tokens.

The Material colour scheme of theme.js is computed from the seed colours
below; this module then sets the neutral surfaces and text colours of
Racines on top of it (a calm, slightly warm light grey, never cream), and the
non-colour tokens: type, corners, shadows, spacing and control sizes. All
contrasts of text colours against their surfaces are at least 4.5:1 (see
test/unit/racinesTheme.test.js).
*/

// Forest green, and a terracotta accent for links and action icons
export const RACINES_PRIMARY = '#2e5e4e'
export const RACINES_SECONDARY = '#9c4a26'

// Neutral surfaces and text, light and dark
export const RACINES_SURFACES = {
  light: {
    background: '#f8f7f4',
    surface: '#f8f7f4',
    'surface-bright': '#ffffff',
    'surface-dim': '#e9e7e2',
    'surface-container-lowest': '#ffffff',
    'surface-container-low': '#ffffff',
    'surface-container': '#ffffff',
    'surface-container-high': '#ffffff',
    'surface-container-highest': '#ebe9e4',
    'surface-variant': '#ebe9e4',
    'on-background': '#1c201e',
    'on-surface': '#1c201e',
    'on-surface-variant': '#4a514d',
    outline: '#767d79',
    'outline-variant': '#d8d5ce',
  },
  dark: {
    background: '#131614',
    surface: '#131614',
    'surface-bright': '#2c312e',
    'surface-dim': '#0f1110',
    'surface-container-lowest': '#0e100f',
    'surface-container-low': '#1a1e1c',
    'surface-container': '#1e2220',
    'surface-container-high': '#252a27',
    'surface-container-highest': '#2e3430',
    'surface-variant': '#2e3430',
    'on-background': '#e6e9e6',
    'on-surface': '#e6e9e6',
    'on-surface-variant': '#bac2bd',
    outline: '#89918c',
    'outline-variant': '#3c433f',
  },
}

// Colours of the Racines cards and side bar, by theme
export const RACINES_EXTRA = {
  light: {
    '--racines-card-color': '#ffffff',
    '--racines-card-border': 'rgba(28, 32, 30, 0.07)',
    '--racines-sidebar-color': '#f0eee9',
    '--racines-muted-color': '#5b625e',
    '--racines-success-color': '#1f7a4d',
    '--racines-success-container': '#e3f2e9',
    '--racines-warning-color': '#8a5300',
    '--racines-warning-container': '#fbefd9',
    '--racines-danger-color': '#b3261e',
    '--racines-danger-container': '#fbe4e2',
    // Certified people, see RacinesSeal.js
    '--racines-certified-card': '#fdf0c4',
    '--racines-certified-border': '#d3a933',
    '--racines-certified-seal': '#a87400',
    '--racines-certified-mark': '#ffffff',
    '--racines-shadow-1':
      '0 1px 2px rgba(28, 32, 30, 0.06), 0 1px 3px rgba(28, 32, 30, 0.05)',
    '--racines-shadow-2':
      '0 2px 6px rgba(28, 32, 30, 0.06), 0 8px 24px rgba(28, 32, 30, 0.07)',
    '--racines-shadow-3':
      '0 8px 24px rgba(28, 32, 30, 0.12), 0 24px 64px rgba(28, 32, 30, 0.14)',
    // The relief of the buttons, see RacinesRelief.js. The middle of a sheen
    // is transparent, so a button keeps its own colour.
    '--racines-relief-sheen':
      'linear-gradient(rgba(255, 255, 255, 0.5), rgba(255, 255, 255, 0) 45%, rgba(28, 32, 30, 0) 55%, rgba(28, 32, 30, 0.06))',
    '--racines-relief-shadow':
      'inset 0 1px 0 rgba(255, 255, 255, 0.9), inset 0 -2px 0 rgba(28, 32, 30, 0.1), 0 0 0 1px rgba(28, 32, 30, 0.07), 0 1px 2px rgba(28, 32, 30, 0.16), 0 3px 6px rgba(28, 32, 30, 0.1)',
    '--racines-relief-solid-sheen':
      'linear-gradient(rgba(255, 255, 255, 0.16), rgba(255, 255, 255, 0) 45%, rgba(0, 0, 0, 0) 55%, rgba(0, 0, 0, 0.12))',
    '--racines-relief-solid-shadow':
      'inset 0 1px 0 rgba(255, 255, 255, 0.5), inset 0 -2px 0 rgba(0, 0, 0, 0.28), 0 1px 2px rgba(28, 32, 30, 0.3), 0 3px 6px rgba(28, 32, 30, 0.2)',
    '--racines-relief-pressed-shadow':
      'inset 0 2px 4px rgba(28, 32, 30, 0.28), inset 0 0 0 1px rgba(28, 32, 30, 0.1)',
  },
  dark: {
    '--racines-card-color': '#1c201e',
    '--racines-card-border': 'rgba(255, 255, 255, 0.08)',
    '--racines-sidebar-color': '#181b19',
    '--racines-muted-color': '#b0b8b3',
    '--racines-success-color': '#7fd3a6',
    '--racines-success-container': '#173828',
    '--racines-warning-color': '#f0c06b',
    '--racines-warning-container': '#3b2c10',
    '--racines-danger-color': '#ffb4ab',
    '--racines-danger-container': '#4a1714',
    '--racines-certified-card': '#453813',
    '--racines-certified-border': '#a88a35',
    '--racines-certified-seal': '#f0c350',
    '--racines-certified-mark': '#2b2100',
    '--racines-shadow-1': '0 1px 2px rgba(0, 0, 0, 0.4)',
    '--racines-shadow-2': '0 4px 16px rgba(0, 0, 0, 0.35)',
    '--racines-shadow-3': '0 12px 40px rgba(0, 0, 0, 0.5)',
    '--racines-relief-sheen':
      'linear-gradient(rgba(255, 255, 255, 0.09), rgba(255, 255, 255, 0) 45%, rgba(0, 0, 0, 0) 55%, rgba(0, 0, 0, 0.18))',
    '--racines-relief-shadow':
      'inset 0 1px 0 rgba(255, 255, 255, 0.2), inset 0 -2px 0 rgba(0, 0, 0, 0.35), 0 0 0 1px rgba(0, 0, 0, 0.45), 0 2px 4px rgba(0, 0, 0, 0.5)',
    '--racines-relief-solid-sheen':
      'linear-gradient(rgba(255, 255, 255, 0.22), rgba(255, 255, 255, 0) 45%, rgba(0, 0, 0, 0) 55%, rgba(0, 0, 0, 0.1))',
    '--racines-relief-solid-shadow':
      'inset 0 1px 0 rgba(255, 255, 255, 0.5), inset 0 -2px 0 rgba(0, 0, 0, 0.3), 0 1px 2px rgba(0, 0, 0, 0.5), 0 3px 6px rgba(0, 0, 0, 0.35)',
    '--racines-relief-pressed-shadow':
      'inset 0 2px 5px rgba(0, 0, 0, 0.6), inset 0 0 0 1px rgba(0, 0, 0, 0.3)',
  },
}

const FONT_TEXT =
  "'Segoe UI Variable Text', 'Segoe UI Variable', 'Segoe UI', 'Inter var', 'Gramps Symbols', system-ui, sans-serif"
const FONT_DISPLAY =
  "'Segoe UI Variable Display', 'Segoe UI Variable', 'Segoe UI', 'Inter var', 'Gramps Symbols', system-ui, sans-serif"

// Tokens that do not depend on the theme. They override global.css, which
// comes earlier in the cascade.
export const RACINES_TOKENS = {
  '--racines-font-family': FONT_TEXT,
  '--racines-heading-font-family': FONT_DISPLAY,
  '--grampsjs-font-weight-body': '400',
  '--grampsjs-font-weight-medium': '500',
  '--grampsjs-font-weight-heading': '600',
  '--racines-radius-s': '8px',
  '--racines-radius-m': '14px',
  '--racines-radius-l': '20px',
  '--racines-space-1': '4px',
  '--racines-space-2': '8px',
  '--racines-space-3': '12px',
  '--racines-space-4': '16px',
  '--racines-space-5': '24px',
  '--racines-space-6': '32px',
  '--racines-space-7': '48px',
  '--racines-target-size': '44px',
  '--racines-ease': 'cubic-bezier(0.2, 0, 0, 1)',
  '--racines-duration': '200ms',
  // Material controls: 44 px targets, 16 px labels, soft corners
  '--md-filled-button-container-height': '44px',
  '--md-outlined-button-container-height': '44px',
  '--md-text-button-container-height': '44px',
  '--md-filled-tonal-button-container-height': '44px',
  '--md-filled-button-label-text-size': '16px',
  '--md-outlined-button-label-text-size': '16px',
  '--md-text-button-label-text-size': '16px',
  '--md-filled-tonal-button-label-text-size': '16px',
  '--md-filled-button-container-shape': '12px',
  '--md-outlined-button-container-shape': '12px',
  '--md-text-button-container-shape': '12px',
  '--md-filled-tonal-button-container-shape': '12px',
  '--md-icon-button-state-layer-height': '44px',
  '--md-icon-button-state-layer-width': '44px',
  '--md-menu-item-one-line-container-height': '48px',
  '--md-menu-item-label-text-size': '16px',
  '--md-dialog-container-shape': '20px',
  '--md-dialog-headline-size': '22px',
  '--md-dialog-supporting-text-size': '16px',
  '--md-filled-text-field-input-text-size': '16px',
  '--md-outlined-text-field-input-text-size': '16px',
  '--md-filled-text-field-supporting-text-size': '14px',
  '--md-filled-select-text-field-supporting-text-size': '14px',
  '--md-sys-shape-corner-extra-small': '10px',
  '--md-switch-track-height': '32px',
  '--md-focus-ring-width': '3px',
  '--md-focus-ring-color': 'var(--md-sys-color-primary)',
}

function cssBlock(selector, vars) {
  const body = Object.entries(vars)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join('\n')
  return `${selector} {\n${body}\n}`
}

// The style sheet of the tokens that CSS can set, as text
export function racinesStyleSheetText() {
  return [
    cssBlock(':root', RACINES_TOKENS),
    cssBlock(":root[data-theme='light']", {
      ...RACINES_EXTRA.light,
      '--grampsjs-drawer-background-color': 'var(--racines-sidebar-color)',
      '--grampsjs-panel-color': 'var(--racines-card-color)',
      '--grampsjs-body-font-color': 'rgba(28, 32, 30, 0.88)',
      '--grampsjs-chart-person-box': '#ffffff',
      '--grampsjs-chart-link': '#a9aea9',
      '--grampsjs-text-secondary-color': 'var(--racines-muted-color)',
    }),
    cssBlock(":root[data-theme='dark']", {
      ...RACINES_EXTRA.dark,
      '--grampsjs-chart-person-box': '#252a27',
      '--grampsjs-drawer-background-color': 'var(--racines-sidebar-color)',
      '--grampsjs-panel-color': 'var(--racines-card-color)',
      '--grampsjs-text-secondary-color': 'var(--racines-muted-color)',
    }),
    // A visible focus for everything reached by the keyboard
    `:root { accent-color: var(--md-sys-color-primary); }`,
    `@media (prefers-reduced-motion: reduce) {
  :root { --racines-duration: 0ms; }
}`,
    // High contrast of Windows: shadows go by themselves, sheens do not
    `@media (forced-colors: active) {
  :root:root {
    --racines-relief-sheen: none;
    --racines-relief-solid-sheen: none;
  }
}`,
  ].join('\n\n')
}

let installed = false

// Adds the token style sheet to the document, once. Adopted style sheets
// come after the document's own, so they win over global.css.
export function installRacinesStyles(doc = document) {
  if (installed || !doc?.adoptedStyleSheets) return
  try {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(racinesStyleSheetText())
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
    installed = true
    applyTreePalette(storedTreePalette())
  } catch (e) {
    // Constructable style sheets are missing: the Gramps Web look remains
  }
}

// Sets the Racines surfaces and text colours over the Material scheme that
// applyColors() just computed
export function applyRacinesSurfaces(root, isDark) {
  const surfaces = RACINES_SURFACES[isDark ? 'dark' : 'light']
  for (const [name, value] of Object.entries(surfaces)) {
    root.style.setProperty(`--md-sys-color-${name}`, value)
  }
  // The dark primary is a light tone (60 to 80): text on it must be very
  // dark to reach 4.5:1
  if (isDark) {
    root.style.setProperty('--md-sys-color-on-primary', '#06140d')
  }
}

// Relative luminance and contrast ratio after WCAG 2.2
function channel(c) {
  const v = c / 255
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

export function luminance(hex) {
  const h = hex.replace('#', '')
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

export function contrastRatio(hex1, hex2) {
  const l1 = luminance(hex1)
  const l2 = luminance(hex2)
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1]
  return (hi + 0.05) / (lo + 0.05)
}

// Colour sets for the person cards of the charts. The values set the CSS
// variables that the charts read (see charts/palette.js).
export const TREE_PALETTES = {
  classic: {
    label: 'Classique',
    vars: {
      '--color-boy': '#64b5f6',
      '--color-girl': '#ef9a9a',
      '--color-unknown': '#b0bec5',
      '--color-other': '#ce93d8',
    },
  },
  soft: {
    label: 'Doux',
    vars: {
      '--color-boy': '#8fb3c9',
      '--color-girl': '#d9a5a0',
      '--color-unknown': '#bdb8ae',
      '--color-other': '#b9a6c9',
    },
  },
  forest: {
    label: 'Forêt',
    vars: {
      '--color-boy': '#4f8a73',
      '--color-girl': '#c98a5b',
      '--color-unknown': '#a3aaa5',
      '--color-other': '#8c7bb0',
    },
  },
  sepia: {
    label: 'Sépia',
    vars: {
      '--color-boy': '#8d6e52',
      '--color-girl': '#b98b6e',
      '--color-unknown': '#b5a896',
      '--color-other': '#9f8a7a',
    },
  },
  contrast: {
    label: 'Contrasté',
    vars: {
      '--color-boy': '#1f5fbf',
      '--color-girl': '#c2185b',
      '--color-unknown': '#5f6b6d',
      '--color-other': '#6a3d9a',
    },
  },
}

export const DEFAULT_TREE_PALETTE = 'forest'

// The palette chosen in the settings of this device
function storedTreePalette() {
  try {
    return JSON.parse(localStorage.getItem('grampsjs_settings'))
      ?.racinesTreePalette
  } catch (e) {
    return undefined
  }
}

// Sets the colours of the chosen tree palette on the document
export function applyTreePalette(key, root = document.documentElement) {
  const palette = TREE_PALETTES[key] ?? TREE_PALETTES[DEFAULT_TREE_PALETTE]
  for (const [name, value] of Object.entries(palette.vars)) {
    root.style.setProperty(name, value)
  }
}
