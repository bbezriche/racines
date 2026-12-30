import {menu, texte, bouton} from '../lib/gestes.mjs'

export default {
  titre: 'Sauvegarder',
  vignette: 1,
  resume: 'Ce qui se passe vraiment quand vous cliquez sur « Sauvegarder maintenant ».',
  async jouer(v, {page}) {
    v.titre('La sauvegarde. Que se passe-t-il, quand vous cliquez sur Sauvegarder maintenant ?')
    await v.etape('Racines sauvegarde déjà tout seul, chaque jour', 'Bonne nouvelle : Racines sauvegarde votre arbre tout seul, chaque jour où vous l’ouvrez. Vous n’avez rien à faire. Ici, vous voyez la date de la dernière sauvegarde.', async () => {
      const ligne = page.locator('.backup-line').filter({visible: true}).first()
      await v.defilerVers(ligne, {y: 300})
      await v.entourer(ligne, {zoom: 1.5})
    }, {compte: false})
    await v.etape('Cliquez sur « Sauvegarder maintenant »', 'Pour en faire une tout de suite, cliquez sur : Sauvegarder maintenant.', () =>
      v.clic(bouton(page, 'Sauvegarder maintenant'), {zoom: 1.5, rester: true, apres: () => texte(page, 'Sauvegarde terminée').waitFor()}))
    await v.etape('« Sauvegarde terminée » : c’est fait', 'Attendez une seconde. Le message Sauvegarde terminée s’affiche. C’est fait : il n’y a rien d’autre à faire.', () =>
      v.entourer(texte(page, 'Sauvegarde terminée'), {zoom: 1.6}), {compte: false})
    await v.etape('Cliquez sur « Sauvegarde », à gauche', 'Pour vérifier, cliquez sur Sauvegarde, dans le menu de gauche.', async () => {
      await v.entourer(null, {duree: 0.1})
      await v.clic(menu(page, 'backup'))
    })
    await v.etape('Votre sauvegarde est en haut de la liste', 'Votre sauvegarde est là, tout en haut de la liste. Il est écrit : Faite à la main.', () =>
      v.entourer(texte(page, /Faite à la main/), {zoom: 1.4}), {compte: false})
    await v.etape('Le mieux : brancher un disque externe', 'Ces sauvegardes sont sur votre ordinateur. S’il tombe en panne, elles sont perdues avec lui. Alors, branchez de temps en temps un disque externe, ou une clé USB : c’est ici que Racines vous le proposera.', () =>
      v.entourer(page.locator('.r-card', {hasText: 'Disque externe'}).filter({visible: true}).first(), {zoom: 1.3}), {compte: false})
    v.retenir('À retenir. Racines sauvegarde tout seul, chaque jour. Quand vous lisez Sauvegarde terminée, c’est fait. Et un disque externe protège d’une panne de l’ordinateur.', [
      'Racines sauvegarde tout seul, chaque jour',
      '« Sauvegarde terminée » : c’est fait',
      'Un disque externe protège d’une panne',
    ])
  },
}
