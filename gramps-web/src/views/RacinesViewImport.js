/*
Two assistants with the same steps: « Importer mon ancien arbre » adds a file
to the open tree, « Ouvrir un fichier » (mode="open") makes a separate tree of
it. Choose the file (.ged exported from ELIE, or another format of Gramps),
read its analysis, import it with a progress bar, then read the report.
*/

import {html, css} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/progress/linear-progress.js'
import '@material/web/textfield/outlined-text-field.js'
import {
  mdiAlertCircleOutline,
  mdiCheckCircle,
  mdiFileDocumentOutline,
  mdiInformationOutline,
  mdiUpload,
} from '@mdi/js'
import {GrampsjsView} from './GrampsjsView.js'
import {racinesStyles} from '../RacinesStyles.js'
import '../components/GrampsjsIcon.js'
import {fireEvent} from '../util.js'
import {
  analysisContents,
  analysisSummary,
  durationFr,
  homePersonAfterImport,
  formatNumber,
  formatSize,
  gedcomTagLabel,
  racinesGet,
  racinesPost,
  reportIsComplete,
  reportWarnings,
  warningsToCheck,
} from '../RacinesApi.js'
import {
  TREE_FILE_ACCEPT,
  hasSeveralTrees,
  isTreeFile,
  openTree,
  showOpenedTree,
  treeNameFromFile,
} from '../RacinesTrees.js'
import {getTreeName} from '../api.js'
import {goHome} from '../RacinesHomeButton.js'

export const IMPORT_STEPS = [
  'Choisir le fichier',
  'Vérifier',
  'Importer',
  'Rapport',
]
export const OPEN_STEPS = [
  'Choisir le fichier',
  'Vérifier',
  'Ouvrir',
  'Rapport',
]

// How long to wait between two looks at a running import
const POLL_MS = 1500

export class RacinesViewImport extends GrampsjsView {
  static get styles() {
    return [
      super.styles,
      racinesStyles,
      css`
        :host {
          margin: 24px 48px;
        }

        .r-page {
          max-width: 820px;
        }

        ol.steps {
          display: flex;
          gap: 8px;
          list-style: none;
          padding: 0;
          margin: 0 0 24px 0;
          counter-reset: step;
        }

        ol.steps li {
          flex: 1;
          display: flex;
          align-items: center;
          gap: 10px;
          font-size: 15px;
          color: var(--racines-muted-color);
          padding-top: 10px;
          border-top: 4px solid var(--md-sys-color-outline-variant);
        }

        ol.steps li[aria-current='step'] {
          color: var(--md-sys-color-on-surface);
          font-weight: var(--grampsjs-font-weight-medium);
          border-top-color: var(--md-sys-color-primary);
        }

        ol.steps li.done {
          border-top-color: var(--md-sys-color-primary);
        }

        .drop {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 12px;
          min-height: 180px;
          border: 2px dashed var(--md-sys-color-outline);
          border-radius: var(--racines-radius-l);
          background-color: var(--md-sys-color-surface);
          text-align: center;
          padding: 24px;
          cursor: pointer;
        }

        .drop:focus-within {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        .drop.over {
          border-color: var(--md-sys-color-primary);
          background-color: var(--grampsjs-tonal-color);
        }

        .drop grampsjs-icon {
          color: var(--md-sys-color-primary);
        }

        .drop strong {
          font-size: 19px;
          font-weight: var(--grampsjs-font-weight-medium);
        }

        .hint {
          display: flex;
          gap: 12px;
          align-items: flex-start;
          margin-top: 20px;
          padding: 16px;
          border-radius: 14px;
          background-color: var(--grampsjs-tonal-color);
          color: var(--grampsjs-on-tonal-color);
          font-size: 16px;
        }

        .hint grampsjs-icon {
          flex: none;
          color: var(--md-sys-color-primary);
        }

        input[type='file'] {
          position: absolute;
          width: 1px;
          height: 1px;
          opacity: 0;
        }

        .file {
          display: flex;
          align-items: center;
          gap: 12px;
          font-size: 17px;
          margin-top: 16px;
        }

        .summary {
          font-family: var(--grampsjs-heading-font-family);
          font-size: 24px;
          font-weight: var(--grampsjs-font-weight-heading);
          line-height: 1.3;
          margin: 4px 0 8px 0;
        }

        ul.points {
          margin: 8px 0 0 0;
          padding-left: 22px;
        }

        ul.points li {
          margin: 6px 0;
        }

        .big-check {
          display: flex;
          flex-direction: column;
          align-items: center;
          text-align: center;
          gap: 8px;
          padding: 16px 0 8px 0;
        }

        .big-check grampsjs-icon.ok {
          color: var(--racines-success-color);
        }

        .big-check grampsjs-icon.warning {
          color: var(--racines-warning-color);
        }

        md-linear-progress {
          width: 100%;
          --md-linear-progress-track-height: 8px;
          --md-linear-progress-active-indicator-height: 8px;
          --md-linear-progress-track-shape: 4px;
          margin: 16px 0;
        }

        md-outlined-text-field {
          width: min(100%, 480px);
          margin-top: 8px;
        }

        .error {
          color: var(--racines-danger-color);
        }
      `,
    ]
  }

  static get properties() {
    return {
      mode: {type: String},
      reportId: {type: String},
      _question: {state: true},
      _step: {state: true},
      _file: {state: true},
      _over: {state: true},
      _analysis: {state: true},
      _busy: {state: true},
      _progress: {state: true},
      _error: {state: true},
      _report: {state: true},
      _missing: {state: true},
    }
  }

  constructor() {
    super()
    this.mode = 'import'
    this.reportId = ''
    this._reset()
  }

  get _opening() {
    return this.mode === 'open'
  }

  // After a file was opened as a tree, the page loads again in that tree, at
  // the address of its report
  updated(changed) {
    super.updated(changed)
    if (changed.has('active') && !this.reportId && this._abandoned) {
      this._reset()
    }
    if (!changed.has('reportId')) return
    if (this.reportId) {
      this._step = 2
      this._showReport(this.reportId)
    } else if (changed.get('reportId')) {
      this._reset()
    }
  }

  _reset() {
    this._step = 0
    this._file = null
    this._over = false
    this._analysis = null
    this._busy = false
    this._progress = 0
    this._error = ''
    this._report = null
    this._missing = false
    this._question = null
    this._treeName = ''
  }

  // She left before the end: on her return, the assistant starts afresh
  get _abandoned() {
    return this._step < 2 || !!this._question || !!this._error
  }

  // Entered by mistake: forget the choices and go back to the main page
  _cancel() {
    this._reset()
    goHome(this)
  }

  _startAgain() {
    this._reset()
    if (this.reportId) fireEvent(this, 'nav', {path: 'ouvrir'})
  }

  renderContent() {
    return html`
      <div class="r-page">
        <h1 class="r-title">
          ${this._opening
            ? this._('Ouvrir un fichier')
            : this._('Importer mon ancien arbre')}
        </h1>
        <p class="r-lead">
          ${this._opening
            ? this._(
                "Le fichier devient un arbre à part : vos autres arbres ne changent pas. Votre fichier d'origine n'est jamais modifié."
              )
            : this._(
                "Racines reprend votre arbre depuis un fichier GEDCOM (.ged). Votre fichier d'origine n'est jamais modifié."
              )}
        </p>
        <ol class="steps" aria-label="${this._('Étapes')}">
          ${(this._opening ? OPEN_STEPS : IMPORT_STEPS).map(
            (label, i) => html`<li
              class="${i < this._step ? 'done' : ''}"
              aria-current="${i === this._step ? 'step' : 'false'}"
            >
              ${i + 1}. ${this._(label)}
            </li>`
          )}
        </ol>
        <section class="r-card" aria-live="polite">
          ${[
            () => this._renderChoose(),
            () => this._renderAnalysis(),
            () => this._renderImporting(),
            () => this._renderReport(),
          ][this._step]()}
        </section>
      </div>
    `
  }

  _renderChoose() {
    return html`
      <h2 class="r-h2">${this._('1. Choisissez le fichier de votre arbre')}</h2>
      <label
        class="drop ${this._over ? 'over' : ''}"
        @dragover="${this._handleDragOver}"
        @dragleave="${() => {
          this._over = false
        }}"
        @drop="${this._handleDrop}"
      >
        <grampsjs-icon
          path="${mdiUpload}"
          color="currentColor"
          height="40"
          width="40"
        ></grampsjs-icon>
        <strong>${this._('Cliquez ici pour choisir le fichier .ged')}</strong>
        <span class="r-muted"
          >${this._('ou faites-le glisser dans ce cadre')}</span
        >
        <input
          type="file"
          accept="${TREE_FILE_ACCEPT}"
          @change="${this._handleFile}"
        />
      </label>
      ${this._file
        ? html`<div class="file">
            <grampsjs-icon
              path="${mdiFileDocumentOutline}"
              color="currentColor"
            ></grampsjs-icon>
            <span
              ><strong>${this._file.name}</strong>
              <span class="r-muted"
                >(${formatSize(this._file.size)})</span
              ></span
            >
          </div>`
        : ''}
      <div class="hint">
        <grampsjs-icon
          path="${mdiInformationOutline}"
          color="currentColor"
        ></grampsjs-icon>
        <span
          >${this._(
            'Dans ELIE, ouvrez le menu « Fichier », choisissez « Exporter » puis « GEDCOM », et enregistrez le fichier sur le Bureau.'
          )}</span
        >
      </div>
      ${this._error
        ? html`<p class="error" role="alert">${this._error}</p>`
        : ''}
      <div class="r-actions">
        <md-filled-button
          ?disabled="${!this._file || this._busy}"
          @click="${this._analyze}"
          >${this._busy
            ? this._('Lecture du fichier…')
            : this._('Continuer')}</md-filled-button
        >
        <md-text-button @click="${this._cancel}"
          >${this._('Annuler')}</md-text-button
        >
      </div>
    `
  }

  _renderMissing() {
    return html`
      <p>
        ${this._(
          "Cette étape n'est pas encore disponible dans votre version de Racines. Elle arrivera avec la prochaine mise à jour."
        )}
      </p>
      <div class="r-actions">
        <md-outlined-button @click="${this._reset}"
          >${this._('Revenir au début')}</md-outlined-button
        >
      </div>
    `
  }

  _renderAnalysis() {
    if (this._missing) return this._renderMissing()
    const a = this._analysis ?? {}
    const points = warningsToCheck(a.warnings)
    const kept = (a.unknown_tags ?? []).map(t =>
      this._(
        "%s éléments « %s » propres à l'ancien logiciel seront gardés en note",
        formatNumber(t.count),
        t.tag
      )
    )
    return html`
      <h2 class="r-h2">${this._('2. Voici ce que contient votre fichier')}</h2>
      <p class="summary">${analysisSummary(a)}</p>
      <p class="r-muted">
        ${analysisContents(a)}
        ${a.source_software
          ? this._('Fichier créé par %s.', a.source_software)
          : ''}
      </p>
      ${points.length
        ? html`<details class="r-details">
            <summary>${this._('Voir les points à vérifier')}</summary>
            <ul class="points">
              ${points.map(p => html`<li>${p}</li>`)}
            </ul>
          </details>`
        : ''}
      ${kept.length
        ? html`<details class="r-details">
            <summary>
              ${this._('Voir ce qui sera gardé dans des notes')}
            </summary>
            <ul class="points">
              ${kept.map(p => html`<li>${p}</li>`)}
            </ul>
          </details>`
        : ''}
      ${this._opening
        ? html`<p>
              ${this._(
                'Donnez un nom à cet arbre : c’est celui que vous verrez dans le menu « Fichier ».'
              )}
            </p>
            <md-outlined-text-field
              id="tree-name"
              label="${this._('Nom de l’arbre')}"
              value="${treeNameFromFile(this._file?.name)}"
            ></md-outlined-text-field>`
        : html`<p>
            ${this._(
              "Avant d'importer, Racines fait une sauvegarde de sécurité. Vous pourrez revenir en arrière."
            )}
          </p>`}
      ${this._error
        ? html`<p class="error" role="alert">${this._error}</p>`
        : ''}
      <div class="r-actions">
        <md-filled-button
          @click="${() => (this._opening ? this._open() : this._import())}"
          >${this._opening
            ? this._('Ouvrir cet arbre')
            : this._('Importer mon arbre')}</md-filled-button
        >
        <md-text-button @click="${this._reset}"
          >${this._('Choisir un autre fichier')}</md-text-button
        >
        <md-text-button @click="${this._cancel}"
          >${this._('Annuler')}</md-text-button
        >
      </div>
    `
  }

  _renderImporting() {
    if (this._missing) return this._renderMissing()
    if (this._question) return this._renderQuestion()
    if (this._error) return this._renderFailed()
    return html`
      <h2 class="r-h2">
        ${this._opening
          ? this._('3. Ouverture en cours')
          : this._('3. Import en cours')}
      </h2>
      <p>
        ${this._(
          'Votre arbre est en train d’être repris. Cela peut prendre quelques minutes pour un grand arbre ; vous pouvez laisser cette fenêtre ouverte.'
        )}
      </p>
      <md-linear-progress
        aria-label="${this._('Progression de l’import')}"
        ?indeterminate="${this._progress <= 0}"
        value="${this._progress}"
      ></md-linear-progress>
    `
  }

  // It stopped on an error: say why, and leave a way out
  _renderFailed() {
    return html`
      <h2 class="r-h2">${this._('Quelque chose n’a pas marché')}</h2>
      <p class="error" role="alert">${this._error}</p>
      <div class="r-actions">
        <md-filled-button @click="${this._startAgain}"
          >${this._('Choisir un autre fichier')}</md-filled-button
        >
        <md-text-button @click="${this._cancel}"
          >${this._('Annuler')}</md-text-button
        >
      </div>
    `
  }

  // Something she has to choose before going on; the server explains why
  _renderQuestion() {
    const {type, message, info} = this._question
    const openName = getTreeName(this.appState) || ''
    const {title, choices} = {
      // importing the same file again would put every person twice
      already_imported: () => ({
        title: this._('Ce fichier est déjà dans votre arbre'),
        choices: [[this._('Remplacer'), () => this._import('replace')]],
      }),
      already_open: () => ({
        title: this._('Ce fichier est déjà ouvert dans Racines'),
        choices: [
          [
            this._('Ouvrir « %s »', info?.tree?.name ?? ''),
            () => this._openKnown(info.tree.id),
          ],
          [this._('En faire un deuxième arbre'), () => this._open('copy')],
        ],
      }),
      tree_not_empty: () => ({
        title: this._('Un nouvel arbre, ou le même ?'),
        choices: [
          ...(hasSeveralTrees()
            ? [
                [
                  this._('Ouvrir comme un nouvel arbre (conseillé)'),
                  () => this._open(),
                ],
              ]
            : []),
          [
            this._('Ajouter à « %s »', info?.tree_name ?? openName),
            () => this._import('', 'add'),
          ],
        ],
      }),
    }[type]()
    return html`
      <h2 class="r-h2">${title}</h2>
      <p role="alert">${message}</p>
      <div class="r-actions">
        ${choices.map(([label, action], i) =>
          i === 0
            ? html`<md-filled-button @click="${action}"
                >${label}</md-filled-button
              >`
            : html`<md-outlined-button @click="${action}"
                >${label}</md-outlined-button
              >`
        )}
        <md-text-button @click="${this._cancel}"
          >${this._('Annuler')}</md-text-button
        >
      </div>
    `
  }

  _renderReport() {
    const r = this._report ?? {}
    const complete = reportIsComplete(r)
    const s = r.summary
    return html`
      <h2 class="r-h2">${this._('4. Rapport de migration')}</h2>
      <div class="big-check">
        <grampsjs-icon
          class="${complete ? 'ok' : 'warning'}"
          path="${complete ? mdiCheckCircle : mdiAlertCircleOutline}"
          color="currentColor"
          height="88"
          width="88"
        ></grampsjs-icon>
        <p class="summary">
          ${complete
            ? this._('Tout votre arbre a été repris.')
            : this._(
                'Votre arbre a été repris, sauf %s éléments : ils sont listés dans le détail.',
                formatNumber(s.lost)
              )}
        </p>
        <p class="r-muted">
          ${this._(
            '%s personnes importées',
            formatNumber(r.people_imported ?? 0)
          )}${r.duration_s === undefined ? '' : ` ${durationFr(r.duration_s)}`}.
        </p>
      </div>
      ${s ? this._renderDetails(r, s) : ''}
      <div class="r-actions">
        <md-filled-button href="/tree"
          >${this._('Voir mon arbre')}</md-filled-button
        >
        <md-text-button href="/map"
          >${this._('Voir les lieux sur la carte')}</md-text-button
        >
        <md-text-button href="/doublons"
          >${this._('Chercher les doublons')}</md-text-button
        >
        <md-text-button @click="${this._startAgain}"
          >${this._opening
            ? this._('Ouvrir un autre fichier')
            : this._('Importer un autre fichier')}</md-text-button
        >
      </div>
    `
  }

  // Line by line, for the GEDCOM files that Racines follows to the letter
  _renderDetails(r, s) {
    return html`
      <details class="r-details">
        <summary>${this._('Voir le détail')}</summary>
        <table class="r-table">
          <thead>
            <tr>
              <th>${this._('Élément')}</th>
              <th class="num">${this._('Repris')}</th>
              <th class="num">${this._('Converti')}</th>
              <th class="num">${this._('Gardé en note')}</th>
              <th class="num">${this._('Perdu')}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>${this._('Total')}</strong></td>
              <td class="num">${formatNumber(s.kept)}</td>
              <td class="num">${formatNumber(s.converted)}</td>
              <td class="num">${formatNumber(s.kept_as_note)}</td>
              <td class="num">${formatNumber(s.lost)}</td>
            </tr>
            ${(r.by_tag ?? []).map(
              t => html`<tr>
                <td>${gedcomTagLabel(t.tag)}</td>
                <td class="num">${formatNumber(t.kept)}</td>
                <td class="num">${formatNumber(t.converted)}</td>
                <td class="num">${formatNumber(t.kept_as_note)}</td>
                <td class="num">${formatNumber(t.lost)}</td>
              </tr>`
            )}
          </tbody>
        </table>
        ${reportWarnings(r.warnings).length
          ? html`<ul class="points">
              ${reportWarnings(r.warnings).map(
                w =>
                  html`<li>
                    ${w.message_fr}${w.line
                      ? html` <span class="r-muted"
                          >(${this._('ligne %s', w.line)})</span
                        >`
                      : ''}
                  </li>`
              )}
            </ul>`
          : ''}
      </details>
    `
  }

  _handleDragOver(e) {
    e.preventDefault()
    this._over = true
  }

  _handleDrop(e) {
    e.preventDefault()
    this._over = false
    const file = e.dataTransfer?.files?.[0]
    if (file) this._setFile(file)
  }

  _handleFile(e) {
    const file = e.target.files?.[0]
    if (file) this._setFile(file)
  }

  _setFile(file) {
    this._error = ''
    if (!isTreeFile(file.name)) {
      this._error = this._(
        "Ce fichier n'est pas un arbre. Son nom doit se terminer par .ged (ou .gramps, .gpkg, .gw)."
      )
      this._file = null
      return
    }
    this._file = file
  }

  _formData(fields = {}) {
    const data = new FormData()
    data.append('file', this._file, this._file.name)
    Object.entries(fields)
      .filter(([, value]) => value)
      .forEach(([key, value]) => data.append(key, value))
    return data
  }

  // Sends the file; the upload is the first quarter of the bar
  _send(endpoint, fields, options = {}) {
    this._step = 2
    this._error = ''
    this._question = null
    this._progress = 0
    return racinesPost(this.appState, endpoint, this._formData(fields), {
      isJson: false,
      onUploadProgress: p => {
        if (typeof p === 'number') this._progress = Math.min(p, 1) * 0.25
      },
      ...options,
    })
  }

  // The questions of the server, or its error; true if there is one
  _stopped(res, errorText) {
    if (res.missing) {
      this._missing = true
      return true
    }
    if (
      ['already_imported', 'already_open', 'tree_not_empty'].includes(
        res.errorType
      )
    ) {
      this._question = {
        type: res.errorType,
        message: res.error,
        info: res.errorInfo,
      }
      return true
    }
    if (res.error) {
      this._error = this._(errorText, res.error)
      return true
    }
    return false
  }

  async _analyze() {
    this._busy = true
    this._error = ''
    const res = await racinesPost(
      this.appState,
      '/api/racines/gedcom/analyze',
      this._formData(),
      {isJson: false, saving: false}
    )
    this._busy = false
    if (res.error) {
      this._error = this._("Le fichier n'a pas pu être lu : %s", res.error)
      return
    }
    this._missing = !!res.missing
    this._analysis = res.data ?? null
    this._step = 1
  }

  // Makes a separate tree of the file, then loads the page in this tree
  async _open(ifAlreadyOpen = '') {
    const name =
      this.renderRoot.querySelector('#tree-name')?.value?.trim() ||
      this._treeName ||
      treeNameFromFile(this._file.name)
    // the field is gone if the server asks a question before opening
    this._treeName = name
    const res = await this._send('/api/racines/trees/open-file', {
      name,
      if_already_open: ifAlreadyOpen,
    })
    if (this._stopped(res, "Le fichier n'a pas pu être ouvert : %s")) return
    const id = encodeURIComponent(res.data?.report_id ?? '')
    showOpenedTree(res.data, `/ouvrir/${id}`)
  }

  async _openKnown(id) {
    const {error} = await openTree(this.appState, id)
    if (error) {
      this._question = null
      this._error = error
    }
  }

  async _import(ifAlreadyImported = '', ifNotEmpty = '') {
    const res = await this._send(
      '/api/racines/gedcom/import',
      {if_already_imported: ifAlreadyImported, if_not_empty: ifNotEmpty},
      {dbChanged: true}
    )
    if (this._stopped(res, "L'import n'a pas pu se faire : %s")) return
    let reportId = res.data?.report_id
    if (!reportId && res.data?.task_id) {
      reportId = await this._waitForTask(res.data.task_id)
    }
    if (reportId) await this._showReport(reportId)
  }

  async _showReport(reportId) {
    const report = await racinesGet(
      this.appState,
      `/api/racines/gedcom/reports/${encodeURIComponent(reportId)}`
    )
    if (report.data) {
      this._report = report.data
      const home = homePersonAfterImport(this.appState.settings, report.data)
      if (home) {
        // the tree starts from someone: « Voir mon arbre » is never empty
        this.appState.updateSettings({homePerson: home}, true)
      }
      this._step = 3
    } else {
      this._error = this._("Le rapport n'a pas pu être lu.")
    }
  }

  // Follows a background import and returns the ID of its report
  async _waitForTask(taskId) {
    for (;;) {
      // one look after the other, as long as the task runs
      await new Promise(resolve => {
        setTimeout(resolve, POLL_MS)
      })
      const res = await this.appState.apiGet(
        `/api/tasks/${encodeURIComponent(taskId)}`,
        {background: true}
      )
      if (!('data' in res)) {
        this._error = this._("L'import n'a pas pu être suivi : %s", res.error)
        return null
      }
      const {state, info, result_object: resultObject} = res.data
      if (info?.progress >= 0) {
        this._progress = 0.25 + 0.75 * Math.min(info.progress, 1)
      }
      if (state === 'SUCCESS') {
        return resultObject?.report_id ?? res.data.result?.report_id ?? null
      }
      if (state === 'FAILURE' || state === 'REVOKED') {
        this._error = this._(
          "L'import s'est arrêté : %s",
          res.data.result ?? ''
        )
        return null
      }
    }
  }
}

window.customElements.define('racines-view-import', RacinesViewImport)
