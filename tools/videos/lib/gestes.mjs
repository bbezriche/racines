/* Les éléments de l'écran que plusieurs scénarios utilisent. */

const visible = l => l.filter({visible: true}).first()

export const menu = (page, nom) => page.locator(`racines-simple-menu #nav-${nom}`)
export const texte = (page, t, o) => visible(page.getByText(t, o))
export const bouton = (page, name, o) => visible(page.getByRole('button', {name, ...o}))
export const champ = (page, nom) => visible(page.getByLabel(nom, {exact: true}))
export const crayon = page => visible(page.locator('md-fab'))
export const vert = (page, t) =>
  page.locator('md-filled-button', {hasText: t}).filter({visible: true}).last()

// Rectangle d'un élément du dessin de l'arbre : la carte d'une personne, ou
// un de ses boutons « + » : true pour celui du coin, sinon le côté
// (descendants, ancestors, beside)
export async function carte(page, prenom, plus = false) {
  const b = await page.evaluate(
    ([prenom, plus]) => {
      const cherche = racine => {
        for (const e of racine.querySelectorAll('*')) {
          if (e.shadowRoot) {
            const x = cherche(e.shadowRoot)
            if (x) return x
          }
          if (
            (e.getAttribute('class') ?? '').includes('person-card') &&
            e.textContent.split(/(?=[A-ZÉ][a-zé])|[^\p{L}-]/u).includes(prenom) &&
            e.checkVisibility()
          ) {
            const r = (
              !plus
                ? e
                : e.parentElement.querySelector(
                    plus === true ? '.add-person-btn' : `.add-relative-btn[data-side="${plus}"]`
                  )
            ).getBoundingClientRect()
            return {x: r.x, y: r.y, width: r.width, height: r.height}
          }
        }
        return null
      }
      return cherche(document)
    },
    [prenom, plus]
  )
  if (!b) throw new Error(`${prenom} n'est pas dans l'arbre affiché`)
  return b
}

// La ligne « Père », « Enfant »… de la petite fenêtre ; « + » : nouvelle fiche
export const ligneFamille = (page, nom) =>
  page.locator('.relation-row').filter({hasText: nom}).locator('md-icon-button').nth(1)

// La croix de la barre « Éditer »
export const boutonCroix = page =>
  visible(page.locator('#button-close'))

// Le triangle qui déplie les parents ou les enfants dans l'arbre
export const triangle = (page, nom) =>
  visible(page.locator(`g.chart-button[aria-label="${nom}"]`))

// Le menu « Fichier », en haut : le bouton, puis une ligne
export const fichier = page => bouton(page, 'Fichier')
export const ligneFichier = (page, t) =>
  page.locator('racines-file-menu md-menu-item').filter({hasText: t}).first()

// Ouvre un second arbre sans le filmer
export async function ouvrirArbre(page, chemin, nom) {
  await fichier(page).click()
  await page.waitForTimeout(400)
  await ligneFichier(page, 'Ouvrir un fichier').click()
  await page.locator('input[type="file"]').filter({visible: true}).first().setInputFiles(chemin)
  await bouton(page, 'Continuer').click()
  await page.locator('#tree-name input').filter({visible: true}).fill(nom)
  await bouton(page, 'Ouvrir cet arbre').click()
  await texte(page, '4. Rapport de migration').waitFor({timeout: 60000})
}
