/*
« Lieux sur la carte »: the places Racines is not sure about, each with the
possible towns as buttons; then those it placed by itself, to check or change,
and those left off the map. See docs/adr/0022.
*/

import {html, css} from 'lit'
import '@material/web/button/filled-tonal-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/textfield/outlined-text-field.js'
import {mdiCheckDecagramOutline, mdiMapMarkerOutline} from '@mdi/js'
import {GrampsjsView} from './GrampsjsView.js'
import {GrampsjsStaleDataMixin} from '../mixins/GrampsjsStaleDataMixin.js'
import {racinesStyles} from '../RacinesStyles.js'
import '../components/GrampsjsIcon.js'
import {fireEvent} from '../util.js'
import {
  askAgain,
  choosePosition,
  fetchPlacesToCheck,
  leaveOffMap,
  locatePlaces,
  searchDirectory,
  toCheckFr,
  whoFr,
} from '../RacinesPlaces.js'

const PAGE = 15
const SEARCH_DELAY_MS = 250

const fold = text =>
  String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()

// Those read despite a different spelling first: they are worth a look
export function placedRows(places, filter = '') {
  const wanted = fold(filter).trim()
  return places
    .filter(p => !wanted || fold(`${p.name} ${p.label}`).includes(wanted))
    .sort((a, b) => (b.how === 'spelling') - (a.how === 'spelling'))
}

export class RacinesViewPlaces extends GrampsjsStaleDataMixin(GrampsjsView) {
  static get styles() {
    return [
      super.styles,
      racinesStyles,
      css`
        :host {
          margin: 24px 48px;
        }

        .place {
          margin-bottom: 16px;
        }

        .place h3 {
          font-family: var(--grampsjs-heading-font-family);
          font-size: 19px;
          font-weight: var(--grampsjs-font-weight-heading);
          margin: 0 0 4px 0;
          outline: none;
        }

        .place p {
          margin: 0 0 12px 0;
        }

        .options,
        .results {
          display: flex;
          flex-wrap: wrap;
          gap: 12px;
          margin: 0 0 8px 0;
          padding: 0;
          list-style: none;
        }

        md-filled-tonal-button,
        md-outlined-button,
        md-text-button {
          min-height: 44px;
        }

        .search {
          margin: 8px 0 12px 0;
        }

        .search md-outlined-text-field {
          width: min(100%, 420px);
          margin-bottom: 12px;
        }

        ul.rows {
          margin: 8px 0;
          padding: 0;
          list-style: none;
        }

        ul.rows > li {
          padding: 10px 0;
          border-bottom: 1px solid var(--md-sys-color-outline-variant);
        }

        .row {
          display: flex;
          align-items: center;
          gap: 8px 16px;
          flex-wrap: wrap;
        }

        .row .what {
          flex: 1 1 300px;
          min-width: 0;
          overflow-wrap: anywhere;
        }

        .row .r-pill {
          margin-left: 8px;
        }

        .message {
          position: sticky;
          top: 64px;
          z-index: 1;
          margin-bottom: 16px;
          padding: 8px 8px 8px 20px;
          border-radius: 16px;
          background-color: var(--racines-success-container);
          color: var(--racines-success-color);
          font-weight: var(--grampsjs-font-weight-medium);
        }

        .message .text {
          flex: 1;
        }

        .top {
          margin-bottom: 24px;
        }
      `,
    ]
  }

  static get properties() {
    return {
      _places: {state: true},
      _error: {state: true},
      _search: {state: true},
      _results: {state: true},
      _shown: {state: true},
      _shownPlaced: {state: true},
      _filter: {state: true},
      _message: {state: true},
      _undo: {state: true},
      _busy: {state: true},
    }
  }

  constructor() {
    super()
    this._places = null
    this._error = ''
    // the place whose search field is open
    this._search = ''
    // null: nothing searched yet
    this._results = null
    this._shown = PAGE
    this._shownPlaced = PAGE
    this._filter = ''
    this._message = ''
    this._undo = null
    this._busy = false
  }

  renderContent() {
    return html`
      <div class="r-page">
        <h1 class="r-title">${this._('Lieux sur la carte')}</h1>
        <p class="r-lead">
          ${this._(
            'Racines met lui-même les villes et villages de votre arbre sur la carte. Quand un nom peut désigner plusieurs endroits, c’est à vous de choisir.'
          )}
        </p>
        <div role="status" aria-live="polite">
          ${this._message
            ? html`<div class="message r-row">
                <span class="text">${this._message}</span>
                ${this._undo
                  ? html`<md-text-button
                      ?disabled="${this._busy}"
                      @click="${this._handleUndo}"
                      >${this._('Annuler')}</md-text-button
                    >`
                  : ''}
              </div>`
            : ''}
        </div>
        ${this._renderBody()}
      </div>
    `
  }

  _renderBody() {
    if (this._error) {
      return html`<p class="r-pill danger" role="alert">${this._error}</p>`
    }
    if (this._places === null) {
      return html`<p class="r-muted" role="status">
        ${this._('Racines cherche vos lieux…')}
      </p>`
    }
    const {check, placed, left, areas, own} = this._places
    if (!check.length && !placed.length && !left.length && !own) {
      return html`<div class="r-card r-empty">
        <grampsjs-icon
          path="${mdiMapMarkerOutline}"
          color="currentColor"
          height="48"
          width="48"
        ></grampsjs-icon>
        <strong>${this._('Votre arbre n’a pas encore de ville.')}</strong>
        <span
          >${this._(
            'Dès que vous en écrivez une dans une fiche, elle apparaît sur la carte.'
          )}</span
        >
      </div>`
    }
    return html`
      <div class="r-row top">
        <md-outlined-button href="/map"
          >${this._('Voir la carte')}</md-outlined-button
        >
      </div>
      ${this._renderCheck(check)} ${this._renderPlaced(placed)}
      ${this._renderOthers(
        left,
        this._('Laissés hors de la carte'),
        this._('Racines ne vous demande plus où sont ces lieux.')
      )}
      ${this._renderOthers(
        areas,
        this._('Régions et pays'),
        this._(
          'Ces noms couvrent un grand territoire : ils n’ont pas de point sur la carte.'
        )
      )}
      <p class="r-muted r-small">
        ${this._(
          'La liste des communes est dans Racines : rien n’est envoyé sur Internet. Elle vient de l’INSEE et de'
        )}
        <a
          class="r-link"
          href="https://www.geonames.org/"
          target="_blank"
          rel="noopener noreferrer"
          >GeoNames</a
        >
        (<a
          class="r-link"
          href="https://creativecommons.org/licenses/by/4.0/deed.fr"
          target="_blank"
          rel="noopener noreferrer"
          >licence libre</a
        >).
      </p>
    `
  }

  _renderCheck(check) {
    if (!check.length) {
      return html`<div class="r-card r-empty place">
        <grampsjs-icon
          path="${mdiCheckDecagramOutline}"
          color="currentColor"
          height="48"
          width="48"
        ></grampsjs-icon>
        <strong>${this._('Rien à vérifier : tout est en place !')}</strong>
      </div>`
    }
    return html`<section aria-labelledby="check">
      <h2 class="r-h2" id="check">${toCheckFr(check.length)}</h2>
      ${check.slice(0, this._shown).map(p => this._renderCard(p))}
      ${check.length > this._shown
        ? html`<md-outlined-button
            @click="${() => {
              this._shown += PAGE
            }}"
            >${this._('Voir les lieux suivants')}</md-outlined-button
          >`
        : ''}
    </section>`
  }

  _renderCard(place) {
    const open = this._search === place.handle || !place.options.length
    return html`<article
      class="r-card place"
      aria-labelledby="name-${place.handle}"
    >
      <h3 id="name-${place.handle}" tabindex="-1">${place.name}</h3>
      <p class="r-muted">${whoFr(place)}</p>
      ${place.options.length
        ? html`<p>${this._('Où est-ce ?')}</p>
            <div class="options">
              ${place.options.map(
                o => html`<md-filled-tonal-button
                  ?disabled="${this._busy}"
                  @click="${() => this._choose(place, o)}"
                  >${o.label}</md-filled-tonal-button
                >`
              )}
            </div>`
        : html`<p>
            ${this._(
              'Racines ne connaît pas ce nom. Cherchez la commune où il se trouve.'
            )}
          </p>`}
      ${open ? this._renderSearch(place) : ''}
      <div class="r-row">
        ${place.options.length && !open
          ? html`<md-text-button @click="${() => this._openSearch(place)}"
              >${this._('Chercher un autre endroit')}</md-text-button
            >`
          : ''}
        <md-text-button
          ?disabled="${this._busy}"
          @click="${() => this._leave(place)}"
          >${this._('Je ne sais pas')}</md-text-button
        >
      </div>
    </article>`
  }

  _renderSearch(place) {
    const mine = this._search === place.handle
    const results = mine ? this._results : null
    return html`<div class="search">
      <md-outlined-text-field
        id="search-${place.handle}"
        label="${this._('Nom de la commune ou du village')}"
        autocomplete="off"
        @focus="${() => mine || this._openSearch(place, false)}"
        @input="${e => this._handleSearch(place, e.target.value)}"
      ></md-outlined-text-field>
      <div role="status" aria-live="polite">
        ${results && !results.length
          ? html`<p class="r-muted">
              ${this._(
                'Aucune commune de ce nom. Essayez les premières lettres, ou la commune voisine.'
              )}
            </p>`
          : ''}
      </div>
      ${results?.length
        ? html`<ul class="results" aria-label="${this._('Communes trouvées')}">
            ${results.map(
              o => html`<li>
                <md-outlined-button
                  ?disabled="${this._busy}"
                  @click="${() => this._choose(place, o)}"
                  >${o.label}</md-outlined-button
                >
              </li>`
            )}
          </ul>`
        : ''}
    </div>`
  }

  _renderPlaced(placed) {
    if (!placed.length) return ''
    const rows = placedRows(placed, this._filter)
    return html`<details class="r-details">
      <summary>${this._('Placés sur la carte (%s)', placed.length)}</summary>
      ${placed.length > PAGE
        ? html`<div class="search">
            <md-outlined-text-field
              label="${this._('Retrouver un lieu')}"
              autocomplete="off"
              @input="${e => {
                this._filter = e.target.value
                this._shownPlaced = PAGE
              }}"
            ></md-outlined-text-field>
          </div>`
        : ''}
      <ul class="rows">
        ${rows
          .slice(0, this._shownPlaced)
          .map(p =>
            this._renderRow(
              p,
              html`<strong>${p.name}</strong> :
                ${p.label}${p.how === 'spelling'
                  ? html`<span class="r-pill warning"
                      >${this._('orthographe proche')}</span
                    >`
                  : ''}`,
              html`<md-text-button
                ?disabled="${this._busy}"
                aria-label="${this._('Retirer %s de la carte', p.name)}"
                @click="${() => this._leave(p)}"
                >${this._('Retirer')}</md-text-button
              >`
            )
          )}
      </ul>
      ${rows.length
        ? ''
        : html`<p class="r-muted">${this._('Aucun lieu de ce nom.')}</p>`}
      ${rows.length > this._shownPlaced
        ? html`<md-outlined-button
            @click="${() => {
              this._shownPlaced += PAGE * 2
            }}"
            >${this._('Voir les lieux suivants')}</md-outlined-button
          >`
        : ''}
    </details>`
  }

  _renderOthers(places, title, lead) {
    if (!places.length) return ''
    return html`<details class="r-details">
      <summary>${title} (${places.length})</summary>
      <p class="r-muted">${lead}</p>
      <ul class="rows">
        ${places.map(p =>
          this._renderRow(p, html`<strong>${p.name}</strong>`, '')
        )}
      </ul>
    </details>`
  }

  // A line of a list: the place, « Changer » with its search field, and more
  _renderRow(place, what, more) {
    const open = this._search === place.handle
    return html`<li>
      <div class="row">
        <span class="what">${what}</span>
        <md-text-button
          aria-expanded="${open ? 'true' : 'false'}"
          aria-label="${this._('Choisir où est %s', place.name)}"
          @click="${() =>
            open ? this._closeSearch() : this._openSearch(place)}"
          >${place.label
            ? this._('Changer')
            : this._('Choisir un endroit')}</md-text-button
        >
        ${more}
      </div>
      ${open ? this._renderSearch(place) : ''}
    </li>`
  }

  // --- Search ---------------------------------------------------------------

  async _openSearch(place, focus = true) {
    this._closeSearch()
    this._search = place.handle
    if (!focus) return
    await this.updateComplete
    this.renderRoot.getElementById(`search-${place.handle}`)?.focus()
  }

  _closeSearch() {
    clearTimeout(this._searchTimer)
    this._searchText = ''
    this._search = ''
    this._results = null
  }

  _handleSearch(place, value) {
    const text = value.trim()
    this._search = place.handle
    this._searchText = text
    clearTimeout(this._searchTimer)
    if (text.length < 2) {
      this._results = null
      return
    }
    this._searchTimer = setTimeout(() => this._find(text), SEARCH_DELAY_MS)
  }

  async _find(text) {
    const res = await searchDirectory(this.appState, text)
    // a later letter has already started another search
    if (text !== this._searchText) return
    if (res.data) this._results = res.data
    else this._fail(res.error)
  }

  // --- Answers --------------------------------------------------------------

  async _choose(place, option) {
    const wasLeft = this._places.left.includes(place)
    // back to where it was, or to the list it comes from
    const undo = async () => {
      if (Number.isFinite(place.lat)) {
        return choosePosition(this.appState, place.handle, place)
      }
      const res = await leaveOffMap(this.appState, place.handle)
      return res.error || wasLeft ? res : askAgain(this.appState, place.handle)
    }
    await this._answer(
      place,
      () => choosePosition(this.appState, place.handle, option),
      this._('« %s » est sur la carte : %s.', place.name, option.label),
      undo
    )
  }

  async _leave(place) {
    await this._answer(
      place,
      () => leaveOffMap(this.appState, place.handle),
      this._('« %s » reste hors de la carte.', place.name),
      Number.isFinite(place.lat)
        ? () => choosePosition(this.appState, place.handle, place)
        : () => askAgain(this.appState, place.handle)
    )
  }

  async _handleUndo() {
    await this._answer(null, this._undo, this._('C’est annulé.'), null)
  }

  async _answer(place, action, message, undo) {
    if (this._busy) return
    this._busy = true
    const next = this._nextToCheck(place)
    const res = await action()
    this._busy = false
    if (res.error || res.missing) {
      this._fail(res.error)
      return
    }
    this._closeSearch()
    this._message = message
    this._undo = undo
    // this place may settle others: everything is read again, here and on
    // the other pages
    fireEvent(window, 'db:changed')
    await this._loading
    await this.updateComplete
    this.renderRoot.getElementById(`name-${next}`)?.focus()
  }

  // The keyboard goes on with the following card
  _nextToCheck(place) {
    const check = this._places?.check ?? []
    const i = check.findIndex(p => p.handle === place?.handle)
    return i < 0 ? '' : (check[i + 1] ?? check[i - 1])?.handle ?? ''
  }

  _fail(message) {
    fireEvent(this, 'grampsjs:error', {
      message:
        message ||
        this._(
          'Ce changement n’a pas été enregistré. Réessayez dans un instant.'
        ),
    })
  }

  // --- Data -----------------------------------------------------------------

  willUpdate(changed) {
    super.willUpdate(changed)
    // what was done on an earlier visit is no longer news
    if (changed.has('active')) {
      this._message = ''
      this._undo = null
    }
  }

  firstUpdated() {
    super.firstUpdated()
    this._load()
  }

  handleUpdateStaleData() {
    this._load()
  }

  _load() {
    this._loading = this._read()
    return this._loading
  }

  async _read() {
    const request = {}
    this._request = request
    // places first what is certain now: the rest is what needs an answer
    await locatePlaces(this.appState)
    const res = await fetchPlacesToCheck(this.appState)
    if (request !== this._request) return
    if (res.data) {
      this._error = ''
      this._places = res.data
    } else {
      this._error =
        res.error || this._('La liste des lieux n’a pas pu être lue.')
    }
  }
}

window.customElements.define('racines-view-places', RacinesViewPlaces)
