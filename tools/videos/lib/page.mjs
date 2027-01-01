/*
La page qui rassemble les vidéos : index.html, à ouvrir d'un double-clic, sans
Internet. Les sous-titres sont dans la page, car un navigateur refuse de lire
un fichier .vtt ouvert depuis le disque.
*/

import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

// Dans l'ordre où l'on apprend
const PARTIES = [
  ['Pour commencer', ['01', '02', '03', '16', '20', '07']],
  ['Compléter l’arbre', ['04', '05', '21', '06', '08', '09', '15']],
  ['Mettre l’arbre à l’abri', ['10', '11']],
  ['Imprimer et partager', ['17', '14']],
  ['Reprendre et ranger', ['12', '18', '19', '13']],
]

export function ordonner(ids) {
  const reste = new Set(ids)
  const parties = PARTIES.map(([nom, numeros]) => [
    nom,
    numeros.flatMap(n => ids.filter(id => id.startsWith(`${n}-`) && reste.delete(id))),
  ])
  if (reste.size) parties.push(['Autres vidéos', [...reste]])
  return parties.filter(([, liste]) => liste.length)
}

export function repliques(vtt) {
  const s = h => h.split(':').reduce((n, x) => n * 60 + Number(x), 0)
  return vtt
    .split(/\n\n+/)
    .slice(1)
    .filter(b => b.includes('-->'))
    .map(b => {
      const [temps, ...texte] = b.trim().split('\n')
      const [de, a] = temps.split(' --> ')
      return [s(de), s(a), texte.join(' ')]
    })
}

// films : {id: film minuté}
export function ecrirePage(films, sortie, ici, racine) {
  const images = path.join(sortie, 'images')
  fs.mkdirSync(images, {recursive: true})
  const parties = ordonner(Object.keys(films)).map(([nom, ids]) => ({
    nom,
    videos: ids.map(id => {
      const film = films[id]
      const mp4 = path.join(sortie, `${id}.mp4`)
      // la vignette : juste avant un clic, quand l'écran est agrandi, sans la légende
      const utiles = film.scenes.filter(s => !['titre', 'retenir'].includes(s.type))
      const cliquees = utiles.filter(s => s.clics?.length)
      const scene = film.vignette === undefined ? (cliquees.at(-1) ?? utiles.at(-1)) : utiles.at(film.vignette)
      const instant = scene.clics?.length ? scene.clics.at(-1) - 0.05 : scene.duree - 0.45
      const image = (t, nom_, filtre) =>
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(t), '-i', mp4, '-frames:v', '1', '-vf', filtre, '-q:v', '4', path.join(images, nom_)])
      image(scene.debut + instant, `${id}.jpg`, film.cadrage ? `crop=${film.cadrage},scale=480:270` : 'crop=1440:810:240:60,scale=480:270')
      image(film.scenes[0].duree - 0.45, `${id}-titre.jpg`, 'scale=1280:-2')
      return {
        id,
        titre: film.titre,
        resume: film.resume,
        duree: Math.round(film.duree),
        retenir: film.scenes.find(s => s.type === 'retenir')?.lignes ?? [],
        paroles: repliques(fs.readFileSync(path.join(sortie, `${id}.vtt`), 'utf-8')),
      }
    }),
  }))
  fs.copyFileSync(path.join(racine, 'gramps-web/fonts/Inter-roman.var.woff2'), path.join(sortie, 'images', 'Inter.woff2'))
  const donnees = JSON.stringify(parties).replaceAll('<', '\\u003c')
  const page = fs.readFileSync(path.join(ici, 'lib/page.html'), 'utf-8').replace('/*DONNEES*/[]', () => donnees)
  fs.writeFileSync(path.join(sortie, 'index.html'), page)
}
