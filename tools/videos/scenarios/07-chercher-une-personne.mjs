import {menu, texte} from '../lib/gestes.mjs'

export default {
  titre: 'Chercher une personne',
  vignette: 2,
  resume: 'Retrouver quelqu’un en tapant le début de son nom, et lire sa fiche.',
  async jouer(v, {page}) {
    const recherche = page.locator('racines-search-box').filter({visible: true}).first()
    v.titre('Chercher une personne, et lire sa fiche.')
    await v.etape('Sur l’accueil, cliquez dans la case de recherche', 'Sur la page d’accueil, cliquez dans la grande case : Chercher une personne.', () =>
      v.clic(recherche.locator('input'), {rester: true}))
    await v.etape('Tapez le début du prénom ou du nom', 'Tapez le début du prénom, ou du nom. Par exemple : Jeanne.', async () => {
      for (const c of 'jeanne') {
        await page.keyboard.type(c)
        await v.capturer(0, 0.16)
      }
      await page.waitForTimeout(900)
      await v.stable()
      await v.capturer(0.25)
    }, {elan: 0.8})
    await v.etape('Cliquez sur la bonne personne', 'La liste apparaît. Cliquez sur la bonne personne.', () => v.clic(recherche.getByText('TILLEUX Jeanne').first()))
    await v.etape('En haut : son nom, ses dates, sa photo', 'Voici sa fiche. En haut : son nom, sa naissance, son décès, et sa photo. La petite étoile veut dire né, et la croix veut dire décédé.', async () => v.attendre(1), {compte: false})
    await v.etape('Racines dit aussi le lien de parenté', 'Racines vous dit même son lien avec la personne de départ. Jeanne est la grand-mère de Claire.', () =>
      v.entourer(texte(page, /grand.mère/), {zoom: 1.5}), {compte: false})
    await v.etape('Plus bas : sa famille, puis sa vie', 'Descendez avec la molette de la souris. Vous trouvez son mari et ses enfants, puis les événements de sa vie.', async () => {
      await v.entourer(null, {duree: 0.1})
      await v.defilerVers(texte(page, /^\s*Conjoint/), {y: 200})
      v.attendre(1)
      await v.defilerVers(texte(page, /^\s*[ÉE]v[èé]nements/), {y: 160})
    }, {elan: 0.15})
    await v.etape('Un clic sur un nom ouvre l’autre fiche', 'Tous les noms se cliquent. Remontez, cliquez sur Lucien, son mari, et sa fiche s’ouvre.', async () => {
      const lucien = texte(page, 'VALOMBRE Lucien')
      await v.defilerVers(lucien)
      await v.clic(lucien)
    }, {elan: 0.2})
    v.retenir('À retenir. Tapez le début du nom, puis cliquez sur la personne. Sur une fiche, tous les noms se cliquent.', [
      'Taper le début du nom ou du prénom',
      'Cliquer sur la personne',
      'Sur une fiche, tous les noms se cliquent',
    ])
  },
}
