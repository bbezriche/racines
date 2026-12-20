/*
The assistant « Importer mon ancien arbre »: choose the .ged file exported
from ELIE, read the analysis of the file, import it with a progress bar,
then read the migration report.
*/

import {html, css} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/progress/linear-progress.js'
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

export const IMPORT_STEPS = [
  'Choisir le fichier',
  'Vérifier',
  'Importer',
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

        .error {
          color: var(--racines-danger-color);
        }
      `,
    ]
  }

  static get properties() {
    return {
      _step: {state: true},
      _file: {state: true},
      _over: {state: true},
      _analysis: {state: true},
      _busy: {state: true},
      _progress: {state: true},
      _error: {state: true},
      _report: {state: true},
      _missing: {state: true},
      _alreadyImported: {state: true},
    }
  }

  constructor() {
    super()
    this._reset()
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
    this._alreadyImported = null
  }

  renderContent() {
    return html`
      <div class="r-page">
        <h1 class="r-title">${this._('Importer mon ancien arbre')}</h1>
        <p class="r-lead">
          ${this._(
            "Racines reprend votre arbre depuis un fichier GEDCOM (.ged). Votre fichier d'origine n'est jamais modifié."
          )}
        </p>
        <ol class="steps" aria-label="${this._('Étapes')}">
          ${IMPORT_STEPS.map(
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
          accept=".ged,.gedcom,text/plain"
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
      <p>
        ${this._(
          "Avant d'importer, Racines fait une sauvegarde de sécurité. Vous pourrez revenir en arrière."
        )}
      </p>
      ${this._error
        ? html`<p class="error" role="alert">${this._error}</p>`
        : ''}
      <div class="r-actions">
        <md-filled-button @click="${this._import}"
          >${this._('Importer mon arbre')}</md-filled-button
        >
        <md-text-button @click="${this._reset}"
          >${this._('Choisir un autre fichier')}</md-text-button
        >
      </div>
    `
  }

  _renderImporting() {
    if (this._missing) return this._renderMissing()
    if (this._alreadyImported) return this._renderAlreadyImported()
    return html`
      <h2 class="r-h2">${this._('3. Import en cours')}</h2>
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
      ${this._error
        ? html`<p class="error" role="alert">${this._error}</p>`
        : ''}
    `
  }

  // The same file was imported before: importing it again would put every
  // person twice, so she chooses (the server explains why)
  _renderAlreadyImported() {
    return html`
      <h2 class="r-h2">${this._('Ce fichier est déjà dans votre arbre')}</h2>
      <p role="alert">${this._alreadyImported}</p>
      <div class="r-actions">
        <md-filled-button @click="${() => this._import('replace')}"
          >${this._('Remplacer')}</md-filled-button
        >
        <md-text-button @click="${this._reset}"
          >${this._('Annuler')}</md-text-button
        >
      </div>
    `
  }

  _renderReport() {
    const r = this._report ?? {}
    const complete = reportIsComplete(r)
    const s = r.summary ?? {}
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
      <div class="r-actions">
        <md-filled-button href="/tree"
          >${this._('Voir mon arbre')}</md-filled-button
        >
        <md-text-button href="/doublons"
          >${this._('Chercher les doublons')}</md-text-button
        >
        <md-text-button @click="${this._reset}"
          >${this._('Importer un autre fichier')}</md-text-button
        >
      </div>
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
    if (!/\.(ged|gedcom)$/i.test(file.name)) {
      this._error = this._(
        "Ce fichier n'est pas un fichier GEDCOM. Son nom doit se terminer par .ged"
      )
      this._file = null
      return
    }
    this._file = file
  }

  _formData(ifAlreadyImported = '') {
    const data = new FormData()
    data.append('file', this._file, this._file.name)
    if (ifAlreadyImported) {
      data.append('if_already_imported', ifAlreadyImported)
    }
    return data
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

  async _import(ifAlreadyImported = '') {
    this._step = 2
    this._error = ''
    this._alreadyImported = null
    this._progress = 0
    const res = await racinesPost(
      this.appState,
      '/api/racines/gedcom/import',
      this._formData(
        typeof ifAlreadyImported === 'string' ? ifAlreadyImported : ''
      ),
      {
        isJson: false,
        dbChanged: true,
        onUploadProgress: p => {
          // the upload is the first quarter of the bar
          if (typeof p === 'number') this._progress = Math.min(p, 1) * 0.25
        },
      }
    )
    if (res.missing) {
      this._missing = true
      return
    }
    if (res.errorType === 'already_imported') {
      this._alreadyImported = res.error
      return
    }
    if (res.error) {
      this._error = this._("L'import n'a pas pu se faire : %s", res.error)
      return
    }
    let reportId = res.data?.report_id
    if (!reportId && res.data?.task_id) {
      reportId = await this._waitForTask(res.data.task_id)
    }
    if (!reportId) return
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
