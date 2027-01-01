/*
La famille fictive des vidéos : les Valombre. Aucune personne réelle ; les
noms de famille sont inventés. Produit le GEDCOM et les portraits dessinés.
*/

const LIEU = 'Vienne, Isère, France'
const LIEU2 = 'Annonay, Ardèche, France'

// id, prénom, nom, sexe, naissance, décès, lieu, métier
export const PERSONNES = [
  ['I1', 'Auguste', 'Valombre', 'M', '4 MAR 1858', '11 NOV 1931', LIEU2, 'Papetier'],
  ['I2', 'Philomène', 'Corneval', 'F', 'ABT 1863', '2 FEB 1940', LIEU2, ''],
  ['I3', 'Émile', 'Valombre', 'M', '17 JUN 1889', '9 OCT 1962', LIEU2, 'Tisserand'],
  ['I4', 'Marthe', 'Rosevigne', 'F', '23 AUG 1894', '30 JAN 1978', LIEU, 'Couturière'],
  ['I5', 'Berthe', 'Valombre', 'F', '8 SEP 1892', '1970', LIEU2, 'Institutrice'],
  ['I6', 'Lucien', 'Valombre', 'M', '5 APR 1921', '21 DEC 1998', LIEU, 'Horloger'],
  ['I7', 'Jeanne', 'Tilleux', 'F', '14 JUL 1925', '3 MAY 2009', LIEU, 'Infirmière'],
  ['I8', 'Michel', 'Valombre', 'M', '19 FEB 1948', '', LIEU, 'Menuisier'],
  ['I9', 'Françoise', 'Asterne', 'F', '6 OCT 1951', '', LIEU, 'Libraire'],
  ['I10', 'Colette', 'Valombre', 'F', '27 MAR 1953', '', LIEU, ''],
  ['I11', 'Claire', 'Valombre', 'F', '12 JUN 1978', '', LIEU, ''],
  ['I12', 'Julien', 'Montbrume', 'M', '2 NOV 1976', '', LIEU2, ''],
  ['I13', 'Antoine', 'Valombre', 'M', '30 AUG 1981', '', LIEU, ''],
  ['I14', 'Léa', 'Montbrume', 'F', '9 MAY 2006', '', LIEU, ''],
]

// id, mari, femme, date du mariage, enfants
const FAMILLES = [
  ['F1', 'I1', 'I2', '10 MAY 1887', ['I3', 'I5']],
  ['F2', 'I3', 'I4', '3 APR 1919', ['I6']],
  ['F3', 'I6', 'I7', '21 JUN 1947', ['I8', 'I10']],
  ['F4', 'I8', 'I9', '12 JUL 1975', ['I11', 'I13']],
  ['F5', 'I12', 'I11', '4 SEP 2004', ['I14']],
]

// Un doublon volontaire, pour la vidéo « Réunir deux fiches »
const DOUBLON = ['I20', 'Émile', 'Valombre', 'M', '1889', '1962', LIEU2, '']

// L'arbre d'un cousin, du côté de Jeanne : elle et Lucien sont dans les deux
const TILLEUX = [
  ['T1', 'Gaston', 'Tilleux', 'M', '11 JAN 1896', '8 MAR 1971', LIEU, 'Cheminot'],
  ['T2', 'Louise', 'Cerneuil', 'F', '2 OCT 1899', '19 DEC 1980', LIEU, ''],
  ['T3', 'Jeanne', 'Tilleux', 'F', '14 JUL 1925', '3 MAY 2009', LIEU, 'Infirmière'],
  ['T4', 'Lucien', 'Valombre', 'M', '1921', '', LIEU, ''],
  ['T5', 'Paul', 'Tilleux', 'M', '6 JUN 1928', '14 AUG 2001', LIEU, 'Boulanger'],
  ['T6', 'Simone', 'Arvigne', 'F', '25 FEB 1931', '9 NOV 2015', LIEU, ''],
  ['T7', 'Bernard', 'Tilleux', 'M', '17 SEP 1957', '', LIEU, ''],
  // noté seul, sans famille : Racines demandera si c'est le même Émile
  ['T8', 'Émile', 'Valombre', 'M', '1890', '', LIEU2, ''],
]
const FAMILLES_TILLEUX = [
  ['G1', 'T1', 'T2', '9 JUN 1923', ['T3', 'T5']],
  ['G2', 'T4', 'T3', '1947', []],
  ['G3', 'T5', 'T6', '5 MAY 1955', ['T7']],
]
export const gedcomCousin = () => gedcom({personnes: TILLEUX, familles: FAMILLES_TILLEUX, depart: 'T3'})

export function gedcom({
  doublon = false,
  personnes = doublon ? [...PERSONNES, DOUBLON] : PERSONNES,
  familles = FAMILLES,
  depart = 'I11',
} = {}) {
  const l = [
    '0 HEAD', '1 SOUR ELIE', '2 VERS 6.2', '2 NAME ELIE', '1 GEDC',
    '2 VERS 5.5.1', '2 FORM LINEAGE-LINKED', '1 CHAR UTF-8', '1 LANG French',
    '1 SUBM @SUB1@', '0 @SUB1@ SUBM', '1 NAME Claire Valombre',
  ]
  for (const p of personnes) {
    const [id, prenom, nom, sexe, ne, mort, lieu, metier] = p
    l.push(`0 @${id}@ INDI`, `1 NAME ${prenom} /${nom}/`, `1 SEX ${sexe}`)
    if (id === depart) l.push('1 _SOSA 1')
    l.push('1 BIRT', `2 DATE ${ne}`, `2 PLAC ${lieu}`)
    if (metier) l.push(`1 OCCU ${metier}`)
    if (mort) l.push('1 DEAT', `2 DATE ${mort}`, `2 PLAC ${lieu}`)
    for (const [f, h, w, , enfants] of familles) {
      if (h === id || w === id) l.push(`1 FAMS @${f}@`)
      if (enfants.includes(id)) l.push(`1 FAMC @${f}@`)
    }
  }
  for (const [f, h, w, date, enfants] of familles) {
    l.push(`0 @${f}@ FAM`, `1 HUSB @${h}@`, `1 WIFE @${w}@`)
    l.push(...enfants.map(e => `1 CHIL @${e}@`))
    l.push('1 MARR', `2 DATE ${date}`, `2 PLAC ${LIEU}`)
  }
  l.push('0 TRLR', '')
  return `\uFEFF${l.join('\r\n')}`
}

// Portraits dessinés, un par personne : aucun visage réel
const PEAUX = ['#f3cfb3', '#eac0a0', '#f6d8c2', '#dfae8b']
const AGES = {I1: 3, I2: 3, I3: 3, I4: 2, I5: 2, I6: 2, I7: 2, I8: 2, I9: 1, I10: 1}
const CHEVEUX = ['#5b3a26', '#8a5a33', '#a7a19a', '#d9d6d1']
const FONDS = ['#cfe0d6', '#e6dcc6', '#d5dcea', '#ead3cd', '#d9e4c8']

export function portraitSvg(id, sexe, graine) {
  const peau = PEAUX[graine % PEAUX.length]
  const age = AGES[id] ?? 0
  const cheveux = age ? CHEVEUX[age] : CHEVEUX[graine % 2]
  const fond = FONDS[graine % FONDS.length]
  const habit = ['#35524a', '#6b4e3d', '#3f4f73', '#7a4450', '#55663a'][(graine * 3) % 5]
  const arriere =
    sexe === 'F'
      ? `<path d="M120 190 Q115 85 200 82 Q285 85 280 190 Q292 262 268 280 L132 280 Q108 262 120 190Z" fill="${cheveux}"/>`
      : ''
  const dessus =
    sexe === 'F'
      ? `<path d="M136 178 Q138 104 206 104 Q264 108 264 178 Q240 150 214 132 Q180 160 136 178Z" fill="${cheveux}"/>`
      : `<path d="M132 176 Q124 92 200 88 Q276 92 268 176 Q262 146 246 136 Q200 146 156 134 Q138 148 132 176Z" fill="${cheveux}"/>`
  const moustache =
    sexe === 'M' && age >= 2
      ? `<path d="M174 226 Q188 212 200 220 Q212 212 226 226 Q212 232 200 227 Q188 232 174 226Z" fill="${cheveux}"/>`
      : ''
  const lunettes =
    graine % 4 === 3
      ? `<g fill="none" stroke="#4a4038" stroke-width="4"><circle cx="174" cy="188" r="18"/><circle cx="226" cy="188" r="18"/><path d="M192 188h16"/></g>`
      : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 400 400">
  <rect width="400" height="400" fill="${fond}"/>
  ${arriere}
  <path d="M60 400 Q64 302 160 288 L240 288 Q336 302 340 400Z" fill="${habit}"/>
  <path d="M168 250h64v44q-32 34-64 0Z" fill="${peau}" style="filter:brightness(.92)"/>
  <ellipse cx="200" cy="194" rx="64" ry="78" fill="${peau}"/>
  ${dessus}
  <circle cx="174" cy="190" r="6" fill="#3a2f28"/><circle cx="226" cy="190" r="6" fill="#3a2f28"/>
  <path d="M162 170q12-8 24 0M214 170q12-8 24 0" stroke="${cheveux}" stroke-width="5" fill="none" stroke-linecap="round"/>
  <path d="M200 194q-8 18 2 20" stroke="#b98264" stroke-width="4" fill="none" stroke-linecap="round"/>
  <path d="M180 238q20 14 40 0" stroke="#a5553f" stroke-width="5" fill="none" stroke-linecap="round"/>
  ${moustache}${lunettes}
</svg>`
}
