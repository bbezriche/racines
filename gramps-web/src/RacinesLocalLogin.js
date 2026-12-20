/*
Racines — connexion automatique en mode local.

Le lanceur Windows de Racines injecte `window.__RACINES__ = {secret}` dans la
page qu'il sert. Le secret change à chaque démarrage ; la page l'échange contre
des jetons auprès de `POST /api/racines/local-login`, qui n'accepte que les
requêtes de la boucle locale. L'utilisatrice ne voit jamais d'écran de
connexion.
*/
import {html, css, LitElement} from 'lit'
import '@material/web/progress/circular-progress.js'

import {
  __APIHOST__,
  ACCESS_TOKEN_EXPIRY_MS,
  storeAuthToken,
  storeRefreshToken,
} from './api.js'
import {fireEvent} from './util.js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'

// Au-delà, on arrête de réessayer : sinon une erreur côté serveur ferait
// boucler la page entre connexion et rechargement.
export const MAX_AUTO_LOGINS = 3
export const AUTO_LOGIN_WINDOW_MS = 30 * 1000

export function getRacinesSecret() {
  const secret = window.__RACINES__?.secret
  return typeof secret === 'string' ? secret : ''
}

export function isRacinesLocal() {
  return getRacinesSecret() !== ''
}

export async function racinesLocalLogin(secret = getRacinesSecret()) {
  if (!secret) {
    return {error: 'Racines local mode is not active'}
  }
  try {
    const resp = await fetch(`${__APIHOST__}/api/racines/local-login`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({secret}),
    })
    if (resp.status !== 200) {
      return {error: `Error ${resp.status}`}
    }
    const data = await resp.json()
    if (!data?.access_token || !data?.refresh_token) {
      return {error: 'Tokens missing in response'}
    }
    storeAuthToken(data.access_token, Date.now() + ACCESS_TOKEN_EXPIRY_MS)
    storeRefreshToken(data.refresh_token)
    return {}
  } catch (error) {
    return {error: error.message}
  }
}

let inFlight = null
let attempts = []

// Une seule connexion à la fois, et pas plus de MAX_AUTO_LOGINS par fenêtre
// de AUTO_LOGIN_WINDOW_MS.
export function racinesEnsureLoggedIn(now = Date.now()) {
  if (inFlight) {
    return inFlight
  }
  attempts = attempts.filter(t => now - t < AUTO_LOGIN_WINDOW_MS)
  if (attempts.length >= MAX_AUTO_LOGINS) {
    return Promise.resolve({error: 'Too many automatic logins'})
  }
  attempts.push(now)
  inFlight = racinesLocalLogin().finally(() => {
    inFlight = null
  })
  return inFlight
}

export function resetRacinesLoginAttempts() {
  attempts = []
  inFlight = null
}

// Remplace l'écran de connexion en mode local : se reconnecte seule puis
// émet `racines:logged-in`, ou affiche un message simple en cas d'échec.
export class RacinesAutoLogin extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return css`
      :host {
        display: flex;
        min-height: 100vh;
        align-items: center;
        justify-content: center;
        padding: 24px;
        box-sizing: border-box;
        font-size: 18px;
        line-height: 1.5;
        text-align: center;
      }
      p {
        max-width: 32em;
      }
    `
  }

  static get properties() {
    return {
      _failed: {type: Boolean, state: true},
    }
  }

  constructor() {
    super()
    this._failed = false
  }

  connectedCallback() {
    super.connectedCallback()
    this._login()
  }

  async _login() {
    const result = await racinesEnsureLoggedIn()
    if (result.error) {
      this._failed = true
      return
    }
    fireEvent(this, 'racines:logged-in')
  }

  render() {
    if (this._failed) {
      return html`<p role="alert">
        ${this._(
          'Racines could not open your family tree. Close this window and open Racines again. If the problem persists, call for help.'
        )}
      </p>`
    }
    return html`<md-circular-progress
      indeterminate
      aria-label="${this._('Opening Racines…')}"
    ></md-circular-progress>`
  }
}

customElements.define('racines-auto-login', RacinesAutoLogin)
