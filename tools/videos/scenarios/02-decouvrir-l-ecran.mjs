import {menu, texte, bouton} from '../lib/gestes.mjs'

export default {
  titre: 'Découvrir l’écran',
  vignette: 6,
  resume: 'Où se trouvent les choses, et comment ne jamais se perdre.',
  async jouer(v, {page}) {
    const tour = nom => page.locator(`[data-tour="${nom}"]`).filter({visible: true}).first()
    v.titre('Bienvenue dans Racines. Découvrons l’écran ensemble.')
    await v.etape('Voici la page d’accueil', 'Voici la page d’accueil. C’est elle qui s’ouvre quand vous lancez Racines.', async () => v.attendre(1), {compte: false})
    await v.etape('À gauche, le menu', 'À gauche, il y a le menu. Il est toujours là, sur tous les écrans.', () =>
      v.entourer(tour('nav'), {zoom: 1.25}), {compte: false})
    await v.etape('« Arbre » montre votre famille en dessin', 'Arbre montre votre famille en dessin.', () => v.montrer(menu(page, 'tree'), {zoom: 1.5}), {compte: false})
    await v.etape('« Personnes » donne la liste de tout le monde', 'Personnes donne la liste de tout le monde.', () => v.montrer(menu(page, 'people'), {zoom: 1.5}), {compte: false})
    await v.etape('« Photos » rassemble les images', 'Photos rassemble toutes vos images et vos documents.', () => v.montrer(menu(page, 'photos'), {zoom: 1.5}), {compte: false})
    await v.etape('« Sauvegarde » protège votre travail', 'Et Sauvegarde protège votre travail.', () => v.montrer(menu(page, 'backup'), {zoom: 1.5}), {compte: false})
    await v.etape('Au milieu, les grands boutons', 'Au milieu, les grands boutons servent aux actions les plus courantes : voir l’arbre, ajouter une personne, ajouter une photo.', () =>
      v.entourer(tour('home-actions'), {zoom: 1.25}), {compte: false})
    await v.etape('En haut : « Fichier »', 'En haut, Fichier sert à changer d’arbre, ou à ouvrir celui de quelqu’un d’autre.', () => v.montrer(bouton(page, 'Fichier'), {zoom: 1.5}), {compte: false})
    await v.etape('Un doute ? Cliquez sur « Aide »', 'Un doute sur un écran ? Cliquez sur Aide, en haut à droite. Une petite explication s’affiche.', () =>
      v.clic(tour('help-button')), {compte: false})
    await v.etape('Il y a aussi les vidéos', 'Vous y trouvez aussi les vidéos qui expliquent cet écran.', () =>
      v.montrer(page.locator('racines-help-button .videos').filter({visible: true}).first(), {zoom: 1.5}), {compte: false})
    await v.etape('Puis sur « J’ai compris »', 'Quand vous avez lu, cliquez sur : J’ai compris.', () => v.clic(page.locator('md-filled-button', {hasText: 'compris'}).filter({visible: true}).first()), {compte: false})
    await v.etape('L’écran vous éblouit ? Cliquez sur la lune', 'Si l’écran vous éblouit, cliquez sur la petite lune. L’écran devient sombre.', () =>
      v.clic(page.locator('racines-theme-toggle').filter({visible: true}).first(), {zoom: 1.3}), {compte: false})
    await v.etape('Un autre clic, et il redevient clair', 'Cliquez de nouveau, et il redevient clair.', () =>
      v.clic(page.locator('racines-theme-toggle').filter({visible: true}).first(), {zoom: 1.3}), {compte: false})
    await v.etape('Perdu ? Cliquez sur « ← Accueil »', 'Et si vous êtes perdu, cliquez sur Accueil, en haut à gauche. Ce bouton est sur tous les écrans, et vous ramène ici.', async () => {
      await v.voir(() => menu(page, 'more').click())
      await v.clic(page.locator('#button-back-home').filter({visible: true}).first())
    }, {compte: false})
    v.retenir('À retenir. Le menu est à gauche. L’aide est en haut à droite. Et le bouton Accueil vous ramène toujours au début.', [
      'Le menu est à gauche',
      '« Aide » est en haut à droite',
      '« ← Accueil » ramène toujours au début',
    ])
  },
}
