/*
The places of the tree on the map: the calls to /api/racines/places/... and
the sentences about them. See docs/adr/0022.
*/

import {
  racinesDelete,
  racinesGet,
  racinesPost,
  racinesPut,
} from './RacinesApi.js'

const BASE = '/api/racines/places'
const one = handle => `${BASE}/location/${encodeURIComponent(handle)}`

// Put every place whose position is certain on the map: {placed, to_check}
export const locatePlaces = appState =>
  racinesPost(appState, `${BASE}/locate`, {}, {saving: false})

export const fetchPlacesToCheck = appState =>
  racinesGet(appState, `${BASE}/location`)

export const choosePosition = (appState, handle, {lat, long, label}) =>
  racinesPut(appState, one(handle), {lat, long, label})

export const leaveOffMap = (appState, handle) =>
  racinesDelete(appState, one(handle))

export const askAgain = (appState, handle) =>
  racinesPost(appState, `${one(handle)}/again`, {})

export const searchDirectory = (appState, text) =>
  racinesGet(appState, `${BASE}/directory?q=${encodeURIComponent(text)}`)

export function toCheckFr(n) {
  return n === 1 ? '1 lieu à vérifier' : `${n} lieux à vérifier`
}

export function placedFr(n) {
  return n === 1
    ? '1 lieu vient d’être placé sur la carte.'
    : `${n} lieux viennent d’être placés sur la carte.`
}

// « Paul MOREL, Marie DUBOIS et 4 autres personnes »
export function whoFr(place) {
  const names = place.people ?? []
  const more = (place.people_total ?? names.length) - names.length
  if (more > 0) {
    return `${names.join(', ')} et ${more} autre${
      more > 1 ? 's' : ''
    } personne${more > 1 ? 's' : ''}`
  }
  return names.length > 1
    ? `${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}`
    : names[0] ?? ''
}

// The value below which a share of the sorted numbers is
const quantile = (numbers, share) =>
  [...numbers].sort((a, b) => a - b)[Math.ceil((numbers.length - 1) * share)]

// Where most of the family lived, as [[west, south], [east, north]]: a cousin
// in Canada does not turn the map into a view of the ocean. Places much
// farther from the middle than three places out of four are left out.
export function mainBounds(places) {
  const points = places
    .map(p => [parseFloat(p.lat), parseFloat(p.long)])
    .filter(([lat, long]) => Number.isFinite(lat) && Number.isFinite(long))
  if (!points.length) return null
  const lat0 = quantile(
    points.map(p => p[0]),
    0.5
  )
  const long0 = quantile(
    points.map(p => p[1]),
    0.5
  )
  const shrink = Math.cos((lat0 * Math.PI) / 180)
  const distance = ([lat, long]) =>
    Math.hypot(lat - lat0, (long - long0) * shrink)
  const usual = quantile(points.map(distance), 0.75)
  const kept = points.filter(p => distance(p) <= Math.max(usual * 4, 0.5))
  const lats = kept.map(p => p[0])
  const longs = kept.map(p => p[1])
  return [
    [Math.min(...longs), Math.min(...lats)],
    [Math.max(...longs), Math.max(...lats)],
  ]
}
