import {menu, champ, crayon, vert, carte, texte} from '../lib/gestes.mjs'

const N = {
  julien: {nom: 'Julien', sexe: 'M', portrait: 'I12.svg', x: 810, y: 260, couple: 'claire'},
  claire: {nom: 'Claire', sexe: 'F', portrait: 'I11.svg', x: 1110, y: 260, couple: 'julien'},
  lea: {nom: 'Léa', sexe: 'F', portrait: 'I14.svg', x: 810, y: 640},
}

export default {
  titre: 'Ajouter un enfant',
  vignette: 1,
  resume: 'Pour ajouter un descendant : un fils, une fille, un petit-enfant.',
  async jouer(v, {page}) {
    v.titre('Ajouter un enfant dans votre arbre.')
    v.schema('Un descendant : un enfant, un petit-enfant…', 'Claire et Julien ont déjà une fille, Léa.', {
      noeuds: N,
      liens: [['julien', 'claire'], ['claire', 'lea']],
    })
    v.schema('On part toujours du père ou de la mère', 'Nous allons ajouter son petit frère, Hugo. Pour cela, on part toujours du père, ou de la mère.', {
      noeuds: {...N, hugo: {nom: 'Hugo', sexe: 'M', ton: 'accent', x: 1110, y: 640}},
      liens: [['julien', 'claire'], ['claire', 'lea'], ['claire', 'hugo']],
      accents: ['claire>hugo'],
    })
    await v.etape('Cliquez sur « Arbre »', 'Dans le menu de gauche, cliquez sur Arbre.', () => v.clic(menu(page, 'tree')))
    await v.etape('Cliquez sur le crayon, en bas à droite', 'En bas à droite, cliquez sur le crayon. Il permet de modifier votre arbre.', () => v.clic(crayon(page)))
    await v.etape('Cliquez sur le petit « + », à gauche de la mère', 'De petits plus apparaissent autour de chaque personne. Les enfants sont à gauche : cliquez sur le petit plus, à gauche de Claire, la maman.', async () =>
      v.clic(await carte(page, 'Claire', 'descendants'), {zoom: 1.8}))
    await v.etape('Écrivez son prénom et son nom', 'Écrivez le prénom de l’enfant, puis son nom de famille.', async () => {
      await v.taper(champ(page, 'Prénom'), 'Hugo')
      await v.taper(champ(page, 'Nom'), 'Montbrume')
    })
    await v.etape('Choisissez garçon ou fille', 'Dans la case Genre, choisissez Masculin pour un garçon, ou Féminin pour une fille.', async () => {
      await v.clic(page.locator('md-filled-select').filter({visible: true}).first())
      await v.clic(texte(page, 'Masculin', {exact: true}))
    })
    await v.etape('Écrivez sa date de naissance', 'Écrivez l’année de naissance, puis le mois, et le jour. Si vous ne les connaissez pas, laissez vide.', async () => {
      await v.defilerVers(champ(page, 'Année'), {y: 400, sur: [640, 420]})
      await v.taper(champ(page, 'Année'), '2010')
      await v.taper(champ(page, 'Mois'), '5')
      await v.taper(champ(page, 'Jour'), '12')
    })
    await v.etape('Cliquez sur « Enregistrer »', 'Pour finir, cliquez sur Enregistrer.', () => v.clic(vert(page, 'Enregistrer')))
    await v.etape('Regardez : « Voir dans l’arbre »', 'C’est fait. En bas, cliquez sur : Voir dans l’arbre. Les enfants de Claire sont là : Léa, et Hugo.', async () => {
      await v.clic(texte(page, 'Voir dans l’arbre'), {zoom: 1.3})
      await v.entourer(await carte(page, 'Hugo'), {zoom: 1.5, duree: 1.5})
      await v.entourer(null)
    }, {compte: false})
    v.retenir('À retenir. Cliquez sur Arbre, puis sur le crayon. Cliquez sur le petit plus, à gauche du père ou de la mère. Remplissez, et enregistrez.', [
      '« Arbre », puis le crayon en bas à droite',
      'Le petit « + », à gauche du père ou de la mère',
      'Remplir, puis « Enregistrer »',
    ])
  },
}
