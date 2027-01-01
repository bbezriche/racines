import {html, css, LitElement} from 'lit'
import '@material/web/dialog/dialog.js'
import '@material/web/iconbutton/icon-button.js'
import '@material/web/button/filled-tonal-button.js'
import {mdiLinkPlus, mdiPencil, mdiPlus} from '@mdi/js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'
import {linkParent, linkChild, linkSpouse} from '../util/familyLinks.js'
import {nameText, personName} from '../personName.js'
import {treeViewPath} from '../treeDefaults.js'
// RACINES: brothers and sisters, the « + » of each side, editing
import {
  RELATIONS,
  SIDES,
  availableRelations,
  linkSibling,
  requestEdit,
} from '../RacinesAddRelative.js'
import './GrampsjsFormNewPerson.js'
import './GrampsjsFormNewChild.js'
import './GrampsjsFormNewSpouse.js'
import './GrampsjsFormPersonRef.js'
import './GrampsjsFormSpouseRef.js'
import './GrampsjsFormChildRef.js'
import './GrampsjsIcon.js'

export class GrampsjsTreeChartAddPerson extends GrampsjsAppStateMixin(
  LitElement
) {
  static get styles() {
    return css`
      .relation-row {
        display: flex;
        align-items: center;
        padding: 4px 0;
      }
      .relation-row span {
        flex: 1;
      }
      /* RACINES */
      [slot='headline'] {
        text-wrap: balance;
      }
      .relation-row md-icon-button {
        margin-left: 4px;
      }
      h3 {
        margin: 24px 0 4px;
        font-size: 16px;
        font-weight: 500;
      }
      .legend {
        display: grid;
        grid-template-columns: auto 1fr;
        align-items: center;
        gap: 4px 8px;
        margin: 16px 0 0;
        font-size: 14px;
      }
    `
  }

  static get properties() {
    return {
      _pickerOpen: {type: Boolean},
      _formOpen: {type: Boolean},
      _personData: {type: Object},
      _relationship: {type: String},
      _mode: {type: String},
      // RACINES: the side of the card whose « + » was clicked, or ''
      _side: {type: String},
    }
  }

  constructor() {
    super()
    this._pickerOpen = false
    this._formOpen = false
    this._personData = null
    this._relationship = ''
    this._mode = ''
    this._side = ''
  }

  // RACINES: `side` is the side of the card whose small « + » was clicked. A
  // single choice opens its form at once.
  open(personData, side = '') {
    this._personData = personData
    this._side = side
    const relations = availableRelations(personData, side)
    if (side && relations.length === 1) {
      this._selectRelationship(relations[0], 'new')
    } else {
      this._pickerOpen = true
    }
  }

  // RACINES: the page of the person, ready to be edited
  _editPerson() {
    const grampsId = this._personData.gramps_id
    this._pickerOpen = false
    requestEdit(grampsId)
    fireEvent(this, 'nav', {path: `person/${grampsId}`})
  }

  _selectRelationship(relationship, mode) {
    this._relationship = relationship
    this._mode = mode
    // RACINES: the form of a father or a sister starts with the right gender.
    // Kept here so that rendering again does not undo what was typed.
    this._newPerson = {
      _class: 'Person',
      gender: RELATIONS[relationship].gender ?? 2,
      citation_list: [],
    }
    this._pickerOpen = false
    this._formOpen = true
  }

  // RACINES: `person` is the full data of an existing person
  async _dispatch(handle, frel, mrel, relType, person = {handle}) {
    const personData = this._personData
    let result
    if (this._relationship === 'father' || this._relationship === 'mother') {
      result = await linkParent(
        this.appState,
        personData,
        handle,
        this._relationship
      )
    } else if (this._relationship === 'child') {
      result = await linkChild(this.appState, personData, handle, frel, mrel)
    } else if (this._relationship === 'spouse') {
      result = await linkSpouse(this.appState, personData, handle, relType)
    } else {
      result = await linkSibling(this.appState, personData, person)
    }
    if (result && 'error' in result) {
      fireEvent(this, 'grampsjs:error', {message: result.error})
      return false
    }
    return true
  }

  async _handleExistingPersonSave(e) {
    const handle = e.detail.data?.ref
    this._formOpen = false
    if (!handle) {
      this._reset()
      return
    }
    // RACINES: for their parents, and for their name in the message
    const fetched = await this.appState.apiGet(
      `/api/people/${handle}?extend=primary_parent_family`
    )
    if ('error' in fetched) {
      fireEvent(this, 'grampsjs:error', {message: fetched.error})
    }
    const ok =
      'data' in fetched &&
      (await this._dispatch(
        handle,
        e.detail.data?.frel,
        e.detail.data?.mrel,
        e.detail.data?.type,
        fetched.data
      ))
    if (ok) {
      this._announce(personName(fetched.data), fetched.data.gramps_id)
      this._reset()
    } else {
      this._pickerOpen = true
      this._relationship = ''
      this._mode = ''
    }
  }

  async _handleNewPersonSave(e) {
    const {processedData, frel, mrel, relType} = e.detail.data
    const createResult = await this.appState.apiPost(
      '/api/objects/',
      processedData,
      {dbChanged: false}
    )
    this._formOpen = false
    if ('error' in createResult) {
      fireEvent(this, 'grampsjs:error', {message: createResult.error})
      // Reopen picker so user can retry with a different option
      this._pickerOpen = true
      this._relationship = ''
      this._mode = ''
      return
    }
    const handle = processedData.find(o => o._class === 'Person')?.handle
    if (handle) {
      const ok = await this._dispatch(handle, frel, mrel, relType)
      if (!ok) {
        // Person created but link failed; refresh so the orphan is visible.
        fireEvent(this, 'db:changed')
        this._pickerOpen = true
        this._relationship = ''
        this._mode = ''
        return
      }
      // RACINES
      this._announce(
        nameText(processedData.find(o => o._class === 'Person').primary_name),
        createResult.data?.find(obj => obj.new?._class === 'Person')?.new
          .gramps_id
      )
    }
    this._reset()
  }

  // RACINES: not every chart shows every relative, so a message says that
  // they were added, and its button shows them among their family
  _announce(name, grampsId) {
    fireEvent(this, 'grampsjs:notification', {
      message: this._(RELATIONS[this._relationship].done, name),
      timeout: 10000,
      ...(grampsId && {
        action: {
          label: this._('Voir dans l’arbre'),
          handler: () =>
            fireEvent(this, 'nav', {
              path: treeViewPath('relationship', grampsId),
            }),
        },
      }),
    })
  }

  _reset() {
    this._personData = null
    this._relationship = ''
    this._mode = ''
  }

  _cancelForm() {
    this._formOpen = false
    // RACINES: a form opened at once has no window to go back to
    if (
      this._side &&
      availableRelations(this._personData, this._side).length === 1
    ) {
      this._reset()
      return
    }
    this._pickerOpen = true
    this._relationship = ''
    this._mode = ''
  }

  _renderRelationRow(label, relationship) {
    return html`
      <div class="relation-row">
        <span>${label}</span>
        <!-- RACINES: names for the two buttons, explained below the list -->
        <md-icon-button
          aria-label="${label} : ${this._('une personne déjà dans l’arbre')}"
          title="${this._('une personne déjà dans l’arbre')}"
          @click="${() => this._selectRelationship(relationship, 'link')}"
        >
          <grampsjs-icon
            path="${mdiLinkPlus}"
            color="var(--mdc-theme-secondary)"
          ></grampsjs-icon>
        </md-icon-button>
        <md-icon-button
          aria-label="${label} : ${this._('une nouvelle personne')}"
          title="${this._('une nouvelle personne')}"
          @click="${() => this._selectRelationship(relationship, 'new')}"
        >
          <grampsjs-icon
            path="${mdiPlus}"
            color="var(--mdc-theme-secondary)"
          ></grampsjs-icon>
        </md-icon-button>
      </div>
    `
  }

  // RACINES: with every relation or those of one side
  _renderPickerDialog() {
    const relations = availableRelations(this._personData, this._side)
    const name = personName(this._personData)

    return html`
      <md-dialog
        ?open="${this._pickerOpen}"
        @closed="${() => {
          this._pickerOpen = false
          if (!this._formOpen) {
            this._reset()
          }
        }}"
      >
        <div slot="headline">
          ${this._side
            ? this._(
                SIDES[this._side].label,
                this._personData?.profile?.name_given || name
              )
            : name}
        </div>
        <div slot="content">
          ${this._side
            ? ''
            : html`
                <md-filled-tonal-button
                  id="edit-person"
                  @click="${this._editPerson}"
                >
                  <grampsjs-icon
                    slot="icon"
                    path="${mdiPencil}"
                    color="currentColor"
                  ></grampsjs-icon>
                  ${this._('Modifier la fiche')}
                </md-filled-tonal-button>
                <h3>${this._('Ajouter à sa famille')}</h3>
              `}
          ${relations.map(relation =>
            this._renderRelationRow(this._(RELATIONS[relation].label), relation)
          )}
          <div class="legend">
            <grampsjs-icon
              path="${mdiPlus}"
              color="var(--mdc-theme-secondary)"
            ></grampsjs-icon>
            <span>${this._('une nouvelle personne')}</span>
            <grampsjs-icon
              path="${mdiLinkPlus}"
              color="var(--mdc-theme-secondary)"
            ></grampsjs-icon>
            <span>${this._('une personne déjà dans l’arbre')}</span>
          </div>
        </div>
      </md-dialog>
    `
  }

  _renderFormDialog() {
    if (!this._formOpen) {
      return ''
    }

    const isChild = this._relationship === 'child'
    const isNew = this._mode === 'new'
    // RACINES: « Ajouter une sœur », rather than « Ajouter une personne »
    const title = this._(RELATIONS[this._relationship].title)

    if (isNew && isChild) {
      return html`
        <grampsjs-form-new-child
          @object:save="${this._handleNewPersonSave}"
          @object:cancel="${this._cancelForm}"
          .appState="${this.appState}"
          dialogTitle="${title}"
          .data="${this._newPerson}"
        ></grampsjs-form-new-child>
      `
    }

    if (!isNew && isChild) {
      return html`
        <grampsjs-form-childref
          noPrivate
          @object:save="${this._handleExistingPersonSave}"
          @object:cancel="${this._cancelForm}"
          .appState="${this.appState}"
          dialogTitle="${title}"
        ></grampsjs-form-childref>
      `
    }

    const isSpouse = this._relationship === 'spouse'

    if (isNew) {
      return isSpouse
        ? html`
            <grampsjs-form-new-spouse
              @object:save="${this._handleNewPersonSave}"
              @object:cancel="${this._cancelForm}"
              .appState="${this.appState}"
              dialogTitle="${title}"
              .data="${this._newPerson}"
            ></grampsjs-form-new-spouse>
          `
        : html`
            <grampsjs-form-new-person
              @object:save="${this._handleNewPersonSave}"
              @object:cancel="${this._cancelForm}"
              .appState="${this.appState}"
              dialogTitle="${title}"
              .data="${this._newPerson}"
            ></grampsjs-form-new-person>
          `
    }

    return isSpouse
      ? html`
          <grampsjs-form-spouseref
            @object:save="${this._handleExistingPersonSave}"
            @object:cancel="${this._cancelForm}"
            .appState="${this.appState}"
            dialogTitle="${title}"
          ></grampsjs-form-spouseref>
        `
      : html`
          <grampsjs-form-personref
            @object:save="${this._handleExistingPersonSave}"
            @object:cancel="${this._cancelForm}"
            .appState="${this.appState}"
            dialogTitle="${title}"
          ></grampsjs-form-personref>
        `
  }

  render() {
    return html`${this._renderPickerDialog()} ${this._renderFormDialog()}`
  }
}

window.customElements.define(
  'grampsjs-tree-chart-add-person',
  GrampsjsTreeChartAddPerson
)
