import fs from 'node:fs'
import path from 'node:path'
import {bouton, fichier, ligneFichier, ouvrirArbre, texte} from '../lib/gestes.mjs'
import {gedcomCousin} from '../lib/famille.mjs'

export default {
  titre: 'Réunir deux arbres',
  resume: 'Faire un seul grand arbre avec le vôtre et celui d’un cousin.',
  exige: 'gramps-web/src/views/RacinesViewMerge.js',
  async jouer(v, {page, base, dataDir}) {
    const ged = path.join(dataDir, 'famille-tilleux.ged')
    fs.writeFileSync(ged, gedcomCousin())
    await ouvrirArbre(page, ged, 'Famille Tilleux')
    await page.goto(`${base}/`)
    await page.waitForTimeout(1500)
    v.titre('Réunir deux arbres en un seul.')
    await v.etape('Ouvrez d’abord les deux arbres', 'Il faut d’abord avoir ouvert les deux arbres dans Racines. Une autre vidéo vous montre comment.', async () => v.attendre(1), {compte: false})
    await v.etape('En haut, cliquez sur « Fichier »', 'En haut, cliquez sur Fichier.', () => v.clic(fichier(page), {apres: () => page.waitForTimeout(500)}))
    await v.etape('Cliquez sur « Réunir deux arbres… »', 'Puis sur : Réunir deux arbres.', () => v.clic(ligneFichier(page, 'Réunir deux arbres'), {apres: () => texte(page, '1. Quels arbres').waitFor()}))
    await v.etape('Cliquez sur « Chercher les personnes en commun »', 'Les deux arbres sont cochés. Cliquez sur : Chercher les personnes en commun.', async () => {
      await v.defilerVers(page.locator('#search-common'), {y: 480})
      await v.clic(page.locator('#search-common'), {apres: () => texte(page, 'Reconnues dans les deux arbres').waitFor({timeout: 30000})})
    })
    const paires = page.locator('racines-view-merge #unsure li.pair')
    if (await paires.count()) {
      await v.etape('Racines hésite : répondez', 'Quand Racines hésite, il vous demande. Ici, c’est bien le même Émile : cliquez sur, C’est la même personne.', async () => {
        await v.defilerVers(paires.first().locator('button.same'), {y: 430})
        await v.clic(paires.first().locator('button.same'))
      })
      await v.etape('Pas sûr ? Ne répondez pas', 'Si vous ne savez pas, ne répondez pas. Les deux fiches resteront séparées.', async () => v.attendre(1), {compte: false})
    }
    await v.etape('Cliquez sur « Réunir les deux arbres »', 'Tout en bas, cliquez sur : Réunir les deux arbres.', async () => {
      await v.defilerVers(bouton(page, 'Réunir les deux arbres'), {y: 480})
      await v.clic(bouton(page, 'Réunir les deux arbres'), {apres: () => texte(page, 'Vos deux arbres sont réunis').waitFor({timeout: 60000})})
    })
    await v.etape('Un nouvel arbre est créé', 'C’est fait. Racines a créé un troisième arbre. Les deux premiers sont toujours là, tels quels.', async () => v.attendre(1), {compte: false})
    v.retenir('À retenir. Fichier, puis Réunir deux arbres. Un doute ? Ne répondez pas. Et vos deux arbres de départ ne changent jamais.', [
      '« Fichier », puis « Réunir deux arbres… »',
      'Un doute ? Ne pas répondre',
      'Les deux arbres de départ restent là',
    ])
  },
}
