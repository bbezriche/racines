/*
The choice of the colour of certified people: in « Personnaliser », next to the
other colours of the tree, and on the page « Fiches certifiées ».
*/

import {html, css, LitElement} from 'lit'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {
  BUBBLE_COLORS,
  applyCertifiedColor,
  certifiedColor,
} from './RacinesBubbleColors.js'
import {CERTIFIED} from './RacinesCertification.js'
import {renderSeal} from './RacinesSeal.js'
import './RacinesColorChoice.js'

// A small card with its seal
const swatch = key => {
  const color = part => `var(--racines-bubble-${key}-${part})`
  return html`<span
    style="display: flex; align-items: center; justify-content: center; box-sizing: border-box; width: 62px; height: 32px; border-radius: 7px; background: ${color(
      'card'
    )}; border: 1.5px solid ${color('border')}"
    >${renderSeal(CERTIFIED, 22, {
      seal: color('seal'),
      mark: color('mark'),
      card: color('card'),
    })}</span
  >`
}

class RacinesCertifiedColor extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return css`
      :host {
        display: block;
        --racines-choice-columns: 4;
      }
    `
  }

  render() {
    return html`<racines-color-choice
      label="${this._('Couleur des fiches certifiées')}"
      .options="${Object.entries(BUBBLE_COLORS).map(([key, {label}]) => ({
        key,
        label: this._(label),
        swatch: swatch(key),
      }))}"
      selected="${certifiedColor(this.appState?.settings)}"
      @choose="${this._choose}"
    ></racines-color-choice>`
  }

  _choose(e) {
    const settings = {racinesCertifiedColor: e.detail.key}
    applyCertifiedColor(settings)
    this.appState.updateSettings(settings)
  }
}

window.customElements.define('racines-certified-color', RacinesCertifiedColor)
