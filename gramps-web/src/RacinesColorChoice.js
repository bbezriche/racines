/*
A choice of colours, one big button for each: <racines-color-choice>. It sends
a `choose` event with the key of the chosen colour. Used for the colours of the
tree and for those of certified people.
*/

import {html, css, LitElement} from 'lit'
import {sharedStyles} from './SharedStyles.js'
import {relief, reliefPressed} from './RacinesRelief.js'
import {fireEvent} from './util.js'

class RacinesColorChoice extends LitElement {
  static get styles() {
    return [
      sharedStyles,
      css`
        :host {
          display: block;
        }

        .choices {
          display: grid;
          grid-template-columns: repeat(
            var(--racines-choice-columns, 5),
            minmax(0, 1fr)
          );
          gap: 10px;
        }

        button {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 8px;
          min-height: 76px;
          padding: 10px 8px;
          border: 2px solid var(--md-sys-color-outline-variant);
          border-radius: 14px;
          background: var(--racines-card-color, transparent);
          color: var(--md-sys-color-on-surface);
          font: inherit;
          font-size: 15px;
          cursor: pointer;
          ${relief}
        }

        button:active {
          ${reliefPressed}
        }

        button[aria-checked='true'] {
          border-color: var(--md-sys-color-primary);
          background-color: var(--grampsjs-tonal-color);
          font-weight: var(--grampsjs-font-weight-medium);
        }

        button:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        .swatches {
          display: flex;
          gap: 4px;
        }

        .swatches i {
          width: 22px;
          height: 22px;
          border-radius: 6px;
        }

        @media (max-width: 600px) {
          .choices {
            grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
          }
        }
      `,
    ]
  }

  static get properties() {
    return {
      // [{key, label, swatch}], where `swatch` is what shows the colour
      options: {attribute: false},
      selected: {type: String},
      // What is being chosen, for the screen readers
      label: {type: String},
    }
  }

  constructor() {
    super()
    this.options = []
    this.selected = ''
    this.label = ''
  }

  render() {
    return html`
      <div
        class="choices"
        role="radiogroup"
        aria-label="${this.label}"
        @keydown="${this._handleKey}"
      >
        ${this.options.map(
          ({key, label, swatch}) => html`<button
            type="button"
            role="radio"
            aria-checked="${key === this.selected ? 'true' : 'false'}"
            tabindex="${key === this.selected ? '0' : '-1'}"
            data-key="${key}"
            @click="${() => this._choose(key)}"
          >
            <span class="swatches" aria-hidden="true">${swatch}</span>
            ${label}
          </button>`
        )}
      </div>
    `
  }

  _choose(key) {
    this.selected = key
    fireEvent(this, 'choose', {key})
  }

  // The arrows move the choice, as in a group of radio buttons
  _handleKey(e) {
    const keys = this.options.map(({key}) => key)
    const i = keys.indexOf(this.selected)
    const step = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[
      e.key
    ]
    if (!step) return
    e.preventDefault()
    const key = keys[(i + step + keys.length) % keys.length]
    this._choose(key)
    this.updateComplete.then(() =>
      this.renderRoot.querySelector(`[data-key="${key}"]`)?.focus()
    )
  }
}

window.customElements.define('racines-color-choice', RacinesColorChoice)
