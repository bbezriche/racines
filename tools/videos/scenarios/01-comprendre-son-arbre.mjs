import {en} from '../lib/arbre-dessine.mjs'

// Dessin animé : le vocabulaire de l'arbre, sans l'application

export default {
  titre: 'Comprendre son arbre',
  vignette: 1,
  cadrage: '1920:1080:0:0',
  resume: 'Ascendant, descendant, génération : les mots à connaître, en images.',
  sansApplication: true,
  jouer(v) {
    v.titre('Avant de commencer, voyons les quelques mots de la généalogie.')
    v.schema('Votre arbre part d’une personne', 'Un arbre commence toujours par une personne. Ici, c’est Claire. Dans Racines, on l’appelle la personne de départ.', {
      noeuds: {claire: en('claire', 960, 460, {taille: 1.6, sous: ''})},
    })
    v.schema('Au-dessus : les ascendants', 'Au-dessus de Claire, il y a ses parents : Michel et Françoise. Puis ses grands-parents : Lucien et Jeanne. Ce sont ses ascendants. On dit aussi : ses ancêtres.', {
      noeuds: {
        claire: en('claire', 960, 760, {ton: 'accent'}),
        michel: en('michel', 800, 460, {couple: 'francoise', sous: 'son père'}),
        francoise: en('francoise', 1120, 460, {couple: 'michel', sous: 'sa mère'}),
        lucien: en('lucien', 640, 150, {couple: 'jeanne', sous: 'son grand-père'}),
        jeanne: en('jeanne', 960, 150, {couple: 'lucien', sous: 'sa grand-mère'}),
      },
      liens: [['michel', 'francoise'], ['michel', 'claire'], ['lucien', 'jeanne'], ['lucien', 'michel']],
      bandes: [{y: 325, h: 600, texte: 'Ascendants\n(ancêtres)', ton: 'vert'}],
    })
    v.schema('En dessous : les descendants', 'En dessous de Claire, il y a sa fille, Léa. Les enfants, les petits-enfants, et tous ceux qui suivent, ce sont ses descendants.', {
      noeuds: {
        claire: en('claire', 960, 300, {ton: 'accent'}),
        lea: en('lea', 960, 680, {sous: 'sa fille'}),
      },
      liens: [['claire', 'lea']],
      bandes: [{y: 705, h: 300, texte: 'Descendants', ton: 'ocre'}],
    })
    v.schema('À côté : le conjoint', 'À côté de Claire, il y a Julien, son mari. Dans Racines, le mari ou la femme s’appelle le conjoint.', {
      noeuds: {
        claire: en('claire', 1120, 300, {ton: 'accent', couple: 'julien'}),
        julien: en('julien', 800, 300, {sous: 'son mari', couple: 'claire'}),
        lea: en('lea', 960, 680, {sous: 'leur fille'}),
      },
      liens: [['claire', 'julien'], ['claire', 'lea']],
    })
    v.schema('Chaque étage est une génération', 'Chaque étage de l’arbre est une génération. Les grands-parents, les parents, Claire, et sa fille : cela fait quatre générations.', {
      noeuds: {
        lucien: en('lucien', 800, 125, {couple: 'jeanne', taille: 0.8}),
        jeanne: en('jeanne', 1120, 125, {couple: 'lucien', taille: 0.8}),
        michel: en('michel', 960, 350, {couple: 'francoise', taille: 0.8}),
        francoise: en('francoise', 1280, 350, {couple: 'michel', taille: 0.8}),
        julien: en('julien', 800, 575, {couple: 'claire', taille: 0.8}),
        claire: en('claire', 1120, 575, {couple: 'julien', taille: 0.8, ton: 'accent'}),
        lea: en('lea', 960, 800, {taille: 0.8}),
      },
      liens: [['lucien', 'jeanne'], ['lucien', 'michel'], ['michel', 'francoise'], ['michel', 'claire'], ['claire', 'julien'], ['claire', 'lea']],
      bandes: [
        {y: 142, h: 205, texte: 'Génération 1', ton: 'vert'},
        {y: 367, h: 205, texte: 'Génération 2', ton: 'blanc'},
        {y: 592, h: 205, texte: 'Génération 3', ton: 'vert'},
        {y: 817, h: 205, texte: 'Génération 4', ton: 'blanc'},
      ],
    })
    v.schema('Chaque personne a sa fiche', 'Et chaque personne a sa fiche, avec son nom, ses dates, sa famille et ses photos. Remplir votre arbre, c’est ajouter des fiches, une par une.', {
      noeuds: {claire: en('claire', 960, 420, {taille: 2, ton: 'accent'})},
      bandes: [{y: 425, h: 620, texte: 'Nom, prénom\nNaissance\nParents\nConjoint\nEnfants\nPhotos', ton: 'blanc'}],
    })
    v.retenir('À retenir. Les ascendants sont les ancêtres. Les descendants sont les enfants et les petits-enfants. Le conjoint est le mari ou la femme. Et une génération, c’est un étage de l’arbre.', [
      'Ascendants : parents, grands-parents, ancêtres',
      'Descendants : enfants, petits-enfants',
      'Conjoint : le mari ou la femme',
      'Génération : un étage de l’arbre',
    ])
  },
}
