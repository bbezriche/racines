/*
What the bubbles of the tree show: the colour and the short text given to a
person, and the lines chosen for all the bubbles.

Colours and texts are attributes of the people (see
gramps_webapi/racines/bulles.py). The server gives them once for the charts and
« Tout l'arbre », and again after each change of the tree. The lines to show
are a setting of the program. See docs/adr/0023.
*/

import {BUBBLE_COLORS, plainColor} from './RacinesBubbleColors.js'
import {CERTIFIED, certificationState} from './RacinesCertification.js'
import {racinesGet, racinesPut} from './RacinesApi.js'
import {chartNameDisplayFormat, fireEvent} from './util.js'
import {displaySurname, leadingSurname} from './personName.js'
import {SYMBOL_SETS, SYMBOL_SET_DEFAULT} from './symbols.js'

// Hidden from the list of attributes: the bubbles show them
export const COLOR_ATTRIBUTE = 'Couleur de la bulle'
export const TEXT_ATTRIBUTE = 'Texte de la bulle'
// As in bulles.py
export const TEXT_MAX = 60

const CHANGED_EVENT = 'racines:bubbles'

let people = {}
let appState = null
let request = 0

async function load() {
  request += 1
  const current = request
  const {data} = await racinesGet(appState, '/api/racines/bubbles')
  // After an error, what was known stays on the screen
  if (current !== request || !data?.people) return
  people = data.people
  fireEvent(window, CHANGED_EVENT)
}

window.addEventListener('db:changed', () => {
  if (appState) load()
})

// {color, text, occupation}, each only when there is one
export function bubbleOf(handle) {
  return Object.hasOwn(people, handle ?? '') ? people[handle] : {}
}

// The key of the colour of a person in BUBBLE_COLORS, or ''
export function bubbleColor(handle) {
  const {color} = bubbleOf(handle)
  return color && Object.hasOwn(BUBBLE_COLORS, color) ? color : ''
}

// The key of the colour of a card: the one given to the person, else that of all
// the people who are not certified. '' for a certified person without a colour
// of their own: the charts know how to draw them.
export function cardColor(handle, settings) {
  return (
    bubbleColor(handle) ||
    (certificationState(handle) === CERTIFIED ? '' : plainColor(settings))
  )
}

// Asks the screen around `target` for the menu of a bubble. A screen that has
// one takes the event; on the others the right click stays as it is.
export function openBubbleMenu(target, event, {handle, grampsId}) {
  if (!handle || !grampsId) return
  const wish = new CustomEvent('racines:bubble-menu', {
    bubbles: true,
    composed: true,
    cancelable: true,
    detail: {handle, grampsId, x: event.clientX, y: event.clientY},
  })
  target.dispatchEvent(wish)
  if (!wish.defaultPrevented) return
  event.preventDefault()
  fireEvent(window, 'object:preview-hide')
}

// Gives a person a colour, or none with ''. It shows at once; an error puts
// the previous one back. Resolves to {data} or {error}.
export async function setBubbleColor(state, handle, color) {
  const before = bubbleOf(handle)
  const show = bubble => {
    people = {...people, [handle]: bubble}
    fireEvent(window, CHANGED_EVENT)
  }
  // An answer still on its way is older than this choice
  request += 1
  show({...before, color})
  const result = await racinesPut(
    state,
    `/api/racines/people/${handle}/bubble`,
    {color}
  )
  if (!result.data) {
    show({...bubbleOf(handle), color: before.color})
    return {error: result.error || 'La couleur n’a pas été enregistrée.'}
  }
  // The pages that hold a copy of the fiche have to read it again
  fireEvent(window, 'db:changed')
  return result
}

// Keeps a component up to date with the bubbles
export class BubbleController {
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
export function resetBubbles() {
  people = {}
  appState = null
  request += 1
}

// --- The lines of all the bubbles --------------------------------------------

// What can be shown under the name, in the order of the bubble
export const CONTENT_CHOICES = [
  {key: 'text', label: 'Le petit texte que vous avez écrit'},
  {key: 'birth', label: 'La date de naissance'},
  {key: 'birthPlace', label: 'Le lieu de naissance'},
  {key: 'death', label: 'La date de décès'},
  {key: 'deathPlace', label: 'Le lieu de décès'},
  {key: 'years', label: 'L’année seule, sans le jour ni le mois'},
  {key: 'occupation', label: 'La profession'},
]

export const DEFAULT_CONTENT = {
  text: true,
  birth: true,
  birthPlace: false,
  death: true,
  deathPlace: false,
  years: false,
  occupation: false,
}

export function bubbleContent(settings) {
  return {...DEFAULT_CONTENT, ...settings?.racinesBubbleContent}
}

const SHORT_WORDS = [
  [/^(vers|environ|estim|calcul)/i, 'v. '],
  [/^avant/i, 'av. '],
  [/^apr[èe]s/i, 'ap. '],
]

// « 12 juin 1978 » → « 1978 », « vers mai 1650 » → « v. 1650 », « entre 1640
// et 1650 » → « 1640/1650 », as on paper. A date without a year of our calendar
// stays as it is.
export function yearOnly(date) {
  const years = [...new Set((date ?? '').match(/(?<!\d)\d{3,4}(?!\d)/g))]
  if (!years.length) return date ?? ''
  const word = SHORT_WORDS.find(([pattern]) => pattern.test(date.trim()))
  return `${word?.[1] ?? ''}${years.slice(0, 2).join('/')}`
}

const FULL = {weight: 500}
const LIGHT = {weight: 350}

// The date of an event with its symbol, then its place: on the same line when
// both fit, else on the next one
function eventLines(event, symbol, {date, place, years}, fits) {
  const day = (date && event?.date) || ''
  const when = years ? yearOnly(day) : day
  // The town is enough: « Vienne, Isère, France » → « Vienne »
  const where = place
    ? (event?.place_name || event?.place || '').split(',')[0].trim()
    : ''
  if (!when && !where) return []
  const together = `${symbol} ${[when, where].filter(Boolean).join(', ')}`
  if (!when || !where || fits(together)) return [{text: together, ...LIGHT}]
  return [
    {text: `${symbol} ${when}`, ...LIGHT},
    {text: where, ...LIGHT, indent: 12},
  ]
}

// The lines of a bubble, as {text, weight, indent?, italic?}. `fits(text)`
// tells whether a text fits on one line.
export function bubbleLines(
  profile,
  {
    bubble = {},
    content = DEFAULT_CONTENT,
    nameDisplayFormat = chartNameDisplayFormat.surnameThenGiven,
    birthSymbol = SYMBOL_SETS[SYMBOL_SET_DEFAULT].birthSymbol,
    deathSymbol = SYMBOL_SETS[SYMBOL_SET_DEFAULT].deathSymbol,
    fits = () => true,
  } = {}
) {
  if (!profile) return []
  const {name_given: given, name_surname: surname} = profile
  const names =
    nameDisplayFormat === chartNameDisplayFormat.surnameThenGiven
      ? [leadingSurname(surname), given || '…']
      : [given || '…', displaySurname(surname) || '…']
  const {years} = content
  return [
    ...(given || surname ? names.map(text => ({text, ...FULL})) : []),
    ...(content.text && bubble.text
      ? [{text: bubble.text, ...LIGHT, italic: true}]
      : []),
    ...eventLines(
      profile.birth,
      birthSymbol,
      {date: content.birth, place: content.birthPlace, years},
      fits
    ),
    ...eventLines(
      profile.death,
      deathSymbol,
      {date: content.death, place: content.deathPlace, years},
      fits
    ),
    ...(content.occupation && bubble.occupation
      ? [{text: bubble.occupation, ...LIGHT}]
      : []),
  ]
}

// The height of the bubbles of a chart whose fullest one has `count` lines:
// that of Gramps Web up to four lines, then one line more each time
export const LINE_HEIGHT = 17
export const bubbleHeight = (count, base = 90) =>
  base + LINE_HEIGHT * Math.max(0, count - 4)
