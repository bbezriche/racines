/*
Notes « Racines : GEDCOM d'origine » : les lignes de l'ancien logiciel que
Racines garde pour les réécrire à l'identique à l'export (voir
gramps_webapi/racines/gedcom/rawstore.py). Elles sont techniques
(« @@ANCRE [...] ») : on ne les montre pas, mais on n'y touche pas.
*/

export const RAW_NOTE_TYPE = "Racines : GEDCOM d'origine"

export function isRawNote(note) {
  const type = note?.type
  const name = typeof type === 'string' ? type : type?.string ?? type?._string
  return name === RAW_NOTE_TYPE
}

// Filtre de l'API qui écarte ces notes d'une liste
export const HIDE_RAW_NOTES_RULE = {
  rules: [{name: 'HasType', values: [RAW_NOTE_TYPE]}],
  invert: true,
}
