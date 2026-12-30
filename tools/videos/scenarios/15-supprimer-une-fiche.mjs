import {menu, texte, crayon} from '../lib/gestes.mjs'
import {api} from '../lib/racines.mjs'

export default {
  titre: 'Supprimer une fiche',
  resume: 'Enlever une personne ajoutée par erreur.',
  async jouer(v, {page}) {
    await api(page, 'POST', '/api/people/', {
      _class: 'Person',
      gender: 1,
      primary_name: {_class: 'Name', first_name: 'Hector', surname_list: [{_class: 'Surname', surname: 'Zéphirin'}]},
    })
    await page.reload()
    await page.waitForTimeout(1200)
    v.titre('Supprimer une fiche ajoutée par erreur.')
    await v.etape('Cliquez sur « Personnes »', 'Hector Zéphirin n’est pas de la famille : sa fiche est une erreur. Cliquez sur Personnes.', () => v.clic(menu(page, 'people')))
    await v.etape('Cliquez sur la personne à enlever', 'Cliquez sur lui, dans la liste.', () => v.clic(texte(page, 'Hector', {exact: true}), {zoom: 1.3}))
    await v.etape('Vérifiez que c’est la bonne fiche', 'Regardez bien le nom, en haut. Il faut être sûr que c’est la bonne fiche.', () => v.entourer(texte(page, /ZÉPHIRIN\s+Hector/), {zoom: 1.4}), {compte: false})
    await v.etape('Cliquez sur le crayon, en bas à droite', 'Cliquez sur le crayon, en bas à droite.', async () => {
      await v.entourer(null, {duree: 0.1})
      await v.clic(crayon(page))
    })
    await v.etape('Cliquez sur la poubelle, en haut à droite', 'En haut à droite, une poubelle apparaît. Cliquez dessus.', () => v.clic(page.locator('#button-delete')))
    await v.etape('Cliquez sur « Supprimer »', 'Racines vous demande de confirmer. Cliquez sur Supprimer.', () =>
      v.clic(page.locator('md-text-button, md-filled-button', {hasText: 'Supprimer'}).filter({visible: true}).last()))
    await v.etape('La fiche a disparu', 'La fiche a disparu de l’arbre. Si vous vous êtes trompé, la vidéo Réparer une erreur vous montre comment revenir en arrière.', async () => {
      await v.voir(() => menu(page, 'people').click())
    }, {compte: false})
    v.retenir('À retenir. La fiche, le crayon, la poubelle. Vérifiez toujours le nom avant de supprimer.', [
      'Ouvrir la fiche, vérifier le nom',
      'Le crayon, puis la poubelle',
      '« Supprimer » pour confirmer',
      'Une erreur ? Voir « Réparer une erreur »',
    ])
  },
}
