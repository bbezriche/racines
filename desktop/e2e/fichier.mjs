#!/usr/bin/env node
/*
Le menu « Fichier » de bout en bout, avec le vrai lanceur : ouvrir deux
fichiers comme deux arbres séparés, passer de l'un à l'autre, importer dans un
arbre qui a déjà du monde, fermer sans quitter, créer, renommer, supprimer,
exporter, réunir les deux arbres, relancer Racines.

  node desktop/e2e/fichier.mjs [--python python3] [--captures DOSSIER]

Prérequis : ceux de scenario_v01.mjs. Les deux arbres d'essai (personnes
inventées) sont dans desktop/e2e/arbres/. Le navigateur est en anglais :
Racines doit rester en français.
*/

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  HERE,
  ROOT,
  api,
  arg,
  button,
  check,
  loadPlaywright,
  pageText,
  startLauncher,
  stopLauncher,
  waitForText,
} from './outils.mjs'

const SHOTS = path.resolve(
  arg('--captures', path.join(ROOT, 'docs', 'captures', 'fichier'))
)
const PERE = path.join(HERE, 'arbres', 'cote-pere.ged')
const MERE = path.join(HERE, 'arbres', 'cote-mere.ged')
const python = arg('--python', process.env.RACINES_PYTHON || 'python3')

const results = []

// Les écrans où l'on peut entrer par erreur : le bouton « ← Accueil » y est
const SCREENS = [
  '/ouvrir',
  '/importer',
  '/reunir',
  '/arbres',
  '/doublons',
  '/sauvegardes',
  '/imprimer',
  '/plus-outils',
  '/export',
  '/tree',
  '/arbre-complet',
  '/people',
  '/map',
  '/settings/user',
]

async function step(page, name, fn) {
  const file = `${String(results.length + 1).padStart(2, '0')}-${name}`
  const started = Date.now()
  try {
    await fn()
    await page.waitForTimeout(400) // fin des mouvements
    await page.screenshot({path: path.join(SHOTS, `${file}.png`)})
    results.push({name, ok: true})
    console.log(`  OK  ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`)
  } catch (error) {
    await page
      .screenshot({path: path.join(SHOTS, `${file}-ECHEC.png`)})
      .catch(() => {})
    results.push({name, ok: false})
    console.log(`  KO  ${name} : ${error.message}`)
    throw error
  }
}

const item = (page, text) =>
  page.locator('racines-file-menu md-menu-item').filter({hasText: text}).first()

async function openMenu(page) {
  await button(page, 'Fichier').click()
  await item(page, 'Exporter cet arbre').or(item(page, 'Nouvel arbre')).first().waitFor()
  await page.waitForTimeout(400)
}

async function menu(page, text) {
  await openMenu(page)
  await item(page, text).click()
}

// Personnes de l'arbre ouvert, d'après l'API
async function people(page) {
  const res = await api(page, 'GET', '/api/people/')
  return res.data
    .map(p => `${p.primary_name.first_name} ${p.primary_name.surname_list[0].surname}`)
    .sort()
}

async function trees(page) {
  return (await api(page, 'GET', '/api/racines/trees')).data
}

async function openFile(page, file, before = async () => {}) {
  await waitForText(page, '1. Choisissez le fichier de votre arbre')
  await page
    .locator('input[type="file"]')
    .filter({visible: true})
    .first()
    .setInputFiles(file)
  await button(page, 'Continuer').click()
  await waitForText(page, '2. Voici ce que contient votre fichier')
  await before()
  await button(page, 'Ouvrir cet arbre').click()
}

async function main() {
  fs.mkdirSync(SHOTS, {recursive: true})
  for (const f of fs.readdirSync(SHOTS)) {
    if (f.endsWith('.png')) fs.rmSync(path.join(SHOTS, f))
  }
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'racines-fichier-'))
  let launcher = await startLauncher(dataDir, python)
  // sans langue système (conteneur Linux), Chromium remplace un nom de fichier
  // accentué par « download » ; sous Windows, rien à régler
  const browser = await loadPlaywright().chromium.launch({
    env: {...process.env, LC_ALL: process.env.LC_ALL || 'C.UTF-8'},
  })
  const context = await browser.newContext({
    viewport: {width: 1366, height: 820},
    deviceScaleFactor: 2,
    locale: 'en-US',
    reducedMotion: 'reduce',
    acceptDownloads: true,
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))

  try {
    await step(page, 'menu-au-premier-lancement', async () => {
      await page.goto(`${launcher.base}/`)
      await waitForText(page, 'Bienvenue dans Racines')
      await page.getByText('Passer la visite').click()
      await openMenu(page)
      const body = await pageText(page)
      for (const text of [
        'Nouvel arbre…',
        'Ouvrir un fichier…',
        'Mon arbre',
        'Tous vos arbres…',
        'Réunir deux arbres…',
        'Importer dans cet arbre…',
        'Exporter cet arbre…',
        'Imprimer une branche…',
        'Sauvegarder maintenant',
        'Renommer cet arbre…',
        'Fermer cet arbre',
      ]) {
        check(body.includes(text), `le menu propose « ${text} »`)
      }
    })

    await step(page, 'ouvrir-un-fichier', async () => {
      await item(page, 'Ouvrir un fichier').click()
      await openFile(page, PERE, async () => {
        const name = page.locator('#tree-name input').filter({visible: true})
        check((await name.inputValue()) === 'cote-pere', 'nom proposé')
        await name.fill('Côté père')
        await page.screenshot({path: path.join(SHOTS, '02a-nom-de-l-arbre.png')})
      })
      const body = await waitForText(page, '4. Rapport de migration', 60000)
      check(body.includes('Tout votre arbre a été repris'), 'rien de perdu')
      check(body.includes('10 personnes importées'), '10 personnes')
      const list = await trees(page)
      check(
        list.length === 1 && list[0].name === 'Côté père',
        'l’arbre vide du départ a été réutilisé'
      )
    })

    await step(page, 'ouvrir-le-deuxieme-fichier', async () => {
      await menu(page, 'Ouvrir un fichier')
      await openFile(page, MERE, async () => {
        await page.locator('#tree-name input').filter({visible: true}).fill('Côté mère')
      })
      await waitForText(page, '11 personnes importées', 60000)
      await button(page, 'Voir mon arbre').or(page.getByRole('link', {name: 'Voir mon arbre'})).first().click()
      await waitForText(page, 'GARNIER Émile')
      check((await people(page)).length === 11, 'pas de mélange')
    })

    await step(page, 'menu-avec-deux-arbres', async () => {
      await openMenu(page)
      await item(page, 'Côté père').waitFor()
    })

    await step(page, 'passer-a-l-autre-arbre', async () => {
      await item(page, 'Côté père').click()
      await waitForText(page, 'Votre arbre « Côté père »')
      const found = await people(page)
      check(found.length === 10, `10 personnes (${found.length})`)
      check(found.includes('Henri Fontaine'), 'Henri est là')
      await waitForText(page, /Votre arbre en bref 10 personnes 4 générations/)
    })

    await step(page, 'menu-au-clavier', async () => {
      await button(page, 'Fichier').focus()
      await page.keyboard.press('Enter')
      await item(page, 'Nouvel arbre').waitFor()
      await page.waitForTimeout(400)
      await page.keyboard.press('Escape')
      await page.waitForTimeout(400)
      check(!(await item(page, 'Nouvel arbre').isVisible()), 'Échap ferme')
      check(!(await pageText(page)).includes('Créer cet arbre'), 'rien choisi')
      await page.keyboard.press('Enter')
      await page.waitForTimeout(400)
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await waitForText(page, 'Le fichier devient un arbre à part')
    })

    await step(page, 'fichier-deja-ouvert', async () => {
      await openFile(page, MERE)
      const body = await waitForText(page, 'Ce fichier est déjà ouvert dans Racines')
      check(body.includes('Ouvrir « Côté mère »'), 'propose son arbre')
      check((await trees(page)).length === 2, 'rien de créé')
      await button(page, 'Annuler').click()
    })

    await step(page, 'importer-dans-un-arbre-qui-a-du-monde', async () => {
      await menu(page, 'Importer dans cet arbre')
      await waitForText(page, 'Importer mon ancien arbre')
      await page
        .locator('racines-view-import[active] input[type="file"]')
        .setInputFiles(MERE)
      await button(page, 'Continuer').click()
      await waitForText(page, '2. Voici ce que contient votre fichier')
      await button(page, 'Importer mon arbre').click()
      const body = await waitForText(page, 'Un nouvel arbre, ou le même ?')
      check(body.includes('Ajouter à « Côté père »'), 'les deux choix')
      check((await people(page)).length === 10, 'rien n’est ajouté sans accord')
    })

    await step(page, 'arbre-ferme', async () => {
      await button(page, 'Annuler').click()
      await menu(page, 'Fermer cet arbre')
      await waitForText(page, 'Aucun arbre n’est ouvert')
      check(launcher.proc.exitCode === null, 'Racines tourne toujours')
      await page.reload()
      await waitForText(page, 'Aucun arbre n’est ouvert')
      // la liste arrive juste après le titre
      const body = await waitForText(page, 'Un arbre vide, à part')
      check(body.includes('Côté mère') && body.includes('Côté père'), 'les deux')
      await openMenu(page)
      const items = await pageText(page)
      check(!items.includes('Exporter cet arbre'), 'rien à exporter')
      await page.keyboard.press('Escape')
    })

    await step(page, 'sortir-sans-arbre-ouvert', async () => {
      await menu(page, 'Ouvrir un fichier')
      await waitForText(page, 'Cliquez ici pour choisir le fichier')
      await page.mouse.wheel(0, 2000)
      await page.locator('#button-back-home').click()
      await waitForText(page, 'Aucun arbre n’est ouvert')
      const count = await page.locator('#button-back-home').count()
      check(count === 0, 'rien à quitter sur la page principale')
      for (const label of ['Ouvrir un fichier', 'Réunir deux arbres']) {
        await menu(page, label)
        await button(page, 'Annuler').click()
        await waitForText(page, 'Aucun arbre n’est ouvert')
      }
    })

    await step(page, 'nouvel-arbre', async () => {
      await button(page, /^Nouvel arbre/).click()
      await waitForText(page, 'Racines crée un arbre vide, à part.')
      await page.waitForTimeout(400)
      await button(page, 'Créer cet arbre').click()
      await waitForText(page, 'Donnez un nom à cet arbre')
      await page.keyboard.type('Essai')
      await page.keyboard.press('Enter')
      await waitForText(page, 'Votre arbre « Essai »')
      check((await people(page)).length === 0, 'arbre vide')
    })

    await step(page, 'renommer', async () => {
      await menu(page, 'Renommer cet arbre')
      await waitForText(page, 'Renommer l’arbre')
      const name = page.locator('md-outlined-text-field#name input').filter({visible: true})
      await name.fill('Côté père')
      await button(page, 'Renommer').click()
      await waitForText(page, /déjà/)
      await name.fill('Essai de cousins')
      await button(page, 'Renommer').click()
      await waitForText(page, 'Votre arbre « Essai de cousins »')
    })

    await step(page, 'vos-arbres', async () => {
      await menu(page, 'Tous vos arbres')
      await waitForText(page, 'Chaque arbre est rangé à part')
      check((await trees(page)).length === 3, 'trois arbres')
    })

    await step(page, 'supprimer', async () => {
      await button(page, 'Supprimer l’arbre Essai de cousins').click()
      await waitForText(page, 'Supprimer « Essai de cousins » ?')
      await page.waitForTimeout(400)
      await page.screenshot({path: path.join(SHOTS, '13a-confirmation.png')})
      await button(page, 'Oui, supprimer').click()
      await page.waitForTimeout(1500)
      await waitForText(page, 'Vos arbres')
      const list = await trees(page)
      check(list.length === 2, 'il en reste deux')
      check(list[0].name === 'Côté père', 'le précédent est ouvert')
    })

    await step(page, 'exporter', async () => {
      await menu(page, 'Exporter cet arbre')
      await waitForText(page, 'Personnes vivantes')
      await page
        .locator('grampsjs-view-export md-filled-button')
        .filter({visible: true})
        .first()
        .click()
      const link = button(page, 'Télécharger')
      await link.waitFor({timeout: 30000})
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        link.click(),
      ])
      check(
        download.suggestedFilename() === 'Côté père.ged',
        `nom du fichier : ${download.suggestedFilename()}`
      )
    })

    await step(page, 'reunir-choix', async () => {
      await menu(page, 'Réunir deux arbres')
      await waitForText(page, '1. Quels arbres voulez-vous réunir ?')
      check(
        await button(page, 'Chercher les personnes en commun').isEnabled(),
        'les deux arbres sont déjà cochés'
      )
    })

    await step(page, 'reunir-verifier', async () => {
      await button(page, 'Chercher les personnes en commun').click()
      const body = await waitForText(page, 'Reconnues dans les deux arbres')
      check(body.includes('Est-ce la même personne ?'), 'un cas à vérifier')
      check(body.includes('GARNIER'), 'les noms')
    })

    await step(page, 'reunir-repondre', async () => {
      const list = page.locator('racines-view-merge #unsure')
      const pairs = await list.locator('li.pair').count()
      for (let i = 0; i < pairs; i += 1) {
        const pair = list.locator('li.pair').nth(i)
        const text = await pair.innerText()
        await pair
          .locator(/Jeanne/.test(text) ? 'button.different' : 'button.same')
          .click()
      }
      await waitForText(page, 'tout est vérifié')
      const field = page.locator('#union-name input').filter({visible: true})
      check(
        (await field.inputValue()) === 'Côté père et Côté mère',
        'nom proposé'
      )
      await field.fill('Toute la famille')
      await field.scrollIntoViewIfNeeded()
    })

    await step(page, 'reunir-bilan', async () => {
      await button(page, 'Réunir les deux arbres').click()
      const body = await waitForText(
        page,
        'Vos deux arbres sont réunis dans « Toute la famille ».',
        60000
      )
      check(body.includes('17 personnes : 10 de'), body.slice(0, 900))
      const names = await people(page)
      check(names.filter(n => /^Claire/.test(n)).length === 1, 'une Claire')
      check(names.filter(n => /^Jeanne/.test(n)).length === 2, 'deux Jeanne')
      const list = await trees(page)
      check(
        list.find(t => t.name === 'Côté père')?.people === 10 &&
          list.find(t => t.name === 'Côté mère')?.people === 11,
        'les deux arbres de départ sont intacts'
      )
    })

    await step(page, 'reunir-differences', async () => {
      const table = page.locator('racines-view-merge table')
      const body = await table.innerText()
      check(body.includes('Michel'), 'la date de Michel diffère')
      await table.scrollIntoViewIfNeeded()
    })

    await step(page, 'arbre-reuni', async () => {
      await page.getByRole('link', {name: 'Voir mon arbre'}).or(button(page, 'Voir mon arbre')).first().click()
      const body = await waitForText(page, /Joseph/)
      check(body.includes('Antoine'), 'les deux branches à la fois')
      check(/FONTAINE,? Claire/.test(body), 'Claire est au départ de l’arbre')
    })

    // « Tout l'arbre » de l'arbre réuni : un arbre en couleur, l'autre en gris
    const fullTree = () =>
      page.evaluate(() => {
        let view = null
        const walk = root => {
          for (const el of root.querySelectorAll('*')) {
            if (el.localName === 'racines-view-full-tree') view = el
            if (el.shadowRoot) walk(el.shadowRoot)
          }
        }
        walk(document)
        const {_chart: chart, _tree: tree} = view
        const given = id => tree.people[id].name_given
        return {
          all: tree.people.map(p => p.name_given),
          grey: chart._shown
            ? tree.people.map((_, id) => id).filter(id => !chart._shown.has(id)).map(given)
            : [],
          chosen: view._chosen.map(given),
          k: chart.transform.k,
          covered: chart._covered.right,
        }
      })
    const box = name => page.getByRole('checkbox', {name}).filter({visible: true})
    const checked = async () => [
      await box(/Côté père/).isChecked(),
      await box(/Côté mère/).isChecked(),
    ].join()

    await step(page, 'un-arbre-ou-l-autre', async () => {
      await page.goto(`${launcher.base}/arbre-complet`)
      await waitForText(page, '17 personnes, ')
      check((await checked()) === 'true,true', 'les deux arbres sont cochés')
      check((await fullTree()).grey.length === 0, 'tout est en couleur')
      const shot = name => page.screenshot({path: path.join(SHOTS, `${name}.png`)})
      await shot('22a-les-deux-arbres')

      await box(/Côté mère/).click()
      let {grey, all} = await fullTree()
      check(grey.length === 7, `7 personnes du côté mère en gris (${grey})`)
      check(!grey.includes('Claire'), 'Claire est dans les deux arbres')
      check(!grey.includes('Henri'), 'le côté père reste en couleur')
      await page.waitForTimeout(400)
      await shot('22b-cote-pere')

      // décocher le dernier montre l'autre : jamais une page toute grise
      await box(/Côté père/).click()
      check((await checked()) === 'false,true', 'l’autre arbre prend le relais')
      grey = (await fullTree()).grey
      check(grey.length === 6, `6 personnes du côté père en gris (${grey})`)
      check(grey.includes('Henri') && !grey.includes('Claire'), `${grey}`)
      check(all.length === 17, 'personne n’a disparu')
    })

    await step(page, 'un-arbre-au-clavier', async () => {
      await box(/Côté père/).focus()
      await page.keyboard.press('Space')
      check((await checked()) === 'true,true', 'les deux arbres à nouveau')
      check((await fullTree()).grey.length === 0, 'tout est en couleur')
    })

    await step(page, 'replier-la-carte', async () => {
      const search = page.getByRole('combobox', {name: 'Trouver une personne'})
      await search.fill('Claire')
      await page.waitForTimeout(200)
      await page.keyboard.press('Enter')
      await waitForText(page, 'Voir la fiche')
      check(
        (await pageText(page)).includes('Vient de : Côté père et Côté mère'),
        'la fiche dit d’où vient Claire'
      )
      await button(page, 'Tout voir').click()
      await page.waitForTimeout(600)
      const open = await fullTree()
      check(open.covered > 0, 'la carte cache une partie de l’arbre')
      await page.screenshot({path: path.join(SHOTS, '24a-carte-ouverte.png')})
      await button(page, 'Replier la carte').click()
      await page.waitForTimeout(400)
      const body = await pageText(page)
      check(!body.includes('Voir la fiche'), 'le détail est replié')
      check(/FONTAINE,? Claire/.test(body), 'le nom reste')
      const folded = await fullTree()
      check(folded.chosen.join() === 'Claire', 'Claire est toujours choisie')
      check(folded.covered === 0, 'l’arbre a toute la place')
      check(folded.k >= open.k, 'l’arbre n’est pas plus petit')
    })

    await step(page, 'deplier-la-carte', async () => {
      await button(page, 'Déplier la carte').focus()
      await page.keyboard.press('Enter')
      await waitForText(page, 'Voir la fiche')
      // repliée, elle le reste d'une personne à l'autre
      await button(page, 'Replier la carte').click()
      await page.getByRole('combobox', {name: 'Trouver une personne'}).fill('Joseph')
      await page.waitForTimeout(200)
      await page.keyboard.press('Enter')
      await page.waitForTimeout(800)
      check((await fullTree()).chosen.join() === 'Joseph', 'Joseph est choisi')
      check(!(await pageText(page)).includes('Voir la fiche'), 'toujours repliée')
      await button(page, 'Déplier la carte').click()
      await waitForText(page, 'Voir la fiche')
    })

    await step(page, 'petit-ecran-tout-l-arbre', async () => {
      await page.setViewportSize({width: 600, height: 800})
      await page.waitForTimeout(600)
      await box(/Côté mère/).click()
      check((await fullTree()).grey.length === 7, 'les cases restent utilisables')
      await button(page, 'Replier la carte').click()
      await box(/Côté mère/).click()
      await page.setViewportSize({width: 1366, height: 820})
    })

    await step(page, 'sortir-de-chaque-ecran', async () => {
      const wide = () =>
        page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        )
      for (const url of SCREENS) {
        await page.goto(`${launcher.base}${url}`)
        const home = page.locator('#button-back-home')
        await home.waitFor()
        check((await wide()) <= 0, `${url} : rien ne dépasse`)
        await home.click()
        await page.waitForURL(`${launcher.base}/`)
        await home.waitFor({state: 'detached'})
      }
      // « Tout l'arbre » a aussi son propre retour, vers l'arbre
      await page.goto(`${launcher.base}/arbre-complet`)
      await page.locator('#btn-back').click()
      await page.waitForURL(`${launcher.base}/tree/**`)
    })

    await step(page, 'petit-ecran', async () => {
      await page.goto(`${launcher.base}/arbres`)
      await waitForText(page, 'Chaque arbre est rangé à part')
      await page.setViewportSize({width: 420, height: 800})
      await page.waitForTimeout(500)
      await openMenu(page)
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      )
      check(wide <= 0, `rien ne dépasse (${wide} px)`)
    })

    await step(page, 'relance', async () => {
      await page.setViewportSize({width: 1366, height: 820})
      await stopLauncher(launcher, dataDir)
      launcher = await startLauncher(dataDir, python)
      const again = await context.newPage()
      await again.goto(`${launcher.base}/`)
      await waitForText(again, /Toute la famille/)
      check((await people(again)).length === 17, 'le dernier arbre est rouvert')
      await again.screenshot({path: path.join(SHOTS, '20a-relance.png')})
      await again.close()
    })
    check(errors.length === 0, `erreurs dans la page : ${errors.join(' | ')}`)
  } finally {
    const failed = results.filter(r => !r.ok)
    console.log(`\n${results.length - failed.length}/${results.length} étapes réussies`)
    if (errors.length) console.log('Erreurs JS :', errors)
    await browser.close()
    await stopLauncher(launcher, dataDir)
    fs.rmSync(dataDir, {recursive: true, force: true})
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
