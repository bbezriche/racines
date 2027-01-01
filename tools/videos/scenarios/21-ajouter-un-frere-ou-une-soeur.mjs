import {menu, champ, crayon, vert, carte, ligneFamille, texte} from '../lib/gestes.mjs'
import {en, nouveau} from '../lib/arbre-dessine.mjs'

export default {
  titre: 'Ajouter un frère ou une sœur',
  vignette: 3,
  resume: 'Racines lui donne tout de suite les mêmes parents.',
  async jouer(v, {page}) {
    v.titre('Ajouter un frère, ou une sœur.')
    v.schema('Un frère, une sœur : les mêmes parents', 'Lucien est le fils d’Émile et de Marthe. Nous allons ajouter son petit frère, Paul.', {
      noeuds: {
        emile: en('emile', 810, 260),
        marthe: en('marthe', 1110, 260),
        lucien: en('lucien', 810, 640),
        paul: nouveau('Paul', 'M', 1110, 640),
      },
      liens: [['emile', 'marthe'], ['emile', 'lucien'], ['emile', 'paul']],
      accents: ['emile>paul'],
    })
    await v.etape('Cliquez sur « Arbre »', 'Dans le menu de gauche, cliquez sur Arbre.', () => v.clic(menu(page, 'tree')))
    await v.etape('Cliquez sur le crayon, en bas à droite', 'En bas à droite, cliquez sur le crayon.', () => v.clic(crayon(page)))
    await v.etape('Cliquez sur le petit « + », en haut de la personne', 'De petits plus apparaissent autour de chaque personne. Cliquez sur celui du haut, sur la carte de Lucien.', async () =>
      v.clic(await carte(page, 'Lucien', 'beside'), {zoom: 1.8}))
    await v.etape('Sur la ligne « Frère », cliquez sur « + »', 'Sur la ligne Frère, cliquez sur le signe plus. Pour une sœur, ce serait la ligne Sœur.', () =>
      v.clic(ligneFamille(page, 'Frère'), {zoom: 1.35}))
    await v.etape('Écrivez son prénom et son nom', 'Écrivez son prénom, puis son nom de famille.', async () => {
      await v.taper(champ(page, 'Prénom'), 'Paul')
      await v.taper(champ(page, 'Nom'), 'Valombre')
    })
    await v.etape('Écrivez sa date de naissance', 'Écrivez l’année de naissance. Le mois et le jour, seulement si vous les connaissez.', async () => {
      await v.defilerVers(champ(page, 'Année'), {y: 400, sur: [640, 420]})
      await v.taper(champ(page, 'Année'), '1924')
    })
    await v.etape('Cliquez sur « Enregistrer »', 'Cliquez sur Enregistrer.', () => v.clic(vert(page, 'Enregistrer')))
    await v.etape('Regardez : « Voir dans l’arbre »', 'C’est fait. En bas, cliquez sur : Voir dans l’arbre. Paul est à côté de Lucien, avec les mêmes parents.', async () => {
      await v.clic(texte(page, 'Voir dans l’arbre'), {zoom: 1.3})
      await v.entourer(await carte(page, 'Paul'), {zoom: 1.5, duree: 1.5})
      await v.entourer(null)
    }, {compte: false})
    v.retenir('À retenir. Le crayon, puis le petit plus en haut de la personne. Choisissez Frère ou Sœur. Ses parents sont déjà les bons, vous n’avez rien d’autre à faire.', [
      '« Arbre », puis le crayon',
      'Le petit « + », en haut de la personne',
      'Ligne « Frère » ou « Sœur », signe « + »',
      'Ses parents sont déjà les bons',
    ])
  },
}
