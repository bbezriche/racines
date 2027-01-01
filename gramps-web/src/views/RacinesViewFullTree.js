/*
« Afficher tout »: every person of the tree on one page, with a zoom.

The page opens with the whole tree in view. The mouse wheel, two fingers, the
slider and the big buttons zoom; a drag moves the page. A click on a person
lights up their ancestors and descendants and opens a panel with their close
relatives, from which one can go to the next person: with the search field,
that also makes the whole tree reachable with the keyboard alone.

Several people can be chosen together, with the button at the top, with Ctrl
and a click or with Shift and a drag: their lines light up together, with the
way that unites each one to the first. On the sides, a scale gives the years
of birth of each row (see RacinesFullTreeTime.js).

When the tree comes from several trees joined together, boxes at the bottom
show the people of one or the other (see RacinesTreeFilter.js).
*/

import {html, css} from 'lit'
import {live} from 'lit/directives/live.js'
import '@material/web/button/filled-button.js'
import '@material/web/button/filled-tonal-button.js'
import '@material/web/button/text-button.js'
import '@material/web/iconbutton/icon-button.js'
import {
  mdiAccountMultipleCheckOutline,
  mdiArrowLeft,
  mdiChevronDown,
  mdiChevronUp,
  mdiClose,
  mdiDotsHorizontal,
  mdiFilterOutline,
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
  closeRelatives,
  layoutFullTree,
  readTree,
} from '../RacinesFullTreeLayout.js'
import {
  FULL_SIZE,
  FullTreeCanvas,
  MAX_BADGES,
  MAX_ZOOM,
  readPalette,
} from '../RacinesFullTreeCanvas.js'
import {
  eventText,
  lifeFacts,
  lifeYears,
  marriageOf,
  searchPeople,
} from '../RacinesFullTreePeople.js'
import {rowText, timeScales} from '../RacinesFullTreeTime.js'
import {
  originText,
  peopleShown,
  toggleTree,
  treeCounts,
} from '../RacinesTreeFilter.js'
import {
  commonAncestors,
  kinshipText,
  lineage,
  linkBetween,
  stepText,
} from '../RacinesKinship.js'
import {
  CertificationController,
  certificationState,
} from '../RacinesCertification.js'
import {renderSeal, sealLabel, sealLineStyles} from '../RacinesSeal.js'
import '../RacinesBubbleTools.js'
import {
  BubbleController,
  cardColor,
  bubbleOf,
  openBubbleMenu,
} from '../RacinesBubbles.js'
import {chartTransitionDuration, getImageUrl} from '../charts/util.js'
import {displaySurname, personProfileName} from '../personName.js'
import {RACINES_NAME_CONVENTION} from '../RacinesFormats.js'
import {isKeyEventInInput} from '../util.js'

const ZOOM_STEP = 1.5
const PAN_STEP = 120
const MOVE_MS = 250
const TRAVEL_MS = 600
// The panel of a person and the space next to it, in pixels
const PANEL_WIDTH = 324
// The largest share of the height it takes on a narrow screen
const PANEL_SHARE = 0.4
const SLIDER_STEPS = 100
// What stands for the name of someone nobody knows the name of
const UNKNOWN = RACINES_NAME_CONVENTION.unknown
// The scale of time on each side; only on the left of a narrow screen
const GUTTER = 64
const NARROW = '(max-width: 900px)'
// The card shown under the mouse: its width, and the wait before it
// covers cards that can already be read
const TIP_WIDTH = 310
const TIP_WAIT = 350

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

// Where a card of `width` × `height` goes near a person who is between `left`
// and `right`, `top` and `bottom`, in a view that is `from` to `to` wide
export function tipPlace(
  {left, right, top, bottom, from, to},
  {width, height},
  viewHeight
) {
  const clamp = (value, min, max) =>
    Math.round(Math.max(min, Math.min(max, value)))
  const centre = clamp((left + right - width) / 2, from, to - width)
  const lowest = viewHeight - height - 8
  if (top - height >= 8) return {x: centre, y: Math.round(top - height)}
  if (bottom <= lowest) return {x: centre, y: Math.round(bottom)}
  const y = clamp((top + bottom - height) / 2, 8, lowest)
  if (right + width <= to) return {x: Math.round(right), y}
  if (left - width >= from) return {x: Math.round(left - width), y}
  return {x: centre, y: top > viewHeight - bottom ? 8 : Math.max(8, lowest)}
}

export class RacinesViewFullTree extends GrampsjsStaleDataMixin(GrampsjsView) {
  static get styles() {
    return [
      super.styles,
      racinesStyles,
      sealLineStyles,
      css`
        :host {
          margin: 0;
        }

        .stage {
          position: relative;
          height: var(--grampsjs-content-height);
          min-height: 420px;
          overflow: hidden;
          /* over a wallpaper, a veil that lets it through */
          background-color: var(
            --racines-veil-color,
            var(--md-sys-color-surface)
          );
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
          left: calc(16px + var(--left, 0px));
          display: flex;
          align-items: flex-start;
          gap: 12px;
          flex-wrap: wrap;
          max-width: calc(
            100% - 32px - var(--left, 0px) - var(--right, 0px) -
              var(--panel, 0px)
          );
          pointer-events: none;
        }

        .top > * {
          position: relative;
          pointer-events: auto;
        }

        .title {
          display: flex;
          align-items: center;
          gap: 8px;
          min-height: 56px;
          padding: 4px 18px 4px 6px;
        }

        .title md-text-button {
          --md-text-button-container-height: 44px;
          --md-text-button-label-text-size: 16px;
          --md-text-button-with-leading-icon-leading-space: 10px;
          --md-text-button-with-leading-icon-trailing-space: 12px;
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
          width: 264px;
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
          right: calc(16px + var(--right, 0px));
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

        /* The small map over the boxes of the trees, which stay in place when
           the map comes and goes */
        .corner {
          position: absolute;
          z-index: 1;
          left: calc(16px + var(--left, 0px));
          bottom: 16px;
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          gap: 12px;
          /* the zoom buttons are on the right */
          max-width: calc(
            100% - 32px - var(--left, 0px) - var(--right, 0px) - 490px
          );
          pointer-events: none;
        }

        .corner > * {
          position: relative;
          max-width: 100%;
          pointer-events: auto;
        }

        .filter {
          display: flex;
          align-items: center;
          gap: 4px;
          padding: 6px 8px 6px 14px;
        }

        .filter > div {
          display: flex;
          flex-wrap: wrap;
          gap: 2px 4px;
          min-width: 0;
        }

        .filter > grampsjs-icon {
          flex: none;
          color: var(--racines-muted-color);
        }

        .filter label {
          display: flex;
          align-items: center;
          gap: 9px;
          min-width: 0;
          max-width: 260px;
          height: 46px;
          padding: 0 10px;
          border-radius: 10px;
          font-size: 16px;
          cursor: pointer;
        }

        .filter label:hover {
          background-color: var(--grampsjs-tonal-color);
          color: var(--grampsjs-on-tonal-color);
        }

        .filter label:hover .years {
          color: inherit;
        }

        .filter label:has(input:focus-visible) {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: -3px;
        }

        .filter input {
          flex: none;
          width: 22px;
          height: 22px;
          margin: 0;
          outline: none;
          accent-color: var(--md-sys-color-primary);
          cursor: pointer;
        }

        .filter .tree {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .map {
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
          right: calc(16px + var(--right, 0px));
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
        }

        .panel .corner-buttons {
          flex: none;
          display: flex;
          gap: 6px;
          margin: -6px -8px 0 0;
        }

        .panel[data-folded] {
          padding-bottom: 14px;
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

        .several {
          padding: 6px;
        }

        .several md-text-button {
          --md-text-button-container-height: 42px;
          --md-text-button-label-text-size: 16px;
          --md-text-button-label-text-color: var(--md-sys-color-on-surface);
        }

        .several[data-on] {
          background-color: var(--grampsjs-tonal-color);
        }

        .several[data-on] md-text-button {
          --md-text-button-label-text-color: var(--grampsjs-on-tonal-color);
        }

        .panel .actions {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 4px 8px;
          margin: 12px 0 4px 0;
        }

        .panel .actions md-filled-button {
          flex: 1 0 auto;
          width: auto;
          margin: 0;
        }

        .chosen li {
          display: grid;
          grid-template-columns: 34px 1fr 44px;
          align-items: start;
          margin: 2px 0;
        }

        .chosen li button.name {
          width: 100%;
          margin: 0;
        }

        .number {
          margin-top: 9px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 26px;
          height: 26px;
          border-radius: 13px;
          background-color: var(--md-sys-color-primary);
          color: var(--md-sys-color-on-primary);
          font-size: 15px;
          font-weight: 600;
        }

        .chosen md-icon-button {
          margin: 0;
        }

        .kin {
          display: block;
          margin: 0 10px 6px 10px;
          color: var(--md-sys-color-primary);
          font-size: 15px;
          line-height: 1.35;
        }

        .way li {
          border-left: 3px solid var(--md-sys-color-primary);
          margin-left: 6px;
          padding-left: 16px;
        }

        .step {
          display: block;
          font-size: 15px;
          color: var(--racines-muted-color);
        }

        .tip {
          position: absolute;
          z-index: 2;
          box-sizing: border-box;
          width: ${TIP_WIDTH}px;
          max-width: calc(100% - 16px);
          padding: 12px 16px 14px 16px;
          border: 1px solid var(--racines-card-border);
          border-radius: 14px;
          background-color: var(--racines-card-color);
          color: var(--md-sys-color-on-surface);
          box-shadow: var(--racines-shadow-2);
          font-size: 15px;
          line-height: 1.4;
          pointer-events: none;
          overflow-wrap: anywhere;
        }

        .tip.scale {
          width: max-content;
          max-width: 300px;
          transform: translate(0, -50%);
        }

        .tip.scale.right {
          transform: translate(-100%, -50%);
        }

        .tip p {
          margin: 3px 0 0 0;
        }

        .tip header {
          display: flex;
          align-items: center;
          gap: 12px;
        }

        .tip header img {
          flex: none;
          width: 56px;
          height: 56px;
          border-radius: 28px;
          object-fit: cover;
        }

        .tip strong {
          font-size: 17px;
          line-height: 1.3;
          font-weight: var(--grampsjs-font-weight-heading);
        }

        .tip .kin {
          margin: 6px 0 0 0;
        }

        .tip .what {
          color: var(--racines-muted-color);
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
      _chosen: {state: true},
      _several: {state: true},
      _tip: {state: true},
      _row: {state: true},
      _gutters: {state: true},
      _slider: {state: true},
      _whole: {state: true},
      _query: {state: true},
      _results: {state: true},
      _option: {state: true},
      _folded: {state: true},
      _narrow: {state: true},
      _trees: {state: true},
      _shown: {state: true},
    }
  }

  constructor() {
    super()
    this._certifications = new CertificationController(this)
    this._bubbles = new BubbleController(this)
    this.homePersonGrampsId = ''
    // 'loading', 'ready', 'empty' or 'error'
    this._state = 'loading'
    this._tree = readTree()
    this._layout = null
    // The people chosen, and whether a click adds one to the others
    this._chosen = []
    this._several = false
    this._tip = null
    this._row = null
    this._scales = []
    this._gutters = {left: 0, right: 0}
    this._slider = 0
    this._whole = true
    this._query = ''
    this._results = null
    this._option = -1
    this._request = 0
    // Whether only the name is left of the panel
    this._folded = false
    this._narrow = false
    // The trees this one was made of, and whether each is shown
    this._trees = []
    this._shown = []
    this._handleKey = this._handleKey.bind(this)
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('keydown', this._handleKey)
  }

  disconnectedCallback() {
    clearTimeout(this._tipTimer)
    window.removeEventListener('keydown', this._handleKey)
    super.disconnectedCallback()
  }

  // The width the panel takes from the page, if it is open at the side
  _panelWidth() {
    const open = this._several || this._chosen.length > 0
    return open && !window.matchMedia(NARROW).matches ? PANEL_WIDTH : 0
  }

  // The part of the page under the panel: nothing once it is folded, so that
  // the whole tree can be seen without letting go of the person
  _covered() {
    if (this._folded || !(this._several || this._chosen.length)) return {}
    if (!window.matchMedia(NARROW).matches) return {right: PANEL_WIDTH}
    // On a narrow screen, the panel is at the bottom (see the styles)
    const {clientHeight} = this.renderRoot.querySelector('.stage')
    return {bottom: Math.round(clientHeight * PANEL_SHARE)}
  }

  // The only person chosen, or the first one
  get _selected() {
    return this._chosen[0] ?? -1
  }

  // --- The page

  renderContent() {
    return html`
      <div
        class="stage"
        @racines:bubble-menu="${this._openBubbleTools}"
        style="--left: ${this._gutters.left}px; --right: ${this._gutters
          .right}px; --panel: ${this._panelWidth()}px"
      >
        <canvas
          id="page"
          tabindex="0"
          role="img"
          aria-label="${this._pageLabel()}"
        ></canvas>
        ${this._renderMessage()}
        <div class="top">
          <div class="float title">
            <md-text-button id="btn-back" href="/tree"
              ><grampsjs-icon
                slot="icon"
                path="${mdiArrowLeft}"
                color="currentColor"
              ></grampsjs-icon
              >${this._('Arbre')}</md-text-button
            >
            <grampsjs-tooltip for="btn-back" .appState="${this.appState}"
              >${this._('Revenir à l’arbre')}</grampsjs-tooltip
            >
            <div>
              <h1>${this._('Tout l’arbre')}</h1>
              ${this._layout ? html`<p>${this._countText()}</p>` : ''}
            </div>
          </div>
          ${this._state === 'ready'
            ? html`${this._renderSearch()} ${this._renderSeveral()}
              ${this._narrow ? this._renderFilter() : ''}`
            : ''}
        </div>
        ${this._state === 'ready' ? this._renderZoom() : ''}
        <div class="corner">
          <div class="float map" ?hidden="${this._whole || !this._layout}">
            <canvas
              id="map"
              aria-hidden="true"
              @pointerdown="${this._handleMap}"
              @pointermove="${this._handleMap}"
            ></canvas>
          </div>
          ${this._state === 'ready' && !this._narrow
            ? this._renderFilter()
            : ''}
        </div>
        ${this._renderTip()} ${this._renderRow()}
        ${this._several ? this._renderGroup() : this._renderPanel()}
      </div>
      <racines-bubble-tools
        .appState="${this.appState}"
        undoPath="arbre-complet"
      ></racines-bubble-tools>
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
    const {from, to} = this._period()
    const period = from ? ` ${this._('Naissances de %s à %s.', from, to)}` : ''
    return `${this._('Tout l’arbre')} : ${this._countText()}.${period} ${this._(
      'Pour trouver une personne au clavier, utilisez le champ « Trouver une personne ».'
    )}`
  }

  // The first and last years of birth known
  _period() {
    const rows = this._scales.flatMap(scale => scale.rows).filter(r => r.known)
    if (!rows.length) return {}
    return {
      from: Math.min(...rows.map(row => row.from)),
      to: Math.max(...rows.map(row => row.to)),
    }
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

  _renderSeveral() {
    return html`
      <div class="float several" ?data-on="${this._several}">
        <md-text-button
          id="btn-several"
          aria-pressed="${this._several ? 'true' : 'false'}"
          @click="${this._toggleSeveral}"
        >
          <grampsjs-icon
            slot="icon"
            path="${mdiAccountMultipleCheckOutline}"
            color="currentColor"
          ></grampsjs-icon>
          ${this._('Choisir plusieurs personnes')}
        </md-text-button>
      </div>
    `
  }

  // The trees this one was made of: a box for each
  _renderFilter() {
    if (!this._trees.length) return ''
    return html`
      <div
        class="float filter"
        role="group"
        aria-label="${this._('Arbres à montrer')}"
      >
        <grampsjs-icon
          path="${mdiFilterOutline}"
          color="currentColor"
        ></grampsjs-icon>
        <div>
          ${this._trees.map(
            ({name, count}, i) => html`<label title="${name}">
              <input
                type="checkbox"
                .checked="${live(this._shown[i])}"
                @change="${() => this._toggleTree(i)}"
              />
              <span class="tree">${name}</span>
              <span class="years">${formatNumber(count)}</span>
            </label>`
          )}
        </div>
      </div>
    `
  }

  // The top right of the panel: leave only the name, or close
  _renderPanelButtons() {
    const label = this._folded
      ? this._('Déplier la carte')
      : this._('Replier la carte')
    return html`<div class="corner-buttons">
      <md-icon-button
        id="btn-fold"
        aria-label="${label}"
        title="${label}"
        aria-expanded="${this._folded ? 'false' : 'true'}"
        @click="${this._toggleFold}"
        ><grampsjs-icon
          path="${this._folded ? mdiChevronDown : mdiChevronUp}"
          color="currentColor"
        ></grampsjs-icon
      ></md-icon-button>
      <md-icon-button
        id="btn-close"
        aria-label="${this._('Fermer')}"
        title="${this._('Fermer')}"
        @click="${this._close}"
        ><grampsjs-icon path="${mdiClose}" color="currentColor"></grampsjs-icon
      ></md-icon-button>
    </div>`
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
              () => (this._several ? this._visit(home) : this._choose(home))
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
    const {id} = this._tip
    const person = this._tree.people[id]
    const {parents, partners, children} = closeRelatives(this._tree, id)
    const line = (label, text) =>
      html`<p><span class="what">${label} :</span> ${text}</p>`
    const names = ids => ids.map(p => this._name(p)).join(', ')
    const photo = this._photo(id)
    const first = this._selected
    const count = children.length
    const origin = originText(person, this._trees)
    return html`<div id="tip" class="tip" aria-hidden="true">
      <header>
        ${photo ? html`<img src="${photo}" alt="" />` : ''}
        <strong>${this._name(id)}</strong>
      </header>
      ${this._renderText(person)} ${this._renderCertification(person)}
      ${lifeFacts(person).map(({label, text}) => line(this._(label), text))}
      ${origin ? line(this._('Vient de'), origin) : ''}
      ${parents.length ? line(this._('Parents'), names(parents)) : ''}
      ${partners.length
        ? line(
            this._(partners.length > 1 ? 'Conjoints' : 'Conjoint'),
            partners
              .map(p => {
                const year = marriageOf(this._tree, id, p)?.year
                return `${this._name(p)}${year ? ` (mariage en ${year})` : ''}`
              })
              .join(', ')
          )
        : ''}
      ${count
        ? line(
            this._('Enfants'),
            count > 3 ? formatNumber(count) : names(children)
          )
        : ''}
      ${first >= 0 && first !== id
        ? html`<p class="kin">${this._linkText(first, id)}</p>`
        : ''}
    </div>`
  }

  // What the scale of time tells of the row under the mouse
  _renderRow() {
    if (!this._row) return ''
    const {row, side, x, y} = this._row
    const [title, ...lines] = rowText(row)
    return html`<div
      class="tip scale ${side}"
      style="left: ${x}px; top: ${y}px"
      aria-hidden="true"
    >
      <strong>${title}</strong>
      ${lines.map(line => html`<p>${line}</p>`)}
    </div>`
  }

  // « Pour Marie : son oncle »
  _linkText(from, to, link) {
    const {name_given: given} = this._tree.people[from]
    const name = this._name(from)
    // The first of the given names is enough, if the name has one
    const short = name.endsWith(given || '…')
      ? given?.split(/[\s,]+/)[0] || name
      : name
    const text = kinshipText(this._tree, from, to, link)
    return name === UNKNOWN
      ? this._('Pour la première personne choisie : %s', text)
      : this._('Pour %s : %s', short, text)
  }

  _renderPanel() {
    const person = this._tree.people[this._selected]
    if (!person) return ''
    const {parents, partners, children} = closeRelatives(
      this._tree,
      this._selected
    )
    const wedding = id => {
      const marriage = marriageOf(this._tree, this._selected, id)
      return marriage
        ? html`<span class="step"
            >${this._('Mariage')} : ${eventText(marriage)}</span
          >`
        : ''
    }
    const list = (title, ids, more = () => '') =>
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
                    ${more(id)}
                  </button>
                </li>`
              )}
            </ul>`
        : ''
    const count = (n, one, many) => `${formatNumber(n)} ${n > 1 ? many : one}`
    const {ancestors, descendants} = this._line
    const origin = originText(person, this._trees)
    return html`
      <section
        class="float panel"
        ?data-folded="${this._folded}"
        aria-labelledby="panel-name"
        @keydown="${e => e.key === 'Escape' && this._close()}"
      >
        <header>
          <h2 id="panel-name" tabindex="-1">${this._name(this._selected)}</h2>
          ${this._renderPanelButtons()}
        </header>
        <div ?hidden="${this._folded}">
          ${this._renderText(person)} ${this._renderCertification(person)}
          ${lifeFacts(person).map(
            ({label, text}) => html`<p>${this._(label)} : ${text}</p>`
          )}
          ${origin ? html`<p>${this._('Vient de')} : ${origin}</p>` : ''}
          <p class="years">
            ${count(ancestors.size - 1, 'ancêtre', 'ancêtres')},
            ${count(descendants.size - 1, 'descendant', 'descendants')}
          </p>
          <div class="actions">
            <md-filled-button href="/person/${person.gramps_id}"
              >${this._('Voir la fiche')}</md-filled-button
            >
            <md-filled-tonal-button
              id="btn-more"
              aria-haspopup="menu"
              @click="${this._handleMore}"
              ><grampsjs-icon
                slot="icon"
                path="${mdiDotsHorizontal}"
                color="currentColor"
              ></grampsjs-icon
              >${this._('Modifier')}</md-filled-tonal-button
            >
          </div>
          ${list(this._('Parents'), parents)}
          ${list(
            partners.length > 1 ? this._('Conjoints') : this._('Conjoint'),
            partners,
            wedding
          )}
          ${list(
            children.length > 1 ? this._('Enfants') : this._('Enfant'),
            children
          )}
        </div>
      </section>
    `
  }

  // The panel of several people: who they are, and what unites them
  _renderGroup() {
    const chosen = this._chosen
    const [first] = chosen
    const shown = chosen.slice(0, MAX_BADGES)
    const common = this._common
    const way = chosen.length === 2 && this._links[1]?.steps
    const go = id => html`<button
      class="name"
      @click="${() => this._visit(id)}"
    >
      ${this._name(id)}
      <span class="years">${lifeYears(this._tree.people[id])}</span>
    </button>`
    return html`
      <section
        class="float panel"
        ?data-folded="${this._folded}"
        aria-labelledby="panel-name"
        @keydown="${e => e.key === 'Escape' && this._close()}"
      >
        <header>
          <h2 id="panel-name" tabindex="-1">
            ${chosen.length
              ? `${formatNumber(chosen.length)} ${
                  chosen.length > 1 ? 'personnes choisies' : 'personne choisie'
                }`
              : this._('Choisir plusieurs personnes')}
          </h2>
          ${this._renderPanelButtons()}
        </header>
        <div ?hidden="${this._folded}">
          ${chosen.length < 2
            ? html`<p>
                ${this._(
                  chosen.length
                    ? 'Cliquez sur une autre personne dans l’arbre, ou tapez son nom en haut.'
                    : 'Cliquez sur les personnes dans l’arbre, ou tapez leur nom en haut.'
                )}
              </p>`
            : html`<div class="actions">
                <md-filled-button @click="${this._showChosen}"
                  >${this._('Les voir ensemble')}</md-filled-button
                >
                <md-text-button @click="${() => this._select([])}"
                  >${this._('Tout enlever')}</md-text-button
                >
              </div>`}
          <ul class="chosen">
            ${shown.map(
              (id, i) => html`<li>
                <span class="number">${i + 1}</span>
                <div>
                  ${go(id)}
                  ${i && this._links.length
                    ? html`<span class="kin"
                        >${this._linkText(first, id, this._links[i])}</span
                      >`
                    : ''}
                </div>
                <md-icon-button
                  aria-label="${this._('Enlever %s', this._name(id))}"
                  @click="${() => this._select(chosen.filter(c => c !== id))}"
                  ><grampsjs-icon
                    path="${mdiClose}"
                    color="currentColor"
                  ></grampsjs-icon
                ></md-icon-button>
              </li>`
            )}
          </ul>
          ${chosen.length > MAX_BADGES
            ? html`<p class="years">
                ${this._(
                  'Et %s autres. Au-delà de %s personnes, seules leurs lignées sont montrées, sans les liens.',
                  formatNumber(chosen.length - MAX_BADGES),
                  MAX_BADGES
                )}
              </p>`
            : ''}
          ${common.length && !common.some(id => chosen.includes(id))
            ? html`<h3>
                  ${this._(
                    common.length > 1
                      ? 'Leurs ancêtres communs les plus proches'
                      : 'Leur ancêtre commun le plus proche'
                  )}
                </h3>
                <ul>
                  ${common.map(id => html`<li>${go(id)}</li>`)}
                </ul>`
            : ''}
          ${way && way.length > 2
            ? html`<h3>${this._('Le chemin qui les relie')}</h3>
                <ul class="way">
                  ${way.map(
                    ({id, by}) => html`<li>
                      ${by
                        ? html`<span class="step"
                            >${stepText(this._tree.people[id], by)}</span
                          >`
                        : ''}
                      ${go(id)}
                    </li>`
                  )}
                </ul>`
            : ''}
        </div>
      </section>
    `
  }

  _name(id) {
    return personProfileName(this._tree.people[id], {unnamed: UNKNOWN})
  }

  // The short text written for the bubble
  _renderText({handle}) {
    const {text} = bubbleOf(handle)
    return text ? html`<p><em>${text}</em></p>` : ''
  }

  // --- The menu of a person

  _openMenu(id, event) {
    const {handle, gramps_id: grampsId} = this._tree.people[id]
    this._hideTip()
    openBubbleMenu(this.renderRoot.getElementById('page'), event, {
      handle,
      grampsId,
    })
  }

  // The same one from the panel, below the button
  _handleMore(e) {
    const box = e.currentTarget.getBoundingClientRect()
    this._openMenu(this._selected, {
      clientX: box.left,
      clientY: box.bottom + 4,
      preventDefault: () => e.preventDefault(),
    })
  }

  _openBubbleTools(e) {
    const id = this._tree.index.get(e.detail.handle)
    this.renderRoot
      .querySelector('racines-bubble-tools')
      .open(e, this._name(id))
  }

  // « Fiche certifiée », if it is
  _renderCertification({handle}) {
    const state = certificationState(handle)
    return state
      ? html`<p class="certified-line">
          ${renderSeal(state, 22)} ${this._(sealLabel(state))}
        </p>`
      : ''
  }

  // The address of a person's photo, or an empty string
  _photo(id) {
    const {media} = this._tree.people[id]
    return media && showTreePhotos(this.appState.settings)
      ? getImageUrl({media_list: [media]}, 200)
      : ''
  }

  // --- The people

  firstUpdated() {
    super.firstUpdated()
    const canvas = this.renderRoot.getElementById('page')
    this._chart = new FullTreeCanvas(canvas, {
      texts: id => {
        const person = this._tree.people[id]
        const years = lifeYears(person)
        const name = this._name(id)
        const surname = displaySurname(person.name_surname)
        // « Nom inconnu » takes the place of the surname
        if (!surname || !name.startsWith(surname)) {
          return {surname: name.replace(/^… /, ''), given: '', years}
        }
        return {surname, given: name.slice(surname.length + 1), years}
      },
      sex: id => this._tree.people[id]?.sex,
      photo: id => this._photo(id),
      certification: id => certificationState(this._tree.people[id]?.handle),
      bubble: id =>
        cardColor(this._tree.people[id]?.handle, this.appState.settings),
      birthYear: id => this._tree.people[id]?.birth?.year,
      titles: ({kind, count}) =>
        kind === 'others'
          ? `${this._('Autres familles')} (${formatNumber(count)})`
          : `${this._('Personnes sans lien de parenté')} (${formatNumber(
              count
            )})`,
      onZoom: () => this._handleZoom(),
      onHover: (id, place) => this._handleHover(id, place),
      onScale: (row, place) => this._handleRow(row, place),
      onPick: (id, options) => this._pick(id, options),
      onArea: ids => this._addAll(ids),
      onMenu: (id, e) => this._openMenu(id, e),
    })
    this._chart.setPalette(readPalette(canvas))
    this._chart.setOverview(this.renderRoot.getElementById('map'))
    const stage = this.renderRoot.querySelector('.stage')
    const resize = () => {
      this._updateGutters()
      this._chart.resize(stage.clientWidth, stage.clientHeight)
    }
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
    // The people chosen are still so after a change
    const chosen = this._chosen.map(id => this._tree.people[id].handle)
    this._tree = readTree(data)
    this._results = null
    if (!data.people.length) {
      this._layout = null
      this._scales = []
      this._chosen = []
      this._several = false
      this._trees = []
      this._shown = []
      this._updateGutters()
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
    this._scales = timeScales(this._tree.people, layout)
    this._updateGutters()
    this._chart.setLayout(layout, this._scales)
    this._readTrees(data.trees ?? [])
    this._chart.setHome(this._homeId())
    this._select(
      chosen
        .map(handle => this._tree.index.get(handle))
        .filter(id => id !== undefined)
    )
  }

  // The trees this one was made of. After a change, those shown stay so.
  _readTrees(trees) {
    const counts = treeCounts(this._tree.people, trees)
    if (trees.length !== this._shown.length) this._shown = trees.map(() => true)
    this._trees = trees.map(({name}, i) => ({name, count: counts[i]}))
    this._chart.setShown(peopleShown(this._tree.people, this._shown))
  }

  // Room for the scale of time, if there are dates to show
  _updateGutters() {
    const dated = this._scales.some(scale => scale.points.length)
    const narrow = window.matchMedia(NARROW).matches
    this._narrow = narrow
    const left = dated ? GUTTER : 0
    const right = dated && !narrow ? GUTTER : 0
    if (left === this._gutters.left && right === this._gutters.right) return
    this._gutters = {left, right}
    this._chart.setGutters(this._gutters)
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
    // The theme or the certifications may have changed
    this._chart?.draw()
    if (changed.has('_tip') && this._tip) this._placeTip()
  }

  // Puts the card shown under the mouse above the person if it fits there,
  // or else below, or at the side, and always whole in the view
  _placeTip() {
    const element = this.renderRoot.getElementById('tip')
    const {clientHeight} = this.renderRoot.querySelector('.stage')
    const {offsetWidth: width, offsetHeight: height} = element
    const {x, y} = tipPlace(this._tip, {width, height}, clientHeight)
    element.style.left = `${x}px`
    element.style.top = `${y}px`
  }

  // --- What is shown

  _toggleFold() {
    this._folded = !this._folded
    this._chart.setCovered(this._covered(), this._move(MOVE_MS))
  }

  _toggleTree(number) {
    this._shown = toggleTree(this._shown, number)
    this._chart.setShown(peopleShown(this._tree.people, this._shown))
  }

  // --- Selecting

  _select(ids) {
    this._chosen = ids
    this._hideTip()
    this._row = null
    this._line = ids.length ? lineage(this._tree, ids) : null
    // The way from the first person to each of the others
    const linked = this._several && ids.length <= MAX_BADGES
    this._links =
      linked && ids.length > 1
        ? ids.map((id, i) => i && linkBetween(this._tree, ids[0], id))
        : []
    this._common =
      linked && ids.length > 1 ? commonAncestors(this._tree, ids) : []
    this._chart.setCovered(this._covered(), this._move(MOVE_MS))
    this._chart.select(
      ids,
      this._line &&
        new Set([
          ...this._line.ancestors,
          ...this._line.descendants,
          ...this._line.partners,
        ]),
      this._links.filter(Boolean).map(link => link.steps)
    )
  }

  // A click on the page. With `add` or once several people can be chosen, it
  // adds a person or takes them away; a click beside the people does nothing.
  _pick(id, {add = false} = {}) {
    this._results = null
    if (add && id >= 0) this._several = true
    if (!this._several) {
      this._select(id < 0 || id === this._selected ? [] : [id])
    } else if (id >= 0) {
      this._select(
        this._chosen.includes(id)
          ? this._chosen.filter(chosen => chosen !== id)
          : [...this._chosen, id]
      )
    }
  }

  // The people in the frame drawn on the page
  _addAll(ids) {
    if (!ids.length) return
    this._several = true
    this._select([...new Set([...this._chosen, ...ids])])
  }

  _toggleSeveral() {
    this._several = !this._several
    // The panel says what to do next
    if (this._several) this._folded = false
    // Only one person can stay when it ends
    this._select(this._several ? this._chosen : this._chosen.slice(0, 1))
  }

  _showChosen() {
    const way = this._links.flatMap(link => link?.steps ?? [])
    this._chart.showPeople(
      [...this._chosen, ...way.map(step => step.id)],
      this._move(TRAVEL_MS)
    )
  }

  // Goes to a person without choosing them
  _visit(id) {
    this._chart.showPerson(id, this._move(TRAVEL_MS))
  }

  // A choice in the search results or among the relatives: goes there
  async _choose(id) {
    this._results = null
    this._query = ''
    this._option = -1
    this._select(this._several ? [...new Set([...this._chosen, id])] : [id])
    this._chart.showPerson(id, this._move(TRAVEL_MS))
    await this.updateComplete
    this.renderRoot.getElementById('panel-name')?.focus()
  }

  _close() {
    this._several = false
    this._select([])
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

  _hideTip() {
    clearTimeout(this._tipTimer)
    this._tip = null
  }

  _handleHover(id, place) {
    this._hideTip()
    if (id < 0 || (!this._several && id === this._selected)) return
    const {clientWidth} = this.renderRoot.querySelector('.stage')
    const tip = {
      id,
      left: place.left - 12,
      right: place.right + 12,
      top: place.top - 12,
      bottom: place.bottom + 12,
      // What the card must not go over: the scale and the panel
      from: this._gutters.left + 8,
      to:
        clientWidth -
        this._gutters.right -
        (this._folded ? 0 : this._panelWidth()) -
        8,
    }
    // A card that can be read needs no help at once
    const wait = place.k >= FULL_SIZE * 0.7 ? TIP_WAIT : 0
    if (wait) {
      this._tipTimer = setTimeout(() => {
        this._tip = tip
      }, wait)
    } else {
      this._tip = tip
    }
  }

  _handleRow(row, place) {
    if (!row) {
      this._row = null
      return
    }
    const {clientWidth, clientHeight} = this.renderRoot.querySelector('.stage')
    const {side, top, bottom} = place
    const middle = (Math.max(0, top) + Math.min(clientHeight, bottom)) / 2
    this._row = {
      row,
      side,
      x:
        side === 'left'
          ? this._gutters.left + 10
          : clientWidth - this._gutters.right - 10,
      y: Math.round(Math.max(70, Math.min(clientHeight - 70, middle))),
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
      Escape: () => (this._several || this._chosen.length > 0) && this._close(),
    }
    if (actions[e.key]) {
      e.preventDefault()
      actions[e.key]()
    }
  }
}

window.customElements.define('racines-view-full-tree', RacinesViewFullTree)
