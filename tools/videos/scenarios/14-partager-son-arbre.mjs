import {menu, texte, bouton} from '../lib/gestes.mjs'

export default {
  titre: 'Donner son arbre à quelqu’un',
  resume: 'Créer un fichier à envoyer, sans dévoiler les personnes vivantes.',
  async jouer(v, {page}) {
    v.titre('Donner votre arbre à un cousin, sans dévoiler les personnes vivantes.')
    await v.etape('Cliquez sur « Plus d’outils »', 'Dans le menu de gauche, cliquez sur : Plus d’outils.', () => v.clic(menu(page, 'more')))
    await v.etape('Cliquez sur « Exporter mon arbre »', 'Cliquez sur : Exporter mon arbre. Exporter, c’est créer un fichier que d’autres logiciels savent lire.', () => v.clic(texte(page, 'Exporter mon arbre')))
    await v.etape('Laissez « Les masquer » coché', 'Regardez : Personnes vivantes. Laissez coché : Les masquer. Leurs noms et leurs dates ne seront pas dans le fichier. C’est important pour leur vie privée.', () =>
      v.entourer(texte(page, /Les masquer/), {zoom: 1.4}))
    await v.etape('Cliquez sur « Générer »', 'Cliquez sur Générer. Cela veut dire : préparer le fichier.', async () => {
      await v.clic(bouton(page, 'Générer'), {rester: true, apres: () => texte(page, /^\s*Télécharger\s*$/).waitFor({timeout: 30000})})
    })
    await v.etape('Puis sur « Télécharger »', 'Un bouton Télécharger apparaît. Cliquez dessus.', () => v.clic(texte(page, /^\s*Télécharger\s*$/), {rester: true}))
    await v.etape('Le fichier est dans « Téléchargements »', 'Le fichier est maintenant dans le dossier Téléchargements de votre ordinateur. Vous pouvez l’envoyer par mail.', async () => { v.large(); v.attendre(0.6) }, {compte: false})
    v.retenir('À retenir. Plus d’outils, puis Exporter mon arbre. Laissez les personnes vivantes masquées. Générer, puis Télécharger.', [
      '« Plus d’outils », puis « Exporter mon arbre »',
      'Laisser les personnes vivantes masquées',
      '« Générer », puis « Télécharger »',
    ])
  },
}
