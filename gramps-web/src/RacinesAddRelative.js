/*
Adding someone to the family of a person of the tree: who can be added, what
each « + » of a card offers, and how brothers and sisters are linked.
See docs/adr/0017.
*/

import {toWritableObject} from './util.js'

const MALE = 1
const FEMALE = 0

// The people one can add to the family of a person. `gender` fills in the
// form of a new person.
export const RELATIONS = {
  father: {
    label: 'Père',
    title: 'Ajouter le père',
    done: 'Père ajouté : %s',
    gender: MALE,
  },
  mother: {
    label: 'Mère',
    title: 'Ajouter la mère',
    done: 'Mère ajoutée : %s',
    gender: FEMALE,
  },
  brother: {
    label: 'Frère',
    title: 'Ajouter un frère',
    done: 'Frère ajouté : %s',
    gender: MALE,
  },
  sister: {
    label: 'Sœur',
    title: 'Ajouter une sœur',
    done: 'Sœur ajoutée : %s',
    gender: FEMALE,
  },
  spouse: {
    label: 'Conjoint',
    title: 'Ajouter un conjoint',
    done: 'Conjoint ajouté : %s',
  },
  child: {
    label: 'Enfant',
    title: 'Ajouter un enfant',
    done: 'Enfant ajouté : %s',
  },
}

// What the small « + » on each side of a card offers. To change one, change
// its list: the buttons, the window and the texts follow.
export const SIDES = {
  descendants: {
    relations: ['child'],
    label: 'Ajouter un enfant à %s',
  },
  ancestors: {
    relations: ['father', 'mother'],
    label: 'Ajouter un parent à %s',
  },
  beside: {
    relations: ['brother', 'sister', 'spouse'],
    label: 'Ajouter un frère, une sœur ou un conjoint à %s',
  },
}

const ALL_RELATIONS = [
  'father',
  'mother',
  'brother',
  'sister',
  'spouse',
  'child',
]

// The relations offered for a person, on one side of their card or, without
// `side`, all of them. A parent who is already known is not offered.
export function availableRelations(person, side = '') {
  const family = person?.extended?.primary_parent_family
  return (SIDES[side]?.relations ?? ALL_RELATIONS).filter(
    relation =>
      !(relation === 'father' && family?.father_handle) &&
      !(relation === 'mother' && family?.mother_handle)
  )
}

// The texts of the buttons of a card, from its person: `corner` for the main
// « + », and one by side
export function addButtonLabels(translate) {
  const label = text => person =>
    translate(text, person?.profile?.name_given || translate('cette personne'))
  return {
    corner: label('%s : modifier la fiche ou ajouter un proche'),
    ...Object.fromEntries(
      Object.entries(SIDES).map(([side, {label: text}]) => [side, label(text)])
    ),
  }
}

const childRef = ref => ({_class: 'ChildRef', ref})

function addToFamily(appState, family, handle) {
  return appState.apiPut(`/api/families/${family.handle}`, {
    _class: 'Family',
    ...toWritableObject(family),
    child_ref_list: [...(family.child_ref_list ?? []), childRef(handle)],
  })
}

// Makes two people brothers or sisters: children of the same family. Gramps
// knows siblings only that way, so when neither has known parents, they get a
// family without parents, which the parents join when they are added.
// `sibling` is a person fetched with their primary parent family.
export async function linkSibling(appState, person, sibling) {
  if (person.handle === sibling.handle) {
    return {error: 'Une personne ne peut pas être son propre frère ou sa sœur.'}
  }
  const family = person.extended?.primary_parent_family
  const otherFamily = sibling.extended?.primary_parent_family
  if (family?.handle && family.handle === otherFamily?.handle) {
    return {error: 'Ces deux personnes sont déjà frères et sœurs.'}
  }
  if (family?.handle && otherFamily?.handle) {
    return {
      error:
        'Cette personne a déjà d’autres parents dans l’arbre. Ouvrez sa fiche pour les vérifier.',
    }
  }
  if (family?.handle) {
    return addToFamily(appState, family, sibling.handle)
  }
  if (otherFamily?.handle) {
    return addToFamily(appState, otherFamily, person.handle)
  }
  return appState.apiPost('/api/families/', {
    _class: 'Family',
    child_ref_list: [childRef(person.handle), childRef(sibling.handle)],
  })
}

// The person whose page opens ready to be edited, by Gramps ID
let editRequest = ''

export function requestEdit(grampsId) {
  editRequest = grampsId
}

// Whether the page of this person was asked to open for editing. A request
// counts once, for the next person shown.
export function takeEditRequest(grampsId) {
  const wanted = Boolean(editRequest) && editRequest === grampsId
  editRequest = ''
  return wanted
}
