/*
« Ce que les bulles affichent »: one tick for each line of the bubbles of the
tree. In the « Personnaliser l'arbre » window and in the one that a right click
opens, with the bubble of that person as it will be.
*/

import {html, css, LitElement} from 'lit'
import {create} from 'd3-selection'
import '@material/web/checkbox/checkbox.js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from './SharedStyles.js'
import {appendPersonCard} from './charts/personCard.js'
import {getImageUrl} from './charts/util.js'
import {chartNameDisplayFormat} from './util.js'
import {
  CertificationController,
  certificationState,
} from './RacinesCertification.js'
import {BubbleCards} from './RacinesBubbleCards.js'
import {CONTENT_CHOICES, bubbleContent, bubbleHeight} from './RacinesBubbles.js'
import {showTreePhotos} from './RacinesApi.js'

const WIDTH = 190

class RacinesBubbleContent extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        :host {
          display: block;
        }

        .both {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 12px 22px;
        }

        .choices {
          flex: 1 1 300px;
        }

        .example {
          flex: 0 1 auto;
          box-sizing: border-box;
          padding: 12px;
          border-radius: 14px;
          background-color: var(--md-sys-color-surface);
          border: 1px solid var(--md-sys-color-outline-variant);
        }

        label {
          display: flex;
          align-items: center;
          gap: 6px;
          min-height: 44px;
          font-size: 16px;
          cursor: pointer;
        }

        md-checkbox {
          flex: none;
          margin: 0;
        }
      `,
    ]
  }

  static get properties() {
    return {
      // The person whose bubble is the example, as fetched for the charts
      person: {type: Object},
      nameDisplayFormat: {type: String},
    }
  }

  constructor() {
    super()
    this.person = null
    this.nameDisplayFormat = chartNameDisplayFormat.surnameThenGiven
    this._cards = new BubbleCards(this)
    this._certifications = new CertificationController(this)
  }

  render() {
    const content = bubbleContent(this.appState?.settings)
    return html`<div class="both">
      ${this.person
        ? html`<div
            class="example"
            role="img"
            aria-label="${this._('Exemple')}"
          >
            ${this._example()}
          </div>`
        : ''}
      <div class="choices">
        ${CONTENT_CHOICES.map(
          ({key, label}) => html`<label>
            <md-checkbox
              touch-target="wrapper"
              data-key="${key}"
              aria-label="${this._(label)}"
              .checked="${content[key]}"
              @change="${e => this._change(key, e.target.checked)}"
            ></md-checkbox>
            <span>${this._(label)}</span>
          </label>`
        )}
      </div>
    </div>`
  }

  _example() {
    const d = {person: this.person, handle: this.person.handle}
    const {lines, color} = this._cards.options
    const height = bubbleHeight(lines(d).length)
    const svg = create('svg')
      .attr('width', WIDTH + 24)
      .attr('height', height + 24)
      .attr(
        'viewBox',
        [-WIDTH / 2 - 14, -height / 2 - 12, WIDTH + 24, height + 24].join(' ')
      )
      .attr('font-family', "'Inter var', 'Gramps Symbols', sans-serif")
      .attr('font-size', 13)
    appendPersonCard(svg.append('g').datum(d), {
      profile: ({person}) => person.profile,
      imageUrl: ({person}) =>
        showTreePhotos(this.appState.settings) ? getImageUrl(person, 100) : '',
      boxHeight: height,
      certification: ({handle}) => certificationState(handle),
      lines,
      color,
    })
    return svg.node()
  }

  _change(key, checked) {
    this.appState.updateSettings({
      racinesBubbleContent: {
        ...bubbleContent(this.appState.settings),
        [key]: checked,
      },
    })
  }
}

window.customElements.define('racines-bubble-content', RacinesBubbleContent)
