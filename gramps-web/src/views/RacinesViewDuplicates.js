/*
« Doublons possibles »: pairs of people that may be the same person, side
by side with the reasons in French. « Ce sont les mêmes » merges them with
the merge of Gramps Web, after a backup; « Ce sont des personnes
différentes » hides the pair for good.
*/

import {html, css} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/button/filled-tonal-button.js'
import '@material/web/dialog/dialog.js'
import {mdiAccountMultipleCheckOutline, mdiCheckDecagramOutline} from '@mdi/js'
import {GrampsjsView} from './GrampsjsView.js'
import {GrampsjsStaleDataMixin} from '../mixins/GrampsjsStaleDataMixin.js'
import {racinesStyles} from '../RacinesStyles.js'
import '../components/GrampsjsIcon.js'
import {fireEvent} from '../util.js'
import {
  formatDateFr,
  pairsWithout,
  racinesBackupNow,
  racinesGet,
  racinesPost,
} from '../RacinesApi.js'
import {personProfileName} from '../personName.js'

const PAGE = 10

function name(profile) {
  return personProfileName(profile)
}

function eventText(ev) {
  if (!ev?.date && !ev?.place) return '—'
  return [formatDateFr(ev.date), ev.place_name || ev.place]
    .filter(Boolean)
    .join(', ')
}

function parentsText(profile) {
  const fam = profile?.primary_parent_family
  if (!fam) return '—'
  const names = [fam.father, fam.mother]
    .filter(p => p?.name_given || p?.name_surname)
    .map(p => name(p))
  return names.length ? names.join(' et ') : '—'
}

function spousesText(profile) {
  const spouses = (profile?.families ?? [])
    .map(f =>
      [f.father, f.mother].find(p => p?.handle && p.handle !== profile.handle)
    )
    .filter(Boolean)
    .map(p => name(p))
  return spouses.length ? spouses.join(', ') : '—'
}

export const COMPARED_ROWS = [
  ['Naissance', p => eventText(p?.birth)],
  ['Décès', p => eventText(p?.death)],
  ['Parents', parentsText],
  ['Conjoint(s)', spousesText],
]

export class RacinesViewDuplicates extends GrampsjsStaleDataMixin(
  GrampsjsView
) {
  static get styles() {
    return [
      super.styles,
      racinesStyles,
      css`
        :host {
          margin: 24px 48px;
        }

        .pair {
          margin-bottom: 20px;
        }

        .reasons {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin: 0 0 16px 0;
          padding: 0;
          list-style: none;
        }

        .compare {
          display: grid;
          grid-template-columns: 9em minmax(0, 1fr) minmax(0, 1fr);
          column-gap: 16px;
          row-gap: 0;
          font-size: 16px;
        }

        .compare [role='cell'],
        .compare [role='rowheader'],
        .compare [role='columnheader'] {
          padding: 10px 0;
          border-bottom: 1px solid var(--md-sys-color-outline-variant);
        }

        .compare .head {
          font-family: var(--grampsjs-heading-font-family);
          font-size: 19px;
          font-weight: var(--grampsjs-font-weight-heading);
          border-bottom: none;
        }

        .compare .label {
          color: var(--racines-muted-color);
          font-size: 15px;
        }

        .compare .same {
          color: var(--racines-success-color);
        }

        .score {
          margin-left: auto;
        }

        .dialog-choices {
          display: flex;
          flex-direction: column;
          gap: 12px;
          margin-top: 12px;
        }
      `,
    ]
  }

  static get properties() {
    return {
      _pairs: {state: true},
      _people: {state: true},
      _missing: {state: true},
      _error: {state: true},
      _shown: {state: true},
      _merging: {state: true},
      _message: {state: true},
    }
  }

  constructor() {
    super()
    this._pairs = null
    this._people = {}
    this._missing = false
    this._error = ''
    this._shown = PAGE
    this._merging = null
    this._message = ''
  }

  renderContent() {
    return html`
      <div class="r-page">
        <h1 class="r-title">${this._('Doublons possibles')}</h1>
        <p class="r-lead">
          ${this._(
            'Racines a repéré des personnes qui se ressemblent beaucoup. Pour chaque paire, dites-lui si c’est la même personne.'
          )}
        </p>
        ${this._message
          ? html`<p class="r-pill ok" role="status">${this._message}</p>`
          : ''}
        ${this._renderBody()}
      </div>
      ${this._renderMergeDialog()}
    `
  }

  _renderBody() {
    if (this._missing) {
      return html`<div class="r-card r-empty">
        <grampsjs-icon
          path="${mdiAccountMultipleCheckOutline}"
          color="currentColor"
          height="48"
          width="48"
        ></grampsjs-icon>
        <strong
          >${this._(
            'La recherche des doublons arrive dans une prochaine mise à jour.'
          )}</strong
        >
      </div>`
    }
    if (this._error) {
      return html`<p class="r-pill danger" role="alert">${this._error}</p>`
    }
    if (this._pairs === null) {
      return html`<p class="r-muted">${this._('Recherche des doublons…')}</p>`
    }
    if (this._pairs.length === 0) {
      return html`<div class="r-card r-empty">
        <grampsjs-icon
          path="${mdiCheckDecagramOutline}"
          color="currentColor"
          height="48"
          width="48"
        ></grampsjs-icon>
        <strong
          >${this._(
            'Aucun doublon trouvé. Votre arbre est bien rangé !'
          )}</strong
        >
      </div>`
    }
    return html`
      <p class="r-muted">
        ${this._pairs.length === 1
          ? this._('1 paire à examiner')
          : this._('%s paires à examiner', this._pairs.length)}
      </p>
      ${this._pairs.slice(0, this._shown).map(p => this._renderPair(p))}
      ${this._pairs.length > this._shown
        ? html`<md-outlined-button
            @click="${() => {
              this._shown += PAGE
            }}"
            >${this._('Voir les paires suivantes')}</md-outlined-button
          >`
        : ''}
    `
  }

  _renderPair(pair) {
    const p1 = this._people[pair.handle1]
    const p2 = this._people[pair.handle2]
    const titleId = `pair-${pair.handle1}-${pair.handle2}`
    return html`
      <section class="r-card pair" aria-labelledby="${titleId}">
        <div class="r-row">
          <h2 class="r-h2" id="${titleId}">
            ${p1 && p2
              ? `${name(p1)} · ${name(p2)}`
              : this._('Chargement des fiches…')}
          </h2>
          ${pair.score
            ? html`<span class="r-pill score"
                >${this._(
                  'Ressemblance : %s %',
                  Math.round(pair.score * 100)
                )}</span
              >`
            : ''}
        </div>
        <ul class="reasons" aria-label="${this._('Pourquoi')}">
          ${(pair.reasons_fr ?? []).map(
            r => html`<li class="r-pill warning">${r}</li>`
          )}
        </ul>
        ${p1 && p2 ? this._renderCompare(p1, p2) : ''}
        <div class="r-actions">
          <md-filled-button
            ?disabled="${!p1 || !p2}"
            @click="${() => {
              this._merging = pair
            }}"
            >${this._('Ce sont les mêmes')}</md-filled-button
          >
          <md-outlined-button @click="${() => this._ignore(pair)}"
            >${this._('Ce sont des personnes différentes')}</md-outlined-button
          >
        </div>
      </section>
    `
  }

  _renderCompare(p1, p2) {
    return html`
      <div class="compare" role="table" aria-label="${this._('Comparaison')}">
        <div role="row" style="display: contents">
          <div class="head" role="columnheader"></div>
          <div class="head" role="columnheader">
            <a class="r-link" href="/person/${p1.gramps_id}">${name(p1)}</a>
          </div>
          <div class="head" role="columnheader">
            <a class="r-link" href="/person/${p2.gramps_id}">${name(p2)}</a>
          </div>
        </div>
        ${COMPARED_ROWS.map(([label, fn]) => {
          const a = fn(p1)
          const b = fn(p2)
          const same = a !== '—' && a === b
          return html`<div role="row" style="display: contents">
            <div class="label" role="rowheader">${this._(label)}</div>
            <div role="cell" class="${same ? 'same' : ''}">${a}</div>
            <div role="cell" class="${same ? 'same' : ''}">${b}</div>
          </div>`
        })}
      </div>
    `
  }

  _renderMergeDialog() {
    const pair = this._merging
    const p1 = pair && this._people[pair.handle1]
    const p2 = pair && this._people[pair.handle2]
    return html`
      <md-dialog
        ?open="${!!pair}"
        @closed="${() => {
          this._merging = null
        }}"
      >
        <div slot="headline">${this._('Réunir ces deux fiches')}</div>
        <div slot="content">
          <p>
            ${this._(
              'Choisissez la fiche à garder. Les informations de l’autre fiche y seront ajoutées. Une sauvegarde est faite juste avant.'
            )}
          </p>
          ${p1 && p2
            ? html`<div class="dialog-choices">
                <md-filled-tonal-button
                  @click="${() => this._merge(pair.handle1, pair.handle2)}"
                  >${this._(
                    'Garder « %s » (%s)',
                    name(p1),
                    p1.gramps_id
                  )}</md-filled-tonal-button
                >
                <md-filled-tonal-button
                  @click="${() => this._merge(pair.handle2, pair.handle1)}"
                  >${this._(
                    'Garder « %s » (%s)',
                    name(p2),
                    p2.gramps_id
                  )}</md-filled-tonal-button
                >
              </div>`
            : ''}
        </div>
        <div slot="actions">
          <md-text-button
            @click="${() => {
              this._merging = null
            }}"
            >${this._('Annuler')}</md-text-button
          >
        </div>
      </md-dialog>
    `
  }

  _removePair(pair) {
    this._pairs = this._pairs.filter(
      p => !(p.handle1 === pair.handle1 && p.handle2 === pair.handle2)
    )
  }

  async _ignore(pair) {
    this._removePair(pair)
    const res = await racinesPost(
      this.appState,
      '/api/racines/duplicates/ignore',
      {handle1: pair.handle1, handle2: pair.handle2},
      {saving: false}
    )
    this._message = res.error
      ? ''
      : this._('C’est noté : cette paire ne sera plus proposée.')
  }

  async _merge(phoenix, titanic) {
    const pair = this._merging
    this._merging = null
    const backup = await racinesBackupNow(this.appState, 'avant-fusion')
    if (backup.error) {
      fireEvent(this, 'grampsjs:error', {
        message: this._(
          'La sauvegarde de sécurité a échoué, la fusion est annulée : %s',
          backup.error
        ),
      })
      return
    }
    const result = await this.appState.apiPost(
      `/api/people/${phoenix}/merge/${titanic}`,
      {}
    )
    if ('error' in result) {
      fireEvent(this, 'grampsjs:error', {message: result.error})
      return
    }
    // la fiche réunie n'existe plus : toutes ses paires disparaissent (M10)
    this._removePair(pair)
    this._pairs = pairsWithout(this._pairs, titanic)
    this._message = this._('Les deux fiches ont été réunies.')
  }

  firstUpdated() {
    super.firstUpdated()
    this._load()
  }

  updated(changed) {
    super.updated(changed)
    if (changed.has('active') && this.active && this._isStale) {
      this._isStale = false
      this._load()
    }
  }

  handleUpdateStaleData() {
    this._load()
  }

  async _load() {
    const res = await racinesGet(
      this.appState,
      '/api/racines/duplicates?threshold=0.7&limit=50'
    )
    if (res.missing) {
      this._missing = true
      return
    }
    if (res.error) {
      this._error = res.error
      return
    }
    this._error = ''
    this._pairs = res.data?.pairs ?? []
    const handles = [
      ...new Set(this._pairs.flatMap(p => [p.handle1, p.handle2])),
    ].filter(h => !(h in this._people))
    await Promise.all(handles.map(h => this._loadPerson(h)))
  }

  async _loadPerson(handle) {
    const res = await this.appState.apiGet(
      `/api/people/${encodeURIComponent(handle)}?profile=all&locale=fr`,
      {background: true}
    )
    if ('data' in res) {
      this._people = {
        ...this._people,
        [handle]: {...res.data.profile, gramps_id: res.data.gramps_id},
      }
    }
  }
}

window.customElements.define('racines-view-duplicates', RacinesViewDuplicates)
