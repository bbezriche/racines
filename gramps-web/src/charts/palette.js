import {sexColor} from '../util.js'
// RACINES
import {BUBBLE_COLORS, DEFAULT_CERTIFIED_COLOR} from '../RacinesBubbleColors.js'

// Colours of chart content. The values are CSS variables, so charts follow
// the app theme.
export const chartPalette = {
  sex: sexColor,
  personBox: 'var(--grampsjs-chart-person-box)',
  text: 'var(--grampsjs-body-font-color-90)',
  // Opaque, so that links that run along each other look like one
  link: 'var(--grampsjs-chart-link)',
  familyMarker: 'var(--grampsjs-chart-link)',
  triangle: 'var(--grampsjs-body-font-color-35)',
  triangleHover: 'var(--grampsjs-body-font-color-10)',
  shadow: 'var(--grampsjs-body-font-color-30)',
  // The background of the view
  background: 'var(--md-sys-color-surface)',
  addButton: 'var(--mdc-theme-secondary, #0277bd)',
  addButtonIcon: '#ffffff',
  fanRoot: 'var(--grampsjs-color-shade-120)',
  fanNoValue: 'var(--grampsjs-color-shade-220)',
  fanText: 'var(--grampsjs-body-font-color-70)',
  legendText: 'var(--grampsjs-body-font-color)',
  // RACINES: certified people
  certified: {
    card: 'var(--racines-certified-card)',
    border: 'var(--racines-certified-border)',
    seal: 'var(--racines-certified-seal)',
    mark: 'var(--racines-certified-mark)',
  },
  // RACINES: the cards coloured by hand
  bubbles: Object.fromEntries(
    Object.keys(BUBBLE_COLORS).map(key => [
      key,
      {
        card: `var(--racines-bubble-${key}-card)`,
        border: `var(--racines-bubble-${key}-border)`,
      },
    ])
  ),
}

// Colours of categories, such as matches or event types, in a fixed order.
// Neighbouring colours stay apart for colour-blind readers.
export const categoricalColors = [
  '#2a78d6',
  '#eb6834',
  '#1baf7a',
  '#eda100',
  '#e87ba4',
  '#008300',
  '#6250d6',
  '#e34948',
]

// The colour of the remaining categories once the categorical colours run out
export const categoricalOther = '#999999'

// Colours of exported charts: the light theme as opaque colours on a white
// background, so a saved file looks the same in any app and theme
export const exportPalette = {
  sex: {F: '#ef9a9a', M: '#64b5f6', X: '#ce93d8', U: '#b0bec5'},
  background: '#ffffff',
  personBox: '#e6e6e6',
  text: '#1a1a1a',
  link: '#999999',
  familyMarker: '#999999',
  triangle: '#a6a6a6',
  triangleHover: '#e6e6e6',
  shadow: '#b3b3b3',
  addButton: '#0277bd',
  addButtonIcon: '#ffffff',
  fanRoot: '#787878',
  fanNoValue: '#dcdcdc',
  fanText: '#4d4d4d',
  legendText: '#333333',
  // RACINES: the default, see svgExport.js
  certified: BUBBLE_COLORS[DEFAULT_CERTIFIED_COLOR].light,
  bubbles: Object.fromEntries(
    Object.entries(BUBBLE_COLORS).map(([key, {light}]) => [key, light])
  ),
}
