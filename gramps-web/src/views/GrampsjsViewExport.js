import {css, html} from 'lit'
import '@material/web/select/filled-select'
import '@material/web/select/select-option'
import '@material/web/button/filled-button'
import '@material/web/button/outlined-button'
import '@material/web/radio/radio'
import {mdiAlertOutline, mdiDownload} from '@mdi/js'

import {GrampsjsView} from './GrampsjsView.js'
import '../components/GrampsjsIcon.js'
import '../components/GrampsjsHelpButton.js'
import '../components/GrampsjsImportExportReport.js'
import {downloadExportFile, getTreeName} from '../api.js'
// RACINES: nom du fichier exporté
import {exportFileName} from '../RacinesTrees.js'
import {formatRateLimit} from '../util.js'
import {awaitTaskResponse} from '../taskResponse.js'

// RACINES: protection des personnes vivantes à l'export. Par défaut, leurs
// noms, dates et lieux ne sortent pas : un fichier GEDCOM se partage
// (cousins, Geneanet) bien plus souvent qu'il ne sert à changer de logiciel.
export const LIVING_CHOICES = [
  {
    value: 'ReplaceCompleteName',
    label: 'Les masquer (conseillé pour partager)',
    help: 'Leur nom devient « Vivant », sans dates ni lieux. Les liens de famille sont gardés.',
  },
  {
    value: 'ExcludeAll',
    label: 'Les retirer du fichier',
    help: 'Le fichier ne contient que les personnes décédées.',
  },
  {
    value: 'IncludeAll',
    label: 'Tout garder (pour vous, ou pour changer de logiciel)',
    help: 'Le fichier contient tout, y compris les personnes vivantes. Ne le partagez pas.',
  },
]
export const DEFAULT_LIVING = 'ReplaceCompleteName'

export class GrampsjsViewExport extends GrampsjsView {
  static get styles() {
    return [
      super.styles,
      css`
        .hidden {
          display: none;
        }

        p {
          line-height: 1.6em;
        }

        .living label {
          display: flex;
          align-items: flex-start;
          gap: 8px;
          margin: 0.6em 0;
          cursor: pointer;
        }

        .living md-radio {
          flex-shrink: 0;
        }

        .living .help {
          display: block;
          font-size: 0.9em;
          color: var(--grampsjs-body-font-color-60);
        }
      `,
    ]
  }

  static get properties() {
    return {
      data: {type: Array},
      _formData: {type: Object},
      _downloadUrl: {type: String},
      _mediaDownloadUrl: {type: String},
      _messages: {type: Array},
    }
  }

  constructor() {
    super()
    this.data = []
    // RACINES: GEDCOM d'abord, le format que lisent tous les logiciels
    this._formData = {
      exporter: 'ged',
      options: {living: DEFAULT_LIVING, locale: 'fr'},
    }
    this._downloadUrl = ''
    this._mediaDownloadUrl = ''
    this._messages = []
    // Tokens of the latest export and media export. A new run, or selecting
    // another exporter, replaces the token; a replaced run discards its
    // result.
    this._exportOp = null
    this._mediaOp = null
  }

  renderContent() {
    return html`
      <h3>
        ${this._('Export your family tree')}
        <grampsjs-help-button
          path="administration/export/"
          .appState="${this.appState}"
        ></grampsjs-help-button>
      </h3>

      ${this.data.length === 0
        ? html`<md-filled-select
            style="min-width:30em;"
            disabled
          ></md-filled-select>`
        : html`
            <md-filled-select
              @change=${this._handleSelect}
              style="min-width:30em;"
            >
              ${this.data.map(
                obj => html`
                  <md-select-option
                    value="${obj.extension}"
                    ?selected="${obj.extension === this._formData.exporter}"
                  >
                    <!-- RACINES: l'extension du fichier, comme sous Windows -->
                    <div slot="headline">
                      ${this._(obj.name)} (.${obj.extension})
                    </div>
                  </md-select-option>
                `
              )}
            </md-filled-select>
          `}
      ${this._getDescription()} ${this._renderWarning()} ${this._renderLiving()}
      <p class="button-row">
        <md-filled-button
          @click="${this._generateExport}"
          ?disabled="${!this._formData.exporter}"
          >${this._('_Generate')}</md-filled-button
        >
        <grampsjs-task-progress-indicator
          id="indicator-export"
          taskName="exportFile"
          size="20"
          .appState="${this.appState}"
        ></grampsjs-task-progress-indicator>
        ${this._renderDownloadButton(this._downloadUrl, this._getFileName())}
      </p>
      <grampsjs-import-export-report
        .appState="${this.appState}"
        .messages="${this._messages}"
        heading="${this._('Left out of the export')}"
        warn
      ></grampsjs-import-export-report>

      <h3>${this._('Export your media files')}</h3>

      <p>${this._('Generate a ZIP archive with all media files.')}</p>

      ${this._renderWarning()}
      <p class="button-row">
        <md-filled-button @click="${this._generateMediaArchive}"
          >${this._('_Generate')}</md-filled-button
        >
        <grampsjs-task-progress-indicator
          id="indicator-media"
          taskName="exportMedia"
          size="20"
          .appState="${this.appState}"
        ></grampsjs-task-progress-indicator>
        ${this._renderDownloadButton(
          this._mediaDownloadUrl,
          'grampsweb-media-export.zip'
        )}
      </p>
      <a
        id="downloadanchor"
        aria-hidden="true"
        href="#"
        style="display:none"
        download
      ></a>
    `
  }

  // RACINES: choix du traitement des personnes vivantes
  _renderLiving() {
    const current = this._formData.options?.living || DEFAULT_LIVING
    return html`
      <div class="living" role="radiogroup" aria-labelledby="living-title">
        <p id="living-title"><strong>Personnes vivantes</strong></p>
        ${LIVING_CHOICES.map(
          choice => html`
            <label>
              <md-radio
                name="living"
                value="${choice.value}"
                .checked="${choice.value === current}"
                @change="${this._handleLiving}"
              ></md-radio>
              <span
                >${choice.label}<span class="help">${choice.help}</span></span
              >
            </label>
          `
        )}
      </div>
    `
  }

  _handleLiving(e) {
    this._formData = {
      ...this._formData,
      options: {...this._formData.options, living: e.target.value},
    }
    this._downloadUrl = ''
    this._exportOp = null
  }

  _renderDownloadButton(url, fileName) {
    if (!url) {
      return ''
    }
    return html`
      <md-outlined-button @click="${() => this._download(url, fileName)}">
        <grampsjs-icon
          slot="icon"
          path="${mdiDownload}"
          color="currentColor"
          height="18"
          width="18"
        ></grampsjs-icon>
        ${this._('Download')}
      </md-outlined-button>
    `
  }

  _download(url, fileName) {
    return downloadExportFile(
      this.appState,
      this.renderRoot.querySelector('#downloadanchor'),
      url,
      fileName
    )
  }

  _renderWarning() {
    if (this.appState.permissions.canViewPrivate) {
      return ''
    }
    return html`
      <p class="warn">
        <grampsjs-icon
          path="${mdiAlertOutline}"
          height="1em"
          width="1em"
          color="var(--grampsjs-body-font-color-50)"
        ></grampsjs-icon>
        ${this._(
          'You do not have permissions to view private records, so the export will be incomplete.'
        )}
      </p>
    `
  }

  _getFileName() {
    const id = this._formData.exporter
    if (!id) {
      // this shouldn't happen
      return 'file'
    }
    // RACINES: le nom de l'arbre, parlant pour elle
    return exportFileName(getTreeName(this.appState), id)
  }

  _getDescription() {
    if (this.data.length === 0) {
      return ''
    }
    const [exporter] = this.data.filter(
      obj => obj.extension === this._formData.exporter
    )
    if (!exporter) {
      return ''
    }
    return html`<p>${this._(exporter.description)}</p>`
  }

  _handleSelect(e) {
    this._formData = {...this._formData, exporter: e.target.value}
    this._messages = []
    this._downloadUrl = ''
    this._exportOp = null
    const prog = this.renderRoot.querySelector('#indicator-export')
    prog.reset()
    prog.open = false
  }

  _getQueryUrl() {
    const id = this._formData.exporter
    const options = this._formData.options || {}
    const queryParam = new URLSearchParams(options).toString()
    return `/api/exporters/${id}/file?${queryParam}`
  }

  async _generateExport() {
    const op = {}
    this._exportOp = op
    this._downloadUrl = ''
    this._messages = []
    const prog = this.renderRoot.querySelector('#indicator-export')
    prog.reset()
    prog.open = true
    const res = await this.appState.apiPost(this._getQueryUrl())
    if (this._exportOp !== op) {
      return
    }
    const {data} = await awaitTaskResponse(this.appState, res, {
      prog,
      label: 'Export',
      taskName: 'exportFile',
    })
    if (data && this._exportOp === op) {
      this._messages = data.messages || []
      this._downloadUrl = data.url || ''
    }
  }

  async _generateMediaArchive() {
    const op = {}
    this._mediaOp = op
    this._mediaDownloadUrl = ''
    const prog = this.renderRoot.querySelector('#indicator-media')
    prog.reset()
    prog.open = true
    let res = await this.appState.apiPost('/api/media/archive/')
    if (this._mediaOp !== op) {
      return
    }
    // The backend limits media archives per user (RATE_LIMIT_MEDIA_ARCHIVE).
    if (res.errorDetail?.status === 429) {
      const limit = formatRateLimit(
        this.appState.dbInfo?.server?.rate_limit_media_archive,
        this.appState.i18n?.lang
      )
      const message = this._('Too many requests. Please try again later.')
      res = {
        error: limit ? `${message} ${this._('Limit')}: ${limit}` : message,
      }
    }
    const {data} = await awaitTaskResponse(this.appState, res, {
      prog,
      label: 'Export media',
      taskName: 'exportMedia',
    })
    if (data && this._mediaOp === op) {
      this._mediaDownloadUrl = data.url || ''
    }
  }

  async _fetchData() {
    this.loading = true
    const data = await this.appState.apiGet('/api/exporters/')
    this.loading = false
    if ('data' in data) {
      this.error = false
      this.data = data.data
    } else if ('error' in data) {
      this.error = true
      this._errorMessage = data.error
    }
  }

  _onLangChanged() {
    this._fetchData()
  }
}

window.customElements.define('grampsjs-view-export', GrampsjsViewExport)
