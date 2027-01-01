import {menu, texte, crayon, champ, vert, carte, boutonCroix} from '../lib/gestes.mjs'

export default {
  titre: 'Corriger ou compléter une fiche',
  vignette: 5,
  resume: 'Changer une date, puis ajouter un moment de la vie : un métier, un mariage…',
  async jouer(v, {page}) {
    // la barre des événements : lier, ajouter, modifier…
    const barre = n => page.locator('grampsjs-events md-icon-button.edit').filter({visible: true}).nth(n)
    v.titre('Corriger une fiche, ou la compléter.')
    await v.etape('Ouvrez la fiche de la personne', 'Berthe est née en 1892, mais le jour est faux. Ouvrons sa fiche.', async () => {
      await v.voir(() => menu(page, 'people').click())
      await v.voir(() => page.goto(page.url().replace(/\/people.*/, '/person/I0005')))
    }, {elan: 0.6})
    await v.etape('Cliquez sur le crayon, en bas à droite', 'En bas à droite, cliquez sur le crayon. La barre du haut change de couleur : vous pouvez modifier.', () => v.clic(crayon(page)))
    await v.etape('Descendez jusqu’à « Évènements »', 'Avec la molette de la souris, descendez jusqu’à Événements. Ce sont tous les moments de sa vie.', () =>
      v.defilerVers(texte(page, /^\s*[ÉE]v[èé]nements/), {y: 170}), {elan: 0.3})
    await v.etape('Cliquez sur la ligne à corriger', 'Cliquez sur la ligne à corriger. Ici, la naissance. Elle se colore.', () =>
      v.clic(page.locator('grampsjs-events md-list-item').filter({visible: true}).first(), {zoom: 1.15, rester: true}))
    await v.etape('Puis sur le petit crayon, juste au-dessus', 'Puis cliquez sur le petit crayon, juste au-dessus.', () => v.clic(barre(2), {zoom: 1.7}))
    await v.etape('Corrigez la date', 'Corrigez le jour : effacez l’ancien, et écrivez le bon.', async () => {
      const jour = champ(page, 'Jour')
      await v.clic(jour, {rester: true, garder: true})
      await page.keyboard.press('Control+a')
      await page.keyboard.press('Delete')
      await v.capturer(0.15, 0.6)
      for (const c of '18') {
        await page.keyboard.type(c)
        await v.capturer(0, 0.25)
      }
      v.scene.actions.push({type: 'cadre', cadre: null})
      await v.stable()
      await v.capturer(0.2)
    })
    await v.etape('Cliquez sur « Enregistrer »', 'Cliquez sur Enregistrer. La nouvelle date est notée.', () => v.clic(vert(page, 'Enregistrer')))
    await v.etape('Pour ajouter un moment de sa vie : le « + »', 'Pour ajouter un autre moment de sa vie, cliquez sur le signe plus.', () => v.clic(barre(1), {zoom: 1.7}))
    await v.etape('Choisissez le type, par exemple « Résidence »', 'Dans la case Type, choisissez dans la liste. Par exemple : Résidence, pour dire où elle habitait.', async () => {
      await v.clic(page.locator('md-filled-select').filter({visible: true}).first())
      const choix = page.locator('md-select-option').filter({visible: true, hasText: /^\s*Résidence\s*$/}).first()
      await choix.evaluate(e => e.scrollIntoView({block: 'center'}))
      await v.voir()
      await v.clic(choix)
    })
    await v.etape('Indiquez l’année, puis « Enregistrer »', 'Écrivez l’année, et cliquez sur Enregistrer.', async () => {
      await v.taper(champ(page, 'Année'), '1925')
      await v.clic(vert(page, 'Enregistrer'))
    })
    await v.etape('Fermez avec la croix, en haut à gauche', 'Pour terminer, cliquez sur la croix, en haut. Tout est déjà enregistré.', () => v.clic(boutonCroix(page)))
    await v.etape('Depuis l’arbre : le « + », puis « Modifier la fiche »', 'Vous êtes dans l’arbre ? Cliquez sur le crayon, puis sur le plus dans le coin de la personne, et sur : Modifier la fiche. C’est le même écran.', async () => {
      await v.voir(async () => {
        await menu(page, 'tree').click()
        await page.waitForTimeout(1500)
      })
      await v.clic(crayon(page))
      await v.clic(await carte(page, 'Claire', true), {zoom: 1.8})
      await v.clic(page.locator('#edit-person').filter({visible: true}).first(), {zoom: 1.6})
    }, {compte: false})
    v.retenir('À retenir. Le crayon permet de modifier. On choisit une ligne, puis le petit crayon pour la corriger. Et le signe plus en ajoute une nouvelle.', [
      'Le crayon, en bas à droite, permet de modifier',
      'Une ligne, puis le petit crayon : corriger',
      'Le signe « + » : ajouter',
      'La croix, en haut : terminer',
    ])
  },
}
