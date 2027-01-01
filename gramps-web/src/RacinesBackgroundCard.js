/*
« Fond de l'écran » in the settings: a colour, a wallpaper of Racines or a
photo of the user. A choice shows at once, behind the settings themselves, and
is kept in the settings of this device (racinesBackground).
*/

import {html, css, LitElement} from 'lit'
import '@material/web/button/filled-tonal-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/progress/circular-progress.js'
import {mdiCheck, mdiClose, mdiImagePlus} from '@mdi/js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from './SharedStyles.js'
import {racinesStyles} from './RacinesStyles.js'
import './components/GrampsjsIcon.js'
import {getCurrentTheme} from './theme.js'
import {
  BACKGROUND_COLORS,
  DEFAULT_BACKGROUND,
  PHOTO_POSITIONS,
  WALLPAPERS,
  applyRacinesBackground,
  cleanBackground,
  isDefaultBackground,
  resolveBackground,
  wallpaperUrl,
} from './RacinesBackground.js'
import {PhotoError, addPhoto, listPhotos, removePhoto} from './RacinesPhotos.js'

// The value of a choice among the radio buttons
export function choiceKey(choice) {
  const {kind, id} = cleanBackground(choice)
  return kind === 'custom' ? 'custom' : `${kind}:${id}`
}

class RacinesBackgroundCard extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      racinesStyles,
      css`
        :host {
          display: block;
          margin: 24px 0 32px 0;
        }

        .intro {
          margin: 0 0 20px 0;
        }

        fieldset {
          border: 0;
          margin: 0 0 28px 0;
          padding: 0;
          min-width: 0;
        }

        legend {
          padding: 0;
          margin: 0 0 12px 0;
          font-size: 17px;
          font-weight: var(--grampsjs-font-weight-medium);
        }

        .choices {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
          gap: 14px;
        }

        .choices.colors {
          grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
          gap: 12px;
        }

        .choice {
          position: relative;
          display: flex;
          flex-direction: column;
          gap: 6px;
          cursor: pointer;
          font-size: 16px;
          text-align: center;
        }

        /* the radio button is there for the keyboard and screen readers; its
           picture shows its state */
        .choice input[type='radio'] {
          position: absolute;
          top: 0;
          left: 0;
          width: 100%;
          height: 100%;
          margin: 0;
          opacity: 0;
          cursor: pointer;
        }

        .sample {
          position: relative;
          display: block;
          box-sizing: border-box;
          width: 100%;
          height: 96px;
          border-radius: 14px;
          border: 1px solid var(--md-sys-color-outline);
          background-size: cover;
          background-position: center;
        }

        .colors .sample {
          height: 56px;
        }

        .choice:hover .sample {
          box-shadow: var(--racines-shadow-2);
        }

        input:checked + .sample {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        input:focus-visible + .sample {
          outline: 3px solid var(--md-sys-color-on-surface);
          outline-offset: 2px;
        }

        input:checked ~ .name {
          font-weight: var(--grampsjs-font-weight-heading);
        }

        .tick {
          position: absolute;
          right: 6px;
          bottom: 6px;
          display: none;
          align-items: center;
          justify-content: center;
          width: 26px;
          height: 26px;
          border-radius: 50%;
          background-color: var(--md-sys-color-primary);
          color: var(--md-sys-color-on-primary);
        }

        input:checked + .sample .tick {
          display: flex;
        }

        .name {
          overflow-wrap: anywhere;
        }

        .rainbow {
          background-image: conic-gradient(
            from 90deg,
            #e57373,
            #ffd54f,
            #81c784,
            #4fc3f7,
            #9575cd,
            #e57373
          );
        }

        .choice input[type='color'] {
          position: absolute;
          top: 0;
          left: 0;
          width: 100%;
          height: 100%;
          padding: 0;
          border: 0;
          opacity: 0;
          cursor: pointer;
        }

        .photo {
          position: relative;
        }

        button.remove {
          position: absolute;
          top: 0;
          right: 0;
          display: flex;
          align-items: flex-start;
          justify-content: flex-end;
          width: 44px;
          height: 44px;
          padding: 6px;
          border: 0;
          background: none;
          cursor: pointer;
        }

        button.remove span {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 28px;
          height: 28px;
          border-radius: 50%;
          background-color: rgba(0, 0, 0, 0.72);
          color: #ffffff;
        }

        button.remove:focus-visible {
          outline: none;
        }

        button.remove:focus-visible span {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        .photos + .r-row,
        .positions {
          margin-top: 16px;
        }

        .positions {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 4px 20px;
        }

        .positions label {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          min-height: 44px;
          font-size: 16px;
          cursor: pointer;
        }

        .positions input {
          width: 20px;
          height: 20px;
          margin: 0;
        }

        input[type='file'] {
          display: none;
        }

        .message {
          margin: 12px 0 0 0;
          font-size: 16px;
        }

        .message.error {
          color: var(--racines-danger-color);
        }

        .message:empty {
          display: none;
        }
      `,
    ]
  }

  static get properties() {
    return {
      _photos: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _info: {state: true},
    }
  }

  constructor() {
    super()
    this._photos = []
    this._busy = false
    this._error = ''
    this._info = ''
    this._onSystemChange = () => this.requestUpdate()
  }

  connectedCallback() {
    super.connectedCallback()
    this._media = window.matchMedia('(prefers-color-scheme: dark)')
    this._media.addEventListener('change', this._onSystemChange)
    this._loadPhotos()
  }

  disconnectedCallback() {
    this._media?.removeEventListener('change', this._onSystemChange)
    super.disconnectedCallback()
  }

  get _choice() {
    return cleanBackground(this.appState?.settings?.racinesBackground)
  }

  get _isDark() {
    return getCurrentTheme(this.appState?.settings?.theme) === 'dark'
  }

  async _loadPhotos() {
    try {
      const photos = await listPhotos()
      this._photos = await Promise.all(
        photos.map(async photo => ({
          ...photo,
          thumbnailUrl: URL.createObjectURL(photo.thumbnail),
        }))
      )
    } catch (e) {
      // no database in this window: only the colours and the wallpapers
      this._photos = []
    }
  }

  render() {
    const theme = this._isDark ? 'dark' : 'light'
    const choice = this._choice
    const key = choiceKey(choice)
    return html`
      <section class="r-card" aria-labelledby="racines-background-title">
        <h2 class="r-h2" id="racines-background-title">
          ${this._('Fond de l’écran')}
        </h2>
        <p class="r-muted intro">
          ${this._(
            'Cliquez sur une couleur ou une image : elle s’affiche tout de suite derrière vos pages.'
          )}
        </p>

        <fieldset>
          <legend>${this._('Une couleur')}</legend>
          <div class="choices colors">
            ${Object.entries(BACKGROUND_COLORS).map(([id, color]) =>
              this._renderChoice({
                value: `color:${id}`,
                selected: key,
                label: this._(color.label),
                style: `background-color:${color[theme]}`,
                choose: () => this._choose({kind: 'color', id}),
              })
            )}
            ${this._renderCustom(choice)}
          </div>
        </fieldset>

        <fieldset>
          <legend>${this._('Une image de Racines')}</legend>
          <div class="choices">
            ${Object.entries(WALLPAPERS).map(([id, label]) =>
              this._renderChoice({
                value: `wallpaper:${id}`,
                selected: key,
                label: this._(label),
                style: `background-image:url(${wallpaperUrl(
                  id,
                  this._isDark,
                  true
                )})`,
                choose: () => this._choose({kind: 'wallpaper', id}),
              })
            )}
          </div>
        </fieldset>

        <fieldset>
          <legend>${this._('Une de vos photos')}</legend>
          ${this._renderPhotos(choice, key)}
        </fieldset>

        ${isDefaultBackground(choice)
          ? ''
          : html`<md-outlined-button
              id="reset"
              @click="${() => this._choose({...DEFAULT_BACKGROUND})}"
              >${this._('Remettre le fond d’origine')}</md-outlined-button
            >`}
      </section>
    `
  }

  _renderChoice({value, selected, label, style, choose}) {
    return html`
      <label class="choice">
        <input
          type="radio"
          name="background"
          value="${value}"
          .checked="${value === selected}"
          @change="${choose}"
        />
        <span class="sample" style="${style}">${this._renderTick()}</span>
        <span class="name">${label}</span>
      </label>
    `
  }

  // eslint-disable-next-line class-methods-use-this
  _renderTick() {
    return html`<span class="tick"
      ><grampsjs-icon
        path="${mdiCheck}"
        color="currentColor"
        height="18"
        width="18"
      ></grampsjs-icon
    ></span>`
  }

  // The colour picker of the browser lies over the sample
  _renderCustom(choice) {
    const chosen = choice.kind === 'custom'
    const current = resolveBackground(choice, this._isDark)
    return html`
      <label class="choice">
        <input
          type="color"
          aria-label="${this._('Choisir une autre couleur')}"
          .value="${chosen
            ? choice.color
            : current.surface ?? current.behind ?? '#ffffff'}"
          @input="${e =>
            this._preview({kind: 'custom', color: e.target.value})}"
          @change="${e =>
            this._choose({kind: 'custom', color: e.target.value})}"
        />
        <span
          class="sample ${chosen ? 'chosen' : 'rainbow'}"
          style="${chosen ? `background-color:${choice.color}` : ''}"
          >${chosen ? this._renderTick() : ''}</span
        >
        <span class="name">${this._('Autre couleur…')}</span>
      </label>
    `
  }

  _renderPhotos(choice, key) {
    return html`
      ${this._photos.length
        ? html`<div class="choices photos">
            ${this._photos.map(
              (photo, i) => html`<div class="photo">
                ${this._renderChoice({
                  value: `photo:${photo.id}`,
                  selected: key,
                  label: this._('Photo %s', i + 1),
                  style: `background-image:url(${photo.thumbnailUrl})`,
                  choose: () => this._choosePhoto(photo),
                })}
                <button
                  class="remove"
                  title="${this._('Retirer cette photo')}"
                  aria-label="${this._('Retirer la photo %s', i + 1)}"
                  @click="${() => this._removePhoto(photo)}"
                >
                  <span
                    ><grampsjs-icon
                      path="${mdiClose}"
                      color="currentColor"
                      height="18"
                      width="18"
                    ></grampsjs-icon
                  ></span>
                </button>
              </div>`
            )}
          </div>`
        : ''}
      ${choice.kind === 'photo'
        ? html`<div
            class="positions"
            role="radiogroup"
            aria-labelledby="position-label"
          >
            <span id="position-label"
              >${this._('Partie de la photo à garder :')}</span
            >
            ${Object.entries(PHOTO_POSITIONS).map(
              ([position, label]) => html`<label
                ><input
                  type="radio"
                  name="position"
                  value="${position}"
                  .checked="${position === choice.position}"
                  @change="${() => this._choose({...choice, position})}"
                />${this._(label)}</label
              >`
            )}
          </div>`
        : ''}
      <div class="r-row">
        <md-filled-tonal-button
          id="import"
          ?disabled="${this._busy}"
          @click="${() => this.renderRoot.getElementById('file').click()}"
        >
          ${this._busy
            ? html`<md-circular-progress
                slot="icon"
                indeterminate
                style="--md-circular-progress-size:24px"
              ></md-circular-progress>`
            : html`<grampsjs-icon
                slot="icon"
                path="${mdiImagePlus}"
                color="currentColor"
              ></grampsjs-icon>`}
          ${this._busy
            ? this._('Préparation de la photo…')
            : this._('Choisir une photo sur ce PC')}
        </md-filled-tonal-button>
        <input
          type="file"
          id="file"
          accept="image/*"
          @change="${this._handleFile}"
        />
      </div>
      <p class="message error" role="alert">${this._error}</p>
      <p class="message r-muted" role="status">${this._info}</p>
      <p class="message r-muted">
        ${this._(
          'Vos photos restent sur ce PC. Racines en garde une copie : l’original n’est pas modifié.'
        )}
      </p>
    `
  }

  // Shows a choice without keeping it, while the colour is being picked
  _preview(choice) {
    return applyRacinesBackground(
      document.documentElement,
      this._isDark,
      choice
    )
  }

  _choose(choice) {
    this._error = ''
    this._info = ''
    this._preview(choice)
    this.appState.updateSettings({racinesBackground: choice})
    this.requestUpdate()
  }

  _choosePhoto({id, tones}) {
    this._choose({kind: 'photo', id, tones, position: 'center'})
  }

  async _handleFile(e) {
    const [file] = e.target.files
    // the same file can be chosen again
    e.target.value = ''
    if (!file) return
    this._busy = true
    this._error = ''
    this._info = ''
    try {
      const photo = await addPhoto(file)
      await this._loadPhotos()
      this._choosePhoto(photo)
      if (photo.small) {
        this._info = this._(
          'Cette photo est petite : elle peut paraître floue en grand.'
        )
      }
    } catch (error) {
      this._error = this._(
        error instanceof PhotoError
          ? error.message
          : 'La photo n’a pas pu être ajoutée. Essayez avec une autre.'
      )
    } finally {
      this._busy = false
    }
  }

  async _removePhoto(photo) {
    const choice = this._choice
    // first another background: the picture on the screen is about to go
    if (choice.kind === 'photo' && choice.id === photo.id) {
      this._choose({...DEFAULT_BACKGROUND})
    }
    try {
      await removePhoto(photo.id)
      URL.revokeObjectURL(photo.thumbnailUrl)
      await this._loadPhotos()
    } catch (e) {
      this._error = this._('La photo n’a pas pu être retirée.')
    }
  }
}

window.customElements.define('racines-background-card', RacinesBackgroundCard)
