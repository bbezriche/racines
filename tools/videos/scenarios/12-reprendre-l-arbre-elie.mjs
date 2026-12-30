import fs from 'node:fs'
import path from 'node:path'
import {texte, bouton} from '../lib/gestes.mjs'
import {gedcom} from '../lib/famille.mjs'

export default {
  titre: 'Reprendre votre arbre d’ELIE',
  vignette: 3,
  resume: 'Faire entrer dans Racines tout ce que vous avez déjà saisi.',
  arbre: {vide: true},
  async jouer(v, {page, dataDir}) {
    const ged = path.join(dataDir, 'famille.ged')
    fs.writeFileSync(ged, gedcom())
    v.titre('Reprendre votre arbre d’ÉLIE, sans rien retaper.')
    await v.etape('Il faut d’abord un fichier venant d’ELIE', 'Avant de commencer, il faut un fichier préparé par ÉLIE. Son nom se termine par : point, G, E, D. Brice peut vous aider à le préparer.', async () => v.attendre(1), {compte: false})
    await v.etape('Cliquez sur « Importer mon ancien arbre »', 'Sur l’accueil, cliquez sur : Importer mon ancien arbre.', () => v.clic(texte(page, 'Importer mon ancien arbre'), {zoom: 1.35}))
    await v.etape('Cliquez dans le grand cadre', 'Cliquez dans le grand cadre.', () =>
      v.clicSansEffet(texte(page, 'Cliquez ici pour choisir le fichier')))
    await v.etape('Choisissez votre fichier, puis « Ouvrir »', 'Une fenêtre de Windows s’ouvre. Cliquez sur votre fichier, puis sur Ouvrir.', () =>
      v.choisirFichier(page.locator('input[type="file"]').first(), {
        chemin: ged,
        dossier: 'Documents',
        choisi: 'famille.ged',
        fichiers: [{nom: 'famille.ged', ext: 'GED'}, {nom: 'lettre.docx', ext: 'DOC'}],
      }))
    await v.etape('Cliquez sur « Continuer »', 'Cliquez sur Continuer.', () => v.clic(bouton(page, 'Continuer'), {apres: () => texte(page, '2. Voici ce que contient').waitFor()}))
    await v.etape('Racines compte ce qu’il a trouvé', 'Racines lit le fichier, et vous dit ce qu’il a trouvé. Rien n’est encore ajouté.', async () => v.attendre(1), {compte: false})
    await v.etape('Cliquez sur « Importer mon arbre »', 'Si cela vous semble juste, cliquez sur : Importer mon arbre.', async () => {
      await v.defilerVers(bouton(page, 'Importer mon arbre'), {y: 430})
      await v.clic(bouton(page, 'Importer mon arbre'), {apres: () => texte(page, '4. Rapport de migration').waitFor({timeout: 60000})})
    })
    await v.etape('Le rapport vous dit que tout est repris', 'Attendez un peu. Le rapport vous dit ce qui a été repris. ', async () => v.attendre(1.5), {compte: false})
    await v.etape('Cliquez sur « Voir mon arbre »', 'Il ne reste plus qu’à cliquer sur : Voir mon arbre. Et voilà toute votre famille.', async () => {
      await v.defilerVers(texte(page, 'Voir mon arbre'), {y: 430})
      await v.clic(texte(page, 'Voir mon arbre'))
      v.attendre(0.8)
    })
    v.retenir('À retenir. Importer mon ancien arbre, choisir le fichier, puis Continuer. Votre fichier d’ÉLIE n’est jamais modifié.', [
      '« Importer mon ancien arbre », sur l’accueil',
      'Choisir le fichier, puis « Continuer »',
      '« Importer mon arbre »',
      'Votre fichier d’ELIE n’est jamais modifié',
    ])
  },
}
