import fs from 'node:fs'
import path from 'node:path'
import {bouton, fichier, ligneFichier, texte} from '../lib/gestes.mjs'
import {gedcomCousin} from '../lib/famille.mjs'

export default {
  titre: 'Ouvrir un autre arbre',
  resume: 'Regarder l’arbre d’un cousin sans toucher au vôtre, et passer de l’un à l’autre.',
  exige: 'gramps-web/src/RacinesFileMenu.js',
  async jouer(v, {page, dataDir}) {
    const ged = path.join(dataDir, 'famille-tilleux.ged')
    fs.writeFileSync(ged, gedcomCousin())
    const rideau = () => page.waitForTimeout(500)
    v.titre('Ouvrir un autre arbre, sans toucher au vôtre.')
    await v.etape('En haut, cliquez sur « Fichier »', 'Un cousin vous a envoyé son arbre. En haut, cliquez sur Fichier.', () => v.clic(fichier(page), {apres: rideau}))
    await v.etape('Cliquez sur « Ouvrir un fichier… »', 'Puis sur : Ouvrir un fichier.', () => v.clic(ligneFichier(page, 'Ouvrir un fichier'), {apres: () => texte(page, 'Cliquez ici pour choisir le fichier').waitFor()}))
    await v.etape('Cliquez dans le grand cadre', 'Cliquez dans le grand cadre.', () => v.clicSansEffet(texte(page, 'Cliquez ici pour choisir le fichier')))
    await v.etape('Choisissez le fichier, puis « Ouvrir »', 'Cliquez sur son fichier, puis sur Ouvrir.', () =>
      v.choisirFichier(page.locator('input[type="file"]').filter({visible: true}).first(), {
        chemin: ged,
        dossier: 'Téléchargements',
        choisi: 'famille-tilleux.ged',
        fichiers: [{nom: 'famille-tilleux.ged', ext: 'GED'}, {nom: 'recette.pdf', ext: 'PDF'}],
      }))
    await v.etape('Cliquez sur « Continuer »', 'Cliquez sur Continuer.', async () => {
      await v.defilerVers(bouton(page, 'Continuer'), {y: 480})
      await v.clic(bouton(page, 'Continuer'), {apres: () => texte(page, '2. Voici ce que contient').waitFor()})
    })
    await v.etape('Cliquez sur « Ouvrir cet arbre »', 'Racines lit le fichier, et propose un nom. Cliquez sur : Ouvrir cet arbre.', async () => {
      await v.defilerVers(bouton(page, 'Ouvrir cet arbre'), {y: 480})
      await v.clic(bouton(page, 'Ouvrir cet arbre'), {apres: () => texte(page, '4. Rapport de migration').waitFor({timeout: 60000})})
    })
    await v.etape('Chaque arbre est rangé à part', 'Il est ouvert. Il est rangé à part : le vôtre n’a pas changé.', async () => v.attendre(1), {compte: false})
    await v.etape('Pour revenir au vôtre : « Fichier »', 'Pour revenir à votre arbre, cliquez de nouveau sur Fichier.', () => v.clic(fichier(page), {apres: rideau}))
    await v.etape('Cliquez sur le nom de votre arbre', 'La coche verte montre l’arbre ouvert. Cliquez sur le nom du vôtre.', () =>
      v.clic(ligneFichier(page, 'Mon arbre'), {apres: () => texte(page, 'Votre arbre « Mon arbre »').waitFor({timeout: 30000})}))
    await v.etape('Vous voilà de retour dans votre arbre', 'Et vous voilà de retour dans votre arbre.', async () => v.attendre(1), {compte: false})
    v.retenir('À retenir. Fichier, puis Ouvrir un fichier. Chaque arbre est rangé à part. Et Fichier permet de passer de l’un à l’autre.', [
      '« Fichier », puis « Ouvrir un fichier… »',
      'Chaque arbre est rangé à part',
      '« Fichier », puis un nom : changer d’arbre',
    ])
  },
}
