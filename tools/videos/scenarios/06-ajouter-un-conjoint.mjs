import {menu, champ, crayon, vert, carte, ligneFamille, texte, boutonCroix} from '../lib/gestes.mjs'
import {en, nouveau} from '../lib/arbre-dessine.mjs'

export default {
  titre: 'Ajouter un mari ou une femme',
  vignette: 0,
  resume: 'Dans Racines, le mari ou la femme s’appelle le « conjoint ».',
  async jouer(v, {page}) {
    v.titre('Ajouter un mari, ou une femme.')
    v.schema('Le conjoint : le mari ou la femme', 'Antoine s’est marié avec Sophie Orsenne. Pour ajouter Sophie, on part d’Antoine.', {
      noeuds: {
        antoine: en('antoine', 790, 440, {taille: 1.4}),
        sophie: nouveau('Sophie', 'F', 1130, 440, {taille: 1.4}),
      },
      liens: [['antoine', 'sophie']],
      accents: ['antoine>sophie'],
    })
    await v.etape('Cliquez sur « Personnes »', 'D’abord, trouvons Antoine. Dans le menu, cliquez sur Personnes.', () => v.clic(menu(page, 'people')))
    await v.etape('Cliquez sur son nom', 'Puis cliquez sur son nom dans la liste.', () => v.clic(texte(page, 'Antoine', {exact: true}), {zoom: 1.3}))
    await v.etape('Cliquez sur « Afficher dans l’arbre »', 'Sa fiche s’ouvre. Cliquez sur : Afficher dans l’arbre.', () => v.clic(texte(page, /Afficher dans l.arbre/)))
    await v.etape('Cliquez sur le crayon, en bas à droite', 'Cliquez sur le crayon, en bas à droite.', () => v.clic(crayon(page)))
    await v.etape('Cliquez sur le petit « + », en haut d’Antoine', 'Cliquez sur le petit plus, au-dessus du nom d’Antoine.', async () =>
      v.clic(await carte(page, 'Antoine', 'beside'), {zoom: 1.8}))
    await v.etape('Sur la ligne « Conjoint », cliquez sur « + »', 'Sur la ligne Conjoint, cliquez sur le signe plus.', () =>
      v.clic(ligneFamille(page, 'Conjoint'), {zoom: 1.35}))
    await v.etape('Écrivez son prénom et son nom de naissance', 'Écrivez son prénom, puis son nom de naissance : le nom qu’elle portait avant le mariage.', async () => {
      await v.taper(champ(page, 'Prénom'), 'Sophie')
      await v.taper(champ(page, 'Nom'), 'Orsenne')
    })
    await v.etape('Choisissez « Féminin » ou « Masculin »', 'Dans la case Genre, choisissez Féminin.', async () => {
      await v.clic(page.locator('md-filled-select').filter({visible: true}).first())
      await v.clic(texte(page, 'Féminin', {exact: true}))
    })
    await v.etape('Cliquez sur « Enregistrer »', 'Puis cliquez sur Enregistrer.', () => v.clic(vert(page, 'Enregistrer')))
    await v.etape('Fermez avec la croix, en haut à gauche', 'Cliquez sur la croix, en haut, pour terminer.', () => v.clic(boutonCroix(page)))
    await v.etape('Sophie apparaît sur la fiche d’Antoine', 'Sur la fiche d’Antoine, Sophie apparaît maintenant comme conjoint.', async () => {
      await v.voir(async () => {
        await menu(page, 'people').click()
        await texte(page, 'Antoine', {exact: true}).click()
        await page.waitForTimeout(1200)
      })
      const sophie = texte(page, 'ORSENNE Sophie')
      await v.defilerVers(sophie)
      await v.entourer(sophie, {zoom: 1.4})
    }, {compte: false})
    v.retenir('À retenir. Affichez la personne dans l’arbre. Le crayon, le petit plus du haut, puis ligne Conjoint. Et écrivez toujours le nom de naissance.', [
      'Afficher la personne dans l’arbre',
      'Le crayon, puis le petit « + » du haut',
      'Ligne « Conjoint », signe « + »',
      'Écrire le nom de naissance',
    ])
  },
}
