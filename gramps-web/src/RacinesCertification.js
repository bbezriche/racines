/*
Certified people: « nous sommes sûrs à 100 % de ce que dit cette fiche ».

The server tells who is certified and what changed since (see
gramps_webapi/racines/certification.py). The answer is kept here once for the
charts, « Tout l'arbre » and the person's page, and asked again after each
change of the tree. See docs/adr/0020.
*/

import {racinesGet, racinesPost, racinesResult} from './RacinesApi.js'
import {fireEvent} from './util.js'

// The attribute that holds the certification, hidden from the lists: the page
// of the person shows it as a badge
export const CERTIFIED_ATTRIBUTE = 'Certifié'

export const CERTIFIED = 'certified'
export const TO_CHECK = 'to-check'

const CHANGED_EVENT = 'racines:certifications'

let people = {}
let appState = null
let request = 0

async function load() {
  request += 1
  const current = request
  const {data} = await racinesGet(appState, '/api/racines/certifications')
  // After an error, what was known stays on the screen
  if (current !== request || !data?.people) return
  people = data.people
  fireEvent(window, CHANGED_EVENT)
}

window.addEventListener('db:changed', () => {
  if (appState) load()
})

// {date, changed} for a certified person, or undefined
export function certificationOf(handle) {
  return Object.hasOwn(people, handle ?? '') ? people[handle] : undefined
}

// CERTIFIED, TO_CHECK when something changed since, or an empty string
export function certificationState(handle) {
  const certification = certificationOf(handle)
  if (!certification) return ''
  return certification.changed?.length ? TO_CHECK : CERTIFIED
}

// Certifies a person as they are now, or takes the certification away.
// Resolves to {data} or {error}.
export async function setCertified(state, handle, certified) {
  const url = `/api/racines/people/${handle}/certification`
  const options = {dbChanged: false}
  const result = racinesResult(
    await (certified
      ? state.apiPut(url, {}, options)
      : state.apiDelete(url, options)
    ).catch(e => ({error: e.message}))
  )
  if (!result.data) {
    return {error: result.error || 'La certification n’a pas été enregistrée.'}
  }
  const {[handle]: _before, ...others} = people
  const {certification} = result.data
  people = certification ? {...others, [handle]: certification} : others
  // An answer still on its way is older than this one
  request += 1
  fireEvent(window, CHANGED_EVENT)
  // The page of the person holds a copy of the fiche: it has to be read again
  fireEvent(window, 'db:changed')
  return result
}

// Certifies several people at once, or takes their certification away.
// Resolves to {data: {count}} or {error}.
export async function setAllCertified(state, handles, certified) {
  const result = await racinesPost(
    state,
    '/api/racines/certifications',
    {handles, certified},
    {dbChanged: false}
  )
  if (!result.data) {
    return {error: result.error || 'Les fiches n’ont pas été enregistrées.'}
  }
  // The charts, the pages and the certifications kept here are read again
  fireEvent(window, 'db:changed')
  return result
}

// Keeps a component up to date with the certifications
export class CertificationController {
  constructor(host) {
    this._host = host
    this._update = () => host.requestUpdate()
    host.addController(this)
  }

  hostConnected() {
    window.addEventListener(CHANGED_EVENT, this._update)
  }

  hostDisconnected() {
    window.removeEventListener(CHANGED_EVENT, this._update)
  }

  hostUpdate() {
    const state = this._host.appState
    if (!state?.apiGet) return
    const first = !appState
    appState = state
    if (first) load()
  }
}

// For the tests
export function resetCertifications() {
  people = {}
  appState = null
  request += 1
}

const CHANGED_TEXTS = {
  nom: 'le nom',
  naissance: 'la naissance',
  deces: 'le décès',
  parents: 'les parents',
  unions: 'le couple ou le mariage',
  evenements: 'un autre événement de sa vie',
}

// « la naissance, le décès et les parents »
export function changedText(changed) {
  const texts = (changed ?? []).map(key => CHANGED_TEXTS[key]).filter(Boolean)
  const last = texts.pop() ?? ''
  return texts.length ? `${texts.join(', ')} et ${last}` : last
}
