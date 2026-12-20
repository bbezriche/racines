/*
The big search field of the Racines home page: the search box of the app
bar, larger, searching people only, with its results below.
*/

import {html, css} from 'lit'
import {mdiMagnify} from '@mdi/js'
import {GrampsjsSearchBox} from './components/GrampsjsSearchBox.js'

class RacinesSearchBox extends GrampsjsSearchBox {
  static get styles() {
    return [
      super.styles,
      css`
        form {
          height: 64px;
          padding: 0 24px 0 20px;
          gap: 14px;
          border-radius: 20px;
          background-color: var(--racines-card-color);
          border: 1px solid var(--racines-card-border);
          box-shadow: var(--racines-shadow-2);
        }

        form:focus-within {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 0;
        }

        input {
          font-size: 19px;
        }

        .panel {
          left: 0;
          right: auto;
          width: 100%;
          border-radius: 16px;
        }
      `,
    ]
  }

  constructor() {
    super()
    this._types = ['person']
  }

  // People only: no choice of object types
  _renderTypes() {
    return ''
  }

  render() {
    return html`
      <form
        role="search"
        @submit="${this._handleSubmit}"
        @focusout="${this._handleFocusOut}"
      >
        <grampsjs-icon
          path="${mdiMagnify}"
          color="currentColor"
          height="26"
          width="26"
        ></grampsjs-icon>
        <input
          id="search-input"
          type="search"
          autocomplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-haspopup="dialog"
          placeholder="${this._('Chercher une personne…')}"
          aria-label="${this._('Chercher une personne')}"
          aria-expanded="${this._open ? 'true' : 'false'}"
          aria-controls="results"
          .value="${this._query}"
          @input="${this._handleInput}"
          @focus="${this._handleFocus}"
          @keydown="${this._handleInputKey}"
        />
      </form>
      ${this._open ? this._renderPanel() : ''}
    `
  }
}

window.customElements.define('racines-search-box', RacinesSearchBox)
