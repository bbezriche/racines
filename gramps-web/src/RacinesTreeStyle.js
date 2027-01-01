/*
The colours and photos of the charts, at the top of the « Personnaliser
l'arbre » dialog of the tree view.
*/

import {html, css, LitElement} from 'lit'
import '@material/web/switch/switch.js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from './SharedStyles.js'
import {
  DEFAULT_TREE_PALETTE,
  TREE_PALETTES,
  applyTreePalette,
} from './RacinesTheme.js'
import {showTreePhotos} from './RacinesApi.js'
import {relief, reliefPressed} from './RacinesRelief.js'

class RacinesTreeStyle extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        :host {
          display: block;
        }

        h3 {
          font-size: 17px;
          font-weight: var(--grampsjs-font-weight-heading);
          margin: 4px 0 10px 0;
        }

        .palettes {
          display: grid;
          grid-template-columns: repeat(5, minmax(0, 1fr));
          gap: 10px;
          margin-bottom: 22px;
        }

        button.palette {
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

        button.palette:active {
          ${reliefPressed}
        }

        button.palette[aria-checked='true'] {
          border-color: var(--md-sys-color-primary);
          background-color: var(--grampsjs-tonal-color);
          font-weight: var(--grampsjs-font-weight-medium);
        }

        button.palette:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        .swatches {
          display: flex;
          gap: 4px;
        }

        .swatches span {
          width: 22px;
          height: 22px;
          border-radius: 6px;
        }

        .photo {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 16px;
          min-height: 48px;
          margin-bottom: 18px;
        }

        .photo span {
          font-size: 16px;
        }
      `,
    ]
  }

  _selected() {
    const key = this.appState?.settings?.racinesTreePalette
    return key in TREE_PALETTES ? key : DEFAULT_TREE_PALETTE
  }

  render() {
    const selected = this._selected()
    return html`
      <h3 id="colors-title">${this._('Couleurs')}</h3>
      <div
        class="palettes"
        role="radiogroup"
        aria-labelledby="colors-title"
        @keydown="${this._handleKey}"
      >
        ${Object.entries(TREE_PALETTES).map(
          ([key, p]) => html`<button
            class="palette"
            role="radio"
            aria-checked="${key === selected ? 'true' : 'false'}"
            tabindex="${key === selected ? '0' : '-1'}"
            data-key="${key}"
            @click="${() => this._choose(key)}"
          >
            <span class="swatches" aria-hidden="true">
              <span style="background:${p.vars['--color-boy']}"></span>
              <span style="background:${p.vars['--color-girl']}"></span>
              <span style="background:${p.vars['--color-unknown']}"></span>
            </span>
            ${this._(p.label)}
          </button>`
        )}
      </div>
      <h3>${this._('Photos')}</h3>
      <label class="photo">
        <span>${this._('Afficher les photos des personnes dans l’arbre')}</span>
        <md-switch
          ?selected="${showTreePhotos(this.appState?.settings)}"
          @change="${e =>
            this.appState.updateSettings({
              racinesTreePhotos: e.target.selected,
            })}"
        ></md-switch>
      </label>
    `
  }

  _choose(key) {
    applyTreePalette(key)
    this.appState.updateSettings({racinesTreePalette: key})
  }

  // the arrows move the choice, as in a group of radio buttons
  _handleKey(e) {
    const keys = Object.keys(TREE_PALETTES)
    const i = keys.indexOf(this._selected())
    let j = -1
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown')
      j = (i + 1) % keys.length
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp')
      j = (i - 1 + keys.length) % keys.length
    if (j < 0) return
    e.preventDefault()
    this._choose(keys[j])
    this.updateComplete.then(() =>
      this.renderRoot.querySelector(`[data-key="${keys[j]}"]`)?.focus()
    )
  }
}

window.customElements.define('racines-tree-style', RacinesTreeStyle)
