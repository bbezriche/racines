/*
What the charts need to draw the bubbles as chosen: their colour, their lines
and their height. Shared by the tree charts and the relationship chart, whose
components have `appState`, `data` and `nameDisplayFormat`.
*/

import {getImageUrl} from './charts/util.js'
import {fitsCard} from './charts/personCard.js'
import {showTreePhotos} from './RacinesApi.js'
import {getSymbols} from './symbols.js'
import {
  BubbleController,
  cardColor,
  bubbleContent,
  bubbleHeight,
  bubbleLines,
  bubbleOf,
} from './RacinesBubbles.js'

export class BubbleCards {
  constructor(host) {
    this._host = host
    this._controller = new BubbleController(host)
    this._height = 0
  }

  _hasPhoto(person) {
    return (
      showTreePhotos(this._host.appState.settings) &&
      Boolean(getImageUrl(person, 100))
    )
  }

  // The lines of the bubble of a person, as fetched for the charts
  lines(person) {
    const {appState, nameDisplayFormat} = this._host
    const photo = this._hasPhoto(person)
    return bubbleLines(person?.profile, {
      bubble: bubbleOf(person?.handle),
      content: bubbleContent(appState.settings),
      nameDisplayFormat: nameDisplayFormat || undefined,
      ...getSymbols(appState.settings, s => this._host._(s)),
      fits: text => fitsCard(text, {photo}),
    })
  }

  // The height of all the bubbles, as `heightChanged` last found it
  get height() {
    return this._height
  }

  // Works out the height from the fullest bubble, and tells whether it is
  // another one: the chart then has to be laid out again
  heightChanged() {
    const count = (this._host.data ?? []).reduce(
      (most, person) => Math.max(most, this.lines(person).length),
      0
    )
    const before = this._height
    this._height = bubbleHeight(count)
    return this._height !== before
  }

  // For `chartOptions()`, whose nodes have a `person` and a `handle`
  get options() {
    return {
      lines: d => this.lines(d.person),
      color: d => cardColor(d.handle, this._host.appState.settings),
    }
  }
}
