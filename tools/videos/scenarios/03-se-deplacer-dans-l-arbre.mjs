import {menu, texte, carte, triangle} from '../lib/gestes.mjs'

export default {
  titre: 'Se déplacer dans l’arbre',
  vignette: 3,
  resume: 'Voir les ancêtres, les descendants, et passer d’une personne à l’autre.',
  async jouer(v, {page}) {
    v.titre('Se déplacer dans votre arbre.')
    await v.etape('Cliquez sur « Arbre »', 'Dans le menu de gauche, cliquez sur Arbre.', () => v.clic(menu(page, 'tree')))
    await v.etape('Ici, l’arbre se lit de gauche à droite', 'Voici Claire. Dans Racines, l’arbre se lit de gauche à droite.', async () =>
      v.entourer(await carte(page, 'Claire'), {zoom: 1.35}), {compte: false})
    await v.etape('À droite, ses parents, puis ses grands-parents', 'À droite de Claire, il y a ses parents. Encore à droite, ses grands-parents. Plus vous allez à droite, plus vous remontez dans le temps.', async () => {
      await v.entourer(await carte(page, 'Michel'), {duree: 2})
      await v.entourer(await carte(page, 'Lucien'), {zoom: 1.35, duree: 2})
      await v.entourer(null)
      v.large()
    }, {compte: false})
    await v.etape('Cliquez sur une personne pour la mettre au centre', 'Pour partir d’une autre personne, cliquez dessus. Par exemple, sur Lucien, le grand-père.', async () =>
      v.clic(await carte(page, 'Lucien')))
    await v.etape('Cliquez sur « Arbre des descendants »', 'Maintenant, voyons ses enfants et ses petits-enfants. Cliquez sur : Arbre des descendants.', () =>
      v.clic(texte(page, 'Arbre des descendants')))
    await v.etape('La petite flèche affiche la génération suivante', 'Ses enfants sont à sa gauche. Et la petite flèche, à côté, affiche la génération suivante : ses petits-enfants.', () =>
      v.clic(triangle(page, 'Enfants'), {zoom: 1.6}))
    await v.etape('« Sablier » montre les deux à la fois', 'Le bouton Sablier montre les deux à la fois : les descendants d’un côté, les ancêtres de l’autre.', () =>
      v.clic(texte(page, 'Sablier')))
    await v.etape('La molette de la souris agrandit ou réduit', 'Pour agrandir, tournez la molette de votre souris. Tournez dans l’autre sens pour réduire.', async () => {
      await page.mouse.move(760, 470)
      v.scene.actions.push({type: 'curseur', point: [760, 470], duree: 0.8})
      for (const sens of [-1, 1]) {
        for (let i = 0; i < 9; i += 1) {
          await page.mouse.wheel(0, sens * 60)
          await page.waitForTimeout(90)
          await v.capturer(0, 0.09)
        }
        await v.stable(2000)
        await v.capturer(0.1, 0.8)
      }
    })
    await v.etape('La petite maison revient à la personne de départ', 'Et pour revenir à la personne de départ, cliquez sur la petite maison.', () =>
      v.clic(page.locator('#controls md-icon-button').filter({visible: true}).first()))
    v.retenir('À retenir. Cliquez sur une personne pour la mettre au centre. Choisissez ascendants, descendants, ou sablier. La petite maison vous ramène au départ.', [
      'Un clic sur une personne la met au centre',
      'Ascendants : les ancêtres. Descendants : les enfants',
      'La molette agrandit ou réduit',
      'La petite maison ramène au départ',
    ])
  },
}
