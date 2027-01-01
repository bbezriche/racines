import {menu, texte, vert, bouton} from '../lib/gestes.mjs'

export default {
  titre: 'Voir tout l’arbre d’un coup',
  vignette: 2,
  resume: 'Toute la famille sur une seule page, avec le bouton « Afficher tout ».',
  exige: 'gramps-web/src/views/RacinesViewFullTree.js',
  async jouer(v, {page}) {
    const libelle = nom => page.locator(`md-icon-button[aria-label="${nom}"], button[aria-label="${nom}"]`).filter({visible: true}).first()
    const film = async (n, sens) => {
      for (let i = 0; i < n; i += 1) {
        await page.mouse.wheel(0, sens * 70)
        await page.waitForTimeout(90)
        await v.capturer(0, 0.1)
      }
      await v.stable(2500)
      await v.capturer(0.1, 0.6)
    }
    v.titre('Voir toute votre famille, sur une seule page.')
    await v.etape('Cliquez sur « Arbre »', 'Dans le menu de gauche, cliquez sur Arbre.', () => v.clic(menu(page, 'tree')))
    await v.etape('Cliquez sur « Afficher tout »', 'Cliquez sur le bouton vert : Afficher tout.', () => v.clic(texte(page, 'Afficher tout'), {apres: () => page.waitForTimeout(2500)}))
    await v.etape('Voici toutes les personnes de votre arbre', 'Voici toutes les personnes de votre arbre. Les plus anciennes sont en haut, les plus jeunes sont en bas.', async () => v.attendre(1.5), {compte: false})
    await v.etape('Sur les côtés : les années', 'Sur les côtés, vous lisez les années de naissance de chaque génération.', async () => {
      v.scene.actions.push({type: 'zoom', centre: [420, 330], zoom: 1.4})
      v.attendre(1.5)
    }, {compte: false})
    await v.etape('Posez la souris sur une personne', 'Posez la souris sur une personne, sans cliquer. Une petite fiche s’ouvre, avec ses dates, son métier et sa famille.', async () => {
      await v.survoler(935, 347, {zoom: 1.35})
    })
    await v.etape('Pour agrandir, tournez la molette', 'Pour agrandir, placez la souris sur un endroit, et tournez la molette.', async () => {
      v.scene.actions.push({type: 'zoom', centre: [640, 360], zoom: 1})
      await page.mouse.move(700, 330)
      v.scene.actions.push({type: 'curseur', point: [700, 330], duree: 0.8})
      await film(9, -1)
    })
    await v.etape('Pour vous déplacer, faites glisser', 'Pour vous déplacer, gardez le bouton de la souris appuyé, et faites glisser.', async () => {
      await page.mouse.down()
      for (let i = 1; i <= 14; i += 1) {
        const x = 700 + 180 * Math.sin((i / 14) * Math.PI * 0.5)
        await page.mouse.move(x, 330 + i * 5)
        await v.capturer(0, 0)
        v.scene.actions.push({type: 'curseur', point: [x, 330 + i * 5], duree: 0.1})
      }
      await page.mouse.up()
      await v.stable()
      await v.capturer(0.1, 0.4)
    })
    await v.etape('Perdu ? Cliquez sur « Tout voir »', 'Si vous êtes perdu, cliquez sur : Tout voir. Tout l’arbre revient à l’écran.', () => v.clic(texte(page, 'Tout voir')))
    await v.etape('Tapez un nom pour trouver quelqu’un', 'Vous cherchez quelqu’un ? Tapez son nom ici. Par exemple, Jeanne. Puis cliquez sur elle.', async () => {
      const champ = page.getByRole('combobox', {name: 'Trouver une personne'})
      await v.taper(champ, 'Jeanne')
      await v.clic(page.locator('li[role="option"]').filter({hasText: 'Jeanne', visible: true}).first(), {apres: () => page.waitForTimeout(1200)})
    })
    await v.etape('Sa lignée reste en couleur', 'Ses ancêtres et ses descendants restent en couleur, les autres pâlissent. À droite, vous voyez sa famille. Et le bouton Voir la fiche ouvre sa fiche.', () =>
      v.entourer(texte(page, 'Voir la fiche'), {zoom: 1.2}), {compte: false})
    v.retenir('À retenir. Arbre, puis Afficher tout. La molette agrandit. On fait glisser pour se déplacer. Et Tout voir remet l’arbre entier à l’écran.', [
      '« Arbre », puis « Afficher tout »',
      'La molette agrandit ou réduit',
      'Faire glisser pour se déplacer',
      '« Tout voir » : l’arbre entier revient',
    ])
  },
}
