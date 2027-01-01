/*
« ‹ » and « › » in the bar at the top: the previous page and the next one, as
in a web browser, whose history they use. Each is greyed out when it leads
nowhere.

The history stops where another tree was opened: the pages before belong to
the other tree, and the same address would show someone else in this one.
*/

import {html, css, LitElement} from 'lit'
import '@material/web/iconbutton/icon-button.js'
import {mdiChevronLeft, mdiChevronRight} from '@mdi/js'
import {getTreeId} from './api.js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {appBarIconButtonStyles, sharedStyles} from './SharedStyles.js'
import {isTreeClosed} from './RacinesTrees.js'
import './components/GrampsjsIcon.js'
import './components/GrampsjsTooltip.js'

const START_KEY = 'racines_history_start'

function readStart() {
  try {
    return JSON.parse(window.sessionStorage.getItem(START_KEY))
  } catch {
    return null
  }
}

// Remembers the page on which the tree now open was opened
export function markTree(
  tree = isTreeClosed() ? 'none' : getTreeId(),
  navigation = window.navigation
) {
  const start = readStart()
  if (!tree || start?.tree === tree) return
  // the first tree of the window: nothing to hide before it
  const entry = start ? navigation?.currentEntry?.key : undefined
  try {
    window.sessionStorage.setItem(START_KEY, JSON.stringify({tree, entry}))
  } catch {
    // without session storage, the history goes all the way back
  }
}

// Whether there is a page before and a page after this one
export function historyState(navigation = window.navigation) {
  // a browser that does not tell: the buttons stay usable
  if (!navigation?.currentEntry) return {back: true, forward: true}
  const key = readStart()?.entry
  const first = key ? navigation.entries().findIndex(e => e.key === key) : -1
  return {
    back: navigation.canGoBack && navigation.currentEntry.index > first,
    forward: navigation.canGoForward,
  }
}

export class RacinesHistoryButtons extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      appBarIconButtonStyles,
      css`
        :host {
          display: inline-flex;
          flex: none;
          margin-inline-end: 4px;
        }

        md-icon-button {
          --grampsjs-app-bar-button-size: 44px;
        }
      `,
    ]
  }

  constructor() {
    super()
    this._refresh = () => this.requestUpdate()
  }

  connectedCallback() {
    super.connectedCallback()
    window.navigation?.addEventListener('currententrychange', this._refresh)
  }

  disconnectedCallback() {
    window.navigation?.removeEventListener('currententrychange', this._refresh)
    super.disconnectedCallback()
  }

  render() {
    markTree()
    const {back, forward} = historyState()
    return html`
      ${this._renderButton(
        'back',
        mdiChevronLeft,
        'Revenir à la page précédente',
        back,
        () => window.history.back()
      )}
      ${this._renderButton(
        'forward',
        mdiChevronRight,
        'Aller à la page suivante',
        forward,
        () => window.history.forward()
      )}
    `
  }

  _renderButton(name, icon, label, enabled, action) {
    return html`<md-icon-button
        id="button-history-${name}"
        aria-label="${this._(label)}"
        ?disabled="${!enabled}"
        @click="${action}"
        ><grampsjs-icon
          path="${icon}"
          color="currentColor"
          height="28"
          width="28"
        ></grampsjs-icon
      ></md-icon-button>
      <grampsjs-tooltip
        for="button-history-${name}"
        .appState="${this.appState}"
        >${this._(label)}</grampsjs-tooltip
      >`
  }
}

window.customElements.define('racines-history-buttons', RacinesHistoryButtons)
