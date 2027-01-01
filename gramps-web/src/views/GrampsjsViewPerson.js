import {html} from 'lit'

import {GrampsjsViewObject} from './GrampsjsViewObject.js'
import {fireEvent} from '../util.js'
import '../components/GrampsjsPerson.js'
// RACINES: « Modifier la fiche » from the tree
import {takeEditRequest} from '../RacinesAddRelative.js'
// RACINES: « Supprimer cette personne »
import '../RacinesDeletePerson.js'

export class GrampsjsViewPerson extends GrampsjsViewObject {
  static get properties() {
    return {
      homePersonDetails: {type: Object},
      _timelineData: {type: Array},
      _timelineLoading: {type: Boolean},
    }
  }

  constructor() {
    super()
    this.homePersonDetails = {}
    this._className = 'person'
    this._timelineData = []
    this._timelineLoading = false
    this._boundHandleTimelineNeeded = this._handleTimelineNeeded.bind(this)
  }

  connectedCallback() {
    super.connectedCallback()
    this.addEventListener(
      'person:timeline-needed',
      this._boundHandleTimelineNeeded
    )
  }

  disconnectedCallback() {
    this.removeEventListener(
      'person:timeline-needed',
      this._boundHandleTimelineNeeded
    )
    super.disconnectedCallback()
  }

  // RACINES: opens ready to be edited when asked from the tree
  updated(changed) {
    super.updated(changed)
    if (
      this.active &&
      this.grampsId &&
      this._data?.gramps_id === this.grampsId &&
      takeEditRequest(this.grampsId) &&
      this.canEdit &&
      !this.edit
    ) {
      this._activateEditMode()
    }
  }

  // RACINES: the bin of the bar asks with the same window as the button
  _checkDelete(e) {
    if (!this.active || !e.detail) return
    e.detail.handled = true
    this._askDelete()
  }

  _askDelete() {
    const {handle, gramps_id: grampsId} = this._data ?? {}
    if (!handle) return
    this.renderRoot.querySelector('racines-delete-person').open({
      handle,
      grampsId,
      // As in `_deleteSelf`: nothing may still show the person
      leave: async () => {
        fireEvent(this, 'edit-mode:off', {})
        this.grampsId = ''
        this._data = {}
        await this._renderComplete()
        fireEvent(this, 'nav', {path: this._pathAfterDelete})
      },
    })
  }

  _clearData() {
    super._clearData()
    this._timelineData = []
    this._timelineLoading = false
  }

  _handleTimelineNeeded() {
    if (!this._timelineData.length && !this._timelineLoading) {
      this._fetchTimeline()
    }
  }

  _fetchTimeline() {
    const handle = this._data?.handle
    if (!handle) return
    this._timelineLoading = true
    const url = `/api/people/${handle}/timeline?locale=${
      this.appState.i18n.lang || 'en'
    }&precision=1`
    this.appState.apiGet(url).then(result => {
      this._timelineLoading = false
      if ('data' in result) {
        this._timelineData = result.data
      } else if ('error' in result) {
        fireEvent(this, 'grampsjs:error', {message: result.error})
      }
    })
  }

  getUrl() {
    return `/api/people/?gramps_id=${this.grampsId}&locale=${
      this.appState.i18n.lang || 'en'
    }&profile=all&backlinks=true&extend=all&precision=1`
  }

  renderElement() {
    return html`
      <grampsjs-person
        .data=${this._data}
        .appState="${this.appState}"
        .actions="${this.renderActions()}"
        .homePersonDetails=${this.homePersonDetails}
        .timelineData=${this._timelineData}
        ?edit="${this.edit}"
        ?canEdit="${this.canEdit}"
        @racines:delete-person="${this._askDelete}"
      ></grampsjs-person>
      <racines-delete-person
        .appState="${this.appState}"
      ></racines-delete-person>
    `
  }
}

window.customElements.define('grampsjs-view-person', GrampsjsViewPerson)
