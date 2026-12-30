/*
The « Fichier » menu of the app bar: open, import, export, save, join and
close, with the other trees of the PC one click away.
*/

import {html, css, LitElement} from 'lit'
import '@material/web/divider/divider.js'
import '@material/web/iconbutton/icon-button.js'
import '@material/web/button/text-button.js'
import '@material/web/menu/menu.js'
import '@material/web/menu/menu-item.js'
import {
  mdiCheck,
  mdiCloudCheckOutline,
  mdiCloseBoxOutline,
  mdiExportVariant,
  mdiFileImportOutline,
  mdiFilePlusOutline,
  mdiFolderOpenOutline,
  mdiFolderOutline,
  mdiFolderMultipleOutline,
  mdiMenuDown,
  mdiPencilOutline,
  mdiPrinterOutline,
  mdiCallMerge,
} from '@mdi/js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {appBarIconButtonStyles, sharedStyles} from './SharedStyles.js'
import {fireEvent} from './util.js'
import {racinesBackupNow} from './RacinesApi.js'
import {
  closeTree,
  fetchTrees,
  hasSeveralTrees,
  isTreeClosed,
  openTree,
} from './RacinesTrees.js'
import './components/GrampsjsIcon.js'
import './components/GrampsjsTooltip.js'
import './RacinesTreeDialogs.js'

// Other trees listed in the menu; all of them are on the page « Vos arbres »
export const MAX_MENU_TREES = 5

const prefersReducedMotion = () =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

// The menu closes on a click, Enter, the space bar… and Escape, which chooses
// nothing
function onChosen(action) {
  return e => {
    if (e.detail?.reason?.key !== 'Escape') action()
  }
}

export class RacinesFileMenu extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      appBarIconButtonStyles,
      css`
        :host {
          display: inline-block;
          flex: none;
        }

        .anchor {
          position: relative;
        }

        #button-file:not(md-icon-button) {
          --md-text-button-label-text-color: var(--md-sys-color-on-surface);
          --md-text-button-icon-color: var(--md-sys-color-on-surface-variant);
          --md-text-button-label-text-size: 16px;
          --md-text-button-container-height: 44px;
        }

        md-menu {
          min-width: 320px;
          max-width: calc(100vw - 16px);
          --md-menu-container-shape: 14px;
        }

        md-divider {
          --md-divider-thickness: 1px;
          --md-divider-color: var(--md-sys-color-outline-variant);
          margin: 6px 0;
        }

        md-menu-item {
          --md-menu-item-one-line-container-height: 46px;
          --md-menu-item-top-space: 8px;
          --md-menu-item-bottom-space: 8px;
          --md-menu-item-label-text-size: 16px;
        }

        md-menu-item grampsjs-icon {
          color: var(--md-sys-color-on-surface-variant);
        }

        md-menu-item.open grampsjs-icon {
          color: var(--md-sys-color-primary);
        }

        /* a long name of a tree takes one line */
        .name {
          display: block;
          max-width: 300px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
      `,
    ]
  }

  static get properties() {
    return {
      labelled: {type: Boolean},
      _trees: {state: true},
    }
  }

  constructor() {
    super()
    this.labelled = false
    this._trees = []
    this._load = this._load.bind(this)
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('racines:trees-changed', this._load)
  }

  disconnectedCallback() {
    window.removeEventListener('racines:trees-changed', this._load)
    super.disconnectedCallback()
  }

  firstUpdated() {
    this._load()
  }

  async _load() {
    if (hasSeveralTrees()) this._trees = await fetchTrees(this.appState)
  }

  get _current() {
    return isTreeClosed() ? null : this._trees.find(t => t.current)
  }

  render() {
    return html`
      <div class="anchor" @keydown="${this._handleKey}">
        ${this._renderButton()}
        <md-menu
          id="menu-file"
          ?quick="${prefersReducedMotion()}"
          anchor="button-file"
          anchor-corner="end-start"
          menu-corner="start-start"
          aria-label="${this._('Fichier')}"
        >
          ${hasSeveralTrees() ? this._renderTreeItems() : ''}
          ${isTreeClosed() ? '' : this._renderOpenTreeItems()}
        </md-menu>
      </div>
      <racines-tree-dialogs .appState="${this.appState}"></racines-tree-dialogs>
    `
  }

  _renderButton() {
    if (this.labelled) {
      return html`<md-text-button
        id="button-file"
        trailing-icon
        aria-haspopup="menu"
        data-tour="file-menu"
        @click="${this._toggle}"
      >
        ${this._('Fichier')}
        <grampsjs-icon
          slot="icon"
          path="${mdiMenuDown}"
          color="currentColor"
        ></grampsjs-icon>
      </md-text-button>`
    }
    return html`<md-icon-button
        id="button-file"
        aria-label="${this._('Fichier')}"
        aria-haspopup="menu"
        data-tour="file-menu"
        @click="${this._toggle}"
      >
        <grampsjs-icon
          path="${mdiFolderOutline}"
          color="currentColor"
        ></grampsjs-icon>
      </md-icon-button>
      <grampsjs-tooltip for="button-file" .appState="${this.appState}"
        >${this._('Fichier')}</grampsjs-tooltip
      >`
  }

  _renderTreeItems() {
    const current = this._current
    const others = this._trees.filter(t => t !== current)
    return html`
      ${this._item(mdiFilePlusOutline, 'Nouvel arbre…', {
        id: 'new',
        action: () => this._dialogs.create(),
      })}
      ${this._item(mdiFolderOpenOutline, 'Ouvrir un fichier…', {
        id: 'open-file',
        href: '/ouvrir',
      })}
      <md-divider role="separator" tabindex="-1"></md-divider>
      ${current ? this._treeItem(current, true) : ''}
      ${others.slice(0, MAX_MENU_TREES).map(t => this._treeItem(t, false))}
      ${this._item(mdiFolderMultipleOutline, 'Tous vos arbres…', {
        id: 'trees',
        href: '/arbres',
      })}
      ${this._item(mdiCallMerge, 'Réunir deux arbres…', {
        id: 'merge',
        href: '/reunir',
      })}
      ${isTreeClosed()
        ? ''
        : html`<md-divider role="separator" tabindex="-1"></md-divider>`}
    `
  }

  _renderOpenTreeItems() {
    const {canAdd} = this.appState.permissions ?? {}
    return html`
      ${canAdd
        ? this._item(mdiFileImportOutline, 'Importer dans cet arbre…', {
            id: 'import',
            href: '/importer',
          })
        : ''}
      ${this._item(mdiExportVariant, 'Exporter cet arbre…', {
        id: 'export',
        href: '/export',
      })}
      ${this._item(mdiPrinterOutline, 'Imprimer une branche…', {
        id: 'print',
        href: '/imprimer',
      })}
      ${this._item(mdiCloudCheckOutline, 'Sauvegarder maintenant', {
        id: 'backup',
        action: () => this._backup(),
      })}
      ${hasSeveralTrees()
        ? html`
            <md-divider role="separator" tabindex="-1"></md-divider>
            ${this._item(mdiPencilOutline, 'Renommer cet arbre…', {
              id: 'rename',
              action: () => this._dialogs.rename(this._current),
              disabled: !this._current,
            })}
            ${this._item(mdiCloseBoxOutline, 'Fermer cet arbre', {
              id: 'close',
              action: closeTree,
            })}
          `
        : ''}
    `
  }

  _item(icon, label, {id, href = '', action = null, disabled = false}) {
    return html`<md-menu-item
      id="item-${id}"
      ?disabled="${disabled}"
      @close-menu="${onChosen(() => (href ? this._go(href) : action()))}"
    >
      <grampsjs-icon
        slot="start"
        path="${icon}"
        color="currentColor"
      ></grampsjs-icon>
      <div slot="headline">${this._(label)}</div>
    </md-menu-item>`
  }

  _treeItem(tree, open) {
    return html`<md-menu-item
      class="tree ${open ? 'open' : ''}"
      aria-label="${open
        ? this._('%s (arbre ouvert)', tree.name)
        : this._('Ouvrir l’arbre %s', tree.name)}"
      @close-menu="${onChosen(() => (open ? this._go('/') : this._open(tree)))}"
    >
      <grampsjs-icon
        slot="start"
        path="${open ? mdiCheck : mdiFolderOutline}"
        color="currentColor"
      ></grampsjs-icon>
      <div slot="headline"><span class="name">${tree.name}</span></div>
    </md-menu-item>`
  }

  get _dialogs() {
    return this.renderRoot.querySelector('racines-tree-dialogs')
  }

  // Escape closes the menu also while it is still opening, when the focus has
  // not reached it yet
  _handleKey(e) {
    const menu = this.renderRoot.querySelector('#menu-file')
    if (e.key === 'Escape' && menu.open) menu.close()
  }

  _toggle() {
    const menu = this.renderRoot.querySelector('#menu-file')
    menu.open = !menu.open
    if (menu.open) this._load()
  }

  _go(href) {
    fireEvent(this, 'nav', {path: href.slice(1)})
  }

  _notify(message) {
    fireEvent(this, 'grampsjs:notification', {message})
  }

  async _open(tree) {
    const {error} = await openTree(this.appState, tree.id)
    if (error) this._notify(error)
  }

  async _backup() {
    this._notify(this._('Sauvegarde en cours…'))
    const res = await racinesBackupNow(this.appState)
    this._notify(
      res.data
        ? this._('Sauvegarde terminée.')
        : this._("La sauvegarde n'a pas pu être faite : %s", res.error ?? '')
    )
  }
}

window.customElements.define('racines-file-menu', RacinesFileMenu)
