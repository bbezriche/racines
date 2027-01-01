/*
« Réunir deux arbres », for instance one per parent: choose the trees, check
the people found in both, then read what was done. The result is a third
tree; the two others stay as they are.
*/

import {html, css} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/checkbox/checkbox.js'
import '@material/web/progress/linear-progress.js'
import '@material/web/textfield/outlined-text-field.js'
import {
  mdiCheck,
  mdiCheckCircle,
  mdiFamilyTree,
  mdiHelpCircleOutline,
  mdiShieldCheckOutline,
} from '@mdi/js'
import {GrampsjsView} from './GrampsjsView.js'
import {racinesStyles} from '../RacinesStyles.js'
import {
  formatNumber,
  homePersonAfterImport,
  racinesGet,
  racinesPost,
} from '../RacinesApi.js'
import {fetchTrees, showOpenedTree, treeSummary} from '../RacinesTrees.js'
import {
  DIFFERENT,
  SAME,
  addPair,
  choose,
  commonFr,
  joined,
  pairHandles,
  startingPairs,
  unanswered,
  unionSize,
} from '../RacinesUnion.js'
import {personFacts} from '../RacinesPersonPicker.js'
import {goHome} from '../RacinesHomeButton.js'
import {relief, reliefPressed, reliefSolid} from '../RacinesRelief.js'
import '../components/GrampsjsIcon.js'

export const MERGE_STEPS = [
  'Choisir les arbres',
  'Vérifier les personnes en commun',
  'Bilan',
]
// People shown at first in a long list
export const FIRST_SHOWN = 20
const REPORT_PAGE = 'bilan'

// « Même nom de famille, même prénom »
function sentence(reasons) {
  const text = reasons.join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export class RacinesViewMerge extends GrampsjsView {
  static get styles() {
    return [
      super.styles,
      racinesStyles,
      css`
        .r-page {
          max-width: 940px;
        }

        ol.steps {
          display: flex;
          gap: 8px;
          list-style: none;
          padding: 0;
          margin: 0 0 24px 0;
        }

        ol.steps li {
          flex: 1;
          font-size: 15px;
          color: var(--racines-muted-color);
          padding-top: 10px;
          border-top: 4px solid var(--md-sys-color-outline-variant);
        }

        ol.steps li[aria-current='step'] {
          color: var(--md-sys-color-on-surface);
          font-weight: var(--grampsjs-font-weight-medium);
        }

        ol.steps li[aria-current='step'],
        ol.steps li.done {
          border-top-color: var(--md-sys-color-primary);
        }

        section {
          margin-bottom: 20px;
        }

        ul {
          list-style: none;
          margin: 0;
          padding: 0;
        }

        label.tree {
          display: flex;
          align-items: center;
          gap: 16px;
          min-height: 64px;
          padding: 8px 12px;
          border-radius: 14px;
          cursor: pointer;
        }

        label.tree:hover {
          background-color: var(--grampsjs-tonal-color);
          color: var(--grampsjs-on-tonal-color);
        }

        label.tree md-checkbox {
          flex: none;
          margin: 12px;
        }

        label.tree strong {
          display: block;
          font-size: 18px;
          font-weight: var(--grampsjs-font-weight-medium);
          overflow-wrap: anywhere;
        }

        .promise {
          display: flex;
          gap: 12px;
          align-items: center;
          margin: 20px 0 0 0;
          padding: 14px 16px;
          border-radius: 14px;
          background-color: var(--grampsjs-tonal-color);
          color: var(--grampsjs-on-tonal-color);
        }

        .promise grampsjs-icon {
          flex: none;
          color: var(--md-sys-color-primary);
        }

        .pair {
          padding: 16px 0;
          border-top: 1px solid var(--md-sys-color-outline-variant);
        }

        .pair:first-child {
          border-top: 0;
          padding-top: 4px;
        }

        .sides {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 12px;
        }

        .side {
          padding: 12px 16px;
          border-radius: 14px;
          border: 1px solid var(--racines-card-border);
          min-width: 0;
          overflow-wrap: anywhere;
        }

        .pair.same .side {
          border-color: var(--md-sys-color-primary);
        }

        .side .from {
          font-size: 14px;
          color: var(--racines-muted-color);
        }

        .side strong {
          display: block;
          font-size: 18px;
          font-weight: var(--grampsjs-font-weight-medium);
        }

        .side li {
          font-size: 15px;
          margin-top: 2px;
        }

        .why {
          margin: 10px 0 0 0;
          font-size: 15px;
          color: var(--racines-muted-color);
        }

        .answers {
          display: flex;
          flex-wrap: wrap;
          gap: 10px;
          margin-top: 12px;
        }

        .answers button {
          min-height: 44px;
          padding: 8px 18px;
          border-radius: 999px;
          border: 1px solid var(--md-sys-color-outline);
          background: none;
          color: var(--md-sys-color-on-surface);
          font: inherit;
          font-size: 16px;
          font-weight: var(--grampsjs-font-weight-medium);
          cursor: pointer;
          ${relief}
        }

        .answers button[aria-pressed='true'] {
          background-color: var(--md-sys-color-primary);
          border-color: var(--md-sys-color-primary);
          color: var(--md-sys-color-on-primary);
          ${reliefSolid}
        }

        .answers button:active {
          ${reliefPressed}
        }

        .answers button:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        .add {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 16px;
          margin-top: 12px;
        }

        .picked {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 8px 8px 8px 16px;
          border-radius: 14px;
          background-color: var(--grampsjs-tonal-color);
          color: var(--grampsjs-on-tonal-color);
        }

        md-outlined-text-field {
          width: min(100%, 480px);
        }

        .big-check {
          display: flex;
          flex-direction: column;
          align-items: center;
          text-align: center;
          gap: 8px;
          padding: 8px 0;
        }

        .big-check grampsjs-icon {
          color: var(--racines-success-color);
        }

        .summary {
          font-family: var(--grampsjs-heading-font-family);
          font-size: 24px;
          font-weight: var(--grampsjs-font-weight-heading);
          line-height: 1.3;
          margin: 4px 0;
        }

        .table {
          overflow-x: auto;
        }

        md-linear-progress {
          width: 100%;
          margin: 16px 0;
        }

        .error {
          color: var(--racines-danger-color);
        }

        @media (max-width: 700px) {
          .sides,
          .add {
            grid-template-columns: 1fr;
          }
        }
      `,
    ]
  }

  static get properties() {
    return {
      pageId: {type: String},
      _step: {state: true},
      _trees: {state: true},
      _chosen: {state: true},
      _preview: {state: true},
      _pairs: {state: true},
      _allSure: {state: true},
      _picked: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _report: {state: true},
    }
  }

  constructor() {
    super()
    this.pageId = ''
    this._trees = null
    this._reset()
  }

  _reset() {
    this._step = 0
    this._chosen = []
    this._preview = null
    this._pairs = []
    this._allSure = false
    this._picked = {}
    this._busy = ''
    this._error = ''
    this._report = null
  }

  updated(changed) {
    super.updated(changed)
    if (!changed.has('active') && !changed.has('pageId')) return
    if (this.pageId === REPORT_PAGE) {
      this._loadReport()
    } else if (this._step !== 1) {
      this._reset()
      this._loadTrees()
    }
  }

  async _loadTrees() {
    this._trees = await fetchTrees(this.appState)
    // with two trees there is nothing to choose
    if (this._trees.length === 2) this._chosen = this._trees.map(t => t.id)
  }

  async _loadReport() {
    this._step = 2
    const res = await racinesGet(
      this.appState,
      '/api/racines/trees/merge/report'
    )
    if (!res.data) {
      this._error = this._('L’arbre ouvert ne vient pas d’une réunion.')
      return
    }
    this._error = ''
    this._report = res.data
    const home = homePersonAfterImport(this.appState.settings, {
      suggested_home_person: res.data.home_person,
    })
    if (home) this.appState.updateSettings({homePerson: home}, true)
  }

  renderContent() {
    return html`
      <div class="r-page">
        <h1 class="r-title">${this._('Réunir deux arbres')}</h1>
        <p class="r-lead">
          ${this._(
            'Par exemple l’arbre de votre père et celui de votre mère, pour n’en faire qu’un.'
          )}
        </p>
        <ol class="steps" aria-label="${this._('Étapes')}">
          ${MERGE_STEPS.map(
            (label, i) => html`<li
              class="${i < this._step ? 'done' : ''}"
              aria-current="${i === this._step ? 'step' : 'false'}"
            >
              ${i + 1}. ${this._(label)}
            </li>`
          )}
        </ol>
        ${[
          () => this._renderChoose(),
          () => this._renderCheck(),
          () => this._renderReport(),
        ][this._step]()}
      </div>
    `
  }

  _renderError() {
    return this._error
      ? html`<p class="error" role="alert">${this._error}</p>`
      : ''
  }

  // --- 1. The two trees ----------------------------------------------------

  _renderChoose() {
    if (this._trees === null) {
      return html`<p class="r-muted">${this._('Chargement…')}</p>`
    }
    if (this._trees.length < 2) {
      return html`<section class="r-card r-empty">
        <grampsjs-icon
          path="${mdiFamilyTree}"
          color="currentColor"
          height="56"
          width="56"
        ></grampsjs-icon>
        <strong>${this._('Il faut deux arbres pour les réunir')}</strong>
        <span
          >${this._(
            'Ouvrez d’abord le fichier de l’autre arbre : Racines le range à part. Revenez ensuite ici.'
          )}</span
        >
        <div class="r-actions">
          <md-filled-button href="/ouvrir"
            >${this._('Ouvrir un fichier')}</md-filled-button
          >
          <md-text-button @click="${this._cancel}"
            >${this._('Annuler')}</md-text-button
          >
        </div>
      </section>`
    }
    return html`
      <section class="r-card">
        <h2 class="r-h2">${this._('1. Quels arbres voulez-vous réunir ?')}</h2>
        <ul>
          ${this._trees.map(
            tree => html`<li>
              <label class="tree">
                <md-checkbox
                  touch-target="wrapper"
                  aria-label="${tree.name}"
                  .checked="${this._chosen.includes(tree.id)}"
                  @change="${e => this._pickTree(tree, e.target.checked)}"
                ></md-checkbox>
                <span
                  ><strong>${tree.name}</strong>
                  <span class="r-small">${treeSummary(tree)}</span></span
                >
              </label>
            </li>`
          )}
        </ul>
        <p class="promise">
          <grampsjs-icon
            path="${mdiShieldCheckOutline}"
            color="currentColor"
          ></grampsjs-icon>
          <span
            >${this._(
              'Racines crée un nouvel arbre. Vos deux arbres de départ restent tels quels.'
            )}</span
          >
        </p>
        ${this._chosen.length > 2
          ? html`<p role="status">
              ${this._(
                'Deux arbres à la fois : vous pourrez ensuite réunir le résultat avec un troisième.'
              )}
            </p>`
          : ''}
        ${this._renderError()}
        ${this._busy
          ? html`<md-linear-progress
              indeterminate
              aria-label="${this._('Recherche en cours')}"
            ></md-linear-progress>`
          : ''}
        <div class="r-actions">
          <md-filled-button
            id="search-common"
            ?disabled="${this._chosen.length !== 2 || !!this._busy}"
            @click="${this._search}"
            >${this._busy
              ? this._('Recherche des personnes en commun…')
              : this._('Chercher les personnes en commun')}</md-filled-button
          >
          <md-text-button @click="${this._cancel}"
            >${this._('Annuler')}</md-text-button
          >
        </div>
      </section>
    `
  }

  _pickTree(tree, checked) {
    const others = this._chosen.filter(id => id !== tree.id)
    this._chosen = checked ? [...others, tree.id] : others
  }

  async _search() {
    // the first tree is the one listed first, whatever the order of the clicks
    const [first, second] = this._trees
      .map(t => t.id)
      .filter(id => this._chosen.includes(id))
    this._busy = 'search'
    this._error = ''
    const res = await racinesPost(
      this.appState,
      '/api/racines/trees/merge/preview',
      {first, second},
      {saving: false}
    )
    this._busy = ''
    if (!res.data) {
      this._error = this._(
        'La recherche n’a pas pu se faire : %s',
        res.error ?? ''
      )
      return
    }
    this._preview = res.data
    this._pairs = startingPairs(res.data.pairs)
    this._step = 1
    window.scrollTo(0, 0)
  }

  // --- 2. The people in both -----------------------------------------------

  _renderCheck() {
    const added = this._pairs.filter(p => p.added)
    const sure = this._pairs.filter(p => p.sure && !p.added)
    const unsure = this._pairs.filter(p => !p.sure)
    const count = joined(this._pairs).length
    const open = unanswered(this._pairs).length
    const {first, second} = this._preview
    return html`
      ${unsure.length
        ? html`<section class="r-card">
            <h2 class="r-h2">
              ${this._('Est-ce la même personne ?')}
              <span class="r-pill ${open ? 'warning' : 'ok'}"
                >${open
                  ? this._('%s à vérifier', formatNumber(open))
                  : this._('tout est vérifié')}</span
              >
            </h2>
            <p class="r-muted">
              ${this._(
                'Racines hésite pour ces personnes. Sans réponse, les deux fiches restent séparées : vous pourrez encore les réunir plus tard, dans « Doublons possibles ».'
              )}
            </p>
            <ul id="unsure">
              ${unsure.map(p => this._renderPair(p))}
            </ul>
          </section>`
        : ''}
      <section class="r-card">
        <h2 class="r-h2">
          ${sure.length || added.length
            ? this._('Reconnues dans les deux arbres')
            : this._('Aucune personne reconnue dans les deux arbres')}
          ${sure.length
            ? html`<span class="r-pill ok">${formatNumber(sure.length)}</span>`
            : ''}
        </h2>
        ${sure.length || added.length
          ? ''
          : html`<p>
              ${this._(
                'Il faut au moins une personne en commun, vous par exemple, pour que les deux arbres se rejoignent. Indiquez-la ci-dessous.'
              )}
            </p>`}
        <ul id="sure">
          ${[
            ...added,
            ...(this._allSure ? sure : sure.slice(0, FIRST_SHOWN)),
          ].map(p => this._renderPair(p))}
        </ul>
        ${!this._allSure && sure.length > FIRST_SHOWN
          ? html`<md-text-button
              @click="${() => {
                this._allSure = true
              }}"
              >${this._(
                'Voir les %s autres',
                formatNumber(sure.length - FIRST_SHOWN)
              )}</md-text-button
            >`
          : ''}
        <details class="r-details" ?open="${!sure.length && !added.length}">
          <summary>${this._('Ajouter une personne en commun')}</summary>
          <div class="add">
            ${this._renderPicker('first', first)}
            ${this._renderPicker('second', second)}
          </div>
        </details>
      </section>
      <section class="r-card">
        <h2 class="r-h2">${this._('Le nouvel arbre')}</h2>
        <md-outlined-text-field
          id="union-name"
          label="${this._('Nom de l’arbre')}"
          value="${this._preview.suggested_name}"
        ></md-outlined-text-field>
        <p id="union-size" role="status">
          ${this._(
            '%s personnes, dont %s.',
            formatNumber(unionSize(first, second, this._pairs)),
            commonFr(count)
          )}
          ${count
            ? ''
            : this._('Les deux familles seront côte à côte, sans lien.')}
        </p>
        ${this._renderError()}
        ${this._busy
          ? html`<md-linear-progress
              indeterminate
              aria-label="${this._('Réunion en cours')}"
            ></md-linear-progress>`
          : ''}
        <div class="r-actions">
          <md-filled-button
            id="merge"
            ?disabled="${!!this._busy}"
            @click="${this._merge}"
            >${this._busy
              ? this._('Réunion en cours…')
              : this._('Réunir les deux arbres')}</md-filled-button
          >
          <md-text-button
            ?disabled="${!!this._busy}"
            @click="${this._chooseAgain}"
            >${this._('Choisir d’autres arbres')}</md-text-button
          >
          <md-text-button ?disabled="${!!this._busy}" @click="${this._cancel}"
            >${this._('Annuler')}</md-text-button
          >
        </div>
      </section>
    `
  }

  // Entered by mistake: forget the choices and go back to the main page
  _cancel() {
    this._reset()
    goHome(this)
  }

  _chooseAgain() {
    this._reset()
    this._loadTrees()
  }

  _renderPair(pair) {
    const {first, second} = this._preview
    const reasons = pair.reasons_fr ?? []
    const answer = (choice, label) => html`<button
      type="button"
      class="${choice}"
      aria-pressed="${pair.choice === choice}"
      aria-label="${this._('%s : %s', pair.first.name, this._(label))}"
      @click="${() => {
        this._pairs = choose(this._pairs, pair, choice)
      }}"
    >
      ${this._(label)}
    </button>`
    return html`<li class="pair ${pair.choice}">
      <div class="sides">
        ${this._renderSide(pair.first, first.name)}
        ${this._renderSide(pair.second, second.name)}
      </div>
      ${reasons.length
        ? html`<p class="why">
            <grampsjs-icon
              path="${pair.choice === SAME ? mdiCheck : mdiHelpCircleOutline}"
              color="currentColor"
              height="16"
              width="16"
            ></grampsjs-icon>
            ${sentence(reasons)}
          </p>`
        : ''}
      <div class="answers">
        ${answer(SAME, 'C’est la même personne')}
        ${answer(DIFFERENT, 'Ce sont deux personnes')}
      </div>
    </li>`
  }

  _renderSide(person, treeName) {
    return html`<div class="side">
      <span class="from">${treeName}</span>
      <strong>${person.name}</strong>
      <ul>
        ${personFacts(person).map(fact => html`<li>${fact}</li>`)}
      </ul>
    </div>`
  }

  _renderPicker(side, tree) {
    const person = this._picked[side]
    if (person) {
      return html`<div class="picked">
        <span
          >${person.name}
          <span class="r-small">${personFacts(person)[0] ?? ''}</span></span
        >
        <md-text-button
          @click="${() => {
            this._picked = {...this._picked, [side]: null}
          }}"
          >${this._('Changer')}</md-text-button
        >
      </div>`
    }
    return html`<racines-person-picker
      .appState="${this.appState}"
      tree="${tree.id}"
      label="${this._('Nom dans « %s »', tree.name)}"
      @racines:person-picked="${e => this._pickPerson(side, e.detail.person)}"
    ></racines-person-picker>`
  }

  _pickPerson(side, person) {
    this._picked = {...this._picked, [side]: person}
    const {first, second} = this._picked
    if (first && second) {
      this._pairs = addPair(this._pairs, first, second)
      this._picked = {}
    }
  }

  async _merge() {
    this._busy = 'merge'
    this._error = ''
    const res = await racinesPost(this.appState, '/api/racines/trees/merge', {
      first: this._preview.first.id,
      second: this._preview.second.id,
      name: this.renderRoot.querySelector('#union-name').value.trim(),
      pairs: pairHandles(this._pairs),
    })
    if (res.data) {
      showOpenedTree(res.data, `/reunir/${REPORT_PAGE}`)
      return
    }
    this._busy = ''
    this._error = res.error ?? this._('Un des deux arbres n’existe plus.')
  }

  // --- 3. What was done ----------------------------------------------------

  _renderReport() {
    if (!this._report) {
      return html`<section class="r-card">
        ${this._renderError() ||
        html`<p class="r-muted">${this._('Chargement…')}</p>`}
      </section>`
    }
    const r = this._report
    return html`
      <section class="r-card">
        <div class="big-check">
          <grampsjs-icon
            path="${mdiCheckCircle}"
            color="currentColor"
            height="88"
            width="88"
          ></grampsjs-icon>
          <p class="summary">
            ${this._('Vos deux arbres sont réunis dans « %s ».', r.name)}
          </p>
          <p class="r-muted">
            ${this._(
              '%s personnes : %s de « %s » et %s de « %s », dont %s.',
              formatNumber(r.people),
              formatNumber(r.first.people),
              r.first.name,
              formatNumber(r.second.people),
              r.second.name,
              commonFr(r.people_merged)
            )}
          </p>
          <p class="r-muted">
            ${this._(
              'Continuez votre travail dans ce nouvel arbre. Les deux premiers restent dans « Vos arbres », tels quels.'
            )}
          </p>
        </div>
        ${r.photos_missing
          ? html`<p class="r-small">
              ${this._(
                '%s photos ou documents étaient déjà introuvables avant la réunion.',
                formatNumber(r.photos_missing)
              )}
            </p>`
          : ''}
        <div class="r-actions">
          <md-filled-button href="/tree"
            >${this._('Voir mon arbre')}</md-filled-button
          >
          <md-text-button href="/doublons"
            >${this._('Chercher les doublons')}</md-text-button
          >
          <md-text-button href="/arbres"
            >${this._('Vos arbres')}</md-text-button
          >
        </div>
      </section>
      ${r.differences?.length ? this._renderDifferences(r) : ''}
    `
  }

  _renderDifferences(r) {
    return html`<section class="r-card">
      <h2 class="r-h2">
        ${this._('Ce que vos deux arbres disent différemment')}
      </h2>
      <p class="r-muted">
        ${this._(
          'Racines n’a rien jeté sans vous le dire. Cliquez sur un nom pour corriger sa fiche.'
        )}
      </p>
      <div class="table">
        <table class="r-table">
          <thead>
            <tr>
              <th>${this._('Personne')}</th>
              <th>${this._('Sujet')}</th>
              <th>${r.first.name}</th>
              <th>${r.second.name}</th>
              <th>${this._('Dans le nouvel arbre')}</th>
            </tr>
          </thead>
          <tbody>
            ${r.differences.map(
              d => html`<tr>
                <td>
                  ${d.gramps_id
                    ? html`<a class="r-link" href="/person/${d.gramps_id}"
                        >${d.name}</a
                      >`
                    : d.name}
                </td>
                <td>${d.what}</td>
                <td>${d.first}</td>
                <td>${d.second}</td>
                <td>${d.kept ?? this._('les deux sont gardés')}</td>
              </tr>`
            )}
          </tbody>
        </table>
      </div>
    </section>`
  }
}

window.customElements.define('racines-view-merge', RacinesViewMerge)
