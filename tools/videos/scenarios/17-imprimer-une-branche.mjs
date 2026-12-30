import {menu, texte} from '../lib/gestes.mjs'

export default {
  titre: 'Imprimer une branche',
  resume: 'Mettre tout ou partie de l’arbre sur papier, ou en fichier PDF.',
  exige: 'gramps-web/src/views/RacinesViewPrint.js',
  vignette: -2,
  async jouer(v, {page}) {
    const vue = page.locator('racines-view-print')
    const pret = async () => {
      await page.waitForTimeout(400)
      await vue.locator('.sheets[aria-busy="false"]').waitFor()
      await vue.locator('.sheet svg').first().waitFor()
      await page.waitForTimeout(300)
    }
    v.titre('Imprimer une branche de votre arbre.')
    await v.etape('Cliquez sur « Imprimer »', 'Dans le menu de gauche, cliquez sur Imprimer.', () => v.clic(menu(page, 'print'), {apres: pret}))
    await v.etape('À droite : la feuille, comme elle sortira', 'À droite, vous voyez la feuille, exactement comme elle sortira de l’imprimante.', () => v.entourer(vue.locator('.sheet').first(), {zoom: 1.35}), {compte: false})
    await v.etape('Vérifiez la personne de départ', 'La branche part de cette personne. Pour en prendre une autre, cliquez sur : Choisir une autre personne.', () => v.entourer(texte(page, 'Choisir une autre personne'), {zoom: 1.35}), {compte: false})
    await v.etape('Choisissez « Les deux »', 'Choisissez ses ancêtres, ses descendants, ou les deux.', () => v.clic(vue.locator('label').filter({hasText: 'Les deux'}).first(), {apres: pret}))
    await v.etape('« − » : moins de générations par page', 'Le bouton moins met moins de générations sur chaque page. Moins il y en a, plus la page est aérée.', () => v.clic(vue.locator('#less'), {apres: pret}))
    await v.etape('« + » : plus de générations par page', 'Le bouton plus en met davantage sur chaque page. La feuille change aussitôt.', async () => {
      await v.clic(vue.locator('#more'), {apres: pret, rester: true})
      await v.clic(vue.locator('#more'), {apres: pret})
    })
    await v.etape('Pour une partie seulement : « Combien de générations ? »', 'Pour imprimer seulement une partie de la branche, choisissez un nombre sous : Combien de générations ? Ici, trois.', async () => {
      const choix = vue.locator('#generations')
      await v.entourer(choix, {zoom: 1.5})
      await choix.selectOption('3')
      await pret()
      await v.stable()
      await v.capturer(0.28, 0.8)
      v.scene.actions.push({type: 'cadre', cadre: null}, {type: 'zoom', centre: [640, 360], zoom: 1})
      await v.capturer(0, 0.8)
    })
    await v.etape('Les personnes vivantes sont cachées', 'Les personnes encore en vie sont cachées. Laissez ce réglage si vous donnez les feuilles à quelqu’un.', () => v.entourer(vue.locator('.sheet svg text').filter({hasText: /^1? ?Personne vivante$/}).first(), {zoom: 2.4}), {compte: false})
    await v.etape('« Imprimer » : pour l’avoir sur papier', 'Pour l’avoir sur papier, cliquez sur : Imprimer. La fenêtre de votre imprimante s’ouvre.', () => v.entourer(vue.locator('#print'), {zoom: 1.4}))
    await v.etape('« Enregistrer en PDF » : pour garder le fichier', 'Pour garder un fichier, ou l’envoyer, cliquez sur : Enregistrer en PDF. Vous le trouverez dans le dossier Téléchargements.', () =>
      v.clic(vue.locator('#save'), {apres: () => vue.getByText('dossier Téléchargements').waitFor()}))
    v.retenir('À retenir. Imprimer, dans le menu de gauche. On choisit les ancêtres, les descendants, ou les deux. Moins et plus règlent les générations par page. Puis, sur papier, ou en PDF.', [
      '« Imprimer », dans le menu de gauche',
      'Ses ancêtres, ses descendants, ou les deux',
      '« − » et « + » : les générations par page',
      '« Imprimer » sur papier, ou « Enregistrer en PDF »',
    ])
  },
}
