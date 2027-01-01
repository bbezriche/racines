/*
« Modifier ce que dit la bulle »: the name, the short text, the birth and the
death of a person, without leaving the tree. Only what was changed is saved, all
at once (see gramps_webapi/racines/bulles.py).
*/

import {html, css, LitElement, nothing} from 'lit'
import {keyed} from 'lit/directives/keyed.js'
import '@material/web/dialog/dialog.js'
import '@material/web/button/filled-button.js'
import '@material/web/button/text-button.js'
import '@material/web/textfield/filled-text-field.js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from './SharedStyles.js'
import './components/GrampsjsFormSelectDate.js'
import './components/GrampsjsFormSelectObjectList.js'
import {racinesGet, racinesPut} from './RacinesApi.js'
import {requestEdit} from './RacinesAddRelative.js'
import {TEXT_MAX} from './RacinesBubbles.js'
import {emptyDate, fireEvent} from './util.js'

const EVENTS = [
  {key: 'birth', title: 'Naissance'},
  {key: 'death', title: 'Décès'},
]

// What was changed in the form, in the shape the server expects
export function changedEssentials(before, now) {
  const changes = {}
  for (const key of ['given', 'surname', 'text']) {
    if (now[key].trim() !== before[key].trim()) changes[key] = now[key].trim()
  }
  for (const {key} of EVENTS) {
    const event = {}
    if (JSON.stringify(now[key].date) !== JSON.stringify(before[key].date)) {
      event.date = now[key].date
    }
    if (now[key].place !== before[key].place) event.place = now[key].place
    if (Object.keys(event).length) changes[key] = event
  }
  return changes
}

class RacinesBubbleEditor extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        md-dialog {
          width: min(600px, calc(100vw - 32px));
          max-width: 600px;
          --md-list-container-color: var(--md-sys-color-surface-container-high);
        }

        md-filled-text-field {
          width: 100%;
          margin-bottom: 14px;
        }

        .names {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
          gap: 0 14px;
        }

        h3 {
          margin: 14px 0 6px;
          font-size: 17px;
          font-weight: var(--grampsjs-font-weight-heading);
        }

        .error {
          margin: 0 0 14px;
          padding: 10px 14px;
          border-radius: 12px;
          background-color: var(--racines-danger-container);
          color: var(--md-sys-color-on-surface);
        }
      `,
    ]
  }

  static get properties() {
    return {
      _person: {state: true},
      _before: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _valid: {state: true},
    }
  }

  constructor() {
    super()
    this._clear()
  }

  _clear() {
    this._person = null
    this._before = null
    this._now = null
    this._busy = false
    this._error = ''
    this._valid = true
  }

  async open({handle, grampsId, name}) {
    this._clear()
    const {data, error} = await racinesGet(
      this.appState,
      `/api/racines/people/${handle}/essentials`
    )
    if (!data) {
      fireEvent(this, 'grampsjs:error', {
        message: error || this._('Cette personne n’est plus dans l’arbre.'),
      })
      return
    }
    this._before = data
    this._now = structuredClone(data)
    this._person = {handle, grampsId, name}
  }

  render() {
    if (!this._person) return ''
    return html`
      <md-dialog
        open
        @cancel="${e => {
          // A click beside the window does not lose what was typed
          if (e.target === e.currentTarget && this._hasChanges) {
            e.preventDefault()
          }
        }}"
        @closed="${e => {
          if (e.target === e.currentTarget) this._clear()
        }}"
      >
        <div slot="headline">${this._person.name}</div>
        <div slot="content">
          ${this._error
            ? html`<p class="error" role="alert">${this._error}</p>`
            : ''}
          ${keyed(this._person.handle, this._renderForm())}
        </div>
        <div slot="actions">
          <md-text-button id="full-page" @click="${this._openPage}"
            >${this._('Ouvrir la fiche complète')}</md-text-button
          >
          <md-text-button id="cancel" @click="${this._close}"
            >${this._('Annuler')}</md-text-button
          >
          <md-filled-button
            id="save"
            ?disabled="${this._busy || !this._valid}"
            @click="${this._save}"
            >${this._('Enregistrer')}</md-filled-button
          >
        </div>
      </md-dialog>
    `
  }

  _renderForm() {
    return html`
      <div class="names">
        ${this._renderText('given', this._('Prénom'))}
        ${this._renderText('surname', this._('Nom de famille'))}
      </div>
      ${this._renderText('text', this._('Petit texte sur la bulle'), {
        max: TEXT_MAX,
        hint: this._('Par exemple « Mamie Jeanne ». Il reste facultatif.'),
      })}
      ${EVENTS.map(
        ({key, title}) => html`
          <h3>${this._(title)}</h3>
          <grampsjs-form-select-date
            id="${key}-date"
            .appState="${this.appState}"
            .data="${this._before[key].date}"
            @formdata:changed="${e => {
              e.stopPropagation()
              this._change(key, {date: e.detail.data ?? emptyDate})
            }}"
          ></grampsjs-form-select-date>
          <grampsjs-form-select-object-list
            id="${key}-place"
            objectType="place"
            allowNew
            fixedMenuPosition
            .objectsInitial="${this._before[key].place
              ? [
                  {
                    object_type: 'place',
                    handle: this._before[key].place,
                    // The list asks for it
                    object: {},
                  },
                ]
              : []}"
            .appState="${this.appState}"
            @formdata:changed="${e => this._placeChanged(key, e)}"
          ></grampsjs-form-select-object-list>
        `
      )}
    `
  }

  _renderText(key, label, {max = 0, hint = ''} = {}) {
    return html`<md-filled-text-field
      id="${key}"
      label="${label}"
      value="${this._before[key]}"
      maxlength="${max || nothing}"
      supporting-text="${hint || nothing}"
      @input="${e => {
        this._now = {...this._now, [key]: e.target.value}
      }}"
    ></md-filled-text-field>`
  }

  get _hasChanges() {
    return Object.keys(changedEssentials(this._before, this._now)).length > 0
  }

  _change(key, change) {
    this._now = {...this._now, [key]: {...this._now[key], ...change}}
    this._valid = [
      ...this.renderRoot.querySelectorAll('grampsjs-form-select-date'),
    ].every(field => field.isValid())
  }

  _placeChanged(key, e) {
    // The form of a new place sends its own changes through here
    if (e.composedPath()[0].id !== `${key}-place-list`) return
    e.stopPropagation()
    this._change(key, {place: e.detail.data?.[0] ?? ''})
  }

  async _save() {
    const changes = changedEssentials(this._before, this._now)
    if (!Object.keys(changes).length) {
      this._close()
      return
    }
    if (this._busy) return
    this._busy = true
    this._error = ''
    const {data, error} = await racinesPut(
      this.appState,
      `/api/racines/people/${this._person.handle}/essentials`,
      changes
    )
    this._busy = false
    if (!data) {
      this._error = error || this._('La modification n’a pas été enregistrée.')
      return
    }
    this._close()
    fireEvent(window, 'db:changed')
    fireEvent(this, 'grampsjs:notification', {
      message: this._('C’est enregistré.'),
    })
  }

  _close() {
    this.renderRoot.querySelector('md-dialog')?.close()
  }

  _openPage() {
    const {grampsId} = this._person
    this._close()
    requestEdit(grampsId)
    fireEvent(this, 'nav', {path: `person/${grampsId}`})
  }
}

window.customElements.define('racines-bubble-editor', RacinesBubbleEditor)
