/*
« Apprendre en vidéo »: the page of the tutorial videos (tools/videos), shown
inside Racines so that the menu and « ← Accueil » stay in reach.
*/

import {html, css} from 'lit'
import {GrampsjsView} from './GrampsjsView.js'
import {getCurrentTheme} from '../theme.js'
import {playerUrl} from '../RacinesVideos.js'

export class RacinesViewVideos extends GrampsjsView {
  static get styles() {
    return [
      super.styles,
      css`
        :host {
          margin: 0;
        }

        iframe {
          display: block;
          width: 100%;
          height: calc(100dvh - 64px);
          border: 0;
        }
      `,
    ]
  }

  static get properties() {
    return {
      // the video asked for, such as « 04-ajouter-un-enfant »
      pageId: {type: String},
    }
  }

  constructor() {
    super()
    this.pageId = ''
  }

  // also when the page is left: the video must stop
  shouldUpdate(changed) {
    return this.active || changed.has('active')
  }

  renderContent() {
    if (!this.active) return ''
    return html`<iframe
      src="${playerUrl(this.pageId)}"
      title="${this._('Apprendre en vidéo')}"
      allow="fullscreen; autoplay"
      @load="${this._applyTheme}"
    ></iframe>`
  }

  updated(changed) {
    super.updated(changed)
    this._applyTheme()
  }

  // the theme chosen in Racines, which may not be that of Windows
  _applyTheme() {
    const root =
      this.renderRoot.querySelector('iframe')?.contentDocument?.documentElement
    if (root) {
      root.dataset.theme = getCurrentTheme(this.appState?.settings?.theme)
    }
  }
}

window.customElements.define('racines-view-videos', RacinesViewVideos)
