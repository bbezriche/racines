/*
The trees of the PC, one card each: open, rename, delete, and the ways to get
another one. Shown on the page « Vos arbres » and when no tree is open.
*/

import {html, css, LitElement} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/iconbutton/icon-button.js'
import {
  mdiDeleteOutline,
  mdiFamilyTree,
  mdiFilePlusOutline,
  mdiFolderOpenOutline,
  mdiPencilOutline,
  mdiCallMerge,
} from '@mdi/js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from './SharedStyles.js'
import {racinesStyles} from './RacinesStyles.js'
import {
  closeTree,
  fetchTrees,
  isTreeClosed,
  openTree,
  treeSummary,
} from './RacinesTrees.js'
import './components/GrampsjsIcon.js'
import './components/GrampsjsTooltip.js'
import './RacinesTreeDialogs.js'

export class RacinesTreeList extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      racinesStyles,
      css`
        :host {
          display: block;
        }

        ul {
          list-style: none;
          margin: 0 0 28px 0;
          padding: 0;
          display: flex;
          flex-direction: column;
          gap: 14px;
        }

        li.r-card {
          display: flex;
          align-items: center;
          gap: 16px;
          flex-wrap: wrap;
          padding: 18px 20px;
        }

        li.open {
          border-color: var(--md-sys-color-primary);
          box-shadow: inset 0 0 0 1px var(--md-sys-color-primary);
        }

        .icon {
          flex: none;
          display: flex;
          align-items: center;
          justify-content: center;
          width: 52px;
          height: 52px;
          border-radius: 16px;
          background-color: var(--grampsjs-tonal-color);
          color: var(--md-sys-color-primary);
        }

        .text {
          flex: 1 1 260px;
          min-width: 0;
        }

        .text h2 {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 4px 12px;
          margin: 0;
          font-size: 20px;
          overflow-wrap: anywhere;
        }

        .buttons {
          display: flex;
          align-items: center;
          gap: 4px;
        }

        .buttons md-icon-button {
          --md-icon-button-icon-color: var(--md-sys-color-on-surface-variant);
          width: 48px;
          height: 48px;
        }

        .more {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
          gap: 14px;
        }

        button.r-tile {
          width: 100%;
        }

        .error {
          color: var(--racines-danger-color);
        }
      `,
    ]
  }

  static get properties() {
    return {
      _trees: {state: true},
      _error: {state: true},
      _busy: {state: true},
    }
  }

  constructor() {
    super()
    this._trees = null
    this._error = ''
    this._busy = false
    this.load = this.load.bind(this)
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('racines:trees-changed', this.load)
    this.load()
  }

  disconnectedCallback() {
    window.removeEventListener('racines:trees-changed', this.load)
    super.disconnectedCallback()
  }

  async load() {
    this._trees = await fetchTrees(this.appState)
  }

  get _dialogs() {
    return this.renderRoot.querySelector('racines-tree-dialogs')
  }

  render() {
    if (this._trees === null) {
      return html`<p class="r-muted">${this._('Chargement…')}</p>`
    }
    return html`
      ${this._error
        ? html`<p class="error" role="alert">${this._error}</p>`
        : ''}
      <ul>
        ${this._trees.map(tree => this._renderTree(tree))}
      </ul>
      <div class="more">
        <a class="r-tile" href="/ouvrir">
          ${this._tile(
            mdiFolderOpenOutline,
            'Ouvrir un fichier',
            'Un fichier .ged d’ELIE ou d’un autre logiciel'
          )}
        </a>
        <button
          class="r-tile"
          id="new-tree"
          @click="${() => this._dialogs.create()}"
        >
          ${this._tile(
            mdiFilePlusOutline,
            'Nouvel arbre',
            'Un arbre vide, à part'
          )}
        </button>
        ${this._trees.length > 1
          ? html`<a class="r-tile" href="/reunir">
              ${this._tile(
                mdiCallMerge,
                'Réunir deux arbres',
                'Par exemple un pour chaque parent'
              )}
            </a>`
          : ''}
      </div>
      <racines-tree-dialogs .appState="${this.appState}"></racines-tree-dialogs>
    `
  }

  _tile(icon, label, sub) {
    return html`<span class="r-tile-icon"
        ><grampsjs-icon
          path="${icon}"
          color="currentColor"
          height="28"
          width="28"
        ></grampsjs-icon
      ></span>
      <span class="r-tile-text"
        >${this._(label)}<span class="r-tile-sub">${this._(sub)}</span></span
      >`
  }

  _renderTree(tree) {
    const open = tree.current && !isTreeClosed()
    return html`
      <li class="r-card ${open ? 'open' : ''}">
        <span class="icon"
          ><grampsjs-icon
            path="${mdiFamilyTree}"
            color="currentColor"
            height="28"
            width="28"
          ></grampsjs-icon
        ></span>
        <div class="text">
          <h2 class="r-h2">
            ${tree.name}
            ${open
              ? html`<span class="r-pill ok">${this._('Ouvert')}</span>`
              : ''}
          </h2>
          <div class="r-muted">${treeSummary(tree)}</div>
          ${tree.merged_from?.length
            ? html`<div class="r-small r-muted">
                ${this._(
                  'Réunion de « %s » et « %s »',
                  tree.merged_from[0],
                  tree.merged_from[1] ?? ''
                )}${open
                  ? html` ·
                      <a class="r-link" href="/reunir/bilan"
                        >${this._('Voir le bilan')}</a
                      >`
                  : ''}
              </div>`
            : ''}
        </div>
        <div class="buttons">
          ${open
            ? html`<md-outlined-button @click="${closeTree}"
                >${this._('Fermer')}</md-outlined-button
              >`
            : html`<md-filled-button
                ?disabled="${this._busy}"
                aria-label="${this._('Ouvrir l’arbre %s', tree.name)}"
                @click="${() => this._open(tree)}"
                >${this._('Ouvrir')}</md-filled-button
              >`}
          ${this._iconButton(tree, 'rename', mdiPencilOutline, 'Renommer')}
          ${this._trees.length > 1
            ? this._iconButton(tree, 'remove', mdiDeleteOutline, 'Supprimer')
            : ''}
        </div>
      </li>
    `
  }

  _iconButton(tree, action, icon, label) {
    const id = `${action}-${tree.id}`
    return html`<md-icon-button
        id="${id}"
        class="${action}"
        aria-label="${this._('%s l’arbre %s', this._(label), tree.name)}"
        @click="${() => this._dialogs[action](tree)}"
      >
        <grampsjs-icon path="${icon}" color="currentColor"></grampsjs-icon>
      </md-icon-button>
      <grampsjs-tooltip for="${id}" .appState="${this.appState}"
        >${this._(label)}</grampsjs-tooltip
      >`
  }

  async _open(tree) {
    this._busy = true
    this._error = ''
    const {error} = await openTree(this.appState, tree.id)
    if (error) {
      this._busy = false
      this._error = error
    }
  }
}

window.customElements.define('racines-tree-list', RacinesTreeList)
