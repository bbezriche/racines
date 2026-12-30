/*
« Afficher tout »: every person of the tree on one page, with a zoom.

The page opens with the whole tree in view. The mouse wheel, two fingers, the
slider and the big buttons zoom; a drag moves the page. A click on a person
lights up their ancestors and descendants and opens a panel with their close
relatives, from which one can go to the next person: with the search field,
that also makes the whole tree reachable with the keyboard alone.
*/

import {html, css} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/filled-tonal-button.js'
import '@material/web/iconbutton/icon-button.js'
import {
  mdiArrowLeft,
  mdiClose,
  mdiFitToScreenOutline,
  mdiHomeAccount,
  mdiMagnify,
  mdiMinus,
  mdiPlus,
} from '@mdi/js'
import {GrampsjsView} from './GrampsjsView.js'
import {GrampsjsStaleDataMixin} from '../mixins/GrampsjsStaleDataMixin.js'
import {racinesStyles} from '../RacinesStyles.js'
import '../components/GrampsjsIcon.js'
import '../components/GrampsjsTooltip.js'
import {formatNumber, racinesGet, showTreePhotos} from '../RacinesApi.js'
import {
  bloodline,
  closeRelatives,
  layoutFullTree,
  readTree,
} from '../RacinesFullTreeLayout.js'
import {
  FULL_SIZE,
  FullTreeCanvas,
  MAX_ZOOM,
  readPalette,
} from '../RacinesFullTreeCanvas.js'
import {chartTransitionDuration, getImageUrl} from '../charts/util.js'
import {displaySurname, personProfileName} from '../personName.js'
import {isKeyEventInInput} from '../util.js'

const ZOOM_STEP = 1.5
const PAN_STEP = 120
const MOVE_MS = 250
const TRAVEL_MS = 600
const MAX_RESULTS = 8
// The panel of a person and the space next to it, in pixels
const PANEL_WIDTH = 324
// The largest share of the height it takes on a narrow screen
const PANEL_SHARE = 0.4
const SLIDER_STEPS = 100

// « 1819 – 1901 », « né en 1819 », « † 1901 »: the years of a person's life
export function lifeYears(person) {
  const birth = person?.birth?.year
  const death = person?.death?.year
  if (birth && death) return `${birth} – ${death}`
  if (birth) return `${person.sex === 'F' ? 'née' : 'né'} en ${birth}`
  if (death) return `† ${death}`
  return ''
}

// « LEFÈVRE » and « lefevre » are the same name when one searches
export function plainText(text) {
  return (text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
}

// The numbers of the people whose name has all the words of `query`, those
// whose surname or given name starts with them first
export function searchPeople(people, query, limit = MAX_RESULTS) {
  const words = plainText(query)
    .split(/[\s,]+/)
    .filter(Boolean)
  if (!words.length) return {found: [], total: 0}
  const matches = []
  people.forEach((person, id) => {
    const parts = plainText(
      `${person.name_surname ?? ''} ${person.name_given ?? ''} ${
        person.birth?.year ?? ''
      } ${person.death?.year ?? ''} ${person.gramps_id ?? ''}`
    )
      .split(/[\s'’-]+/)
      .filter(Boolean)
    const text = parts.join(' ')
    if (words.every(word => text.includes(word))) {
      const starts = words.filter(word =>
        parts.some(part => part.startsWith(word))
      ).length
      matches.push({id, starts})
    }
  })
  matches.sort((a, b) => b.starts - a.starts || a.id - b.id)
  return {
    found: matches.slice(0, limit).map(match => match.id),
    total: matches.length,
  }
}

// The slider goes from the whole page to the largest zoom in even steps for
// the eye: each step multiplies the zoom by the same factor
export function zoomToSlider(k, smallest) {
  const range = Math.log(MAX_ZOOM / smallest)
  if (!(range > 0)) return 0
  const value = (SLIDER_STEPS * Math.log(k / smallest)) / range
  return Math.min(SLIDER_STEPS, Math.max(0, Math.round(value)))
}

export function sliderToZoom(value, smallest) {
  return smallest * (MAX_ZOOM / smallest) ** (value / SLIDER_STEPS)
}

export class RacinesViewFullTree extends GrampsjsStaleDataMixin(GrampsjsView) {
  static get styles() {
    return [
      super.styles,
      racinesStyles,
      css`
        :host {
          margin: 0;
        }

        .stage {
          position: relative;
          height: var(--grampsjs-content-height);
          min-height: 420px;
          overflow: hidden;
          background-color: var(--md-sys-color-surface);
        }

        #page {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          display: block;
          cursor: grab;
          touch-action: none;
          outline: none;
        }

        #page:active {
          cursor: grabbing;
        }

        #page:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: -4px;
        }

        .float {
          position: absolute;
          z-index: 1;
          box-sizing: border-box;
          background-color: var(--racines-card-color);
          border: 1px solid var(--racines-card-border);
          border-radius: 16px;
          box-shadow: var(--racines-shadow-2);
        }

        .top {
          position: absolute;
          z-index: 2;
          top: 16px;
          left: 16px;
          display: flex;
          align-items: flex-start;
          gap: 12px;
          flex-wrap: wrap;
          max-width: calc(100% - 32px);
          pointer-events: none;
        }

        .top > * {
          position: relative;
          pointer-events: auto;
        }

        .title {
          display: flex;
          align-items: center;
          gap: 14px;
          min-height: 56px;
          padding: 4px 18px 4px 6px;
        }

        h1 {
          font-family: var(--grampsjs-heading-font-family);
          font-size: 19px;
          line-height: 1.25;
          font-weight: var(--grampsjs-font-weight-heading);
          margin: 0;
        }

        .title p {
          margin: 0;
          font-size: 15px;
          color: var(--racines-muted-color);
        }

        .search {
          width: 330px;
          max-width: 100%;
        }

        .search label {
          display: flex;
          align-items: center;
          gap: 10px;
          height: 54px;
          padding: 0 16px;
          color: var(--racines-muted-color);
        }

        .search input {
          flex: 1;
          min-width: 0;
          height: 44px;
          border: none;
          outline: none;
          background: none;
          color: var(--md-sys-color-on-surface);
          font: inherit;
          font-size: 17px;
        }

        .search input::placeholder {
          color: var(--racines-muted-color);
          opacity: 1;
        }

        .search input::-webkit-search-cancel-button {
          display: none;
        }

        .search:focus-within {
          outline: 3px solid var(--md-sys-color-primary);
        }

        ul {
          list-style: none;
          margin: 0;
          padding: 0;
        }

        #results {
          padding: 0 8px 8px 8px;
          max-height: 420px;
          overflow-y: auto;
        }

        #results li {
          display: block;
          min-height: 44px;
          box-sizing: border-box;
          padding: 8px 12px;
          border-radius: 10px;
          cursor: pointer;
          font-size: 16px;
        }

        #results li[aria-selected='true'],
        #results li:hover {
          background-color: var(--grampsjs-tonal-color);
          color: var(--grampsjs-on-tonal-color);
        }

        .years {
          white-space: nowrap;
          color: var(--racines-muted-color);
          font-size: 15px;
        }

        #results li[aria-selected='true'] .years,
        #results li:hover .years {
          color: inherit;
        }

        .search .none {
          margin: 0;
          padding: 4px 18px 16px 18px;
          font-size: 15px;
          color: var(--racines-muted-color);
        }

        .zoom {
          right: 16px;
          bottom: 16px;
          display: flex;
          align-items: center;
          gap: 4px;
          padding: 6px;
        }

        .zoom md-icon-button {
          --md-icon-button-icon-size: 28px;
          --md-icon-button-icon-color: var(--md-sys-color-on-surface);
          width: 48px;
          height: 48px;
        }

        .zoom input {
          width: 150px;
          height: 44px;
          margin: 0 4px;
          accent-color: var(--md-sys-color-primary);
          cursor: pointer;
        }

        .zoom input:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          border-radius: 8px;
        }

        .zoom md-filled-tonal-button {
          margin-left: 6px;
        }

        .map {
          left: 16px;
          bottom: 16px;
          width: 232px;
          height: 140px;
          overflow: hidden;
        }

        .map[hidden] {
          display: none;
        }

        .map canvas {
          width: 100%;
          height: 100%;
          display: block;
          cursor: pointer;
          touch-action: none;
        }

        .panel {
          top: 16px;
          right: 16px;
          z-index: 3;
          width: 320px;
          max-width: calc(100% - 32px);
          max-height: calc(100% - 116px);
          overflow-y: auto;
          padding: 18px 20px 20px 20px;
        }

        .panel header {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 8px;
        }

        .panel h2 {
          font-family: var(--grampsjs-heading-font-family);
          font-size: 20px;
          line-height: 1.25;
          font-weight: var(--grampsjs-font-weight-heading);
          margin: 6px 0 4px 0;
          overflow-wrap: anywhere;
        }

        .panel h2:focus {
          outline: none;
        }

        .panel md-icon-button {
          flex: none;
          margin: -6px -8px 0 0;
        }

        .panel p {
          margin: 2px 0;
          font-size: 16px;
          line-height: 1.45;
        }

        .panel md-filled-button {
          width: 100%;
          margin: 14px 0 4px 0;
        }

        .panel h3 {
          font-size: 15px;
          font-weight: var(--grampsjs-font-weight-heading);
          color: var(--racines-muted-color);
          margin: 14px 0 2px 0;
        }

        .panel li button {
          display: block;
          width: calc(100% + 20px);
          min-height: 44px;
          margin: 0 -10px;
          padding: 8px 10px;
          border: none;
          border-radius: 10px;
          background: none;
          color: var(--md-sys-color-on-surface);
          font: inherit;
          font-size: 16px;
          text-align: left;
          cursor: pointer;
        }

        .panel li button:hover {
          background-color: var(--grampsjs-tonal-color);
        }

        .panel li button:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: -3px;
        }

        .tip {
          position: absolute;
          z-index: 1;
          transform: translate(-50%, -100%);
          max-width: 320px;
          padding: 6px 12px;
          border-radius: 10px;
          background-color: var(--md-sys-color-on-surface);
          color: var(--md-sys-color-surface);
          font-size: 15px;
          line-height: 1.35;
          text-align: center;
          pointer-events: none;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .tip.below {
          transform: translate(-50%, 0);
        }

        .message {
          position: absolute;
          inset: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 24px;
          text-align: center;
          font-size: 18px;
          color: var(--racines-muted-color);
          pointer-events: none;
        }

        .message > div {
          pointer-events: auto;
        }

        .visually-hidden {
          position: absolute;
          width: 1px;
          height: 1px;
          overflow: hidden;
          clip-path: inset(50%);
          white-space: nowrap;
        }

        @media (max-width: 900px) {
          .map,
          .zoom input {
            display: none;
          }

          .panel {
            top: auto;
            right: 8px;
            left: 8px;
            bottom: 88px;
            width: auto;
            max-width: none;
            max-height: 40%;
          }
        }
      `,
    ]
  }

  static get properties() {
    return {
      homePersonGrampsId: {type: String},
      _state: {state: true},
      _layout: {state: true},
      _selected: {state: true},
      _tip: {state: true},
      _slider: {state: true},
      _whole: {state: true},
      _query: {state: true},
      _results: {state: true},
      _option: {state: true},
    }
  }

  constructor() {
    super()
    this.homePersonGrampsId = ''
    // 'loading', 'ready', 'empty' or 'error'
    this._state = 'loading'
    this._tree = readTree()
    this._layout = null
    this._selected = -1
    this._tip = null
    this._slider = 0
    this._whole = true
    this._query = ''
    this._results = null
    this._option = -1
    this._request = 0
    this._handleKey = this._handleKey.bind(this)
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('keydown', this._handleKey)
  }

  disconnectedCallback() {
    window.removeEventListener('keydown', this._handleKey)
    super.disconnectedCallback()
  }

  // --- The page

  renderContent() {
    return html`
      <div class="stage">
        <canvas
          id="page"
          tabindex="0"
          role="img"
          aria-label="${this._pageLabel()}"
        ></canvas>
        ${this._renderMessage()}
        <div class="top">
          <div class="float title">
            <md-icon-button
              id="btn-back"
              href="/tree"
              aria-label="${this._('Revenir à l’arbre')}"
              ><grampsjs-icon
                path="${mdiArrowLeft}"
                color="currentColor"
              ></grampsjs-icon
            ></md-icon-button>
            <grampsjs-tooltip for="btn-back" .appState="${this.appState}"
              >${this._('Revenir à l’arbre')}</grampsjs-tooltip
            >
            <div>
              <h1>${this._('Tout l’arbre')}</h1>
              ${this._layout ? html`<p>${this._countText()}</p>` : ''}
            </div>
          </div>
          ${this._state === 'ready' ? this._renderSearch() : ''}
        </div>
        ${this._state === 'ready' ? this._renderZoom() : ''}
        <div class="float map" ?hidden="${this._whole || !this._layout}">
          <canvas
            id="map"
            aria-hidden="true"
            @pointerdown="${this._handleMap}"
            @pointermove="${this._handleMap}"
          ></canvas>
        </div>
        ${this._renderTip()} ${this._renderPanel()}
      </div>
    `
  }

  _countText() {
    const n = this._tree.people.length
    const people = `${formatNumber(n)} ${n > 1 ? 'personnes' : 'personne'}`
    const {generations} = this._layout
    return generations > 1
      ? `${people}, ${formatNumber(generations)} générations`
      : people
  }

  _pageLabel() {
    if (!this._layout) return this._('Tout l’arbre')
    return `${this._('Tout l’arbre')} : ${this._countText()}. ${this._(
      'Pour trouver une personne au clavier, utilisez le champ « Trouver une personne ».'
    )}`
  }

  _renderMessage() {
    if (this._state === 'ready') return ''
    const texts = {
      loading: this._('Racines dessine tout votre arbre…'),
      empty: this._('Votre arbre est vide pour le moment.'),
      error: this._('L’arbre n’a pas pu être affiché.'),
    }
    return html`
      <div class="message" role="status">
        <div>
          <p>${texts[this._state]}</p>
          ${this._state === 'error'
            ? html`<md-filled-button @click="${this._load}"
                >${this._('Réessayer')}</md-filled-button
              >`
            : ''}
          ${this._state === 'empty' && this.appState.permissions?.canAdd
            ? html`<md-filled-button href="/new_person"
                >${this._('Ajouter une personne')}</md-filled-button
              >`
            : ''}
        </div>
      </div>
    `
  }

  _renderSearch() {
    const {found, total} = this._results ?? {found: []}
    return html`
      <div class="float search" @focusout="${this._handleSearchLeave}">
        <label>
          <grampsjs-icon
            path="${mdiMagnify}"
            color="currentColor"
          ></grampsjs-icon>
          <input
            id="search"
            type="search"
            autocomplete="off"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded="${found.length ? 'true' : 'false'}"
            aria-controls="results"
            aria-activedescendant="${this._option >= 0
              ? `result-${this._option}`
              : ''}"
            aria-label="${this._('Trouver une personne')}"
            placeholder="${this._('Trouver une personne')}"
            .value="${this._query}"
            @input="${this._handleSearch}"
            @focus="${this._handleSearch}"
            @keydown="${this._handleSearchKey}"
          />
        </label>
        ${found.length
          ? html`<ul
              id="results"
              role="listbox"
              aria-label="${this._('Personnes trouvées')}"
            >
              ${found.map(
                (id, i) => html`<li
                  id="result-${i}"
                  role="option"
                  aria-selected="${i === this._option ? 'true' : 'false'}"
                  @mousedown="${e => {
                    // The field keeps the focus until the person is shown
                    e.preventDefault()
                    this._choose(id)
                  }}"
                >
                  ${this._name(id)}
                  <span class="years">${lifeYears(this._tree.people[id])}</span>
                </li>`
              )}
            </ul>`
          : ''}
        ${this._results && total > found.length
          ? html`<p class="none">
              ${this._(
                'Et %s autres : ajoutez un prénom ou une année.',
                formatNumber(total - found.length)
              )}
            </p>`
          : ''}
        ${this._results && !total
          ? html`<p class="none" role="status">
              ${this._('Personne ne porte ce nom dans votre arbre.')}
            </p>`
          : ''}
      </div>
    `
  }

  _renderZoom() {
    const button = (id, icon, label, onClick, disabled = false) => html`
      <md-icon-button
        id="${id}"
        aria-label="${label}"
        ?disabled="${disabled}"
        @click="${onClick}"
        ><grampsjs-icon path="${icon}" color="currentColor"></grampsjs-icon
      ></md-icon-button>
      <grampsjs-tooltip for="${id}" .appState="${this.appState}"
        >${label}</grampsjs-tooltip
      >
    `
    const home = this._homeId()
    return html`
      <div
        class="float zoom"
        role="group"
        aria-label="${this._('Agrandir ou réduire')}"
      >
        ${home >= 0
          ? button(
              'btn-home',
              mdiHomeAccount,
              this._('Aller à la personne de départ'),
              () => this._choose(home)
            )
          : ''}
        ${button(
          'btn-minus',
          mdiMinus,
          this._('Réduire'),
          () => this._chart?.zoomBy(1 / ZOOM_STEP, this._move(MOVE_MS)),
          this._whole
        )}
        <input
          id="slider"
          type="range"
          min="0"
          max="${SLIDER_STEPS}"
          aria-label="${this._('Taille de l’arbre')}"
          .value="${String(this._slider)}"
          @input="${this._handleSlider}"
        />
        ${button(
          'btn-plus',
          mdiPlus,
          this._('Agrandir'),
          () => this._chart?.zoomBy(ZOOM_STEP, this._move(MOVE_MS)),
          this._slider >= SLIDER_STEPS
        )}
        <md-filled-tonal-button id="btn-all" @click="${this._showAll}">
          <grampsjs-icon
            slot="icon"
            path="${mdiFitToScreenOutline}"
            color="currentColor"
          ></grampsjs-icon>
          ${this._('Tout voir')}
        </md-filled-tonal-button>
      </div>
    `
  }

  _renderTip() {
    if (!this._tip) return ''
    const {id, x, y, below} = this._tip
    const years = lifeYears(this._tree.people[id])
    return html`<div
      class="tip ${below ? 'below' : ''}"
      style="left: ${x}px; top: ${y}px"
      aria-hidden="true"
    >
      ${this._name(id)}${years ? html`<br />${years}` : ''}
    </div>`
  }

  _renderPanel() {
    const person = this._tree.people[this._selected]
    if (!person) return ''
    const {parents, partners, children} = closeRelatives(
      this._tree,
      this._selected
    )
    const list = (title, ids) =>
      ids.length
        ? html`<h3>${title}</h3>
            <ul>
              ${ids.map(
                id => html`<li>
                  <button @click="${() => this._choose(id)}">
                    ${this._name(id)}
                    <span class="years"
                      >${lifeYears(this._tree.people[id])}</span
                    >
                  </button>
                </li>`
              )}
            </ul>`
        : ''
    const count = (n, one, many) => `${n} ${n > 1 ? many : one}`
    const {ancestors, descendants} = this._line
    return html`
      <section
        class="float panel"
        aria-labelledby="panel-name"
        @keydown="${e => e.key === 'Escape' && this._close()}"
      >
        <header>
          <h2 id="panel-name" tabindex="-1">${this._name(this._selected)}</h2>
          <md-icon-button
            aria-label="${this._('Fermer')}"
            @click="${this._close}"
            ><grampsjs-icon
              path="${mdiClose}"
              color="currentColor"
            ></grampsjs-icon
          ></md-icon-button>
        </header>
        ${person.birth
          ? html`<p>${this._('Naissance')} : ${person.birth.date}</p>`
          : ''}
        ${person.death
          ? html`<p>${this._('Décès')} : ${person.death.date}</p>`
          : ''}
        <p class="years">
          ${count(ancestors.size - 1, 'ancêtre', 'ancêtres')},
          ${count(descendants.size - 1, 'descendant', 'descendants')}
        </p>
        <md-filled-button href="/person/${person.gramps_id}"
          >${this._('Voir la fiche')}</md-filled-button
        >
        ${list(this._('Parents'), parents)}
        ${list(
          partners.length > 1 ? this._('Conjoints') : this._('Conjoint'),
          partners
        )}
        ${list(
          children.length > 1 ? this._('Enfants') : this._('Enfant'),
          children
        )}
      </section>
    `
  }

  _name(id) {
    return personProfileName(this._tree.people[id])
  }

  // --- The people

  firstUpdated() {
    super.firstUpdated()
    const canvas = this.renderRoot.getElementById('page')
    this._chart = new FullTreeCanvas(canvas, {
      texts: id => {
        const person = this._tree.people[id]
        const surname = displaySurname(person.name_surname)
        return {
          surname: surname || person.name_given || '…',
          given: surname ? person.name_given || '…' : '',
          years: lifeYears(person),
        }
      },
      sex: id => this._tree.people[id]?.sex,
      photo: id => {
        const {media} = this._tree.people[id]
        return media && showTreePhotos(this.appState.settings)
          ? getImageUrl({media_list: [media]}, 200)
          : ''
      },
      titles: ({kind, count}) =>
        kind === 'others'
          ? `${this._('Autres familles')} (${formatNumber(count)})`
          : `${this._('Personnes sans lien de parenté')} (${formatNumber(
              count
            )})`,
      onZoom: () => this._handleZoom(),
      onHover: (id, place) => this._handleHover(id, place),
      onPick: id => this._pick(id),
    })
    this._chart.setPalette(readPalette(canvas))
    this._chart.setOverview(this.renderRoot.getElementById('map'))
    const stage = this.renderRoot.querySelector('.stage')
    const resize = () =>
      this._chart.resize(stage.clientWidth, stage.clientHeight)
    resize()
    new ResizeObserver(resize).observe(stage)
    // The theme and the colours of the tree are set on the document
    new MutationObserver(() => {
      clearTimeout(this._paletteTimer)
      this._paletteTimer = setTimeout(
        () => this._chart.setPalette(readPalette(canvas)),
        50
      )
    }).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'style'],
    })
    this._load()
  }

  handleUpdateStaleData() {
    if (this._chart) this._load()
  }

  async _load() {
    this._request += 1
    const request = this._request
    if (!this._layout) this._state = 'loading'
    const {data, error, missing} = await racinesGet(
      this.appState,
      '/api/racines/full-tree?locale=fr'
    )
    if (request !== this._request) return
    if (error || missing || !data?.people) {
      // The tree that is already on the screen stays
      if (!this._layout) this._state = 'error'
      return
    }
    // The selected person keeps their place after a change
    const selected = this._tree.people[this._selected]?.handle
    this._tree = readTree(data)
    this._results = null
    if (!data.people.length) {
      this._layout = null
      this._selected = -1
      this._state = 'empty'
      return
    }
    // Lets the message appear before the page is laid out
    await new Promise(resolve => {
      setTimeout(resolve)
    })
    const layout = layoutFullTree(this._tree)
    this._layout = layout
    this._state = 'ready'
    this._chart.setLayout(layout)
    this._chart.setHome(this._homeId())
    this._select(this._tree.index.get(selected) ?? -1)
  }

  _homeId() {
    const home = this.homePersonGrampsId
    return home
      ? this._tree.people.findIndex(person => person.gramps_id === home)
      : -1
  }

  updated(changed) {
    super.updated(changed)
    if (changed.has('homePersonGrampsId') && this._layout) {
      this._chart.setHome(this._homeId())
    }
    if (changed.has('appState')) this._chart?.draw()
  }

  // --- Selecting

  _select(id) {
    this._selected = id
    this._tip = null
    this._line = id >= 0 ? bloodline(this._tree, id) : null
    // On a narrow screen, the panel is at the bottom (see the styles)
    const narrow = window.matchMedia('(max-width: 900px)').matches
    const {clientHeight} = this.renderRoot.querySelector('.stage')
    const panel = narrow
      ? {bottom: Math.round(clientHeight * PANEL_SHARE)}
      : {right: PANEL_WIDTH}
    this._chart.setCovered(id >= 0 ? panel : {}, this._move(MOVE_MS))
    this._chart.select(
      id,
      this._line &&
        new Set([
          ...this._line.ancestors,
          ...this._line.descendants,
          ...this._line.partners,
        ])
    )
  }

  // A click on the page
  _pick(id) {
    this._results = null
    this._select(id === this._selected ? -1 : id)
  }

  // A choice in the search results or among the relatives: goes there
  async _choose(id) {
    this._results = null
    this._query = ''
    this._option = -1
    this._select(id)
    this._chart.showPerson(id, this._move(TRAVEL_MS))
    await this.updateComplete
    this.renderRoot.getElementById('panel-name')?.focus()
  }

  _close() {
    this._select(-1)
    this.renderRoot.getElementById('page').focus()
  }

  _handleSearch(e) {
    this._query = e.target.value
    this._results = this._query.trim()
      ? searchPeople(this._tree.people, this._query)
      : null
    this._option = this._results?.found.length ? 0 : -1
  }

  _handleSearchKey(e) {
    const found = this._results?.found ?? []
    if (e.key === 'Escape') {
      this._results = null
      this._query = ''
    } else if (e.key === 'Enter' && found[this._option] !== undefined) {
      this._choose(found[this._option])
    } else if (found.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const step = e.key === 'ArrowDown' ? 1 : -1
      this._option = (this._option + step + found.length) % found.length
    } else {
      return
    }
    e.preventDefault()
  }

  _handleSearchLeave(e) {
    if (!e.currentTarget.contains(e.relatedTarget)) this._results = null
  }

  // --- Zooming and moving

  _move(duration) {
    return {duration: chartTransitionDuration(duration)}
  }

  _showAll() {
    this._chart?.showAll(this._move(MOVE_MS * 2))
  }

  _handleZoom() {
    const {k} = this._chart.transform
    const smallest = this._chart.smallestZoom
    this._slider = zoomToSlider(k, smallest)
    this._whole = k <= smallest * 1.001
  }

  _handleSlider(e) {
    this._chart.zoomTo(
      sliderToZoom(Number(e.target.value), this._chart.smallestZoom)
    )
  }

  _handleHover(id, place) {
    // A card that can be read needs no label
    if (id < 0 || place.k >= FULL_SIZE * 0.7 || id === this._selected) {
      this._tip = null
      return
    }
    const below = place.top < 80
    this._tip = {
      id,
      x: Math.round(place.x),
      y: Math.round(below ? place.bottom + 10 : place.top - 10),
      below,
    }
  }

  _handleMap(e) {
    if (e.type === 'pointermove' && !(e.buttons & 1)) return
    this._chart.goToOverviewPoint(e)
  }

  _handleKey(e) {
    if (
      !this.active ||
      !this._layout ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      isKeyEventInInput(e) ||
      e
        .composedPath()
        .some(el => ['md-dialog', 'md-menu'].includes(el.localName)) ||
      e.composedPath().some(el => el.classList?.contains('panel'))
    ) {
      return
    }
    const {_chart: chart} = this
    const quick = this._move(MOVE_MS)
    const actions = {
      '+': () => chart.zoomBy(ZOOM_STEP, quick),
      '=': () => chart.zoomBy(ZOOM_STEP, quick),
      '-': () => chart.zoomBy(1 / ZOOM_STEP, quick),
      0: () => this._showAll(),
      ArrowLeft: () => chart.panBy(PAN_STEP, 0, quick),
      ArrowRight: () => chart.panBy(-PAN_STEP, 0, quick),
      ArrowUp: () => chart.panBy(0, PAN_STEP, quick),
      ArrowDown: () => chart.panBy(0, -PAN_STEP, quick),
      Escape: () => this._selected >= 0 && this._close(),
    }
    if (actions[e.key]) {
      e.preventDefault()
      actions[e.key]()
    }
  }
}

window.customElements.define('racines-view-full-tree', RacinesViewFullTree)
