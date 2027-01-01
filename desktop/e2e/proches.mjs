#!/usr/bin/env node
/*
Modifier une fiche et ajouter un proche depuis l'arbre, dans le vrai lanceur,
sur une famille inventée (les Valombre des vidéos).

  node desktop/e2e/proches.mjs [--python python3] [--captures dossier]

Vérifie, en allant relire chaque famille enregistrée : le « + » de la carte
(modifier la fiche, tous les proches), les petits « + » des côtés (enfant,
parent, frère, sœur ou conjoint), à la souris et au clavier, dans chaque sens
de l'arbre. Environ une minute.
*/

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  ROOT,
  api,
  arg,
  loadPlaywright,
  startLauncher,
  stopLauncher,
  waitForText,
} from './outils.mjs'
import {gedcom} from '../../tools/videos/lib/famille.mjs'

const python = arg('--python', process.env.RACINES_PYTHON || 'python3')
const SHOTS = path.resolve(
  arg('--captures', path.join(ROOT, 'docs', 'captures', 'proches'))
)

function check(condition, message) {
  if (!condition) throw new Error(message)
  console.log(`  OK  ${message}`)
}

async function main() {
  fs.mkdirSync(SHOTS, {recursive: true})
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'racines-proches-'))
  const launcher = await startLauncher(dataDir, python)
  const browser = await loadPlaywright().chromium.launch()
  const context = await browser.newContext({
    viewport: {width: 1366, height: 768},
    deviceScaleFactor: 2,
    locale: 'fr-FR',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const shoot = name => page.screenshot({path: path.join(SHOTS, `${name}.png`)})

  const go = async route => {
    await page.evaluate(r => {
      window.history.pushState({}, '', r)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }, route)
    await page.waitForTimeout(900)
  }
  // Les fiches enregistrées, par prénom
  const people = async () => {
    const {data} = await api(
      page,
      'GET',
      '/api/people/?extend=primary_parent_family,family_list'
    )
    return Object.fromEntries(data.map(p => [p.primary_name.first_name, p]))
  }
  const childrenOf = family => (family?.child_ref_list ?? []).map(c => c.ref)

  const tree = async (chart, name) => {
    await go(`/tree/${chart}/${(await people())[name].gramps_id}`)
    await page.locator('md-fab').filter({visible: true}).first().click()
    await node(name).locator('.add-person-btn').waitFor()
  }
  const node = name =>
    page
      .locator('.person-node, .node.person')
      .filter({visible: true})
      .filter({
        has: page.locator('.person-card text', {
          hasText: new RegExp(`^${name}$`),
        }),
      })
      .first()
  const plus = (name, side) =>
    node(name).locator(`.add-relative-btn[data-side="${side}"]`)
  const sides = name =>
    node(name)
      .locator('.add-relative-btn')
      .evaluateAll(all => all.map(b => b.dataset.side).join(' '))
  const dialog = () =>
    page.locator('grampsjs-tree-chart-add-person md-dialog[open]').first()
  const row = (label, existing = false) =>
    page
      .locator('.relation-row')
      .filter({hasText: label})
      .locator('md-icon-button')
      .nth(existing ? 0 : 1)
  const rows = () =>
    page
      .locator('.relation-row > span')
      .evaluateAll(all => all.map(s => s.textContent.trim()))
  const form = () =>
    page
      .locator('grampsjs-tree-chart-add-person')
      .locator(
        'grampsjs-form-new-person, grampsjs-form-new-child, grampsjs-form-new-spouse'
      )
  const gender = () =>
    form().locator('#select-gender').evaluate(s => s.value)
  const save = async (first, last, done) => {
    await form().getByLabel('Prénom', {exact: true}).fill(first)
    await form().getByLabel('Nom', {exact: true}).fill(last)
    await form().locator('md-filled-button', {hasText: 'Enregistrer'}).click()
    await waitForText(page, done)
    await page.waitForTimeout(800)
  }

  try {
    await page.goto(`${launcher.base}/`)
    await page.getByText('Passer la visite').click({timeout: 60000})
    await page.evaluate(async text => {
      const body = new FormData()
      body.append('file', new Blob([text]), 'valombre.ged')
      await fetch('/api/racines/gedcom/import', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('access_token')}`,
        },
        body,
      })
    }, gedcom())
    await page.goto(`${launcher.base}/`)
    await page.waitForTimeout(1000)

    console.log('Les boutons de la carte')
    await tree('ancestor', 'Claire')
    check(
      (await sides('Claire')) === 'descendants beside',
      'pas de « + » parent quand le père et la mère sont connus'
    )
    check(
      (await sides('Jeanne')) === 'descendants ancestors beside',
      'les trois petits « + » quand il manque un parent'
    )
    check(
      (await plus('Jeanne', 'ancestors').getAttribute('aria-label')) ===
        'Ajouter un parent à Jeanne',
      'chaque « + » dit ce qu’il fait'
    )
    const places = await node('Jeanne').evaluate(n => {
      const c = n.querySelector('.person-card').getBoundingClientRect()
      return Object.fromEntries(
        [...n.querySelectorAll('.add-relative-btn')].map(b => {
          const r = b.getBoundingClientRect()
          return [
            b.dataset.side,
            [
              (r.x + r.width / 2 - c.x) / c.width,
              (r.y + r.height / 2 - c.y) / c.height,
            ],
          ]
        })
      )
    })
    check(
      places.descendants[0] < 0.1 &&
        places.ancestors[0] > 0.9 &&
        places.beside[1] < 0.1,
      'enfant à gauche, parent à droite, frère, sœur ou conjoint en haut'
    )
    await shoot('01-les-petits-plus')

    console.log('Le « + » de la carte')
    await node('Claire').locator('.add-person-btn').click()
    await dialog().waitFor()
    await page.waitForTimeout(500)
    check(
      (await rows()).join(' ') === 'Frère Sœur Conjoint Enfant',
      'frère, sœur, conjoint, enfant'
    )
    await shoot('02-menu-du-plus')
    await page.locator('#edit-person').click()
    await page.waitForURL(/\/person\//)
    await page.locator('#button-close').filter({visible: true}).waitFor()
    await page.waitForTimeout(900)
    const claire = (await people()).Claire
    check(
      page.url().endsWith(claire.gramps_id),
      '« Modifier la fiche » ouvre sa fiche, prête à modifier'
    )
    await shoot('03-fiche-a-modifier')
    await page.locator('#button-close').filter({visible: true}).click()
    await go('/')
    await go(`/person/${claire.gramps_id}`)
    check(
      await page
        .locator('grampsjs-view-person md-fab')
        .filter({visible: true})
        .count(),
      'ouverte ensuite normalement, la fiche n’est pas en modification'
    )

    console.log('À gauche : un enfant')
    await tree('ancestor', 'Claire')
    await plus('Claire', 'descendants').click()
    await waitForText(page, 'Ajouter un enfant')
    await page.waitForTimeout(500)
    await shoot('04-ajouter-un-enfant')
    await save('Hugo', 'Montbrume', /Enfant ajouté : MONTBRUME Hugo/)
    await shoot('05-enfant-ajoute')
    let all = await people()
    check(
      childrenOf(all.Claire.extended.families[0]).includes(all.Hugo.handle) &&
        all.Hugo.extended.primary_parent_family.father_handle ===
          all.Julien.handle,
      'Hugo est l’enfant de Claire et de Julien'
    )
    await page.getByText('Voir dans l’arbre').click()
    await page.waitForURL(/relationship/)
    await node('Hugo').waitFor()
    check(await node('Léa').count(), '« Voir dans l’arbre » le montre en famille')

    console.log('À droite : un parent')
    await tree('ancestor', 'Claire')
    await plus('Jeanne', 'ancestors').click()
    await dialog().waitFor()
    check((await rows()).join(' ') === 'Père Mère', 'père ou mère')
    await page.waitForTimeout(500)
    await shoot('06-ajouter-un-parent')
    await row('Père').click()
    await form().locator('#select-gender').waitFor()
    await page.waitForTimeout(400)
    check((await gender()) === '1', 'pour un père, « Masculin » est déjà choisi')
    await save('Gaston', 'Tilleux', /Père ajouté : TILLEUX Gaston/)
    await node('Gaston').waitFor()
    all = await people()
    check(
      all.Jeanne.extended.primary_parent_family.father_handle ===
        all.Gaston.handle,
      'Gaston est le père de Jeanne, et il apparaît dans l’arbre'
    )
    await plus('Jeanne', 'ancestors').click()
    await waitForText(page, 'Ajouter la mère')
    await page.waitForTimeout(400)
    check((await gender()) === '0', 'il ne manque que la mère : sa fiche s’ouvre')
    await form().locator('md-text-button', {hasText: 'Annuler'}).first().click()
    await page.waitForTimeout(600)
    check(!(await dialog().count()), '« Annuler » revient à l’arbre')

    console.log('En haut : un frère, une sœur ou un conjoint')
    await plus('Jeanne', 'beside').focus()
    await page.keyboard.press('Enter')
    await dialog().waitFor()
    check(
      (await rows()).join(' ') === 'Frère Sœur Conjoint',
      'frère, sœur ou conjoint, ouvert au clavier'
    )
    await page.waitForTimeout(500)
    await shoot('07-frere-soeur-ou-conjoint')
    await row('Sœur').click()
    await form().locator('#select-gender').waitFor()
    await page.waitForTimeout(400)
    check((await gender()) === '0', 'pour une sœur, « Féminin » est déjà choisi')
    await save('Odette', 'Tilleux', /Sœur ajoutée : TILLEUX Odette/)
    all = await people()
    check(
      all.Odette.extended.primary_parent_family.handle ===
        all.Jeanne.extended.primary_parent_family.handle,
      'Odette a les mêmes parents que Jeanne'
    )

    // Parents inconnus : le frère d'abord, le père ensuite
    await tree('ancestor', 'Julien')
    await plus('Julien', 'beside').click()
    await row('Frère').click()
    await form().locator('#select-gender').waitFor()
    await save('Basile', 'Montbrume', /Frère ajouté : MONTBRUME Basile/)
    await plus('Julien', 'ancestors').click()
    await row('Père').click()
    await form().locator('#select-gender').waitFor()
    await save('Octave', 'Montbrume', /Père ajouté : MONTBRUME Octave/)
    all = await people()
    check(
      [all.Julien, all.Basile].every(
        p =>
          p.extended.primary_parent_family.father_handle === all.Octave.handle
      ),
      'sans parents connus, le père ajouté ensuite est celui des deux frères'
    )

    // Une personne déjà dans l'arbre
    await api(page, 'POST', '/api/objects/', [
      {
        _class: 'Person',
        gender: 0,
        primary_name: {
          _class: 'Name',
          first_name: 'Solange',
          surname_list: [{_class: 'Surname', surname: 'Asterne'}],
        },
      },
    ])
    const link = async (name, search) => {
      await tree('ancestor', name)
      await plus(name, 'beside').click()
      await row('Sœur', true).click()
      const picker = page.locator('grampsjs-form-personref')
      await picker.getByText('Sélectionner', {exact: true}).click()
      await picker.locator('input').first().fill(search)
      await picker
        .getByText(new RegExp(search))
        .filter({visible: true})
        .last()
        .click()
      await picker.locator('md-filled-button', {hasText: 'Enregistrer'}).click()
    }
    await link('Françoise', 'Solange')
    await waitForText(page, /Sœur ajoutée : ASTERNE Solange/)
    all = await people()
    check(
      all.Solange.extended.primary_parent_family?.handle ===
        all.Françoise.extended.primary_parent_family?.handle,
      'une sœur déjà dans l’arbre est reliée, sans fiche en double'
    )
    await link('Françoise', 'Berthe')
    await waitForText(page, /a déjà d’autres parents/)
    check(true, 'une personne qui a d’autres parents n’est pas déplacée')
    await page.keyboard.press('Escape')

    await tree('ancestor', 'Antoine')
    await plus('Antoine', 'beside').click()
    await row('Conjoint').click()
    await form().locator('#select-gender').waitFor()
    await save('Sophie', 'Orsenne', /Conjoint ajouté : ORSENNE Sophie/)
    all = await people()
    check(
      all.Antoine.extended.families[0]?.mother_handle === all.Sophie.handle,
      'Sophie est la conjointe d’Antoine'
    )

    console.log('Dans les autres arbres')
    for (const chart of ['descendant', 'hourglass']) {
      await tree(chart, 'Jeanne')
      check(
        (await sides('Jeanne')) === 'descendants ancestors beside',
        `${chart} : les petits « + » sont là`
      )
    }
    await tree('relationship', 'Claire')
    await page.waitForTimeout(600)
    await shoot('08-graphique-relationnel')
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('grampsjs_settings')) ?? {}
      localStorage.setItem(
        'grampsjs_settings',
        JSON.stringify({...s, theme: 'dark'})
      )
    })
    await page.goto(`${launcher.base}/`)
    await page.waitForTimeout(1000)
    await tree('ancestor', 'Claire')
    await page.waitForTimeout(600)
    await shoot('09-sombre')
    await page.locator('#button-close').filter({visible: true}).click()
    await page.waitForTimeout(400)
    check(
      !(await page.locator('.add-relative-btn').count()),
      'la croix termine : les « + » disparaissent'
    )
    check(!errors.length, `aucune erreur dans la page ${errors.join(' ; ')}`)
  } catch (e) {
    await shoot('erreur').catch(() => {})
    throw e
  } finally {
    await browser.close()
    await stopLauncher(launcher, dataDir)
    fs.rmSync(dataDir, {recursive: true, force: true})
  }
}

main().catch(e => {
  console.error(e.message)
  process.exit(1)
})
