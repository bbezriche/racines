/*
The colour of all the certified people, and that of all the others: in
« Personnaliser », next to the other colours of the tree. The first one is also
on the page « Fiches certifiées ».
*/

import {html, css, LitElement} from 'lit'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {
  COLOR_GROUPS,
  chooseGroupColor,
  groupChoices,
} from './RacinesBubbleColors.js'
import {CERTIFIED} from './RacinesCertification.js'
import {renderSeal} from './RacinesSeal.js'
import './RacinesColorChoice.js'

// A small card, with its seal for a certified person
const swatch = (key, certified) => {
  const color = part => `var(--racines-bubble-${key}-${part})`
  const card = key ? color('card') : 'var(--grampsjs-chart-person-box)'
  const border = key ? color('border') : 'var(--md-sys-color-outline)'
  return html`<span
    style="display: flex; align-items: center; justify-content: center; box-sizing: border-box; width: 62px; height: 32px; border-radius: 7px; background: ${card}; border: 1.5px solid ${border}"
    >${certified
      ? renderSeal(CERTIFIED, 22, {
          seal: color('seal'),
          mark: color('mark'),
          card: color('card'),
        })
      : ''}</span
  >`
}

class RacinesGroupColor extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return css`
      :host {
        display: block;
        --racines-choice-columns: 4;
      }
    `
  }

  render() {
    const {group} = this.constructor
    const {label, selected} = COLOR_GROUPS[group]
    const settings = this.appState?.settings
    return html`<racines-color-choice
      label="${this._(label)}"
      .options="${groupChoices(group, settings).map(([key, name]) => ({
        key,
        label: this._(name),
        swatch: swatch(key, group === 'certified'),
      }))}"
      selected="${selected(settings)}"
      @choose="${e => chooseGroupColor(this.appState, group, e.detail.key)}"
    ></racines-color-choice>`
  }
}

class RacinesCertifiedColor extends RacinesGroupColor {
  static group = 'certified'
}

class RacinesPlainColor extends RacinesGroupColor {
  static group = 'plain'
}

window.customElements.define('racines-certified-color', RacinesCertifiedColor)
window.customElements.define('racines-plain-color', RacinesPlainColor)
