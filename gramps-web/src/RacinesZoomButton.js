/*
« 100 % » in the bar at the top: the size of everything on the screen, with a
slider that goes up and down. See RacinesZoom.js.
*/

import {html, css, LitElement} from 'lit'
import '@material/web/iconbutton/icon-button.js'
import '@material/web/button/text-button.js'
import {mdiMinus, mdiPlus} from '@mdi/js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from './SharedStyles.js'
import {relief, reliefPressed} from './RacinesRelief.js'
import {
  getZoom,
  setZoom,
  zoomFrame,
  ZOOM_DEFAULT,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
} from './RacinesZoom.js'
import './components/GrampsjsIcon.js'
import './components/GrampsjsTooltip.js'

const PANEL_WIDTH = 176

// « 110 % », with the space that never breaks
export const percentFr = zoom => `${zoom}\u00a0%`

export class RacinesZoomButton extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        :host {
          display: inline-block;
          flex: none;
          margin: 0 4px;
        }

        :host([hidden]) {
          display: none;
        }

        #button-zoom {
          box-sizing: border-box;
          min-width: 68px;
          height: 44px;
          padding: 0 10px;
          border: 0;
          border-radius: 22px;
          background-color: transparent;
          color: var(--md-sys-color-on-surface);
          font: inherit;
          font-size: 16px;
          font-weight: 500;
          font-variant-numeric: tabular-nums;
          white-space: nowrap;
          cursor: pointer;
          ${relief}
        }

        #button-zoom:hover {
          background-color: color-mix(in srgb, currentColor 8%, transparent);
        }

        #button-zoom:active {
          ${reliefPressed}
        }

        #button-zoom:focus-visible,
        input:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        /* the panel keeps its size and its place while everything else grows
           or shrinks: the slider must not run away from the mouse */
        #panel {
          position: fixed;
          inset: auto;
          box-sizing: border-box;
          width: ${PANEL_WIDTH}px;
          margin: 0;
          padding: 12px;
          border: 1px solid var(--md-sys-color-outline-variant);
          border-radius: 16px;
          background-color: var(--md-sys-color-surface-container);
          color: var(--md-sys-color-on-surface);
          box-shadow: 0 6px 24px rgba(0, 0, 0, 0.25);
        }

        #panel:popover-open {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 4px;
        }

        output {
          font-size: 22px;
          font-weight: 600;
          font-variant-numeric: tabular-nums;
        }

        input {
          writing-mode: vertical-lr;
          direction: rtl;
          appearance: none;
          width: 44px;
          height: 180px;
          margin: 4px 0;
          border-radius: 22px;
          background: transparent;
          cursor: pointer;
        }

        input::-webkit-slider-runnable-track {
          width: 8px;
          border-radius: 4px;
          background: linear-gradient(
            to top,
            var(--md-sys-color-primary) var(--filled),
            var(--md-sys-color-outline) var(--filled)
          );
        }

        input::-webkit-slider-thumb {
          appearance: none;
          width: 28px;
          height: 28px;
          margin-left: -10px;
          border: 3px solid var(--md-sys-color-surface-container);
          border-radius: 50%;
          background-color: var(--md-sys-color-primary);
          box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
        }

        @media (forced-colors: active) {
          input {
            appearance: auto;
          }
        }
      `,
    ]
  }

  constructor() {
    super()
    this._refresh = () => this.requestUpdate()
    this._close = () => this._panel?.hidePopover?.()
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('racines:zoom', this._refresh)
  }

  disconnectedCallback() {
    window.removeEventListener('racines:zoom', this._refresh)
    super.disconnectedCallback()
  }

  get _panel() {
    return this.renderRoot.querySelector('#panel')
  }

  willUpdate() {
    // in an ordinary browser, the zoom is that of the browser
    this.hidden = !zoomFrame()
  }

  updated() {
    // not in the template, which would erase the place given to the panel
    if (this._panel) this._panel.style.zoom = 100 / getZoom()
  }

  render() {
    if (this.hidden) return ''
    const zoom = getZoom()
    const label = this._('Taille de l’affichage')
    const filled = ((zoom - ZOOM_MIN) / (ZOOM_MAX - ZOOM_MIN)) * 100
    return html`
      <button
        id="button-zoom"
        aria-label="${label} : ${percentFr(zoom)}"
        aria-haspopup="dialog"
        popovertarget="panel"
      >
        ${percentFr(zoom)}
      </button>
      <grampsjs-tooltip for="button-zoom" .appState="${this.appState}"
        >${this._('Agrandir ou réduire tout l’affichage')}</grampsjs-tooltip
      >
      <div
        id="panel"
        popover
        role="dialog"
        aria-label="${label}"
        @beforetoggle="${this._place}"
        @toggle="${this._focus}"
      >
        <output aria-live="polite">${percentFr(zoom)}</output>
        ${this._renderStep(1, mdiPlus, 'Agrandir', zoom >= ZOOM_MAX)}
        <input
          type="range"
          min="${ZOOM_MIN}"
          max="${ZOOM_MAX}"
          step="${ZOOM_STEP}"
          .value="${String(zoom)}"
          style="--filled: ${filled}%"
          aria-label="${label}"
          aria-orientation="vertical"
          aria-valuetext="${percentFr(zoom)}"
          @input="${e => setZoom(e.target.value)}"
        />
        ${this._renderStep(-1, mdiMinus, 'Réduire', zoom <= ZOOM_MIN)}
        <md-text-button
          id="reset"
          ?disabled="${zoom === ZOOM_DEFAULT}"
          @click="${() => setZoom(ZOOM_DEFAULT)}"
          >${this._('Revenir à 100 %')}</md-text-button
        >
      </div>
    `
  }

  _renderStep(direction, icon, label, disabled) {
    return html`<md-icon-button
      class="${direction > 0 ? 'more' : 'less'}"
      aria-label="${this._(label)}"
      ?disabled="${disabled}"
      @click="${() => setZoom(getZoom() + direction * ZOOM_STEP)}"
      ><grampsjs-icon path="${icon}" color="currentColor"></grampsjs-icon
    ></md-icon-button>`
  }

  // Below the button, in the pixels of the screen: the zoom of the panel
  // undoes that of the page
  _place(e) {
    if (e.newState !== 'open') return
    const scale = getZoom() / 100
    const box = this.renderRoot
      .querySelector('#button-zoom')
      .getBoundingClientRect()
    const right = window.innerWidth * scale - PANEL_WIDTH - 8
    const left = ((box.left + box.right) / 2) * scale - PANEL_WIDTH / 2
    this._panel.style.left = `${Math.max(8, Math.min(left, right))}px`
    this._panel.style.top = `${box.bottom * scale + 6}px`
  }

  _focus(e) {
    if (e.newState === 'open') this._panel.querySelector('input').focus()
  }
}

window.customElements.define('racines-zoom-button', RacinesZoomButton)
