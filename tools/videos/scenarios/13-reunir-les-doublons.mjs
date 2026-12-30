import {menu, texte, bouton} from '../lib/gestes.mjs'
import {en} from '../lib/arbre-dessine.mjs'

export default {
  titre: 'Réunir deux fiches en double',
  resume: 'Quand la même personne a été saisie deux fois.',
  arbre: {doublon: true},
  async jouer(v, {page}) {
    v.titre('Réunir deux fiches en double.')
    v.schema('La même personne, deux fois', 'Parfois, la même personne a été saisie deux fois. Ici, Émile a deux fiches.', {
      noeuds: {un: en('emile', 740, 420, {taille: 1.3}), deux: en('emile', 1180, 420, {taille: 1.3})},
    })
    v.schema('Racines en fait une seule fiche', 'Racines peut réunir les deux, sans rien perdre.', {
      noeuds: {un: en('emile', 960, 420, {taille: 1.6, ton: 'accent'})},
    })
    await v.etape('Cliquez sur « Plus d’outils »', 'Dans le menu de gauche, tout en bas, cliquez sur : Plus d’outils.', () => v.clic(menu(page, 'more')))
    await v.etape('Cliquez sur « Doublons possibles »', 'Cliquez sur : Doublons possibles. Un doublon, c’est une fiche en double.', () => v.clic(texte(page, 'Doublons possibles'), {apres: () => texte(page, /paires? à examiner/).waitFor()}))
    await v.etape('Comparez les deux fiches', 'Racines montre les deux fiches, côte à côte. Comparez les noms, les dates, et la famille.', async () => v.attendre(1), {compte: false})
    await v.etape('Même personne ? « Ce sont les mêmes »', 'Si c’est bien la même personne, cliquez sur : Ce sont les mêmes. Si vous avez un doute, ne faites rien.', async () => {
      await v.defilerVers(bouton(page, 'Ce sont les mêmes'), {y: 480})
      await v.clic(bouton(page, 'Ce sont les mêmes'))
    })
    await v.etape('Gardez la fiche la plus complète', 'Racines demande quelle fiche garder. Prenez la première, la plus complète. Les informations de l’autre y seront ajoutées.', () =>
      v.clic(page.locator('md-filled-tonal-button').filter({visible: true, hasText: 'I0003'}).first(), {apres: () => texte(page, 'Les deux fiches ont été réunies').waitFor({timeout: 30000})}))
    await v.etape('Il ne reste qu’une fiche', 'C’est fait : il ne reste qu’une seule fiche. Et Racines a fait une sauvegarde juste avant, au cas où.', async () => v.attendre(1), {compte: false})
    v.retenir('À retenir. Plus d’outils, puis Doublons possibles. Comparez bien. En cas de doute, ne réunissez pas.', [
      '« Plus d’outils », puis « Doublons possibles »',
      'Comparer les deux fiches',
      'Un doute ? Ne pas réunir',
    ])
  },
}
