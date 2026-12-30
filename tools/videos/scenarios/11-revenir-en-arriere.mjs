import {menu, texte, vert} from '../lib/gestes.mjs'
import {api} from '../lib/racines.mjs'

export default {
  titre: 'Réparer une erreur',
  vignette: 2,
  resume: 'Revenir à une sauvegarde : votre arbre redevient comme avant.',
  async jouer(v, {page}) {
    v.titre('Vous avez fait une bêtise ? Pas de panique.')
    await v.etape('Aïe : une fiche a été effacée', 'Imaginons : la fiche de Lucien a été effacée par erreur. Dans l’arbre, il a disparu, et ses parents aussi.', async () => {
      await api(page, 'POST', '/api/racines/backup/run', {reason: 'manuelle'})
      const [lucien] = await api(page, 'GET', '/api/people/?gramps_id=I0006')
      await api(page, 'DELETE', `/api/people/${lucien.handle}`)
      await v.voir(() => menu(page, 'tree').click())
      v.attendre(1)
    }, {compte: false, elan: 0})
    await v.etape('Cliquez sur « Sauvegarde », à gauche', 'Dans le menu de gauche, cliquez sur Sauvegarde.', () => v.clic(menu(page, 'backup')))
    await v.etape('Choisissez une sauvegarde d’avant l’erreur', 'Chaque sauvegarde porte sa date et son heure. Choisissez la dernière faite avant l’erreur, et cliquez sur Restaurer.', () =>
      v.clic(page.getByRole('button', {name: /^Restaurer la sauvegarde/}).filter({visible: true}).first()))
    await v.etape('Cliquez sur « Oui, restaurer »', 'Racines vous demande si vous êtes sûr. Cliquez sur : Oui, restaurer.', () =>
      v.clic(vert(page, 'Oui, restaurer'), {apres: () => texte(page, 'Votre arbre a été restauré').waitFor({timeout: 60000})}))
    await v.etape('Votre arbre est revenu comme avant', 'C’est réparé. Retournons voir l’arbre : Lucien est revenu, avec ses parents.', async () => {
      await v.clic(menu(page, 'tree'))
      v.attendre(1)
    })
    v.retenir('À retenir. Sauvegarde, puis Restaurer, puis Oui. Mais attention : ce que vous avez ajouté après cette sauvegarde disparaît de l’arbre. En cas de doute, appelez Brice.', [
      '« Sauvegarde », dans le menu de gauche',
      '« Restaurer », puis « Oui, restaurer »',
      'Ce qui a été ajouté après la sauvegarde disparaît',
      'Un doute ? Appelez Brice',
    ])
  },
}
