/*
« Fiches certifiées »: certifies at once the people marked « OK » in ELIE, lists
those to check again, and sets the colour of the certified cards.
*/

import {html, css} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/dialog/dialog.js'
import {GrampsjsView} from './GrampsjsView.js'
import {GrampsjsStaleDataMixin} from '../mixins/GrampsjsStaleDataMixin.js'
import {racinesStyles} from '../RacinesStyles.js'
import {racinesGet} from '../RacinesApi.js'
import {
  CERTIFIED,
  TO_CHECK,
  changedText,
  setAllCertified,
} from '../RacinesCertification.js'
import {renderSeal} from '../RacinesSeal.js'
import {lifeYears} from '../RacinesFullTreePeople.js'
import {fireEvent} from '../util.js'
import '../RacinesCertifiedColor.js'

const PAGE = 20

const fiches = (n, text) => `${n} ${n > 1 ? 'fiches' : 'fiche'} ${text}`

export class RacinesViewCertified extends GrampsjsStaleDataMixin(GrampsjsView) {
  static get styles() {
    return [
      super.styles,
      racinesStyles,
      css`
        :host {
          margin: 24px 48px;
        }

        section {
          margin-bottom: 20px;
        }

        .count {
          display: flex;
          align-items: center;
          gap: 12px;
          font-size: 17px;
        }

        ul {
          margin: 12px 0;
          padding: 0;
          list-style: none;
        }

        li {
          padding: 4px 0;
          border-bottom: 1px solid var(--md-sys-color-outline-variant);
        }

        li a.r-link {
          display: inline-flex;
          align-items: center;
          min-height: 44px;
          margin-right: 8px;
        }

        .done {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px 16px;
        }

        racines-certified-color {
          max-width: 640px;
        }
      `,
    ]
  }

  static get properties() {
    return {
      _review: {state: true},
      _error: {state: true},
      // How many people of each list are shown
      _shown: {state: true},
      _confirming: {state: true},
      _busy: {state: true},
      // The people certified by the last click, to be able to undo it
      _last: {state: true},
      _message: {state: true},
    }
  }

  constructor() {
    super()
    this._review = null
    this._error = ''
    this._shown = {}
    this._confirming = false
    this._busy = false
    this._last = []
    this._message = ''
  }

  get _canEdit() {
    return Boolean(this.appState?.permissions?.canEdit)
  }

  renderContent() {
    return html`
      <div class="r-page">
        <h1 class="r-title">${this._('Fiches certifiées')}</h1>
        <p class="r-lead">
          ${this._(
            'Une fiche certifiée porte un sceau : vous êtes sûre à 100 % de tout ce qu’elle dit.'
          )}
        </p>
        <div class="done" role="status">
          ${this._message
            ? html`<span class="r-pill ok">${this._message}</span>`
            : ''}
          ${this._last.length
            ? html`<md-text-button
                id="undo"
                ?disabled="${this._busy}"
                @click="${this._undo}"
                >${this._('Annuler')}</md-text-button
              >`
            : ''}
        </div>
        ${this._renderReview()}
        <section class="r-card" aria-labelledby="color-title">
          <h2 class="r-h2" id="color-title">
            ${this._('Couleur des fiches certifiées')}
          </h2>
          <p class="r-muted">
            ${this._('Dans l’arbre, dans « Tout l’arbre » et sur les fiches.')}
          </p>
          <racines-certified-color
            .appState="${this.appState}"
          ></racines-certified-color>
        </section>
      </div>
      ${this._renderDialog()}
    `
  }

  _renderReview() {
    if (this._error) {
      return html`<p class="r-pill danger" role="alert">${this._error}</p>`
    }
    if (!this._review) {
      return html`<p class="r-muted">${this._('Lecture des fiches…')}</p>`
    }
    const {certified, to_check: toCheck, marked_ok: marked} = this._review
    return html`
      <p class="count">
        ${renderSeal(CERTIFIED, 32)}
        ${certified
          ? fiches(certified, certified > 1 ? 'certifiées' : 'certifiée')
          : this._(
              'Aucune fiche certifiée pour l’instant. Ouvrez la fiche d’une personne, puis cliquez sur « Certifier cette fiche ».'
            )}
      </p>
      ${marked.length ? this._renderMarked(marked) : ''}
      ${toCheck.length
        ? html`<section class="r-card" aria-labelledby="check-title">
            <h2 class="r-h2" id="check-title">
              ${fiches(toCheck.length, 'à revérifier')}
            </h2>
            <p class="count r-muted">
              ${renderSeal(TO_CHECK, 28)}
              ${this._(
                'Une information a changé depuis la certification. Ouvrez la fiche pour la confirmer.'
              )}
            </p>
            ${this._renderPeople('check', toCheck)}
          </section>`
        : ''}
    `
  }

  _renderMarked(marked) {
    return html`<section class="r-card" aria-labelledby="ok-title">
      <h2 class="r-h2" id="ok-title">
        ${fiches(
          marked.length,
          marked.length > 1 ? 'notées « OK »' : 'notée « OK »'
        )}
      </h2>
      <p class="r-muted">
        ${this._(
          'Leur nom finit par « OK » : c’est ainsi que vous notiez les fiches vérifiées dans votre ancien logiciel.'
        )}
      </p>
      ${this._canEdit
        ? html`<md-filled-button
            id="certify-all"
            ?disabled="${this._busy}"
            @click="${() => {
              this._confirming = true
            }}"
            >${marked.length > 1
              ? this._('Certifier ces %s fiches', marked.length)
              : this._('Certifier cette fiche')}</md-filled-button
          >`
        : ''}
      ${this._renderPeople('ok', marked)}
    </section>`
  }

  _renderPeople(list, people) {
    const shown = this._shown[list] ?? PAGE
    return html`
      <ul>
        ${people.slice(0, shown).map(
          person => html`<li>
            <a class="r-link" href="/person/${person.gramps_id}"
              >${person.name}</a
            >
            <span class="r-muted"
              >${lifeYears(person)}${person.changed
                ? html` (${this._(
                    'a changé : %s',
                    changedText(person.changed)
                  )})`
                : ''}</span
            >
          </li>`
        )}
      </ul>
      ${people.length > shown
        ? html`<md-outlined-button
            @click="${() => {
              this._shown = {...this._shown, [list]: shown + 5 * PAGE}
            }}"
            >${this._('Voir la suite')}</md-outlined-button
          >`
        : ''}
    `
  }

  _renderDialog() {
    const n = this._review?.marked_ok.length ?? 0
    const close = () => {
      this._confirming = false
    }
    return html`<md-dialog ?open="${this._confirming}" @closed="${close}">
      <div slot="headline">
        ${n > 1
          ? this._('Certifier ces %s fiches ?', n)
          : this._('Certifier cette fiche ?')}
      </div>
      <div slot="content">
        ${this._(
          'Elles porteront le sceau dans l’arbre. Le mot « OK » reste dans leur nom, et rien d’autre ne change. Vous pourrez annuler.'
        )}
      </div>
      <div slot="actions">
        <md-text-button @click="${close}">${this._('Annuler')}</md-text-button>
        <md-filled-button id="confirm-all" @click="${this._certifyAll}"
          >${this._('Certifier')}</md-filled-button
        >
      </div>
    </md-dialog>`
  }

  async _certifyAll() {
    this._confirming = false
    const handles = this._review.marked_ok.map(({handle}) => handle)
    if (!(await this._save(handles, true))) return
    this._last = handles
    this._message = `${fiches(
      handles.length,
      handles.length > 1 ? 'certifiées' : 'certifiée'
    )}.`
  }

  async _undo() {
    if (!(await this._save(this._last, false))) return
    this._last = []
    this._message = this._('C’est annulé : ces badges sont retirés.')
  }

  async _save(handles, certified) {
    if (this._busy) return false
    this._busy = true
    const {error} = await setAllCertified(this.appState, handles, certified)
    this._busy = false
    if (error) fireEvent(this, 'grampsjs:error', {message: error})
    return !error
  }

  firstUpdated() {
    super.firstUpdated()
    this._load()
  }

  updated(changed) {
    super.updated(changed)
    if (changed.has('active') && !this.active) {
      // An old « Annuler » would surprise
      this._last = []
      this._message = ''
    }
  }

  handleUpdateStaleData() {
    this._load()
  }

  async _load() {
    const {data, error} = await racinesGet(
      this.appState,
      '/api/racines/certifications/review'
    )
    this._error = error ?? ''
    if (data) this._review = data
  }
}

window.customElements.define('racines-view-certified', RacinesViewCertified)
