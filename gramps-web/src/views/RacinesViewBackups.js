/*
« Sauvegardes »: the last backup, whether an external drive is plugged in,
a button to back up now, the list of backups and a clear confirmation
before restoring one.
*/

import {html, css} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/dialog/dialog.js'
import {
  mdiCloudAlertOutline,
  mdiCloudCheckOutline,
  mdiHarddisk,
  mdiHarddiskRemove,
  mdiArchiveOutline,
} from '@mdi/js'
import {GrampsjsView} from './GrampsjsView.js'
import {racinesStyles} from '../RacinesStyles.js'
import {hasSeveralTrees, showOpenedTree} from '../RacinesTrees.js'
import '../components/GrampsjsIcon.js'
import {
  backupStatus,
  capitalize,
  formatSize,
  formatWhenFr,
  racinesGet,
  backupReasonFr,
  racinesBackupNow,
  racinesPut,
  racinesRestoreBackup,
  backupLocationFr,
  isDriveUsed,
} from '../RacinesApi.js'

function fileName(path) {
  return String(path ?? '')
    .split(/[\\/]/)
    .pop()
}

export class RacinesViewBackups extends GrampsjsView {
  static get styles() {
    return [
      super.styles,
      racinesStyles,
      css`
        :host {
          margin: 24px 48px;
        }

        .r-page {
          max-width: 880px;
        }

        .top {
          display: grid;
          grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
          gap: 20px;
          margin-bottom: 24px;
        }

        @media (max-width: 900px) {
          .top {
            grid-template-columns: minmax(0, 1fr);
          }
        }

        .status {
          display: flex;
          align-items: center;
          gap: 16px;
          font-size: 19px;
          font-weight: var(--grampsjs-font-weight-medium);
        }

        .status grampsjs-icon.ok,
        .drive grampsjs-icon.ok {
          color: var(--racines-success-color);
        }

        .status grampsjs-icon.warning,
        .drive grampsjs-icon.warning {
          color: var(--racines-warning-color);
        }

        .drive {
          display: flex;
          gap: 14px;
          align-items: flex-start;
        }

        .drive strong {
          display: block;
          font-size: 17px;
          font-weight: var(--grampsjs-font-weight-medium);
          margin-bottom: 2px;
        }

        ul.list {
          list-style: none;
          margin: 0;
          padding: 0;
        }

        ul.list li {
          display: flex;
          align-items: center;
          gap: 14px;
          min-height: 64px;
          border-bottom: 1px solid var(--md-sys-color-outline-variant);
        }

        ul.list li:last-child {
          border-bottom: none;
        }

        ul.list grampsjs-icon {
          color: var(--racines-muted-color);
        }

        ul.list .when {
          font-size: 17px;
          font-weight: var(--grampsjs-font-weight-medium);
        }

        ul.list .grow {
          flex: 1;
          min-width: 0;
        }

        .warn-box {
          padding: 14px 16px;
          border-radius: 12px;
          background-color: var(--racines-warning-container);
          color: var(--racines-warning-color);
        }
      `,
    ]
  }

  static get properties() {
    return {
      _status: {state: true},
      _list: {state: true},
      _drives: {state: true},
      _busy: {state: true},
      _message: {state: true},
      _restore: {state: true},
      _missing: {state: true},
      _settings: {state: true},
      _warnings: {state: true},
    }
  }

  constructor() {
    super()
    this._status = null
    this._list = null
    this._drives = null
    this._busy = false
    this._message = ''
    this._restore = null
    this._missing = false
    this._settings = null
    this._warnings = []
  }

  renderContent() {
    return html`
      <div class="r-page">
        <h1 class="r-title">${this._('Sauvegardes')}</h1>
        <p class="r-lead">
          ${this._(
            'Racines sauvegarde votre arbre chaque jour sur ce PC, et en fait une copie sur votre disque externe quand il est branché.'
          )}
        </p>
        ${this._missing ? this._renderMissing() : this._renderMain()}
      </div>
      ${this._renderRestoreDialog()}
    `
  }

  _renderMissing() {
    return html`<div class="r-card r-empty">
      <grampsjs-icon
        path="${mdiArchiveOutline}"
        color="currentColor"
        height="48"
        width="48"
      ></grampsjs-icon>
      <strong
        >${this._(
          'La sauvegarde automatique arrive dans une prochaine mise à jour.'
        )}</strong
      >
      <span
        >${this._(
          'En attendant, vous pouvez enregistrer une copie de votre arbre avec « Plus d’outils » puis « Exporter mon arbre ».'
        )}</span
      >
      <div class="r-actions">
        <md-outlined-button href="/export"
          >${this._('Exporter mon arbre')}</md-outlined-button
        >
      </div>
    </div>`
  }

  _renderMain() {
    const last = this._status?.last_backup ?? this._list?.[0]?.created_at
    const {level, text} = backupStatus(last)
    return html`
      <div class="top">
        <section class="r-card" aria-labelledby="last-title">
          <h2 class="r-h2" id="last-title">${this._('État')}</h2>
          <div class="status" role="status">
            <grampsjs-icon
              class="${level}"
              path="${level === 'ok'
                ? mdiCloudCheckOutline
                : mdiCloudAlertOutline}"
              color="currentColor"
              height="36"
              width="36"
            ></grampsjs-icon>
            <span>${this._(text)}</span>
          </div>
          <div class="r-actions">
            <md-filled-button
              ?disabled="${this._busy}"
              @click="${this._backupNow}"
              >${this._busy
                ? this._('Sauvegarde en cours…')
                : this._('Sauvegarder maintenant')}</md-filled-button
            >
          </div>
          ${this._message
            ? html`<p class="r-small" role="status">${this._message}</p>`
            : ''}
          ${this._warnings.length
            ? html`<ul class="r-small warn-box">
                ${this._warnings.map(w => html`<li>${w}</li>`)}
              </ul>`
            : ''}
        </section>
        <section class="r-card" aria-labelledby="drive-title">
          <h2 class="r-h2" id="drive-title">${this._('Disque externe')}</h2>
          ${this._renderDrive()}
        </section>
      </div>
      <section class="r-card" aria-labelledby="list-title">
        <h2 class="r-h2" id="list-title">
          ${this._('Sauvegardes disponibles')}
        </h2>
        ${this._renderList()}
      </section>
    `
  }

  _renderDrive() {
    if (this._drives === null) {
      return html`<p class="r-muted">${this._('Recherche…')}</p>`
    }
    const externalDir = this._settings?.external_dir
    const drive = this._drives[0]
    if (!drive) {
      return html`<div class="drive">
        <grampsjs-icon
          class="warning"
          path="${mdiHarddiskRemove}"
          color="currentColor"
          height="32"
          width="32"
        ></grampsjs-icon>
        <div>
          <strong>${this._('Aucun disque externe branché')}</strong>
          <span class="r-muted"
            >${externalDir
              ? this._('Branchez votre disque : la copie se fera toute seule.')
              : this._(
                  'Branchez un disque externe ou une clé USB pour y garder une copie de vos sauvegardes.'
                )}</span
          >
        </div>
      </div>`
    }
    const label =
      typeof drive === 'string'
        ? drive
        : [drive.letter ?? drive.path, drive.label].filter(Boolean).join(' ')
    const used = isDriveUsed(externalDir, drive)
    return html`<div class="drive">
      <grampsjs-icon
        class="${used ? 'ok' : 'warning'}"
        path="${mdiHarddisk}"
        color="currentColor"
        height="32"
        width="32"
      ></grampsjs-icon>
      <div>
        <strong>${this._('Disque branché : %s', label)}</strong>
        ${used
          ? html`<span class="r-muted"
              >${this._('Vos sauvegardes y sont aussi copiées.')}</span
            >`
          : html`<span class="r-muted"
                >${this._(
                  'Vos sauvegardes ne sont pas encore copiées dessus.'
                )}</span
              >
              <div class="r-actions">
                <md-outlined-button
                  ?disabled="${this._busy}"
                  @click="${() => this._useDrive(drive)}"
                  >${this._(
                    'Copier mes sauvegardes sur ce disque'
                  )}</md-outlined-button
                >
              </div>`}
      </div>
    </div>`
  }

  _renderList() {
    if (this._list === null) {
      return html`<p class="r-muted">${this._('Chargement…')}</p>`
    }
    if (this._list.length === 0) {
      return html`<p class="r-muted">
        ${this._('Aucune sauvegarde pour le moment.')}
      </p>`
    }
    return html`<ul class="list">
      ${this._list.map(
        b =>
          html`<li>
            <grampsjs-icon
              path="${mdiArchiveOutline}"
              color="currentColor"
            ></grampsjs-icon>
            <div class="grow">
              <div class="when">
                ${capitalize(formatWhenFr(b.created_at)) || fileName(b.file)}
              </div>
              <div class="r-small r-muted">
                ${[
                  b.valid === false
                    ? this._('Fichier abîmé, impossible à restaurer')
                    : this._(backupReasonFr(b.reason)),
                  b.other_tree
                    ? this._('Arbre « %s »', b.tree_name ?? '?')
                    : '',
                  this._(backupLocationFr(b.location)),
                  formatSize(b.size),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
            ${b.valid === false
              ? ''
              : html`<md-outlined-button
                  ?disabled="${this._busy}"
                  @click="${() => {
                    this._restore = b
                  }}"
                  aria-label="${this._(
                    'Restaurer la sauvegarde du %s',
                    formatWhenFr(b.created_at) || fileName(b.file)
                  )}"
                  >${this._('Restaurer')}</md-outlined-button
                >`}
          </li>`
      )}
    </ul>`
  }

  _renderRestoreDialog() {
    const b = this._restore
    const apart = b && this._opensApart(b)
    return html`
      <md-dialog
        ?open="${!!b}"
        @closed="${() => {
          this._restore = null
        }}"
      >
        <div slot="headline">
          ${apart
            ? this._('Retrouver « %s » ?', b.tree_name ?? '?')
            : this._('Revenir à cette sauvegarde ?')}
        </div>
        <div slot="content">
          ${apart
            ? html`<p>
                ${this._(
                  'Cette sauvegarde est celle d’un autre arbre. Racines l’ouvre à part, tel qu’il était %s. Votre arbre actuel ne change pas.',
                  formatWhenFr(b.created_at)
                )}
              </p>`
            : html`<p>
                  ${this._(
                    'Votre arbre va redevenir tel qu’il était %s.',
                    b ? formatWhenFr(b.created_at) : ''
                  )}
                </p>
                <p class="warn-box">
                  ${this._(
                    'Les changements faits depuis seront retirés de l’arbre. Par précaution, Racines garde d’abord une sauvegarde de l’arbre actuel : vous pourrez y revenir.'
                  )}
                </p>`}
        </div>
        <div slot="actions">
          <md-text-button
            @click="${() => {
              this._restore = null
            }}"
            >${this._('Annuler')}</md-text-button
          >
          <md-filled-button @click="${this._doRestore}"
            >${apart
              ? this._('Oui, ouvrir cet arbre')
              : this._('Oui, restaurer')}</md-filled-button
          >
        </div>
      </md-dialog>
    `
  }

  // The backup of another tree becomes a separate tree, unless the open one is
  // still empty (a new PC): then it takes its place
  _opensApart(backup) {
    const people = this.appState.dbInfo?.object_counts?.people ?? 0
    return hasSeveralTrees() && !!backup.other_tree && people > 0
  }

  async _useDrive(drive) {
    this._busy = true
    this._message = ''
    const res = await racinesPut(
      this.appState,
      '/api/racines/backup/settings',
      {
        external_dir: drive.path,
      }
    )
    this._busy = false
    if (!res.data) {
      this._message = this._(
        "Ce disque n'a pas pu être choisi : %s",
        res.error ?? ''
      )
      return
    }
    this._settings = res.data
    // une première copie tout de suite
    await this._backupNow()
  }

  async _backupNow() {
    this._busy = true
    this._message = ''
    this._warnings = []
    const res = await racinesBackupNow(this.appState)
    this._busy = false
    if (res.data) {
      this._message = this._('Sauvegarde terminée.')
      this._warnings = res.data.warnings ?? []
      this._load()
    } else {
      this._message = this._(
        "La sauvegarde n'a pas pu être faite : %s",
        res.error ?? ''
      )
    }
  }

  async _doRestore() {
    const b = this._restore
    this._restore = null
    this._busy = true
    this._message = ''
    this._warnings = []
    let res = await racinesRestoreBackup(this.appState, b, this._opensApart(b))
    if (res.errorType === 'other_tree') {
      // people were added to the open tree meanwhile: never replace it
      res = await racinesRestoreBackup(this.appState, b, true)
    }
    this._busy = false
    if (res.data && showOpenedTree(res.data)) return
    if (res.data) {
      this._message = this._('Votre arbre a été restauré.')
      this._warnings = res.data.warnings ?? []
    } else {
      this._message = this._(
        "La restauration n'a pas pu être faite : %s",
        res.missing
          ? this._('cette sauvegarde n’existe plus.')
          : res.error ?? ''
      )
    }
    this._load()
  }

  firstUpdated() {
    super.firstUpdated()
    this._load()
  }

  updated(changed) {
    super.updated(changed)
    if (changed.has('active') && this.active && this._hasFirstUpdated) {
      this._load()
    }
  }

  async _load() {
    const [status, list, drives, settings] = await Promise.all([
      racinesGet(this.appState, '/api/racines/status'),
      racinesGet(this.appState, '/api/racines/backup/list'),
      racinesGet(this.appState, '/api/racines/backup/drives'),
      racinesGet(this.appState, '/api/racines/backup/settings'),
    ])
    this._missing = !!list.missing
    this._status = status.data ?? {}
    this._settings = settings.data ?? null
    const items = Array.isArray(list.data) ? list.data : list.data?.backups
    // déjà triée par l'API, de la plus récente à la plus ancienne (date du
    // manifeste, pas l'ordre alphabétique des dates écrites)
    this._list = [...(items ?? [])]
    const d = Array.isArray(drives.data) ? drives.data : drives.data?.drives
    this._drives = d ?? []
  }
}

window.customElements.define('racines-view-backups', RacinesViewBackups)
