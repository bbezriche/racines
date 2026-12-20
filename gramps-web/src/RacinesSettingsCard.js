/*
The Racines settings at the top of the settings page: the advanced mode and
the guided tour.
*/

import {html, css, LitElement} from 'lit'
import '@material/web/switch/switch.js'
import '@material/web/button/outlined-button.js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from './SharedStyles.js'
import {racinesStyles} from './RacinesStyles.js'
import {fireEvent} from './util.js'
import {isAdvancedMode} from './RacinesApi.js'

class RacinesSettingsCard extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      racinesStyles,
      css`
        :host {
          display: block;
          margin: 24px 0 32px 0;
        }

        .line {
          display: flex;
          align-items: center;
          gap: 20px;
          padding: 8px 0;
        }

        .line + .line {
          border-top: 1px solid var(--md-sys-color-outline-variant);
          padding-top: 16px;
          margin-top: 8px;
        }

        .line div {
          flex: 1;
        }

        strong {
          display: block;
          font-size: 17px;
          font-weight: var(--grampsjs-font-weight-medium);
        }
      `,
    ]
  }

  render() {
    return html`
      <section class="r-card" aria-labelledby="racines-settings-title">
        <h2 class="r-h2" id="racines-settings-title">
          ${this._('Simplicité')}
        </h2>
        <div class="line">
          <div>
            <strong id="racines-adv">${this._('Mode avancé')}</strong>
            <span class="r-muted"
              >${this._(
                'Affiche tous les menus de Gramps Web. Laissez-le éteint pour garder un menu simple.'
              )}</span
            >
          </div>
          <md-switch
            aria-labelledby="racines-adv"
            ?selected="${isAdvancedMode(this.appState?.settings)}"
            @change="${e =>
              this.appState.updateSettings({
                racinesAdvanced: e.target.selected,
              })}"
          ></md-switch>
        </div>
        <div class="line">
          <div>
            <strong>${this._('Visite guidée')}</strong>
            <span class="r-muted"
              >${this._('Revoir les bases de Racines en 6 étapes.')}</span
            >
          </div>
          <md-outlined-button
            @click="${() => fireEvent(window, 'racines:tour')}"
            >${this._('Revoir la visite')}</md-outlined-button
          >
        </div>
      </section>
    `
  }
}

window.customElements.define('racines-settings-card', RacinesSettingsCard)
