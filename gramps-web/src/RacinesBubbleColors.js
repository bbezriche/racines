/*
The colours a person's card can take in the charts: the certified people, and
the cards coloured by hand. One set for both, so that they go together.

`card` is behind the text, `border` around it, `seal` and `mark` are the seal
of certified people and the sign in it. Every colour has a light and a dark
version, as CSS variables (--racines-bubble-bleu-card): save the key of a
colour, never its value, and it follows the theme. The contrasts are checked
in test/unit/racinesBubbleColors.test.js.
*/

export const BUBBLE_COLORS = {
  or: {
    label: 'Doré',
    light: {
      card: '#fdf0c4',
      border: '#d3a933',
      seal: '#a87400',
      mark: '#ffffff',
    },
    dark: {
      card: '#453813',
      border: '#a88a35',
      seal: '#f0c350',
      mark: '#2b2100',
    },
  },
  corail: {
    label: 'Corail',
    light: {
      card: '#fde3d6',
      border: '#dd8a63',
      seal: '#b4491c',
      mark: '#ffffff',
    },
    dark: {
      card: '#4a2a1c',
      border: '#b06c4c',
      seal: '#f5a27d',
      mark: '#2d1206',
    },
  },
  rose: {
    label: 'Rose',
    light: {
      card: '#fbdde8',
      border: '#d97a9e',
      seal: '#b02a62',
      mark: '#ffffff',
    },
    dark: {
      card: '#46222f',
      border: '#ad5f7c',
      seal: '#f39dbc',
      mark: '#2d0a18',
    },
  },
  violet: {
    label: 'Violet',
    light: {
      card: '#e9e0fa',
      border: '#a489d8',
      seal: '#6b43b5',
      mark: '#ffffff',
    },
    dark: {
      card: '#34264f',
      border: '#8168b5',
      seal: '#c6aef3',
      mark: '#1c0b38',
    },
  },
  bleu: {
    label: 'Bleu',
    light: {
      card: '#dbe8fb',
      border: '#7ba2dd',
      seal: '#2b5fae',
      mark: '#ffffff',
    },
    dark: {
      card: '#1f3150',
      border: '#5a80b8',
      seal: '#9bc1f5',
      mark: '#071a33',
    },
  },
  turquoise: {
    label: 'Turquoise',
    light: {
      card: '#d0efee',
      border: '#55aeab',
      seal: '#0e7470',
      mark: '#ffffff',
    },
    dark: {
      card: '#163b3a',
      border: '#3f8f8b',
      seal: '#74d3cf',
      mark: '#04211f',
    },
  },
  vert: {
    label: 'Vert',
    light: {
      card: '#dcf0d3',
      border: '#7fb56a',
      seal: '#3f7a2a',
      mark: '#ffffff',
    },
    dark: {
      card: '#263c1d',
      border: '#66924f',
      seal: '#a5d98c',
      mark: '#0f2406',
    },
  },
  gris: {
    label: 'Gris',
    light: {
      card: '#e1e4e7',
      border: '#98a1a8',
      seal: '#56616a',
      mark: '#ffffff',
    },
    dark: {
      card: '#3a4147',
      border: '#7d878e',
      seal: '#c3ccd3',
      mark: '#14191d',
    },
  },
}

// The certified people are gold unless another colour is chosen
export const DEFAULT_CERTIFIED_COLOR = 'or'

const PARTS = ['card', 'border', 'seal', 'mark']

// The CSS variables of all the colours, for the 'light' or 'dark' theme
export function bubbleVariables(theme) {
  return Object.fromEntries(
    Object.entries(BUBBLE_COLORS).flatMap(([key, color]) =>
      PARTS.map(part => [`--racines-bubble-${key}-${part}`, color[theme][part]])
    )
  )
}

// The colour of the certified people in the settings of this device
export function certifiedColor(settings) {
  const key = settings?.racinesCertifiedColor
  return Object.hasOwn(BUBBLE_COLORS, key ?? '') ? key : DEFAULT_CERTIFIED_COLOR
}

// The colour of all the others, or '' while they have none. They never have
// that of the certified people, who would not stand out any more.
export function plainColor(settings) {
  const key = settings?.racinesPlainColor
  return Object.hasOwn(BUBBLE_COLORS, key ?? '') &&
    key !== certifiedColor(settings)
    ? key
    : ''
}

// The two groups of bubbles whose colour is chosen at once
export const COLOR_GROUPS = {
  certified: {
    label: 'Toutes les bulles certifiées',
    setting: 'racinesCertifiedColor',
    selected: certifiedColor,
    other: plainColor,
    first: [],
  },
  plain: {
    label: 'Toutes les bulles non certifiées',
    setting: 'racinesPlainColor',
    selected: plainColor,
    other: certifiedColor,
    first: [['', 'Sans couleur']],
  },
}

// What a group can take, as [key, label]: all but the colour of the other one
export function groupChoices(group, settings) {
  const {first, other} = COLOR_GROUPS[group]
  const taken = other(settings)
  return [
    ...first,
    ...Object.entries(BUBBLE_COLORS)
      .filter(([key]) => key !== taken)
      .map(([key, {label}]) => [key, label]),
  ]
}

// Gives its colour to a group, on all the screens
export function chooseGroupColor(appState, group, key) {
  const change = {[COLOR_GROUPS[group].setting]: key}
  applyCertifiedColor({...appState.settings, ...change})
  appState.updateSettings(change)
}

// Gives the certified people their colour, in both themes
export function applyCertifiedColor(settings, root = document.documentElement) {
  const key = certifiedColor(settings)
  for (const part of PARTS) {
    root.style.setProperty(
      `--racines-certified-${part}`,
      `var(--racines-bubble-${key}-${part})`
    )
  }
}
