/* La famille des dessins animés : mêmes visages que dans Racines. */
const p = (id, nom, sexe) => ({nom, sexe, portrait: `${id}.svg`})
export const QUI = {
  claire: p('I11', 'Claire', 'F'),
  antoine: p('I13', 'Antoine', 'M'),
  julien: p('I12', 'Julien', 'M'),
  lea: p('I14', 'Léa', 'F'),
  michel: p('I8', 'Michel', 'M'),
  francoise: p('I9', 'Françoise', 'F'),
  lucien: p('I6', 'Lucien', 'M'),
  jeanne: p('I7', 'Jeanne', 'F'),
  marthe: p('I4', 'Marthe', 'F'),
  emile: p('I3', 'Émile', 'M'),
}
export const en = (qui, x, y, plus = {}) => ({...QUI[qui], x, y, ...plus})
export const nouveau = (nom, sexe, x, y, plus = {}) => ({nom, sexe, x, y, ton: 'accent', ...plus})
