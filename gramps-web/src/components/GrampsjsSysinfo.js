import {css, html, LitElement} from 'lit'
// RACINES: version de Racines en tête
import {racinesVersion} from '../RacinesHelp.js'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from '../SharedStyles.js'
import {APP_VERSION} from '../version.js'
import './GrampsjsTooltip.js'
import './GrampsjsIcon.js'
import '@material/web/iconbutton/icon-button.js'

import {mdiContentCopy} from '@mdi/js'

// RACINES: oui / non plutôt que true / false
// RACINES: la langue de l'interface, en toutes lettres (« français ») ; celle
// du serveur reste l'anglais, l'API traduisant à chaque demande
export function languageName(code) {
  try {
    return new Intl.DisplayNames(['fr'], {type: 'language'}).of(code) ?? code
  } catch {
    return code
  }
}

export function yesNo(value) {
  if (value === true) return 'oui'
  if (value === false) return 'non'
  return value ?? '?'
}

export class GrampsjsSysinfo extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        div.copy {
          border: 1px solid var(--grampsjs-body-font-color-20);
          border-radius: 5px;
          padding: 20px;
          max-width: 20em;
          line-height: 26px;
          font-size: 16px;
        }

        div.copy md-icon-button {
          --md-icon-button-icon-size: 16px;
          float: right;
        }
      `,
    ]
  }

  render() {
    const data = this.appState.dbInfo
    return html`
      <div class="copy">
        <md-icon-button
          aria-label="${this._('Copy to clipboard')}"
          id="copy-button"
          @click=${this._copyToClipboard}
        >
          <grampsjs-icon
            path="${mdiContentCopy}"
            color="var(--grampsjs-body-font-color-30)"
          ></grampsjs-icon>
        </md-icon-button>
        <grampsjs-tooltip for="copy-button" .appState="${this.appState}"
          >${this._('Copy to clipboard')}</grampsjs-tooltip
        >
        <span id="copy">
          <!-- RACINES: informations système en français -->
          ${racinesVersion() ? `Racines ${racinesVersion()}` : ''}<br />
          Gramps ${data?.gramps?.version || '?'}<br />
          Gramps Web API ${data?.gramps_webapi?.version || '?'}<br />
          Gramps Web (interface) ${APP_VERSION}<br />
          langue : ${languageName(this.appState?.i18n?.lang || 'fr')}<br />
          plusieurs arbres : ${yesNo(data?.server?.multi_tree)}<br />
          file de tâches : ${yesNo(data?.server?.task_queue)}<br />
          lecture de texte (OCR) : ${yesNo(data?.server?.ocr)}<br />
          assistant : ${yesNo(data?.server?.chat)}<br />
          assistant avec images : ${yesNo(data?.server?.chat_vision)}<br />
        </span>
      </div>
    `
  }

  _copyToClipboard() {
    const myDiv = this.renderRoot.getElementById('copy')
    const textToCopy = myDiv.innerText

    const tempTextarea = document.createElement('textarea')
    tempTextarea.value = textToCopy

    document.body.appendChild(tempTextarea)

    tempTextarea.select()
    tempTextarea.setSelectionRange(0, 99999)
    navigator.clipboard.writeText(tempTextarea.value)

    document.body.removeChild(tempTextarea)

    const btn = this.renderRoot.getElementById('copy-button')
    btn.icon = 'done'
    setTimeout(() => {
      btn.icon = 'content_copy'
    }, 1000)
  }
}

window.customElements.define('grampsjs-sysinfo', GrampsjsSysinfo)
