/*
« ← Accueil » : the way out of any screen entered by mistake. It stays in the
bar at the top, so it is in sight however far the page is scrolled. Without an
open tree it leads back to the list of the trees.
*/

import {html, css, LitElement} from 'lit'
import '@material/web/button/filled-tonal-button.js'
import '@material/web/iconbutton/icon-button.js'
import {mdiArrowLeft} from '@mdi/js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {appBarIconButtonStyles, sharedStyles} from './SharedStyles.js'
import {fireEvent} from './util.js'
import {CLOSED_PAGES, isTreeClosed} from './RacinesTrees.js'
import './components/GrampsjsIcon.js'
import './components/GrampsjsTooltip.js'

// Whether the screen is the main one: nothing to go back to
export function isMainPage(path) {
  const page = path?.page || 'home'
  return isTreeClosed() ? !CLOSED_PAGES.includes(page) : page === 'home'
}

export function goHome(element) {
  fireEvent(element, 'nav', {path: ''})
}

export class RacinesHomeButton extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      appBarIconButtonStyles,
      css`
        :host {
          display: inline-block;
          flex: none;
          /* room for the shadow, before « Fichier » */
          margin-inline-end: 4px;
        }

        md-filled-tonal-button {
          --md-filled-tonal-button-container-height: 44px;
          --md-filled-tonal-button-label-text-size: 16px;
          --md-filled-tonal-button-leading-space: 14px;
          --md-filled-tonal-button-trailing-space: 18px;
        }
      `,
    ]
  }

  static get properties() {
    return {
      labelled: {type: Boolean},
    }
  }

  constructor() {
    super()
    this.labelled = false
  }

  render() {
    if (isMainPage(this.appState?.path)) return ''
    const hint = isTreeClosed()
      ? this._('Revenir au choix de l’arbre')
      : this._('Revenir à l’accueil')
    const icon = html`<grampsjs-icon
      slot="${this.labelled ? 'icon' : ''}"
      path="${mdiArrowLeft}"
      color="currentColor"
    ></grampsjs-icon>`
    return html`
      ${this.labelled
        ? html`<md-filled-tonal-button
            id="button-back-home"
            @click="${() => goHome(this)}"
            >${icon}${this._('Accueil')}</md-filled-tonal-button
          >`
        : html`<md-icon-button
            id="button-back-home"
            aria-label="${hint}"
            @click="${() => goHome(this)}"
            >${icon}</md-icon-button
          >`}
      <grampsjs-tooltip for="button-back-home" .appState="${this.appState}"
        >${hint}</grampsjs-tooltip
      >
    `
  }
}

window.customElements.define('racines-home-button', RacinesHomeButton)
