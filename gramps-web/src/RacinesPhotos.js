/*
The photos that the user took as a background. They stay on this computer, in
the database of the window (IndexedDB), and never go to the server. What is
kept is a copy cut down to the size of a screen: the original is not touched,
and neither its place nor its date, which a phone writes in the file, is kept.
*/

import {measureTones} from './RacinesBackgroundTones.js'

const DB_NAME = 'racines-fonds'
const STORE = 'photos'
export const MAX_SIDE = 2560
const THUMBNAIL = {width: 320, height: 180}
// below this width, a photo looks blurred once it fills a window
const SMALL = 1000
export const MAX_FILE_SIZE = 60 * 1024 * 1024

export class PhotoError extends Error {}

function asPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function withStore(mode, action) {
  const opening = indexedDB.open(DB_NAME, 1)
  opening.onupgradeneeded = () =>
    opening.result.createObjectStore(STORE, {keyPath: 'id'})
  const db = await asPromise(opening)
  try {
    const transaction = db.transaction(STORE, mode)
    const done = new Promise((resolve, reject) => {
      transaction.oncomplete = resolve
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
    const result = await asPromise(action(transaction.objectStore(STORE)))
    // a photo is only said to be kept once it is written
    await done
    return result
  } finally {
    db.close()
  }
}

// The addresses of the photos already read, until the window closes
const urls = new Map()

// The address of a photo for CSS, or an empty string if it is not there
export async function photoUrl(id) {
  if (!urls.has(id)) {
    const photo = await withStore('readonly', store => store.get(id))
    if (!photo) return ''
    if (!urls.has(id)) urls.set(id, URL.createObjectURL(photo.image))
  }
  return urls.get(id)
}

// The photos, oldest first: {id, name, tones, thumbnail}
export async function listPhotos() {
  const photos = await withStore('readonly', store => store.getAll())
  return photos
    .sort((a, b) => a.added - b.added)
    .map(({id, name, tones, thumbnail}) => ({id, name, tones, thumbnail}))
}

export async function removePhoto(id) {
  await withStore('readwrite', store => store.delete(id))
  if (urls.has(id)) URL.revokeObjectURL(urls.get(id))
  urls.delete(id)
}

// The size of a picture once its longest side is at most `max`
export function fitWithin(width, height, max = MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

// What keeps a file from being used, in plain French, or an empty string
export function fileProblem(file) {
  if (/\.(heic|heif)$/i.test(file.name) || /hei[cf]/i.test(file.type)) {
    return 'Cette photo est au format des iPhone (HEIC), que Racines ne sait pas lire. Enregistrez-la d’abord en JPEG, ou choisissez-en une autre.'
  }
  if (file.type && !file.type.startsWith('image/')) {
    return 'Ce fichier n’est pas une image. Choisissez une photo.'
  }
  if (file.size > MAX_FILE_SIZE) {
    return 'Cette image est trop lourde. Choisissez-en une plus petite.'
  }
  return ''
}

function draw(source, width, height, cover = false) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', {willReadFrequently: width < 400})
  ctx.imageSmoothingQuality = 'high'
  // transparent pictures: on white, not on the black of a JPEG
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  const scale = cover
    ? Math.max(width / source.width, height / source.height)
    : width / source.width
  const w = source.width * scale
  const h = cover ? source.height * scale : height
  ctx.drawImage(source, (width - w) / 2, (height - h) / 2, w, h)
  return canvas
}

function toBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => (blob ? resolve(blob) : reject(new Error('toBlob'))),
      'image/jpeg',
      quality
    )
  })
}

// Keeps a file chosen by the user. Gives the photo as listPhotos() does,
// with `small` if it will look blurred.
export async function addPhoto(file) {
  const problem = fileProblem(file)
  if (problem) throw new PhotoError(problem)
  let picture
  try {
    // turned the right way up, as the camera noted it
    picture = await createImageBitmap(file, {imageOrientation: 'from-image'})
  } catch (e) {
    throw new PhotoError(
      'Racines n’arrive pas à lire cette image. Choisissez une photo au format JPEG ou PNG.'
    )
  }
  const size = fitWithin(picture.width, picture.height)
  const small = picture.width < SMALL
  const image = await toBlob(draw(picture, size.width, size.height), 0.88)
  const thumbnail = await toBlob(
    draw(picture, THUMBNAIL.width, THUMBNAIL.height, true),
    0.82
  )
  const sample = draw(picture, 96, 54)
  const tones = measureTones(
    sample.getContext('2d').getImageData(0, 0, 96, 54).data
  )
  picture.close()
  const photo = {
    id: `photo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: file.name,
    added: Date.now(),
    tones,
    image,
    thumbnail,
  }
  try {
    await withStore('readwrite', store => store.add(photo))
  } catch (e) {
    throw new PhotoError(
      'La photo n’a pas pu être gardée. Il manque peut-être de la place sur le disque.'
    )
  }
  // asks the browser not to clear it to make room; it may refuse
  navigator.storage?.persist?.().catch(() => false)
  return {id: photo.id, name: photo.name, tones, thumbnail, small}
}
