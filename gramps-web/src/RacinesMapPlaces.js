/*
On the map page: puts the places of the tree on the map each time the page
opens or the tree changes (the map calls locate()), says how many were added, and leads to those that
need an answer. Nothing to click when everything is certain.
*/

import {html, css, LitElement} from 'lit'
import {mdiMapMarkerCheckOutline, mdiMapMarkerQuestionOutline} from '@mdi/js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from './SharedStyles.js'
import {relief, reliefPressed} from './RacinesRelief.js'
import {locatePlaces, placedFr, toCheckFr} from './RacinesPlaces.js'
import {fireEvent} from './util.js'
import './components/GrampsjsIcon.js'

const MESSAGE_MS = 12000
// a search that takes less is over before the message could be read
const PATIENCE_MS = 400

export class RacinesMapPlaces extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        :host {
          position: absolute;
          right: 64px;
          top: 90px;
          z-index: 2;
          display: flex;
          flex-direction: column;
          align-items: flex-end;
          gap: 8px;
          max-width: calc(100% - 500px);
          pointer-events: none;
        }

        p,
        a {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          min-height: 44px;
          box-sizing: border-box;
          margin: 0;
          padding: 8px 18px;
          border: 1px solid var(--racines-card-border);
          border-radius: 22px;
          background-color: var(--racines-card-color);
          box-shadow: var(--racines-shadow-2);
          color: var(--md-sys-color-on-surface);
          font-size: 16px;
          line-height: 1.35;
        }

        a,
        a:visited {
          ${relief}
          color: var(--md-sys-color-on-surface);
          font-weight: var(--grampsjs-font-weight-medium);
          text-decoration: none;
          pointer-events: auto;
        }

        a:hover {
          text-decoration: underline;
        }

        a:active {
          ${reliefPressed}
        }

        a:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        a grampsjs-icon {
          color: var(--racines-warning-color);
        }

        p grampsjs-icon {
          color: var(--racines-success-color);
        }

        @media (max-width: 900px) {
          :host {
            top: auto;
            bottom: 48px;
            right: 12px;
            max-width: calc(100% - 24px);
          }
        }
      `,
    ]
  }

  static get properties() {
    return {
      _busy: {state: true},
      _placed: {state: true},
      _toCheck: {state: true},
    }
  }

  constructor() {
    super()
    this._busy = false
    this._placed = 0
    this._toCheck = 0
    this._running = null
    this._again = false
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    clearTimeout(this._timer)
  }

  render() {
    return html`
      <div role="status" aria-live="polite">
        ${this._busy
          ? html`<p>${this._('Racines place vos lieux sur la carte…')}</p>`
          : this._placed
          ? html`<p>
              <grampsjs-icon
                path="${mdiMapMarkerCheckOutline}"
                color="currentColor"
              ></grampsjs-icon
              >${placedFr(this._placed)}
            </p>`
          : ''}
      </div>
      ${this._toCheck
        ? html`<a href="/lieux-carte">
            <grampsjs-icon
              path="${mdiMapMarkerQuestionOutline}"
              color="currentColor"
            ></grampsjs-icon
            >${toCheckFr(this._toCheck)}
          </a>`
        : ''}
    `
  }

  // One search at a time; a change made meanwhile starts another one
  async locate() {
    if (!this.appState?.permissions?.canEdit) return
    if (this._running) {
      this._again = true
      return
    }
    this._running = this._locate()
    await this._running
    this._running = null
    if (this._again) {
      this._again = false
      await this.locate()
    }
  }

  async _locate() {
    const patience = setTimeout(() => {
      this._busy = true
    }, PATIENCE_MS)
    const {data} = await locatePlaces(this.appState)
    clearTimeout(patience)
    this._busy = false
    // without an answer the map stays as it is, and tries again next time
    if (!data) return
    this._toCheck = data.to_check ?? 0
    if (!data.placed) return
    this._placed = data.placed
    clearTimeout(this._timer)
    this._timer = setTimeout(() => {
      this._placed = 0
    }, MESSAGE_MS)
    fireEvent(this, 'racines:places-located')
    // the map and the other pages read the places again
    fireEvent(window, 'db:changed')
  }
}

window.customElements.define('racines-map-places', RacinesMapPlaces)
