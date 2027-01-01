/*
The guided tour of Racines: a few steps that light up one element of the
screen each and explain it in one or two sentences. It starts by itself on
the first launch and again with the « racines:tour » event (help button,
« Plus d'outils »).
*/

import {html, css, LitElement} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/text-button.js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from './SharedStyles.js'
import {fireEvent} from './util.js'
import {isTourDone} from './RacinesApi.js'

// Each step lights up the element with data-tour="target", if any
export const TOUR_STEPS = [
  {
    title: 'Bienvenue dans Racines',
    text: 'Voici une courte visite en 6 étapes pour découvrir l’essentiel. Vous pourrez la revoir à tout moment avec le bouton « Aide ».',
  },
  {
    target: 'nav',
    title: 'Le menu',
    text: 'À gauche se trouvent les actions de base : votre arbre, les personnes, les photos et la sauvegarde. Le reste est rangé dans « Plus d’outils ». En haut, « Fichier » sert à ouvrir, importer ou exporter un arbre.',
  },
  {
    target: 'home-search',
    title: 'Chercher une personne',
    text: 'Tapez un nom ou un prénom ici : les personnes correspondantes s’affichent tout de suite.',
  },
  {
    target: 'home-actions',
    title: 'Les grands boutons',
    text: 'Voir votre arbre, ajouter une personne ou une photo, ou reprendre votre ancien arbre d’ELIE : tout commence ici.',
  },
  {
    target: 'home-backup',
    title: 'Votre travail est protégé',
    text: 'Racines sauvegarde votre arbre chaque jour. Vous pouvez aussi sauvegarder à tout moment avec ce bouton.',
  },
  {
    target: 'help-button',
    title: 'Besoin d’aide ?',
    text: 'Sur chaque écran, ce bouton explique en deux phrases à quoi il sert.',
  },
]

// Finds the first element matching `selector`, looking into shadow roots
export function deepQuery(root, selector) {
  if (!root) return null
  const found = root.querySelector?.(selector)
  if (found) return found
  const all = root.querySelectorAll?.('*') ?? []
  for (const el of all) {
    if (el.shadowRoot) {
      const inner = deepQuery(el.shadowRoot, selector)
      if (inner) return inner
    }
  }
  return null
}

// Where to put the bubble next to a lit element of `rect` in a window of
// `width` × `height`: to its right if there is room, else below or above
export function bubblePosition(rect, width, height, bubble = {w: 420, h: 260}) {
  const gap = 16
  if (!rect) {
    return {
      left: Math.max(16, (width - bubble.w) / 2),
      top: Math.max(16, (height - bubble.h) / 2),
    }
  }
  const clampTop = t => Math.min(Math.max(16, t), height - bubble.h - 16)
  const clampLeft = l => Math.min(Math.max(16, l), width - bubble.w - 16)
  if (rect.right + gap + bubble.w <= width - 16) {
    return {left: rect.right + gap, top: clampTop(rect.top)}
  }
  if (rect.bottom + gap + bubble.h <= height - 16) {
    return {left: clampLeft(rect.left), top: rect.bottom + gap}
  }
  return {left: clampLeft(rect.left), top: clampTop(rect.top - gap - bubble.h)}
}

class RacinesTour extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        :host {
          position: fixed;
          inset: 0;
          z-index: 1000;
          display: none;
        }

        :host([open]) {
          display: block;
        }

        .shade {
          position: fixed;
          inset: 0;
          background-color: rgba(10, 14, 12, 0.55);
        }

        .spot {
          position: fixed;
          border-radius: 16px;
          box-shadow: 0 0 0 4px var(--md-sys-color-primary),
            0 0 0 9999px rgba(10, 14, 12, 0.55);
          transition: all 250ms cubic-bezier(0.2, 0, 0, 1);
          pointer-events: none;
        }

        .bubble {
          position: fixed;
          box-sizing: border-box;
          width: 420px;
          max-width: calc(100vw - 32px);
          padding: 22px 24px 14px 24px;
          border-radius: 20px;
          background-color: var(--racines-card-color, #fff);
          color: var(--md-sys-color-on-surface);
          box-shadow: var(--racines-shadow-3);
          transition: top 250ms cubic-bezier(0.2, 0, 0, 1),
            left 250ms cubic-bezier(0.2, 0, 0, 1);
        }

        .count {
          font-size: 14px;
          font-weight: var(--grampsjs-font-weight-medium);
          color: var(--md-sys-color-primary);
          margin: 0 0 4px 0;
        }

        h2 {
          font-family: var(--grampsjs-heading-font-family);
          font-size: 22px;
          font-weight: var(--grampsjs-font-weight-heading);
          margin: 0 0 8px 0;
          line-height: 1.25;
        }

        p.text {
          font-size: 17px;
          line-height: 1.5;
          margin: 0 0 16px 0;
        }

        .dots {
          display: flex;
          gap: 6px;
          margin-bottom: 8px;
        }

        .dots span {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background-color: var(--md-sys-color-outline-variant);
        }

        .dots span.on {
          background-color: var(--md-sys-color-primary);
        }

        .actions {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 8px;
          margin: 0 -8px;
        }

        .actions span {
          display: flex;
          gap: 4px;
        }

        @media (prefers-reduced-motion: reduce) {
          .spot,
          .bubble {
            transition: none;
          }
        }
      `,
    ]
  }

  static get properties() {
    return {
      open: {type: Boolean, reflect: true},
      _step: {state: true},
      _rect: {state: true},
    }
  }

  constructor() {
    super()
    this.open = false
    this._step = 0
    this._rect = null
    this._autoChecked = false
    this._boundStart = () => this.start()
    this._boundLayout = () => this._layout()
    this._boundKey = e => this._handleKey(e)
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('racines:tour', this._boundStart)
    window.addEventListener('resize', this._boundLayout)
  }

  disconnectedCallback() {
    window.removeEventListener('racines:tour', this._boundStart)
    window.removeEventListener('resize', this._boundLayout)
    window.removeEventListener('keydown', this._boundKey, true)
    super.disconnectedCallback()
  }

  updated(changed) {
    // the first launch: once the app is ready, on the home page
    if (
      !this._autoChecked &&
      this.appState?.settings &&
      this.appState?.i18n?.lang
    ) {
      this._autoChecked = true
      if (!isTourDone(this.appState.settings)) {
        window.setTimeout(() => this.start(), 1200)
      }
    }
    if (changed.has('_step') || changed.has('open')) {
      this._focusNext()
    }
  }

  async start() {
    if (this.appState?.path?.page !== 'home') {
      fireEvent(this, 'nav', {path: ''})
      await new Promise(resolve => {
        window.setTimeout(resolve, 400)
      })
    }
    this._returnFocus = document.activeElement
    this._step = 0
    this.open = true
    window.addEventListener('keydown', this._boundKey, true)
    this._layout()
  }

  _finish() {
    this.open = false
    window.removeEventListener('keydown', this._boundKey, true)
    this.appState.updateSettings({racinesTourDone: true})
    this._returnFocus?.focus?.()
  }

  _go(delta) {
    const next = this._step + delta
    if (next >= TOUR_STEPS.length) {
      this._finish()
      return
    }
    this._step = Math.max(0, next)
    this._layout()
  }

  _layout() {
    if (!this.open) return
    const {target} = TOUR_STEPS[this._step]
    const el = target ? deepQuery(document, `[data-tour="${target}"]`) : null
    const r = el?.getBoundingClientRect()
    if (r && r.width > 0 && r.height > 0) {
      el.scrollIntoView?.({block: 'nearest'})
      const pad = 6
      const rr = el.getBoundingClientRect()
      this._rect = {
        left: rr.left - pad,
        top: rr.top - pad,
        width: rr.width + 2 * pad,
        height: rr.height + 2 * pad,
        right: rr.right + pad,
        bottom: rr.bottom + pad,
      }
    } else {
      this._rect = null
    }
  }

  async _focusNext() {
    if (!this.open) return
    await this.updateComplete
    this.renderRoot.querySelector('#next')?.focus()
  }

  // Escape skips the tour, the arrows move between the steps, and Tab stays
  // in the bubble
  _handleKey(e) {
    if (!this.open) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      this._finish()
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      this._go(1)
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      this._go(-1)
    } else if (e.key === 'Tab') {
      const buttons = [...this.renderRoot.querySelectorAll('.actions [data-f]')]
      const i = buttons.indexOf(this.renderRoot.activeElement)
      e.preventDefault()
      const n = buttons.length
      const j = e.shiftKey ? (i - 1 + n) % n : (i + 1) % n
      buttons[j]?.focus()
    }
  }

  render() {
    if (!this.open) return ''
    const step = TOUR_STEPS[this._step]
    const pos = bubblePosition(
      this._rect,
      window.innerWidth,
      window.innerHeight
    )
    const last = this._step === TOUR_STEPS.length - 1
    return html`
      ${this._rect
        ? html`<div
            class="spot"
            style="left:${this._rect.left}px;top:${this._rect
              .top}px;width:${this._rect.width}px;height:${this._rect.height}px"
          ></div>`
        : html`<div class="shade"></div>`}
      <div
        class="bubble"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        style="left:${pos.left}px;top:${pos.top}px"
      >
        <p class="count">
          ${this._('Étape %s sur %s', this._step + 1, TOUR_STEPS.length)}
        </p>
        <h2 id="tour-title">${this._(step.title)}</h2>
        <p class="text" id="tour-text">${this._(step.text)}</p>
        <div class="dots" aria-hidden="true">
          ${TOUR_STEPS.map(
            (_, i) =>
              html`<span class="${i === this._step ? 'on' : ''}"></span>`
          )}
        </div>
        <div class="actions">
          <md-text-button data-f @click="${this._finish}"
            >${last
              ? this._('Fermer')
              : this._('Passer la visite')}</md-text-button
          >
          <span>
            ${this._step > 0
              ? html`<md-text-button data-f @click="${() => this._go(-1)}"
                  >${this._('Précédent')}</md-text-button
                >`
              : ''}
            <md-filled-button id="next" data-f @click="${() => this._go(1)}"
              >${last
                ? this._('Terminer')
                : this._('Suivant')}</md-filled-button
            >
          </span>
        </div>
      </div>
    `
  }
}

window.customElements.define('racines-tour', RacinesTour)
