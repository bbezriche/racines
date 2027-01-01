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
import './RacinesColorChoice.js'
import './RacinesCertifiedColor.js'
import './RacinesBubbleContent.js'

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

        racines-color-choice,
        racines-certified-color,
        racines-plain-color,
        racines-bubble-content {
          margin-bottom: 22px;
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

  static get properties() {
    return {
      // The person whose bubble is the example of « Ce que les bulles
      // affichent », which the other charts do not offer
      person: {type: Object},
      nameDisplayFormat: {type: String},
      bubbles: {type: Boolean},
    }
  }

  constructor() {
    super()
    this.person = null
    this.nameDisplayFormat = undefined
    this.bubbles = false
  }

  _selected() {
    const key = this.appState?.settings?.racinesTreePalette
    return key in TREE_PALETTES ? key : DEFAULT_TREE_PALETTE
  }

  render() {
    return html`
      <h3>${this._('Couleurs')}</h3>
      <racines-color-choice
        label="${this._('Couleurs')}"
        .options="${Object.entries(TREE_PALETTES).map(([key, p]) => ({
          key,
          label: this._(p.label),
          swatch: ['boy', 'girl', 'unknown'].map(
            sex => html`<i style="background:${p.vars[`--color-${sex}`]}"></i>`
          ),
        }))}"
        selected="${this._selected()}"
        @choose="${e => this._choose(e.detail.key)}"
      ></racines-color-choice>
      <h3>${this._('Toutes les bulles certifiées')}</h3>
      <racines-certified-color
        .appState="${this.appState}"
      ></racines-certified-color>
      <h3>${this._('Toutes les bulles non certifiées')}</h3>
      <racines-plain-color .appState="${this.appState}"></racines-plain-color>
      ${this.bubbles
        ? html`<h3>${this._('Ce que les bulles affichent')}</h3>
            <racines-bubble-content
              .appState="${this.appState}"
              .person="${this.person}"
              .nameDisplayFormat="${this.nameDisplayFormat}"
            ></racines-bubble-content>`
        : ''}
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
}

window.customElements.define('racines-tree-style', RacinesTreeStyle)
