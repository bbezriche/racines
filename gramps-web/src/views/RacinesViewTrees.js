/*
« Vos arbres »: every tree of the PC.
*/

import {html, css} from 'lit'
import {GrampsjsView} from './GrampsjsView.js'
import {racinesStyles} from '../RacinesStyles.js'
import '../RacinesTreeList.js'

export class RacinesViewTrees extends GrampsjsView {
  static get styles() {
    return [
      super.styles,
      racinesStyles,
      css`
        .r-page {
          max-width: 860px;
        }
      `,
    ]
  }

  updated(changed) {
    super.updated(changed)
    if (changed.has('active') && this.active) {
      this.renderRoot.querySelector('racines-tree-list')?.load()
    }
  }

  renderContent() {
    return html`
      <div class="r-page">
        <h1 class="r-title">${this._('Vos arbres')}</h1>
        <p class="r-lead">
          ${this._(
            'Chaque arbre est rangé à part, avec ses photos et ses sauvegardes. Vous passez de l’un à l’autre quand vous voulez.'
          )}
        </p>
        <racines-tree-list .appState="${this.appState}"></racines-tree-list>
      </div>
    `
  }
}

window.customElements.define('racines-view-trees', RacinesViewTrees)
