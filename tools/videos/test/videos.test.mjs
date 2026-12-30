import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {test} from 'node:test'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {PERSONNES, gedcom, portraitSvg} from '../lib/famille.mjs'
import {ordonner, repliques} from '../lib/page.mjs'

const DOSSIER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scenarios')
const fichiers = fs.readdirSync(DOSSIER).filter(f => f.endsWith('.mjs')).sort()

test('chaque scénario a un titre, un résumé, un numéro unique et une carte « À retenir »', async () => {
  const numeros = fichiers.map(f => f.slice(0, 2))
  assert.equal(new Set(numeros).size, fichiers.length)
  for (const f of fichiers) {
    assert.match(f, /^\d\d-[a-z-]+\.mjs$/)
    const {default: sc} = await import(pathToFileURL(path.join(DOSSIER, f)))
    assert.ok(sc.titre && sc.resume, f)
    assert.equal(typeof sc.jouer, 'function', f)
    assert.match(sc.jouer.toString(), /\.retenir\(/, f)
  }
})

test('chaque vidéo est rangée une seule fois, dans une partie nommée', () => {
  const ids = fichiers.map(f => f.replace('.mjs', ''))
  const parties = ordonner(ids)
  assert.deepEqual(parties.flatMap(([, l]) => l).sort(), ids)
  assert.ok(!parties.some(([nom]) => nom === 'Autres vidéos'))
})

test('une vidéo inconnue de la page y figure quand même', () => {
  assert.deepEqual(ordonner(['99-essai']), [['Autres vidéos', ['99-essai']]])
})

test('les sous-titres sont relus avec leurs temps', () => {
  const vtt = 'WEBVTT\n\n00:00:00.500 --> 00:01:03.250\nBonjour.\n\n01:00:00.000 --> 01:00:01.000\nAu revoir.\n'
  assert.deepEqual(repliques(vtt), [
    [0.5, 63.25, 'Bonjour.'],
    [3600, 3601, 'Au revoir.'],
  ])
})

test('la famille fictive est complète, et le doublon ne vient que sur demande', () => {
  const personnes = g => g.match(/^0 @I\d+@ INDI/gm).length
  assert.equal(personnes(gedcom()), PERSONNES.length)
  assert.equal(personnes(gedcom({doublon: true})), PERSONNES.length + 1)
  for (const [i, p] of PERSONNES.entries()) assert.match(portraitSvg(p[0], p[3], i), /^<svg/)
})
