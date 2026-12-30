/*
The small windows about a tree: a name for a new tree, another name, and the
question before deleting one. Used by the « Fichier » menu and by the page
« Vos arbres »: call `create()`, `rename(tree)` or `remove(tree)`.

Fires « racines:trees-changed » after a tree was renamed or deleted.
*/

import {html, css, LitElement} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/text-button.js'
import '@material/web/dialog/dialog.js'
import '@material/web/textfield/outlined-text-field.js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from './SharedStyles.js'
import {fireEvent} from './util.js'
import {createTree, deleteTree, peopleFr, renameTree} from './RacinesTrees.js'

export class RacinesTreeDialogs extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        md-dialog {
          width: min(520px, calc(100vw - 32px));
        }

        p {
          font-size: 17px;
          line-height: 1.55;
          margin: 0 0 16px 0;
        }

        md-outlined-text-field {
          width: 100%;
          --md-outlined-text-field-input-text-size: 18px;
        }

        .error {
          color: var(--racines-danger-color);
          margin: 16px 0 0 0;
        }
      `,
    ]
  }

  static get properties() {
    return {
      _action: {state: true},
      _tree: {state: true},
      _error: {state: true},
      _busy: {state: true},
    }
  }

  constructor() {
    super()
    this._action = ''
    this._tree = null
    this._error = ''
    this._busy = false
  }

  create() {
    this._show('create', null)
  }

  rename(tree) {
    this._show('rename', tree)
  }

  remove(tree) {
    this._show('remove', tree)
  }

  _show(action, tree) {
    this._action = action
    this._tree = tree
    this._error = ''
    this._busy = false
  }

  _hide() {
    this._action = ''
  }

  render() {
    const naming = this._action === 'create' || this._action === 'rename'
    return html`
      <md-dialog
        ?open="${naming}"
        @opened="${this._focusName}"
        @closed="${this._hide}"
      >
        <div slot="headline">
          ${this._action === 'rename'
            ? this._('Renommer l’arbre')
            : this._('Nouvel arbre')}
        </div>
        <form
          slot="content"
          id="name-form"
          method="dialog"
          @submit="${this._saveName}"
        >
          ${this._action === 'rename'
            ? ''
            : html`<p>
                ${this._(
                  'Racines crée un arbre vide, à part. Vos autres arbres ne changent pas.'
                )}
              </p>`}
          <md-outlined-text-field
            id="name"
            label="${this._('Nom de l’arbre')}"
            @keydown="${e => e.key === 'Enter' && this._saveName(e)}"
            .value="${this._action === 'rename' ? this._tree?.name ?? '' : ''}"
          ></md-outlined-text-field>
          ${this._renderError()}
        </form>
        <div slot="actions">
          <md-text-button @click="${this._hide}"
            >${this._('Annuler')}</md-text-button
          >
          <md-filled-button
            id="save-name"
            ?disabled="${this._busy}"
            @click="${this._saveName}"
            >${this._action === 'rename'
              ? this._('Renommer')
              : this._('Créer cet arbre')}</md-filled-button
          >
        </div>
      </md-dialog>
      <md-dialog ?open="${this._action === 'remove'}" @closed="${this._hide}">
        <div slot="headline">
          ${this._('Supprimer « %s » ?', this._tree?.name ?? '')}
        </div>
        <div slot="content">
          <p>
            ${this._(
              'Cet arbre (%s) disparaîtra de Racines. Vos autres arbres ne changent pas.',
              peopleFr(this._tree?.people)
            )}
          </p>
          <p>
            ${this._(
              'Par précaution, Racines en fait d’abord une sauvegarde complète : vous pourrez le retrouver dans «\u00a0Sauvegardes\u00a0».'
            )}
          </p>
          ${this._renderError()}
        </div>
        <div slot="actions">
          <md-text-button @click="${this._hide}"
            >${this._('Annuler')}</md-text-button
          >
          <md-filled-button
            id="confirm-remove"
            ?disabled="${this._busy}"
            @click="${this._confirmRemove}"
            >${this._busy
              ? this._('Suppression en cours…')
              : this._('Oui, supprimer')}</md-filled-button
          >
        </div>
      </md-dialog>
    `
  }

  _renderError() {
    return this._error
      ? html`<p class="error" role="alert">${this._error}</p>`
      : ''
  }

  _focusName() {
    this.renderRoot.querySelector('#name')?.focus()
  }

  async _saveName(e) {
    e.preventDefault()
    if (this._busy) return
    const name = this.renderRoot.querySelector('#name').value.trim()
    if (!name) {
      this._error = this._('Donnez un nom à cet arbre, par exemple « Durand ».')
      this._focusName()
      return
    }
    this._busy = true
    this._error = ''
    const res =
      this._action === 'rename'
        ? await renameTree(this.appState, this._tree.id, name)
        : await createTree(this.appState, name)
    this._done(res)
  }

  async _confirmRemove() {
    this._busy = true
    this._error = ''
    this._done(await deleteTree(this.appState, this._tree.id))
  }

  _done(res) {
    this._busy = false
    if (res.error) {
      this._error = res.error
      if (this._action !== 'remove') this._focusName()
      return
    }
    // the open tree has another name: the pages that show it ask again
    if (this._action === 'rename' && this._tree.current) {
      fireEvent(window, 'db:changed')
    }
    this._hide()
    fireEvent(window, 'racines:trees-changed')
  }
}

window.customElements.define('racines-tree-dialogs', RacinesTreeDialogs)
