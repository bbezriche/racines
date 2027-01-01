/*
The menu of a bubble, opened with a right click (or the menu key of the
keyboard, or a long press): its colour, what it says of the person, what all
the bubbles show, and the deletion of the person. See docs/adr/0023.

A screen with bubbles has one <racines-bubble-tools> and gives it the
`racines:bubble-menu` events of its charts. `people` are those of the charts,
for the example of the bubbles; without it, that window is not offered.
*/

import {html, css, LitElement} from 'lit'
import '@material/web/dialog/dialog.js'
import '@material/web/button/filled-button.js'
import {
  mdiAccountDetails,
  mdiCheck,
  mdiDeleteOutline,
  mdiPencil,
  mdiTextBoxCheckOutline,
} from '@mdi/js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from './SharedStyles.js'
import './components/GrampsjsIcon.js'
import {BUBBLE_COLORS, certifiedColor} from './RacinesBubbleColors.js'
import {
  BubbleController,
  bubbleColor,
  setBubbleColor,
} from './RacinesBubbles.js'
import './RacinesBubbleContent.js'
import './RacinesBubbleEditor.js'
import './RacinesDeletePerson.js'
import {fireEvent} from './util.js'

const MARGIN = 8

// Where a menu of `width` × `height` opens for a click at `x`, `y`: to the
// right and below, unless there is no room
export function menuPlace({x, y}, {width, height}, view) {
  const fit = (at, size, room) =>
    Math.max(MARGIN, at + size + MARGIN > room ? room - size - MARGIN : at)
  return {x: fit(x, width, view.width), y: fit(y, height, view.height)}
}

class RacinesBubbleTools extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        #menu {
          position: fixed;
          inset: auto;
          box-sizing: border-box;
          width: 352px;
          max-width: calc(100vw - 16px);
          max-height: calc(100vh - 16px);
          overflow-y: auto;
          margin: 0;
          padding: 10px 8px 8px;
          border: 1px solid var(--md-sys-color-outline-variant);
          border-radius: 16px;
          background-color: var(--md-sys-color-surface-container-high);
          color: var(--md-sys-color-on-surface);
          box-shadow: var(--racines-shadow-3);
          font-size: 16px;
        }

        /* It has the focus only until an arrow key is pressed */
        #menu:focus {
          outline: none;
        }

        .name {
          margin: 0 8px 6px;
          font-size: 17px;
          font-weight: var(--grampsjs-font-weight-heading);
          overflow-wrap: anywhere;
        }

        .title {
          margin: 0 8px 6px;
          font-size: 14px;
          color: var(--racines-muted-color);
        }

        .colors {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 2px;
          margin-bottom: 8px;
          padding-bottom: 8px;
          border-bottom: 1px solid var(--md-sys-color-outline-variant);
        }

        button {
          border: none;
          background: none;
          color: inherit;
          font: inherit;
          cursor: pointer;
          border-radius: 10px;
        }

        button:hover {
          background-color: var(--grampsjs-body-font-color-10);
        }

        button:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: -3px;
        }

        .color {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 4px;
          min-height: 62px;
          padding: 6px 2px;
          font-size: 13px;
        }

        .swatch {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 40px;
          height: 28px;
          box-sizing: border-box;
          border: 2px solid;
          border-radius: 8px;
        }

        .color[aria-checked='true'] {
          font-weight: var(--grampsjs-font-weight-medium);
        }

        .item {
          display: flex;
          align-items: center;
          gap: 12px;
          width: 100%;
          min-height: 46px;
          padding: 6px 10px;
          text-align: left;
        }

        .item grampsjs-icon {
          flex: none;
        }

        .danger {
          color: var(--racines-danger-color);
        }

        [role='separator'] {
          margin: 6px 8px;
          border-top: 1px solid var(--md-sys-color-outline-variant);
        }

        #content {
          width: min(660px, calc(100vw - 32px));
          max-width: 660px;
        }

        .hint {
          margin: 0 0 12px;
          font-size: 15px;
          color: var(--racines-muted-color);
        }
      `,
    ]
  }

  static get properties() {
    return {
      // The people fetched for the charts
      people: {attribute: false},
      // For the screen behind, see `open` of <racines-delete-person>
      undoPath: {type: String},
      leave: {attribute: false},
      nameDisplayFormat: {type: String},
      _target: {state: true},
      _contentOpen: {state: true},
      _contentPerson: {state: true},
    }
  }

  constructor() {
    super()
    this.people = null
    this.nameDisplayFormat = undefined
    this.undoPath = undefined
    this.leave = undefined
    // {handle, grampsId, name, x, y} while the menu is open
    this._target = null
    this._contentOpen = false
    this._contentPerson = null
    this._bubbles = new BubbleController(this)
    this._dismiss = e => {
      const menu = this.renderRoot.getElementById('menu')
      if (menu && !e.composedPath().includes(menu)) this.close()
    }
    this._close = () => this.close()
    this._key = e => this._handleKey(e)
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    this.close()
  }

  // Opens the menu for a `racines:bubble-menu` event; `name` is how the screen
  // calls the person
  async open(event, name) {
    event.preventDefault()
    this.close()
    // Where the focus goes back to
    this._opener = event.composedPath()[0]
    this._target = {...event.detail, name}
    window.addEventListener('pointerdown', this._dismiss, true)
    window.addEventListener('wheel', this._dismiss, true)
    window.addEventListener('resize', this._close)
    window.addEventListener('blur', this._close)
    window.addEventListener('keydown', this._key, true)
    await this.updateComplete
    const menu = this.renderRoot.getElementById('menu')
    if (!menu) return
    // In the top layer, above the bars of the screen
    menu.showPopover?.()
    const place = menuPlace(event.detail, menu.getBoundingClientRect(), {
      width: window.innerWidth,
      height: window.innerHeight,
    })
    menu.style.left = `${place.x}px`
    menu.style.top = `${place.y}px`
    menu.focus()
  }

  close() {
    window.removeEventListener('pointerdown', this._dismiss, true)
    window.removeEventListener('wheel', this._dismiss, true)
    window.removeEventListener('resize', this._close)
    window.removeEventListener('blur', this._close)
    window.removeEventListener('keydown', this._key, true)
    this._target = null
  }

  get _canEdit() {
    return Boolean(this.appState?.permissions?.canEdit)
  }

  render() {
    return html`
      ${this._target ? this._renderMenu() : ''} ${this._renderContent()}
      <racines-bubble-editor
        id="editor"
        .appState="${this.appState}"
      ></racines-bubble-editor>
      <racines-delete-person
        id="delete"
        .appState="${this.appState}"
      ></racines-delete-person>
    `
  }

  _renderMenu() {
    const {name} = this._target
    return html`
      <div
        id="menu"
        popover="manual"
        role="menu"
        tabindex="-1"
        aria-label="${name}"
        @contextmenu="${e => e.preventDefault()}"
      >
        <p class="name">${name}</p>
        ${this._canEdit
          ? html`
              ${this._renderColors()}
              ${this._renderItem(
                'edit',
                mdiPencil,
                this._('Modifier ce que dit la bulle'),
                () => this._edit()
              )}
            `
          : ''}
        ${this.people
          ? this._renderItem(
              'choose-content',
              mdiTextBoxCheckOutline,
              this._('Choisir ce que les bulles affichent'),
              () => this._chooseContent()
            )
          : ''}
        ${this._renderItem(
          'page',
          mdiAccountDetails,
          this._('Ouvrir la fiche complète'),
          () => this._openPage()
        )}
        ${this._canEdit
          ? html`<div role="separator"></div>
              ${this._renderItem(
                'remove',
                mdiDeleteOutline,
                this._('Supprimer cette personne'),
                () => this._remove(),
                'danger'
              )}`
          : ''}
      </div>
    `
  }

  _renderColors() {
    const selected = bubbleColor(this._target.handle)
    // The colour of the certified people is not offered: a bubble would pass
    // for certified
    const taken = certifiedColor(this.appState?.settings)
    const choices = [
      [
        '',
        this._('D’origine'),
        'grampsjs-chart-person-box',
        'md-sys-color-outline',
      ],
      ...Object.entries(BUBBLE_COLORS)
        .filter(([key]) => key !== taken || key === selected)
        .map(([key, {label}]) => [
          key,
          this._(label),
          `racines-bubble-${key}-card`,
          `racines-bubble-${key}-border`,
        ]),
    ]
    return html`
      <p class="title" id="color-title">${this._('Couleur de la bulle')}</p>
      <div class="colors" role="group" aria-labelledby="color-title">
        ${choices.map(
          ([key, label, card, border]) => html`<button
            class="color"
            role="menuitemradio"
            tabindex="-1"
            aria-checked="${key === selected ? 'true' : 'false'}"
            data-color="${key}"
            @click="${() => this._color(key)}"
          >
            <span
              class="swatch"
              style="background:var(--${card});border-color:var(--${border})"
              >${key === selected
                ? html`<grampsjs-icon
                    path="${mdiCheck}"
                    color="var(--md-sys-color-on-surface)"
                    height="20"
                    width="20"
                  ></grampsjs-icon>`
                : ''}</span
            >
            ${label}
          </button>`
        )}
      </div>
    `
  }

  _renderItem(id, path, label, run, kind = '') {
    return html`<button
      id="${id}"
      class="item ${kind}"
      role="menuitem"
      tabindex="-1"
      @click="${run}"
    >
      <grampsjs-icon path="${path}" color="currentColor"></grampsjs-icon>
      <span>${label}</span>
    </button>`
  }

  _renderContent() {
    return html`
      <md-dialog
        id="content"
        ?open="${this._contentOpen}"
        @closed="${e => {
          if (e.target === e.currentTarget) this._contentOpen = false
        }}"
      >
        <div slot="headline">${this._('Ce que les bulles affichent')}</div>
        <div slot="content">
          <p class="hint">
            ${this._(
              'Ce choix vaut pour toutes les bulles de l’arbre. Le nom est toujours là.'
            )}
          </p>
          ${this._contentPerson
            ? html`<racines-bubble-content
                .appState="${this.appState}"
                .person="${this._contentPerson}"
                .nameDisplayFormat="${this.nameDisplayFormat}"
              ></racines-bubble-content>`
            : ''}
        </div>
        <div slot="actions">
          <md-filled-button
            id="content-done"
            @click="${() => {
              this._contentOpen = false
            }}"
            >${this._('Terminé')}</md-filled-button
          >
        </div>
      </md-dialog>
    `
  }

  // --- The keyboard, as in any menu

  _handleKey(e) {
    const items = [
      ...this.renderRoot.querySelectorAll('#menu .color, #menu .item'),
    ]
    const at = items.indexOf(this.renderRoot.activeElement)
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault()
      e.stopPropagation()
      const opener = this._opener
      this.close()
      opener?.focus?.()
      return
    }
    const last = items.length - 1
    // The colours are in rows of four
    const colors = items.filter(item => item.matches('.color')).length
    const down = () => {
      if (at < 0) return 0
      if (at >= colors) return at === last ? 0 : at + 1
      return Math.min(at + 4, colors)
    }
    const up = () => {
      if (at <= 0) return last
      return at < colors ? (at < 4 ? last : at - 4) : at - 1
    }
    const moves = {
      ArrowDown: down,
      ArrowUp: up,
      ArrowRight: () => (at < 0 || at === last ? 0 : at + 1),
      ArrowLeft: () => (at <= 0 ? last : at - 1),
      Home: () => 0,
      End: () => last,
    }
    if (moves[e.key]) {
      e.preventDefault()
      e.stopPropagation()
      items[moves[e.key]()]?.focus()
    }
  }

  // --- What the menu does

  async _color(key) {
    const {handle} = this._target
    this.close()
    const {error} = await setBubbleColor(this.appState, handle, key)
    if (error) fireEvent(this, 'grampsjs:error', {message: error})
  }

  _edit() {
    const {handle, grampsId, name} = this._target
    this.close()
    this.renderRoot.getElementById('editor').open({handle, grampsId, name})
  }

  _chooseContent() {
    const {handle} = this._target
    this._contentPerson = this.people.find(p => p.handle === handle) ?? null
    this.close()
    this._contentOpen = true
  }

  _openPage() {
    const {grampsId} = this._target
    this.close()
    fireEvent(this, 'nav', {path: `person/${grampsId}`})
  }

  _remove() {
    const {handle, grampsId} = this._target
    this.close()
    const {undoPath, leave} = this
    this.renderRoot.getElementById('delete').open({
      handle,
      grampsId,
      undoPath,
      leave: next => leave?.({handle, grampsId, next}),
    })
  }
}

window.customElements.define('racines-bubble-tools', RacinesBubbleTools)
