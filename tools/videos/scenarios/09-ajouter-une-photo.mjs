import path from 'node:path'
import {menu, texte, crayon, vert, boutonCroix} from '../lib/gestes.mjs'
import {fichierPhoto, imageDessinee} from '../lib/racines.mjs'

export default {
  titre: 'Ajouter une photo',
  vignette: 3,
  resume: 'Mettre un visage sur une fiche.',
  arbre: {sansPhotos: ['Antoine']},
  async jouer(v, {page, context, dataDir}) {
    const photo = path.join(dataDir, 'antoine.jpg')
    await fichierPhoto(context, photo, 'I13', 'M', 13)
    v.titre('Ajouter une photo à une personne.')
    await v.etape('Cliquez sur « Personnes »', 'Antoine n’a pas encore de photo. Cliquez sur Personnes.', () => v.clic(menu(page, 'people')))
    await v.etape('Puis sur la personne', 'Puis cliquez sur Antoine.', () => v.clic(texte(page, 'Antoine', {exact: true}), {zoom: 1.3}))
    await v.etape('Cliquez sur le crayon, en bas à droite', 'Sa fiche s’ouvre. En bas à droite, cliquez sur le crayon.', () => v.clic(crayon(page)))
    await v.etape('Cliquez sur le rond de la photo', 'À droite, un rond vide attend sa photo. Cliquez dessus.', () => v.clic(page.locator('#add-profile-picture').filter({visible: true})))
    await v.etape('« Ajouter une photo ou un document »', 'Choisissez la première ligne : ajouter une photo, ou un document.', () =>
      v.clic(page.locator('md-menu-item[data-action="upload"]').filter({visible: true})))
    await v.etape('Cliquez sur « Sélectionner un fichier »', 'Cliquez sur : Sélectionner un fichier.', () => v.clicSansEffet(vertOuTon(page)))
    await v.etape('Choisissez la photo, puis « Ouvrir »', 'Une fenêtre de Windows s’ouvre. Cliquez sur la photo, puis sur Ouvrir.', () =>
      v.choisirFichier(page.locator('input[type="file"]').last(), {
        chemin: photo,
        choisi: 'Antoine',
        fichiers: [
          {nom: 'Antoine', image: imageDessinee('I13', 'M', 13)},
          {nom: 'Jeanne', image: imageDessinee('I7', 'F', 7)},
          {nom: 'Lucien', image: imageDessinee('I6', 'M', 6)},
          {nom: 'Léa', image: imageDessinee('I14', 'F', 14)},
        ],
      }))
    await v.etape('Cliquez sur « Enregistrer »', 'La photo est choisie. Cliquez sur Enregistrer.', () => v.clic(vert(page, 'Enregistrer')))
    await v.etape('La photo est sur la fiche', 'Et voilà. La photo est sur la fiche, et aussi dans l’arbre. Votre fichier d’origine n’est jamais modifié.', async () => v.attendre(1), {compte: false})
    await v.etape('Fermez avec la croix, en haut à gauche', 'Pour terminer, cliquez sur la croix, en haut.', () => v.clic(boutonCroix(page)))
    v.retenir('À retenir. Ouvrez la fiche, puis le crayon. Cliquez sur le rond, choisissez la photo, et enregistrez.', [
      'La fiche, puis le crayon',
      'Le rond vide, à droite',
      'Choisir la photo, puis « Enregistrer »',
    ])
  },
}

const vertOuTon = page =>
  page.locator('md-filled-button', {hasText: /Sélectionner un fichier/}).filter({visible: true}).first()
