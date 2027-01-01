/*
Finds one person by name in a tree of the PC, open or not. Fires
« racines:person-picked » with the person ({handle, name, birth…}).
*/

import {html, css, LitElement} from 'lit'
import '@material/web/textfield/outlined-text-field.js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from './SharedStyles.js'
import {racinesStyles} from './RacinesStyles.js'
import {fireEvent} from './util.js'
import {racinesGet} from './RacinesApi.js'

const TYPING_MS = 250

// « de Marie », « d’Émile »
const deFr = name =>
  /^[aeiou]/i.test(name.normalize('NFD')) ? `d’${name}` : `de ${name}`

// « née le 3 mars 1970, Lyon · fille de Paul DURAND et de Jeanne LEFEVRE »
export function personFacts(person) {
  const byDefault = {M: ['né', 'mort', 'fils'], F: ['née', 'morte', 'fille']}
  const [born, dead, child] = byDefault[person.sex] ?? [
    'naissance :',
    'décès :',
    'enfant',
  ]
  // « 3 mars 1970 » → « le 3 mars 1970 », « 1970 » → « en 1970 »
  const when = text => {
    if (!byDefault[person.sex]) return text
    if (/^\d{1,2}(er)? /.test(text)) return `le ${text}`
    return /^\d{3,4}\b/.test(text) ? `en ${text}` : text
  }
  return [
    person.birth ? `${born} ${when(person.birth)}` : '',
    person.death ? `${dead} ${when(person.death)}` : '',
    person.parents?.length
      ? `${child} ${person.parents.map(deFr).join(' et ')}`
      : '',
    person.partners?.length
      ? `en couple avec ${person.partners.join(', ')}`
      : '',
  ].filter(Boolean)
}

export class RacinesPersonPicker extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      racinesStyles,
      css`
        :host {
          display: block;
        }

        md-outlined-text-field {
          width: 100%;
        }

        ul {
          list-style: none;
          margin: 8px 0 0 0;
          padding: 0;
          max-height: 320px;
          overflow-y: auto;
        }

        button {
          display: block;
          width: 100%;
          min-height: 48px;
          padding: 8px 12px;
          border: 0;
          border-radius: 10px;
          background: none;
          color: inherit;
          font: inherit;
          font-size: 17px;
          text-align: left;
          cursor: pointer;
        }

        button:hover {
          background-color: var(--grampsjs-tonal-color);
          color: var(--grampsjs-on-tonal-color);
        }

        button:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: -3px;
        }

        button span {
          display: block;
          font-size: 15px;
          color: var(--racines-muted-color);
        }
      `,
    ]
  }

  static get properties() {
    return {
      tree: {type: String},
      label: {type: String},
      _found: {state: true},
      _query: {state: true},
    }
  }

  constructor() {
    super()
    this.tree = ''
    this.label = ''
    this._found = null
    this._query = ''
    this._timer = null
  }

  disconnectedCallback() {
    clearTimeout(this._timer)
    super.disconnectedCallback()
  }

  clear() {
    this._found = null
    this._query = ''
  }

  render() {
    return html`
      <md-outlined-text-field
        type="search"
        label="${this.label}"
        .value="${this._query}"
        @input="${this._handleInput}"
      ></md-outlined-text-field>
      <div aria-live="polite">
        ${this._found?.length === 0
          ? html`<p class="r-small r-muted">
              ${this._('Personne de ce nom dans cet arbre.')}
            </p>`
          : ''}
        ${this._found?.length
          ? html`<ul>
              ${this._found.map(
                p => html`<li>
                  <button type="button" @click="${() => this._pick(p)}">
                    ${p.name}
                    <span>${personFacts(p).slice(0, 3).join(' · ')}</span>
                  </button>
                </li>`
              )}
            </ul>`
          : ''}
      </div>
    `
  }

  _handleInput(e) {
    this._query = e.target.value
    clearTimeout(this._timer)
    this._timer = setTimeout(() => this._search(), TYPING_MS)
  }

  async _search() {
    const query = this._query.trim()
    if (query.length < 2) {
      this._found = null
      return
    }
    const res = await racinesGet(
      this.appState,
      `/api/racines/trees/${encodeURIComponent(
        this.tree
      )}/people?q=${encodeURIComponent(query)}`
    )
    // an answer that comes after another letter was typed is out of date
    if (query === this._query.trim()) this._found = res.data ?? []
  }

  _pick(person) {
    this.clear()
    fireEvent(this, 'racines:person-picked', {person})
  }
}

window.customElements.define('racines-person-picker', RacinesPersonPicker)
