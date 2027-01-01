/*
The certification on the page of a person: the coloured band of a certified fiche,
the button that certifies it, and the question asked when something changed
since.
*/

import {html, css, LitElement} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from './SharedStyles.js'
import {
  CERTIFIED,
  CertificationController,
  TO_CHECK,
  certificationOf,
  certificationState,
  changedText,
  setCertified,
} from './RacinesCertification.js'
import {renderSeal} from './RacinesSeal.js'
import {formatDateFr} from './RacinesApi.js'
import {fireEvent} from './util.js'

class RacinesCertificationBadge extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        :host {
          display: block;
        }

        .band {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 10px 14px;
          width: fit-content;
          max-width: 100%;
          box-sizing: border-box;
          margin: 16px 0;
          padding: 10px 12px 10px 14px;
          border: 1px solid var(--racines-certified-border);
          border-radius: var(--racines-radius-m);
          background-color: var(--racines-certified-card);
          color: var(--md-sys-color-on-surface);
        }

        .band[data-state='to-check'] {
          border-style: dashed;
          background-color: var(--racines-card-color);
        }

        .band svg {
          flex: none;
        }

        .text {
          flex: 1 1 240px;
          font-size: 16px;
          line-height: 1.4;
        }

        strong {
          display: block;
          font-size: 17px;
          font-weight: var(--grampsjs-font-weight-heading);
        }

        .buttons {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
        }

        .offer {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px 14px;
          margin: 16px 0;
          font-size: 15px;
          color: var(--racines-muted-color);
        }
      `,
    ]
  }

  static get properties() {
    return {
      // The handle of the person
      handle: {type: String},
      // Whether the badge can be changed here
      canEdit: {type: Boolean},
      _busy: {state: true},
    }
  }

  constructor() {
    super()
    this.handle = ''
    this.canEdit = false
    this._busy = false
    this._certifications = new CertificationController(this)
  }

  render() {
    const state = certificationState(this.handle)
    if (!state) return this.canEdit ? this._renderOffer() : ''
    const {date, changed} = certificationOf(this.handle)
    const day = formatDateFr(date)
    return html`
      <div class="band" data-state="${state}" role="group">
        ${renderSeal(state, 40)}
        <div class="text">
          ${state === CERTIFIED
            ? html`<strong>${this._('Fiche certifiée')}</strong> ${day
                  ? this._('Informations sûres à 100 %, le %s.', day)
                  : this._('Informations sûres à 100 %.')}`
            : html`<strong>${this._('Certification à revérifier')}</strong>
                ${this._(
                  'Certifiée le %s. Depuis, ceci a changé : %s.',
                  day,
                  changedText(changed)
                )}`}
        </div>
        ${this.canEdit
          ? html`<div class="buttons">
              ${state === TO_CHECK
                ? html`<md-filled-button
                    id="confirm"
                    ?disabled="${this._busy}"
                    @click="${() => this._set(true)}"
                    >${this._('Tout est sûr')}</md-filled-button
                  >`
                : ''}
              <md-text-button
                id="remove"
                ?disabled="${this._busy}"
                @click="${() => this._set(false)}"
                >${this._('Retirer le badge')}</md-text-button
              >
            </div>`
          : ''}
      </div>
    `
  }

  _renderOffer() {
    return html`
      <div class="offer">
        <md-outlined-button
          id="certify"
          ?disabled="${this._busy}"
          @click="${() => this._set(true)}"
        >
          <span slot="icon">${renderSeal(CERTIFIED, 22)}</span>
          ${this._('Certifier cette fiche')}
        </md-outlined-button>
        <span>${this._('Quand tout est sûr à 100 %')}</span>
      </div>
    `
  }

  async _set(certified) {
    if (this._busy) return
    this._busy = true
    const {error} = await setCertified(this.appState, this.handle, certified)
    this._busy = false
    if (error) {
      fireEvent(this, 'grampsjs:error', {message: error})
      return
    }
    fireEvent(this, 'grampsjs:notification', {
      message: certified
        ? this._('Fiche certifiée : le sceau est dans l’arbre.')
        : this._('Badge retiré.'),
    })
    // The button that had the focus is gone
    await this.updateComplete
    this.renderRoot.querySelector('#remove, #certify')?.focus()
  }
}

window.customElements.define(
  'racines-certification-badge',
  RacinesCertificationBadge
)
