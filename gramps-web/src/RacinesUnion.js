/*
The choices made while joining two trees: which people are the same. Pure
functions, used by the page « Réunir deux arbres ».

A pair is {first, second, sure, reasons_fr, choice}, `choice` being « same »,
« different » or « » (no answer yet: the two records stay apart).
*/

import {formatNumber} from './RacinesApi.js'

export const SAME = 'same'
export const DIFFERENT = 'different'

// The proposals of the server: the sure ones are joined unless she objects
export function startingPairs(proposals) {
  return (proposals ?? []).map(p => ({...p, choice: p.sure ? SAME : ''}))
}

const samePair = (a, b) =>
  a.first.handle === b.first.handle && a.second.handle === b.second.handle

export function choose(pairs, pair, choice) {
  return pairs.map(p => (samePair(p, pair) ? {...p, choice} : p))
}

// A pair she adds herself takes the place of those about the same people: a
// person cannot be two people of the other tree
export function addPair(pairs, first, second) {
  const rest = pairs.filter(
    p => p.first.handle !== first.handle && p.second.handle !== second.handle
  )
  return [
    {first, second, sure: true, added: true, choice: SAME, reasons_fr: []},
    ...rest,
  ]
}

export function joined(pairs) {
  return pairs.filter(p => p.choice === SAME)
}

export function unanswered(pairs) {
  return pairs.filter(p => p.choice === '')
}

export function pairHandles(pairs) {
  return joined(pairs).map(p => [p.first.handle, p.second.handle])
}

// The number of people in the new tree
export function unionSize(first, second, pairs) {
  return (first?.people ?? 0) + (second?.people ?? 0) - joined(pairs).length
}

// « 1 personne en commun », « 12 personnes en commun »
export function commonFr(count) {
  if (count === 0) return 'aucune personne en commun'
  return `${formatNumber(count)} ${
    count > 1 ? 'personnes' : 'personne'
  } en commun`
}
