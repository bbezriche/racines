import {menu, texte} from '../lib/gestes.mjs'

export default {
  titre: 'Savoir qui est parent de qui',
  resume: 'Choisir plusieurs personnes, et voir le chemin qui les relie.',
  exige: 'gramps-web/src/views/RacinesViewFullTree.js',
  async jouer(v, {page}) {
    const champ = page.getByRole('combobox', {name: 'Trouver une personne'})
    const choisir = async prenom => {
      await v.taper(champ, prenom)
      await v.clic(page.locator('li[role="option"]').filter({hasText: prenom, visible: true}).first(), {apres: () => page.waitForTimeout(1000)})
    }
    v.titre('Savoir qui est parent de qui.')
    await v.etape('Cliquez sur « Arbre »', 'Dans le menu de gauche, cliquez sur Arbre.', () => v.clic(menu(page, 'tree')))
    await v.etape('Cliquez sur « Afficher tout »', 'Cliquez sur le bouton vert : Afficher tout.', () => v.clic(texte(page, 'Afficher tout'), {apres: () => page.waitForTimeout(2500)}))
    await v.etape('« Choisir plusieurs personnes »', 'En haut, cliquez sur : Choisir plusieurs personnes.', () => v.clic(page.locator('#btn-several')))
    await v.etape('Choisissez la première personne', 'Tapez le nom d’une première personne, par exemple Léa, et cliquez sur elle.', () => choisir('Léa'))
    await v.etape('Puis la deuxième', 'Puis une deuxième. Ici, Colette.', () => choisir('Colette'))
    await v.etape('Cliquez sur « Les voir ensemble »', 'Cliquez sur : Les voir ensemble. Un trait épais montre le chemin qui les relie.', () =>
      v.clic(texte(page, 'Les voir ensemble'), {apres: () => page.waitForTimeout(1200)}))
    await v.etape('À droite : leur lien de parenté', 'À droite, Racines vous dit ce que Colette est pour Léa, et qui sont leurs ancêtres communs.', async () => {
      v.scene.actions.push({type: 'zoom', centre: [1100, 330], zoom: 1.6})
      v.attendre(1.5)
    }, {compte: false})
    v.retenir('À retenir. Arbre, Afficher tout, puis Choisir plusieurs personnes. Racines vous dit leur lien de parenté.', [
      '« Arbre », puis « Afficher tout »',
      '« Choisir plusieurs personnes »',
      'Leur lien s’affiche à droite',
    ])
  },
}
