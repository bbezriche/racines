/*
« Supprimer cette personne »: says what that entails, and does it once it is
confirmed. Used by the menu of the bubbles and by the page of a person. Racines
saves the tree first, and « Annuler » brings everything back (see
gramps_webapi/racines/suppression.py and docs/adr/0023).
*/

import {html, css, LitElement} from 'lit'
import '@material/web/dialog/dialog.js'
import '@material/web/button/filled-button.js'
import '@material/web/button/text-button.js'
import {mdiShieldCheckOutline} from '@mdi/js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from './SharedStyles.js'
import './components/GrampsjsIcon.js'
import {formatNumber, racinesDelete, racinesGet} from './RacinesApi.js'
import {certificationState} from './RacinesCertification.js'
import {fireEvent} from './util.js'

// Names written in full; the others are counted
const NAMES = 6
// Milliseconds to change one's mind. The notifications keep « Annuler » after.
const UNDO_TIME = 30000

const counted = (n, one, many) => `${formatNumber(n)} ${n > 1 ? many : one}`

export function namesText(names) {
  const more = names.length - NAMES
  return more > 1
    ? `${names.slice(0, NAMES).join(', ')} et ${formatNumber(more)} autres`
    : names.join(', ')
}

// What deleting a person entails, as {text, relatives?}, from the answer of the
// server
export function consequences(
  {
    events = 0,
    parents = [],
    partners = [],
    children = [],
    media = 0,
    notes = 0,
    cut_off: cutOff = 0,
    is_home: isHome = false,
    next = null,
  },
  certified = false
) {
  const found = [
    {
      text: events
        ? `Sa fiche est effacée, avec ${
            events > 1
              ? `ses ${formatNumber(
                  events
                )} événements (naissance, profession…)`
              : 'son événement'
          }.`
        : 'Sa fiche est effacée.',
    },
  ]
  if (certified) {
    found.push({
      text: 'Cette fiche était certifiée : son sceau disparaît aussi.',
    })
  }
  const relatives = [
    [parents.length > 1 ? 'Parents' : 'Parent', parents],
    [partners.length > 1 ? 'Conjoints' : 'Conjoint', partners],
    [children.length > 1 ? 'Enfants' : 'Enfant', children],
  ]
    .filter(([, names]) => names.length)
    .map(([label, names]) => `${label} : ${namesText(names)}`)
  if (relatives.length) {
    found.push({
      text: 'Ses proches restent dans l’arbre, mais ne lui sont plus reliés :',
      relatives,
    })
  }
  if (cutOff) {
    found.push({
      text:
        cutOff > 1
          ? `${formatNumber(
              cutOff
            )} personnes ne seront plus reliées au reste de l’arbre. Elles restent visibles dans « Afficher tout ».`
          : 'Une personne ne sera plus reliée au reste de l’arbre. Elle reste visible dans « Afficher tout ».',
    })
  }
  const kept = [
    media && counted(media, 'photo ou document', 'photos ou documents'),
    notes && counted(notes, 'note', 'notes'),
  ].filter(Boolean)
  if (kept.length) {
    found.push({
      text: `Ce qui était joint à sa fiche n’est pas effacé : ${kept.join(
        ' et '
      )}.`,
    })
  }
  if (isHome) {
    found.push({
      text: next
        ? `C’est la personne de départ de l’arbre : ${next.name} la remplacera.`
        : 'C’est la personne de départ de l’arbre : il faudra en choisir une autre.',
    })
  }
  return found
}

class RacinesDeletePerson extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        md-dialog {
          width: min(560px, calc(100vw - 32px));
          max-width: 560px;
        }

        p,
        li {
          font-size: 17px;
          line-height: 1.5;
        }

        p {
          margin: 0 0 10px;
        }

        ul {
          margin: 0 0 16px;
          padding-left: 22px;
        }

        li {
          margin-bottom: 8px;
          overflow-wrap: anywhere;
        }

        li span {
          display: block;
          margin-top: 2px;
        }

        .safe {
          display: flex;
          align-items: flex-start;
          gap: 12px;
          margin: 0;
          padding: 12px 14px;
          border-radius: 12px;
          background-color: var(--grampsjs-tonal-color);
          color: var(--grampsjs-on-tonal-color);
          font-size: 16px;
        }

        .safe grampsjs-icon {
          flex: none;
        }

        .error {
          margin: 14px 0 0;
          color: var(--racines-danger-color);
        }

        #confirm-delete {
          --md-filled-button-container-color: #b3261e;
          --md-filled-button-label-text-color: #ffffff;
          --md-filled-button-hover-label-text-color: #ffffff;
          --md-filled-button-focus-label-text-color: #ffffff;
          --md-filled-button-pressed-label-text-color: #ffffff;
        }
      `,
    ]
  }

  static get properties() {
    return {
      _person: {state: true},
      _deletion: {state: true},
      _busy: {state: true},
      _error: {state: true},
    }
  }

  constructor() {
    super()
    this._clear()
  }

  _clear() {
    this._person = null
    this._deletion = null
    this._busy = false
    this._error = ''
  }

  // Asks before deleting a person. `undoPath` is the page to show again after
  // « Annuler ». `leave(next)` is called once the person is deleted and before
  // the other pages are told: a screen that shows them goes elsewhere, for
  // example to `next`, their closest relative ({gramps_id, name} or null).
  async open({handle, grampsId, undoPath, leave}) {
    if (this._busy) return
    this._clear()
    const home = this.appState?.settings?.homePerson ?? ''
    const {data, error} = await racinesGet(
      this.appState,
      `/api/racines/people/${handle}/deletion?home=${encodeURIComponent(home)}`
    )
    if (!data) {
      fireEvent(this, 'grampsjs:error', {
        message: error || this._('Cette personne n’est plus dans l’arbre.'),
      })
      return
    }
    this._deletion = data
    this._person = {handle, grampsId, undoPath, leave}
  }

  render() {
    if (!this._person) return ''
    const {handle} = this._person
    const list = consequences(
      this._deletion,
      Boolean(certificationState(handle))
    )
    return html`
      <md-dialog
        open
        type="alert"
        @opened="${() => this.renderRoot.getElementById('keep')?.focus()}"
        @cancel="${e => this._busy && e.preventDefault()}"
        @closed="${e => {
          if (e.target === e.currentTarget) this._clear()
        }}"
      >
        <div slot="headline">
          ${this._('Supprimer %s ?', this._deletion.name)}
        </div>
        <div slot="content">
          <p>${this._('Voici ce qui va se passer :')}</p>
          <ul>
            ${list.map(
              ({text, relatives = []}) => html`<li>
                ${this._(text)}${relatives.map(
                  line => html`<span>${this._(line)}</span>`
                )}
              </li>`
            )}
          </ul>
          <p class="safe">
            <grampsjs-icon
              path="${mdiShieldCheckOutline}"
              color="currentColor"
            ></grampsjs-icon>
            <span
              >${this._(
                'Racines garde d’abord une copie de votre arbre. Et juste après, le bouton « Annuler » remet tout comme avant.'
              )}</span
            >
          </p>
          ${this._error
            ? html`<p class="error" role="alert">${this._error}</p>`
            : ''}
        </div>
        <div slot="actions">
          <md-text-button
            id="keep"
            ?disabled="${this._busy}"
            @click="${this._close}"
            >${this._('Annuler')}</md-text-button
          >
          <md-filled-button
            id="confirm-delete"
            ?disabled="${this._busy}"
            @click="${this._delete}"
            >${this._busy
              ? this._('Suppression en cours…')
              : this._('Supprimer')}</md-filled-button
          >
        </div>
      </md-dialog>
    `
  }

  _close() {
    this.renderRoot.querySelector('md-dialog')?.close()
  }

  async _delete() {
    if (this._busy) return
    this._busy = true
    this._error = ''
    const {handle, grampsId, undoPath, leave} = this._person
    const {is_home: isHome, next} = this._deletion
    const {data, error} = await racinesDelete(
      this.appState,
      `/api/racines/people/${handle}`
    )
    this._busy = false
    if (!data) {
      this._error = error || this._('Cette personne n’est plus dans l’arbre.')
      return
    }
    this._close()
    const setHome = homePerson =>
      this.appState.updateSettings({homePerson}, true)
    if (isHome) setHome(next?.gramps_id ?? '')
    await leave?.(next)
    fireEvent(window, 'db:changed')
    fireEvent(window, 'transaction:undo', {
      message: this._('%s n’est plus dans l’arbre.', data.name),
      transaction: data.transaction,
      redirect: undoPath ?? `person/${grampsId}`,
      timeout: UNDO_TIME,
      undone: () => isHome && setHome(grampsId),
    })
  }
}

window.customElements.define('racines-delete-person', RacinesDeletePerson)
