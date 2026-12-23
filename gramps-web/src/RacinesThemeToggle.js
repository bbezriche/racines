/*
Bascule clair / sombre de la barre du haut, à côté de « Aide » : une pilule
avec un soleil et une lune, sans texte. Le rond blanc glisse sur le soleil
(clair) ou sur la lune (sombre). Le choix est gardé dans les réglages
(settings.theme, comme le choix « Thème » des réglages) et s'applique tout de
suite à tout Racines.
*/

import {html, css, unsafeCSS, LitElement} from 'lit'
import {mdiWhiteBalanceSunny, mdiWeatherNight} from '@mdi/js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {
  applyScheme,
  getCurrentTheme,
  DEFAULT_PRIMARY,
  DEFAULT_SECONDARY,
} from './theme.js'
import {TREE_CONFIG_PRIMARY_COLOR, TREE_CONFIG_SECONDARY_COLOR} from './api.js'
import './components/GrampsjsTooltip.js'

// Le thème après un clic, à partir du thème affiché
export function nextTheme(current) {
  return current === 'dark' ? 'light' : 'dark'
}

// Couleurs propres à la pilule : les mêmes dans les deux thèmes, pour
// qu'elle se reconnaisse d'un coup d'œil (contrastes vérifiés dans
// test/unit/racinesThemeToggle.test.js)
export const TOGGLE_COLORS = {
  knob: '#ffffff',
  sun: '#c2410c',
  moon: '#1d4ed8',
  light: {track: '#e7e5e0', idle: '#5f6461'},
  dark: {track: '#1f2d4d', idle: '#a3adc2'},
}

function icon(path, color) {
  return html`<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="${path}" fill="${color}"></path>
  </svg>`
}

export class RacinesThemeToggle extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return css`
      :host {
        display: inline-flex;
        align-items: center;
        margin: 0 4px;
      }

      button {
        position: relative;
        width: 64px;
        height: 34px;
        padding: 0;
        border: 0;
        border-radius: 17px;
        cursor: pointer;
        background: ${unsafeCSS(TOGGLE_COLORS.light.track)};
        box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.18);
        transition: background-color 250ms ease;
        -webkit-tap-highlight-color: transparent;
      }

      button.dark {
        background: ${unsafeCSS(TOGGLE_COLORS.dark.track)};
        box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.45);
      }

      button:focus-visible {
        outline: 3px solid var(--md-sys-color-primary);
        outline-offset: 2px;
      }

      .icon {
        position: absolute;
        top: 5px;
        width: 24px;
        height: 24px;
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 1;
        pointer-events: none;
      }

      .icon svg {
        width: 18px;
        height: 18px;
      }

      .sun {
        left: 5px;
      }

      .moon {
        right: 5px;
      }

      .knob {
        position: absolute;
        top: 3px;
        left: 3px;
        width: 28px;
        height: 28px;
        border-radius: 50%;
        background: ${unsafeCSS(TOGGLE_COLORS.knob)};
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
        transition: transform 250ms cubic-bezier(0.3, 0.7, 0.4, 1);
      }

      button.dark .knob {
        transform: translateX(30px);
      }

      @media (prefers-reduced-motion: reduce) {
        button,
        .knob {
          transition: none;
        }
      }
    `
  }

  constructor() {
    super()
    this._onSystemChange = () => this.requestUpdate()
    this._onSettingsChange = () => this.requestUpdate()
  }

  connectedCallback() {
    super.connectedCallback()
    this._media = window.matchMedia('(prefers-color-scheme: dark)')
    this._media.addEventListener('change', this._onSystemChange)
    window.addEventListener('settings:changed', this._onSettingsChange)
  }

  disconnectedCallback() {
    this._media?.removeEventListener('change', this._onSystemChange)
    window.removeEventListener('settings:changed', this._onSettingsChange)
    super.disconnectedCallback()
  }

  // Le thème affiché : clair ou sombre, même quand le réglage suit Windows
  get current() {
    return getCurrentTheme(this.appState?.settings?.theme)
  }

  render() {
    const dark = this.current === 'dark'
    const colors = dark ? TOGGLE_COLORS.dark : TOGGLE_COLORS.light
    const label = dark
      ? 'Passer en affichage clair'
      : 'Passer en affichage sombre'
    return html`
      <button
        id="bascule-theme"
        class="${dark ? 'dark' : 'light'}"
        role="switch"
        aria-checked="${dark ? 'true' : 'false'}"
        aria-label="Affichage sombre"
        data-theme="${dark ? 'dark' : 'light'}"
        @click="${this._toggle}"
      >
        <span class="knob"></span>
        <span class="icon sun"
          >${icon(
            mdiWhiteBalanceSunny,
            dark ? colors.idle : TOGGLE_COLORS.sun
          )}</span
        >
        <span class="icon moon"
          >${icon(
            mdiWeatherNight,
            dark ? TOGGLE_COLORS.moon : colors.idle
          )}</span
        >
      </button>
      <grampsjs-tooltip for="bascule-theme" .appState="${this.appState}"
        >${label}</grampsjs-tooltip
      >
    `
  }

  _toggle() {
    const theme = nextTheme(this.current)
    this.appState.updateSettings({theme})
    const treeConfig = this.appState.treeConfig ?? {}
    try {
      applyScheme(
        treeConfig[TREE_CONFIG_PRIMARY_COLOR] || DEFAULT_PRIMARY,
        treeConfig[TREE_CONFIG_SECONDARY_COLOR] || DEFAULT_SECONDARY,
        theme
      )
    } catch {
      applyScheme(DEFAULT_PRIMARY, DEFAULT_SECONDARY, theme)
    }
    this.requestUpdate()
  }
}

window.customElements.define('racines-theme-toggle', RacinesThemeToggle)
