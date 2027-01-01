import {menu, champ, crayon, vert, carte, ligneFamille, texte, boutonCroix} from '../lib/gestes.mjs'
import {en, nouveau} from '../lib/arbre-dessine.mjs'

export default {
  titre: 'Ajouter un père ou une mère',
  vignette: 1,
  resume: 'Pour ajouter un ascendant et remonter d’une génération.',
  async jouer(v, {page}) {
    v.titre('Ajouter un père, ou une mère, pour remonter dans le temps.')
    v.schema('Un ascendant : un parent, un ancêtre…', 'Dans notre arbre, on ne connaît pas encore les parents de Jeanne.', {
      noeuds: {jeanne: en('jeanne', 960, 640)},
    })
    v.schema('On part toujours de l’enfant', 'Nous venons de retrouver son père : Gaston Tilleux. Pour l’ajouter, on part toujours de l’enfant. Ici, de Jeanne.', {
      noeuds: {jeanne: en('jeanne', 960, 640), gaston: nouveau('Gaston', 'M', 960, 260)},
      liens: [['gaston', 'jeanne']],
      accents: ['gaston>jeanne'],
    })
    await v.etape('Cliquez sur « Arbre »', 'Dans le menu de gauche, cliquez sur Arbre.', () => v.clic(menu(page, 'tree')))
    await v.etape('Cliquez sur le crayon, en bas à droite', 'En bas à droite, cliquez sur le crayon.', () => v.clic(crayon(page)))
    await v.etape('Cliquez sur le « + » de l’enfant', 'Cliquez sur le petit plus de Jeanne.', async () =>
      v.clic(await carte(page, 'Jeanne', true), {zoom: 1.8}))
    await v.etape('Sur la ligne « Père », cliquez sur « + »', 'Sur la ligne Père, cliquez sur le signe plus. Pour une mère, ce serait la ligne Mère.', () =>
      v.clic(ligneFamille(page, 'Père'), {zoom: 1.8}))
    await v.etape('Écrivez son prénom et son nom', 'Écrivez son prénom, puis son nom de famille.', async () => {
      await v.taper(champ(page, 'Prénom'), 'Gaston')
      await v.taper(champ(page, 'Nom'), 'Tilleux')
    })
    await v.etape('Choisissez « Masculin » ou « Féminin »', 'Dans la case Genre, choisissez Masculin.', async () => {
      await v.clic(page.locator('md-filled-select').filter({visible: true}).first())
      await v.clic(texte(page, 'Masculin', {exact: true}))
    })
    await v.etape('Date pas sûre ? Choisissez « Vers »', 'Vous n’êtes pas sûr de la date ? Cliquez sur Vers, puis écrivez seulement l’année.', async () => {
      await v.defilerVers(champ(page, 'Année'), {y: 400, sur: [640, 420]})
      await v.clic(page.locator('md-filter-chip', {hasText: 'Vers'}).filter({visible: true}).first(), {rester: true})
      await v.taper(champ(page, 'Année'), '1897')
    })
    await v.etape('Cliquez sur « Enregistrer »', 'Cliquez sur Enregistrer.', () => v.clic(vert(page, 'Enregistrer')))
    await v.etape('Le père de Jeanne est dans l’arbre', 'Et voilà : Gaston est dans l’arbre, à droite de sa fille.', async () => {
      await v.entourer(await carte(page, 'Gaston'), {zoom: 1.35, duree: 1.5})
      await v.entourer(null)
    }, {compte: false})
    await v.etape('Fermez avec la croix, en haut à gauche', 'Pour terminer, cliquez sur la croix, en haut.', () => v.clic(boutonCroix(page)))
    v.retenir('À retenir. Partez toujours de l’enfant. Crayon, petit plus, puis ligne Père ou ligne Mère. Et quand une date n’est pas sûre, choisissez Vers.', [
      '« Arbre », puis le crayon',
      'Le « + » de l’enfant',
      'Ligne « Père » ou « Mère », signe « + »',
      'Date pas sûre : « Vers »',
    ])
  },
}
