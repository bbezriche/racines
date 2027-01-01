/*
« Imprimer une branche »: the choices on the left, the sheets exactly as they
will be printed on the right, and two buttons: print, or save as a PDF.
*/

import {html, css} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/filled-tonal-button.js'
import '@material/web/iconbutton/icon-button.js'
import {
  mdiAccountSearchOutline,
  mdiFilePdfBox,
  mdiFitToPageOutline,
  mdiMagnifyMinusOutline,
  mdiMagnifyPlusOutline,
  mdiMinus,
  mdiPlus,
  mdiPrinter,
  mdiShieldCheckOutline,
} from '@mdi/js'
import {GrampsjsView} from './GrampsjsView.js'
import {GrampsjsStaleDataMixin} from '../mixins/GrampsjsStaleDataMixin.js'
import {racinesStyles} from '../RacinesStyles.js'
import {racinesGet} from '../RacinesApi.js'
import {personProfileName} from '../personName.js'
import {fireEvent} from '../util.js'
import '../components/GrampsjsIcon.js'
import '../components/GrampsjsFormSelectObject.js'
import {
  DIRECTIONS,
  LIVING,
  MIN_PER_PAGE,
  SIDES,
  fetchPdf,
  initialChoices,
  printQuery,
  printRemarks,
  printSheets,
  rememberedChoices,
  saveBlob,
  sheetSvg,
  summaryText,
} from '../RacinesPrint.js'
import {relief, reliefPressed} from '../RacinesRelief.js'

const ZOOM_STEP = 1.25
const ZOOM_MIN = 0.5
const ZOOM_MAX = 4
// Milliseconds without a new choice before the preview is made again
const DELAY = 200
const MAX_GENERATIONS = 20

export class RacinesViewPrint extends GrampsjsStaleDataMixin(GrampsjsView) {
  static get styles() {
    return [
      super.styles,
      racinesStyles,
      css`
        :host {
          margin: 24px 32px;
        }

        .layout {
          display: grid;
          grid-template-columns: 348px minmax(0, 1fr);
          gap: 24px;
          align-items: start;
        }

        .r-title {
          margin-bottom: 18px;
        }

        .choices {
          display: flex;
          flex-direction: column;
          gap: 16px;
        }

        .r-card {
          padding: 18px 20px;
        }

        fieldset {
          border: none;
          margin: 0;
          padding: 0;
          min-width: 0;
        }

        legend,
        .label {
          display: block;
          padding: 0;
          margin: 0 0 8px 0;
          font-size: 17px;
          font-weight: var(--grampsjs-font-weight-heading);
        }

        .r-card > * + * {
          margin-top: 18px;
        }

        .person {
          font-size: 19px;
          font-weight: var(--grampsjs-font-weight-medium);
          margin: 0 0 10px 0;
          overflow-wrap: anywhere;
        }

        label.option {
          display: flex;
          align-items: center;
          gap: 12px;
          min-height: 48px;
          padding: 5px 10px;
          margin: 0 -10px;
          box-sizing: border-box;
          border-radius: 12px;
          cursor: pointer;
          font-size: 16px;
          line-height: 1.35;
        }

        label.option:hover {
          background-color: var(--grampsjs-body-font-color-5);
        }

        label.option:has(input:focus-visible) {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: -2px;
        }

        label.option input {
          flex: none;
          width: 22px;
          height: 22px;
          margin: 0;
          accent-color: var(--md-sys-color-primary);
          outline: none;
        }

        .sub {
          display: block;
          font-size: 14.5px;
          color: var(--racines-muted-color);
        }

        .two {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 10px;
        }

        .two label.option {
          margin: 0;
          border: 1px solid var(--md-sys-color-outline-variant);
        }

        .two label.option:has(input:checked) {
          border-color: var(--md-sys-color-primary);
          background-color: var(--grampsjs-tonal-color);
        }

        .two + .two {
          margin-top: 10px;
        }

        select,
        input[type='text'] {
          width: 100%;
          min-height: 48px;
          padding: 0 12px;
          box-sizing: border-box;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 12px;
          background-color: var(--racines-card-color);
          color: var(--md-sys-color-on-surface);
          font: inherit;
          font-size: 16px;
        }

        select:focus-visible,
        input[type='text']:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 1px;
        }

        .stepper {
          display: flex;
          align-items: center;
          gap: 14px;
        }

        .stepper button {
          flex: none;
          display: flex;
          align-items: center;
          justify-content: center;
          width: 48px;
          height: 48px;
          border: none;
          border-radius: 14px;
          background-color: var(--grampsjs-tonal-color);
          color: var(--md-sys-color-primary);
          cursor: pointer;
          ${relief}
        }

        .stepper button:active {
          ${reliefPressed}
        }

        .stepper button:disabled {
          opacity: 0.4;
          cursor: default;
          background-image: none;
          box-shadow: none;
        }

        .stepper button:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        .stepper output {
          min-width: 1.6em;
          text-align: center;
          font-family: var(--grampsjs-heading-font-family);
          font-size: 32px;
          font-weight: var(--grampsjs-font-weight-heading);
          font-variant-numeric: tabular-nums;
        }

        .zoom {
          position: absolute;
          right: 22px;
          bottom: 18px;
          padding: 2px 6px;
          border-radius: 28px;
          background-color: var(--racines-card-color);
          border: 1px solid var(--racines-card-border);
          box-shadow: var(--racines-shadow-2);
        }

        /* the sheets stay in sight while the choices scroll */
        .result {
          position: sticky;
          top: 16px;
          display: flex;
          flex-direction: column;
          height: calc(var(--grampsjs-content-height, 90vh) - 48px);
          min-height: 420px;
          padding: 0;
          overflow: hidden;
        }

        .bar {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 8px 12px;
          padding: 14px 18px;
          border-bottom: 1px solid var(--md-sys-color-outline-variant);
        }

        .bar .count {
          font-weight: var(--grampsjs-font-weight-medium);
          font-size: 17px;
          margin-right: auto;
        }

        .r-card.result > * + * {
          margin-top: 0;
        }

        .remarks {
          margin: 0;
          padding: 12px 18px;
          font-size: 15px;
          line-height: 1.45;
          border-bottom: 1px solid var(--md-sys-color-outline-variant);
        }

        .remarks p {
          display: flex;
          gap: 8px;
          margin: 0;
        }

        .remarks p + p {
          margin-top: 4px;
        }

        .remarks grampsjs-icon {
          flex: none;
          color: var(--racines-success-color);
        }

        .sheets {
          position: relative;
          flex: 1;
          overflow: auto;
          padding: 22px;
          background-color: var(--md-sys-color-surface-container-highest);
          outline: none;
          transition: opacity 120ms linear;
        }

        .sheets:focus-visible {
          box-shadow: inset 0 0 0 3px var(--md-sys-color-primary);
        }

        .sheets.busy {
          opacity: 0.55;
        }

        .sheet {
          margin: 0 auto 22px auto;
          background-color: #fff;
          border-radius: 2px;
          box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18),
            0 6px 20px rgba(0, 0, 0, 0.14);
        }

        .sheet svg {
          display: block;
          width: 100%;
          height: auto;
        }

        .sheet [data-page] {
          cursor: pointer;
        }

        .message {
          padding: 12px 18px;
          margin: 0;
          border-radius: 0;
          font-size: 16px;
          line-height: 1.4;
          justify-content: flex-start;
        }

        @media (max-width: 1100px) {
          .layout {
            grid-template-columns: minmax(0, 1fr);
          }

          .result {
            position: relative;
            height: 80vh;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .sheets {
            transition: none;
          }
        }
      `,
    ]
  }

  static get properties() {
    return {
      _choices: {state: true},
      _person: {state: true},
      _doc: {state: true},
      _busy: {state: true},
      _saving: {state: true},
      _problem: {state: true},
      _message: {state: true},
      _zoom: {state: true},
    }
  }

  constructor() {
    super()
    this._choices = null
    this._person = null // {grampsId, name}
    this._path = null
    this._doc = null
    this._busy = false
    this._saving = false
    this._problem = ''
    this._message = ''
    this._zoom = 1
    this._timer = null
    this._request = 0
    this._observer = null
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    window.clearTimeout(this._timer)
    this._observer?.disconnect()
    this._observer = null
  }

  get grampsId() {
    const {page, pageId} = this.appState?.path ?? {}
    return (
      (page === 'imprimer' && pageId) ||
      this.appState?.settings?.homePerson ||
      ''
    )
  }

  willUpdate(changed) {
    super.willUpdate(changed)
    if (!this.active) return
    if (!this._choices) {
      this._choices = initialChoices(this.appState?.settings)
    }
    const direction = this.appState?.path?.pageId2 ?? ''
    const path = `${this.grampsId}/${direction}`
    // opened again, or for another person
    if (path !== this._path || changed.has('active')) {
      const known = DIRECTIONS.some(([value]) => value === direction)
      if (path !== this._path && known) {
        this._choices = {...this._choices, direction}
      }
      if (this._person?.grampsId !== this.grampsId) {
        this._doc = null
        this._person = this.grampsId ? {grampsId: this.grampsId} : null
        this._choices = {...this._choices, title: ''}
      }
      this._path = path
      this._message = ''
      this._load(0)
      this._loadPerson()
    }
  }

  updated(changed) {
    super.updated(changed)
    if (changed.has('_doc')) {
      this._observeSheets()
    }
  }

  handleUpdateStaleData() {
    this._load(0)
    this._loadPerson()
  }

  async _loadPerson() {
    const {grampsId} = this
    if (!grampsId) return
    const {data} = await racinesGet(
      this.appState,
      `/api/people/?gramps_id=${encodeURIComponent(
        grampsId
      )}&profile=self&keys=gramps_id,profile&locale=fr`
    )
    if (grampsId === this.grampsId) {
      const profile = data?.[0]?.profile
      this._person = {
        grampsId,
        name: profile ? personProfileName(profile) : 'Personne introuvable',
      }
    }
  }

  // Makes the preview again, once the choices have settled. An answer that
  // arrives after a newer request was sent is ignored.
  _load(delay = DELAY) {
    window.clearTimeout(this._timer)
    this._request += 1
    if (!this.grampsId) {
      this._doc = null
      this._busy = false
      return
    }
    const request = this._request
    this._busy = true
    this._timer = window.setTimeout(async () => {
      const {data, error, missing} = await racinesGet(
        this.appState,
        `/api/racines/print/preview?${this._query}`
      )
      if (request !== this._request) return
      this._busy = false
      this._doc = data ?? null
      this._problem = data
        ? ''
        : error ||
          (missing && 'Cette personne n’est pas dans votre arbre.') ||
          'L’aperçu n’a pas pu être préparé.'
    }, delay)
  }

  get _query() {
    return printQuery(this.grampsId, this._choices, this.appState?.settings)
  }

  _choose(change, delay) {
    this._choices = {...this._choices, ...change}
    this._message = ''
    this.appState.updateSettings({
      racinesPrint: rememberedChoices(this._choices),
    })
    this._load(delay)
  }

  // --- Sheets ----------------------------------------------------------------

  // Draws a sheet when it comes near the screen: a big branch has hundreds
  _observeSheets() {
    this._observer?.disconnect()
    const sheets = [...this.renderRoot.querySelectorAll('.sheet')]
    sheets.forEach(sheet => sheet.replaceChildren())
    if (!this._doc) return
    const doc = this._doc
    this._observer = new IntersectionObserver(
      entries => {
        for (const {isIntersecting, target} of entries) {
          if (isIntersecting && !target.firstChild) {
            this._drawSheet(target, doc)
          } else if (!isIntersecting) {
            target.replaceChildren()
          }
        }
      },
      {root: this.renderRoot.querySelector('.sheets'), rootMargin: '600px'}
    )
    sheets.forEach(sheet => this._observer.observe(sheet))
  }

  _drawSheet(sheet, doc) {
    const svg = sheetSvg(doc, doc.pages[Number(sheet.dataset.i)])
    // a reference in a sheet (« → p. 5 ») leads to its page
    svg.addEventListener('click', e => {
      const number = Number(e.target.dataset.page)
      if (number) {
        this.renderRoot
          .querySelector(`.sheet[data-i="${number - 1}"]`)
          ?.scrollIntoView({block: 'start'})
      }
    })
    sheet.append(svg)
  }

  _zoomBy(factor) {
    this._zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, this._zoom * factor))
  }

  // --- Actions ---------------------------------------------------------------

  async _save() {
    this._saving = true
    this._message = ''
    const fileName = this._doc.file_name
    const {blob, error} = await fetchPdf(this.appState, this._query)
    this._saving = false
    if (error) {
      this._problem = error
      return
    }
    saveBlob(blob, fileName)
    this._message = `Le fichier « ${fileName} » est enregistré dans votre dossier Téléchargements.`
  }

  async _print() {
    await printSheets(this._doc)
  }

  _handlePerson(e) {
    e.stopPropagation()
    const [chosen] = e.detail.objects
    const grampsId = chosen?.object?.gramps_id ?? chosen?.gramps_id
    if (grampsId) {
      fireEvent(this, 'nav', {
        path: `imprimer/${grampsId}/${this._choices.direction}`,
      })
    }
  }

  // --- Rendering -------------------------------------------------------------

  renderContent() {
    return html`
      <h1 class="r-title">Imprimer une branche</h1>
      <div class="layout">
        <div class="choices">${this._renderChoices()}</div>
        ${this._renderResult()}
      </div>
    `
  }

  _radio(name, value, label, sub = '', change = {[name]: value}) {
    return html`
      <label class="option">
        <input
          type="radio"
          name="${name}"
          value="${value}"
          .checked="${this._choices[name] === value}"
          @change="${() => this._choose(change)}"
        />
        <span>${label}${sub ? html`<span class="sub">${sub}</span>` : ''}</span>
      </label>
    `
  }

  _check(name, label, sub = '') {
    return html`
      <label class="option">
        <input
          type="checkbox"
          name="${name}"
          .checked="${this._choices[name]}"
          @change="${e => this._choose({[name]: e.target.checked})}"
        />
        <span>${label}${sub ? html`<span class="sub">${sub}</span>` : ''}</span>
      </label>
    `
  }

  _renderChoices() {
    const choices = this._choices
    const numbers = Array.from({length: MAX_GENERATIONS - 1}, (_, i) => i + 2)
    return html`
      <section class="r-card" aria-label="Que voulez-vous imprimer ?">
        <div>
          <span class="label">À partir de</span>
          <p class="person">
            ${this._person?.name ??
            (this._person ? 'Chargement…' : 'Aucune personne choisie')}
          </p>
          <grampsjs-form-select-object
            objectType="person"
            iconPath="${mdiAccountSearchOutline}"
            label="${this._person
              ? 'Choisir une autre personne'
              : 'Choisir une personne'}"
            .appState="${this.appState}"
            @select-object:changed="${this._handlePerson}"
          ></grampsjs-form-select-object>
        </div>
        <fieldset>
          <legend>Imprimer</legend>
          ${DIRECTIONS.map(([value, label, sub]) =>
            this._radio('direction', value, label, sub)
          )}
        </fieldset>
        ${this._renderPerPage()}
        <div>
          <label class="label" for="generations"
            >Combien de générations ?</label
          >
          <select
            id="generations"
            @change="${e =>
              this._choose({generations: Number(e.target.value)})}"
          >
            <option value="0" ?selected="${choices.generations === 0}">
              Toute la branche
            </option>
            ${numbers.map(
              n =>
                html`<option
                  value="${n}"
                  ?selected="${choices.generations === n}"
                >
                  ${n} générations
                </option>`
            )}
          </select>
        </div>
        ${choices.direction === 'descendants'
          ? ''
          : html`<div>
              <label class="label" for="side">Quels ancêtres ?</label>
              <select
                id="side"
                @change="${e => this._choose({side: e.target.value})}"
              >
                ${SIDES.map(
                  ([value, label]) =>
                    html`<option
                      value="${value}"
                      ?selected="${choices.side === value}"
                    >
                      ${label}
                    </option>`
                )}
              </select>
            </div>`}
      </section>

      <section class="r-card" aria-label="La feuille">
        <fieldset>
          <legend>Feuille</legend>
          <div class="two">
            ${this._radio('paper', 'a4', 'A4', 'la plus courante')}
            ${this._radio('paper', 'a3', 'A3', 'deux fois plus grande')}
          </div>
          <div class="two">
            ${this._radio('orientation', 'paysage', 'Couchée')}
            ${this._radio('orientation', 'portrait', 'Debout')}
          </div>
        </fieldset>
      </section>

      <section class="r-card" aria-label="Personnes vivantes">
        <fieldset>
          <legend>Personnes vivantes</legend>
          ${LIVING.map(([value, label, sub]) =>
            this._radio('living', value, label, sub)
          )}
        </fieldset>
        ${this._doc?.summary?.private_masked || choices.includePrivate
          ? this._check(
              'includePrivate',
              'Imprimer aussi ce qui est marqué « privé »'
            )
          : ''}
      </section>

      <section class="r-card" aria-label="Dans les cases">
        <fieldset>
          <legend>Dans les cases</legend>
          ${this._check(
            'details',
            'Dates et lieux complets',
            'Sinon, les années seulement'
          )}
          ${this._check('photos', 'Photos')}
          ${choices.direction === 'descendants'
            ? ''
            : this._check(
                'numbers',
                'Numéros des ancêtres',
                'Numérotation Sosa'
              )}
        </fieldset>
        <div>
          <label class="label" for="title">Titre en haut des pages</label>
          <input
            id="title"
            type="text"
            maxlength="100"
            autocomplete="off"
            placeholder="Titre automatique"
            .value="${choices.title}"
            @input="${e => this._choose({title: e.target.value}, 500)}"
          />
        </div>
      </section>
    `
  }

  _renderPerPage() {
    // what the sheet really holds: never more than what stays legible
    const max = this._doc?.max_per_page ?? this._choices.perPage
    const value = this._doc
      ? Math.min(this._choices.perPage, max)
      : this._choices.perPage
    const step = delta =>
      this._choose({
        perPage: Math.max(MIN_PER_PAGE, Math.min(max, value + delta)),
      })
    return html`
      <div role="group" aria-labelledby="per-page-label">
        <span class="label" id="per-page-label">Générations par page</span>
        <div class="stepper">
          <button
            type="button"
            id="less"
            aria-label="Une génération de moins par page"
            ?disabled="${value <= MIN_PER_PAGE}"
            @click="${() => step(-1)}"
          >
            <grampsjs-icon
              path="${mdiMinus}"
              color="currentColor"
            ></grampsjs-icon>
          </button>
          <output id="per-page" aria-live="polite">${value}</output>
          <button
            type="button"
            id="more"
            aria-label="Une génération de plus par page"
            ?disabled="${!this._doc || value >= max}"
            @click="${() => step(1)}"
          >
            <grampsjs-icon
              path="${mdiPlus}"
              color="currentColor"
            ></grampsjs-icon>
          </button>
          <span class="sub">Moins il y en a, plus c’est aéré</span>
        </div>
      </div>
    `
  }

  _renderResult() {
    const doc = this._doc
    const off = !doc || this._busy
    const zoomButton = (id, path, label, action, disabled = false) => html`
      <md-icon-button
        id="${id}"
        aria-label="${label}"
        title="${label}"
        ?disabled="${!doc || disabled}"
        @click="${action}"
        ><grampsjs-icon path="${path}" color="currentColor"></grampsjs-icon
      ></md-icon-button>
    `
    return html`
      <section class="r-card result" aria-label="Aperçu">
        <div class="bar">
          <span class="count" role="status"
            >${doc
              ? summaryText(doc.summary)
              : this._busy
              ? 'Préparation de l’aperçu…'
              : 'Aperçu'}</span
          >
          <md-outlined-button
            id="save"
            ?disabled="${off || this._saving}"
            @click="${this._save}"
          >
            <grampsjs-icon
              slot="icon"
              path="${mdiFilePdfBox}"
              color="currentColor"
            ></grampsjs-icon>
            ${this._saving ? 'Enregistrement…' : 'Enregistrer en PDF'}
          </md-outlined-button>
          <md-filled-button
            id="print"
            ?disabled="${off}"
            @click="${this._print}"
          >
            <grampsjs-icon
              slot="icon"
              path="${mdiPrinter}"
              color="currentColor"
            ></grampsjs-icon>
            Imprimer
          </md-filled-button>
        </div>
        ${this._message
          ? html`<p class="r-pill ok message" role="status">
              ${this._message}
            </p>`
          : ''}
        ${this._problem
          ? html`<p class="r-pill danger message" role="alert">
              ${this._problem}
            </p>`
          : ''}
        ${this._renderRemarks()}
        <div
          class="sheets ${this._busy ? 'busy' : ''}"
          tabindex="0"
          role="region"
          aria-label="Pages à imprimer"
          aria-busy="${this._busy}"
        >
          ${doc
            ? repeat(
                doc.pages,
                page => page.number,
                (page, i) => html`<div
                  class="sheet"
                  data-i="${i}"
                  style="width:${this._zoom *
                  100}%;aspect-ratio:${doc.width}/${doc.height}"
                ></div>`
              )
            : this._renderEmpty()}
        </div>
        <div class="zoom" role="group" aria-label="Taille de l’aperçu">
          ${zoomButton(
            'zoom-out',
            mdiMagnifyMinusOutline,
            'Réduire l’aperçu',
            () => this._zoomBy(1 / ZOOM_STEP),
            this._zoom <= ZOOM_MIN
          )}
          ${zoomButton(
            'zoom-fit',
            mdiFitToPageOutline,
            'Toute la largeur',
            () => {
              this._zoom = 1
            }
          )}
          ${zoomButton(
            'zoom-in',
            mdiMagnifyPlusOutline,
            'Agrandir l’aperçu',
            () => this._zoomBy(ZOOM_STEP),
            this._zoom >= ZOOM_MAX
          )}
        </div>
      </section>
    `
  }

  _renderEmpty() {
    if (this._busy || this._problem) return ''
    return html`<div class="r-empty">
      <grampsjs-icon
        path="${mdiPrinter}"
        color="currentColor"
        height="48"
        width="48"
      ></grampsjs-icon>
      <strong>Choisissez d’abord une personne</strong>
      <span>Ses pages s’afficheront ici, comme elles seront imprimées.</span>
    </div>`
  }

  _renderRemarks() {
    if (!this._doc) return ''
    const remarks = printRemarks(this._doc, this._choices)
    if (!remarks.length) return ''
    const guarded = this._doc.summary.living_masked > 0
    return html`<div class="remarks">
      ${remarks.map(
        (remark, i) =>
          html`<p>
            ${guarded && i === 0
              ? html`<grampsjs-icon
                  path="${mdiShieldCheckOutline}"
                  color="currentColor"
                  height="20"
                  width="20"
                ></grampsjs-icon>`
              : ''}<span>${remark}</span>
          </p>`
      )}
    </div>`
  }
}

window.customElements.define('racines-view-print', RacinesViewPrint)
