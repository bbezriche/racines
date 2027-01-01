/*
The Racines home page: a big search field, the basic actions as big
buttons, the people changed last, the ancestors born on this day, a few
figures about the tree and the state of the backups.
*/

import {html, css} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import {
  mdiAccountPlus,
  mdiCakeVariantOutline,
  mdiCloudAlertOutline,
  mdiCloudCheckOutline,
  mdiFamilyTree,
  mdiFileImportOutline,
  mdiImagePlus,
  mdiHistory,
} from '@mdi/js'
import {GrampsjsView} from './GrampsjsView.js'
import {GrampsjsStaleDataMixin} from '../mixins/GrampsjsStaleDataMixin.js'
import {listAvatarStyles} from '../SharedStyles.js'
import {racinesStyles} from '../RacinesStyles.js'
import {renderPersonAvatar} from '../components/personListUtils.js'
import '../components/GrampsjsIcon.js'
import '../components/GrampsjsImg.js'
import '../RacinesSearchBox.js'
import {getTreeName} from '../api.js'
import {
  backupStatus,
  countGenerations,
  formatNumber,
  racinesGet,
  racinesBackupNow,
} from '../RacinesApi.js'
import {personProfileName} from '../personName.js'

function personName(profile) {
  return personProfileName(profile)
}

function year(date) {
  const m = /(\d{3,4})/.exec(date ?? '')
  return m ? m[1] : ''
}

function lifeYears(profile) {
  const b = year(profile?.birth?.date)
  const d = year(profile?.death?.date)
  if (b && d) return `${b} – ${d}`
  if (b) return `né${profile?.sex === 'F' ? 'e' : ''} en ${b}`
  if (d) return `† ${d}`
  return ''
}

export class RacinesViewHome extends GrampsjsStaleDataMixin(GrampsjsView) {
  static get styles() {
    return [
      super.styles,
      racinesStyles,
      listAvatarStyles,
      css`
        :host {
          margin: 24px 48px;
        }

        @media (max-width: 768px) {
          :host {
            margin: 16px 20px;
          }
        }

        /* over a wallpaper, the title lies on a card */
        .hero {
          margin: var(--racines-hero-margin, 0);
          padding: var(--racines-hero-padding, 12px 0 8px 0);
          background-color: var(--racines-page-color, transparent);
          border-radius: var(--racines-page-radius, 0);
          box-shadow: var(--racines-page-shadow, none);
        }

        .hello {
          font-size: 17px;
          color: var(--racines-muted-color);
          margin: 0;
        }

        racines-search-box {
          margin: 20px 0 28px 0;
          max-width: 720px;
          z-index: 2;
        }

        .tiles {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 16px;
          margin-bottom: 32px;
        }

        @media (max-width: 1100px) {
          .tiles {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
        }

        .grid {
          display: grid;
          grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
          gap: 24px;
          align-items: start;
        }

        @media (max-width: 900px) {
          .grid {
            grid-template-columns: minmax(0, 1fr);
          }
        }

        .column {
          display: flex;
          flex-direction: column;
          gap: 24px;
        }

        ul.people {
          list-style: none;
          margin: 0;
          padding: 0;
        }

        ul.people a {
          display: flex;
          align-items: center;
          gap: 14px;
          min-height: 56px;
          padding: 6px 10px;
          margin: 0 -10px;
          border-radius: 12px;
          color: inherit;
          text-decoration: none;
          outline: none;
        }

        ul.people a:hover {
          background-color: var(--grampsjs-body-font-color-5);
        }

        ul.people a:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: -3px;
        }

        .p-name {
          font-size: 17px;
          font-weight: var(--grampsjs-font-weight-medium);
        }

        .p-sub {
          font-size: 15px;
          color: var(--racines-muted-color);
        }

        .card-head {
          display: flex;
          align-items: center;
          gap: 10px;
          margin-bottom: 12px;
        }

        .card-head h2 {
          margin: 0;
        }

        .card-head grampsjs-icon {
          color: var(--md-sys-color-primary);
        }

        .stats {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 12px;
        }

        .stat {
          display: flex;
          flex-direction: column;
          padding: 14px 16px;
          border-radius: 14px;
          background-color: var(--grampsjs-tonal-color);
        }

        .stat .n {
          font-family: var(--grampsjs-heading-font-family);
          font-size: 30px;
          font-weight: var(--grampsjs-font-weight-heading);
          line-height: 1.15;
          color: var(--md-sys-color-primary);
          font-variant-numeric: tabular-nums;
        }

        .stat .l {
          font-size: 15px;
          color: var(--grampsjs-on-tonal-color);
        }

        .backup-line {
          display: flex;
          align-items: center;
          gap: 12px;
          font-size: 17px;
        }

        .backup-line grampsjs-icon.ok {
          color: var(--racines-success-color);
        }

        .backup-line grampsjs-icon.warning {
          color: var(--racines-warning-color);
        }

        .empty-line {
          color: var(--racines-muted-color);
          margin: 4px 0;
        }
      `,
    ]
  }

  static get properties() {
    return {
      dbInfo: {type: Object},
      homePersonGrampsId: {type: String},
      _recent: {state: true},
      _born: {state: true},
      _generations: {state: true},
      _status: {state: true},
      _backingUp: {state: true},
      _backupMessage: {state: true},
    }
  }

  constructor() {
    super()
    this.dbInfo = {}
    this.homePersonGrampsId = ''
    this._recent = null
    this._born = null
    this._generations = null
    this._generationsOf = null
    this._status = null
    this._backingUp = false
    this._backupMessage = ''
  }

  renderContent() {
    const treeName = getTreeName(this.appState) || ''
    return html`
      <div class="r-page">
        <section class="hero">
          <p class="hello">${this._('Bonjour')}</p>
          <h1 class="r-title">
            ${treeName
              ? this._('Votre arbre « %s »', treeName)
              : this._('Votre arbre')}
          </h1>
          <racines-search-box
            .appState="${this.appState}"
            data-tour="home-search"
          ></racines-search-box>
        </section>
        ${this._renderTiles()}
        <div class="grid">
          <div class="column">
            ${this._renderRecent()} ${this._renderBorn()}
          </div>
          <div class="column">
            ${this._renderBackup()} ${this._renderStats()}
          </div>
        </div>
      </div>
    `
  }

  _renderTiles() {
    const tile = (href, icon, label, sub, cls = '', tour = '') => html`
      <a class="r-tile ${cls}" href="${href}" data-tour="${tour}">
        <span class="r-tile-icon"
          ><grampsjs-icon
            path="${icon}"
            color="currentColor"
            height="28"
            width="28"
          ></grampsjs-icon
        ></span>
        <span class="r-tile-text"
          >${label}<span class="r-tile-sub">${sub}</span></span
        >
      </a>
    `
    const canAdd = this.appState.permissions?.canAdd
    return html`
      <nav
        class="tiles"
        aria-label="${this._('Actions principales')}"
        data-tour="home-actions"
      >
        ${tile(
          '/tree',
          mdiFamilyTree,
          this._('Voir mon arbre'),
          this._('Ancêtres et descendants'),
          'primary',
          'home-tree'
        )}
        ${canAdd
          ? tile(
              '/new_person',
              mdiAccountPlus,
              this._('Ajouter une personne'),
              this._('Un parent, un enfant…'),
              '',
              'home-add'
            )
          : ''}
        ${canAdd
          ? tile(
              '/new_media',
              mdiImagePlus,
              this._('Ajouter une photo'),
              this._('Photo, acte, document'),
              '',
              'home-photo'
            )
          : ''}
        ${tile(
          '/importer',
          mdiFileImportOutline,
          this._('Importer mon ancien arbre'),
          this._('Depuis ELIE ou un fichier .ged'),
          '',
          'home-import'
        )}
      </nav>
    `
  }

  _renderRecent() {
    return html`
      <section class="r-card" aria-labelledby="recent-title">
        <div class="card-head">
          <grampsjs-icon
            path="${mdiHistory}"
            color="currentColor"
          ></grampsjs-icon>
          <h2 class="r-h2" id="recent-title">
            ${this._('Modifiées récemment')}
          </h2>
        </div>
        ${this._recent === null
          ? html`<p class="empty-line">${this._('Chargement…')}</p>`
          : ''}
        ${this._recent?.length === 0
          ? html`<p class="empty-line">
              ${this._(
                'Personne pour le moment. Commencez par ajouter une personne ou importer votre ancien arbre.'
              )}
            </p>`
          : ''}
        ${this._recent?.length
          ? html`<ul class="people">
              ${this._recent.map(p => this._renderPerson(p))}
            </ul>`
          : ''}
      </section>
    `
  }

  _renderPerson(p) {
    const profile = p.profile ?? {}
    return html`<li>
      <a href="/person/${p.gramps_id}">
        ${renderPersonAvatar(p, profile.sex)}
        <span>
          <div class="p-name">${personName(profile)}</div>
          <div class="p-sub">${lifeYears(profile)}</div>
        </span>
      </a>
    </li>`
  }

  _renderBorn() {
    const today = new Date().toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'long',
    })
    return html`
      <section class="r-card" aria-labelledby="born-title">
        <div class="card-head">
          <grampsjs-icon
            path="${mdiCakeVariantOutline}"
            color="currentColor"
          ></grampsjs-icon>
          <h2 class="r-h2" id="born-title">${this._('Nés un %s', today)}</h2>
        </div>
        ${this._born === null
          ? html`<p class="empty-line">${this._('Chargement…')}</p>`
          : ''}
        ${this._born?.length === 0
          ? html`<p class="empty-line">
              ${this._("Aucun ancêtre n'est né un jour comme aujourd'hui.")}
            </p>`
          : ''}
        ${this._born?.length
          ? html`<ul class="people">
              ${this._born.slice(0, 4).map(p => this._renderPerson(p))}
            </ul>`
          : ''}
      </section>
    `
  }

  _renderStats() {
    const counts = this.dbInfo?.object_counts ?? {}
    let generations = '–'
    if (this._generations) generations = formatNumber(this._generations)
    return html`
      <section class="r-card" aria-labelledby="stats-title">
        <h2 class="r-h2" id="stats-title">${this._('Votre arbre en bref')}</h2>
        <div class="stats">
          <div class="stat">
            <span class="n">${formatNumber(counts.people ?? 0)}</span>
            <span class="l">${this._('personnes')}</span>
          </div>
          <div class="stat">
            <span class="n">${generations}</span>
            <span class="l">${this._('générations')}</span>
          </div>
        </div>
        ${this.homePersonGrampsId
          ? ''
          : html`<p class="r-small r-muted">
              ${this._(
                'Pour compter les générations, ouvrez la fiche de la personne de départ puis choisissez « Choisir comme personne de départ ».'
              )}
            </p>`}
      </section>
    `
  }

  _renderBackup() {
    const status = this._status
    let content
    if (status === null) {
      content = html`<p class="empty-line">${this._('Chargement…')}</p>`
    } else if (status.missing) {
      content = html`<p class="empty-line">
        ${this._(
          'La sauvegarde automatique sera disponible dans une prochaine mise à jour.'
        )}
      </p>`
    } else {
      const {level, text} = backupStatus(status.last_backup)
      content = html`
        <div class="backup-line" role="status">
          <grampsjs-icon
            class="${level}"
            path="${level === 'ok'
              ? mdiCloudCheckOutline
              : mdiCloudAlertOutline}"
            color="currentColor"
          ></grampsjs-icon>
          <span>${this._(text)}</span>
        </div>
        <div class="r-actions">
          <md-filled-button
            ?disabled="${this._backingUp}"
            @click="${this._backupNow}"
            >${this._backingUp
              ? this._('Sauvegarde en cours…')
              : this._('Sauvegarder maintenant')}</md-filled-button
          >
          <md-text-button href="/sauvegardes"
            >${this._('Voir les sauvegardes')}</md-text-button
          >
        </div>
        ${this._backupMessage
          ? html`<p class="r-small" role="status">${this._backupMessage}</p>`
          : ''}
      `
    }
    return html`
      <section
        class="r-card"
        aria-labelledby="backup-title"
        data-tour="home-backup"
      >
        <h2 class="r-h2" id="backup-title">${this._('Sauvegarde')}</h2>
        ${content}
      </section>
    `
  }

  async _backupNow() {
    this._backingUp = true
    this._backupMessage = ''
    const res = await racinesBackupNow(this.appState)
    this._backingUp = false
    if (res.data) {
      this._backupMessage = this._('Sauvegarde terminée.')
      this._status = {
        ...this._status,
        last_backup: res.data.created_at ?? new Date().toISOString(),
      }
    } else if (res.missing) {
      this._backupMessage = this._(
        "La sauvegarde n'est pas encore disponible dans cette version."
      )
    } else {
      this._backupMessage = this._(
        "La sauvegarde n'a pas pu être faite : %s",
        res.error
      )
    }
  }

  firstUpdated() {
    super.firstUpdated()
    this._load()
  }

  handleUpdateStaleData() {
    this._load()
  }

  updated(changed) {
    super.updated(changed)
    if (changed.has('active') && this.active && this._isStale) {
      this._isStale = false
      this._load()
    }
    if (
      changed.has('homePersonGrampsId') &&
      this.homePersonGrampsId !== this._generationsOf
    ) {
      this._loadGenerations()
    }
  }

  _load() {
    this._loadRecent()
    this._loadBorn()
    this._loadStatus()
  }

  async _loadRecent() {
    const res = await this.appState.apiGet(
      '/api/people/?sort=-change&page=1&pagesize=5&keys=gramps_id,handle,profile,media_list&profile=self',
      {background: true}
    )
    this._recent = 'data' in res ? res.data : []
  }

  async _loadBorn() {
    const now = new Date()
    const res = await this.appState.apiGet(
      `/api/events/?dates=*/${
        now.getMonth() + 1
      }/${now.getDate()}&profile=all&sort=date&page=1&pagesize=100&locale=fr`,
      {background: true}
    )
    if (!('data' in res)) {
      this._born = []
      return
    }
    this._born = res.data
      .filter(e => e.type === 'Birth' || e.type?.string === 'Birth')
      .map(e => e.profile?.participants?.people?.[0]?.person)
      .filter(p => p?.gramps_id)
      .map(p => ({gramps_id: p.gramps_id, handle: p.handle, profile: p}))
  }

  async _loadStatus() {
    const res = await racinesGet(this.appState, '/api/racines/status')
    this._status = res.data ?? {missing: true}
  }

  async _loadGenerations() {
    const id = this.homePersonGrampsId
    this._generationsOf = id
    if (!id) {
      this._generations = null
      return
    }
    try {
      const n = await countGenerations(this.appState, id)
      if (this._generationsOf === id) this._generations = n
    } catch (e) {
      this._generations = null
    }
  }
}

window.customElements.define('racines-view-home', RacinesViewHome)
