/*
Several trees on the same PC (/api/racines/trees): the requests, and what
the page does when another tree opens or when the open one is closed.

Opening a tree gives new tokens: the page stores them and loads again, so
that nothing of the previous tree stays on the screen. Closing a tree only
hides it (the flag lives as long as the window): the next launch of Racines
opens the last tree again.
*/

import {
  ACCESS_TOKEN_EXPIRY_MS,
  clearMediaCaches,
  storeAuthToken,
  storeRefreshToken,
} from './api.js'
import {isRacinesLocal} from './RacinesLocalLogin.js'
import {
  formatNumber,
  formatWhenFr,
  racinesGet,
  racinesPost,
  racinesPut,
  racinesResult,
} from './RacinesApi.js'

const CLOSED_KEY = 'racines_tree_closed'

// The files that can be opened or imported
export const TREE_FILE_ACCEPT = '.ged,.gedcom,.gramps,.gpkg,.gw,text/plain'
const TREE_FILE_RE = /\.(ged|gedcom|gramps|gpkg|gw)$/i

// Loading a page of the app, replaced in the unit tests
export const racinesPageLoader = {
  go(url) {
    window.location.assign(url)
  },
}

// Several trees exist only in the program installed on the PC, not on a
// shared server
export function hasSeveralTrees() {
  return isRacinesLocal()
}

export function isTreeFile(name) {
  return TREE_FILE_RE.test(name ?? '')
}

// « Durand.ged » → « Durand », the name proposed for the new tree
export function treeNameFromFile(name) {
  return (name ?? '').replace(TREE_FILE_RE, '').replace(/_+/g, ' ').trim()
}

// --- Closed tree -----------------------------------------------------------

// The pages that need no open tree
export const CLOSED_PAGES = ['ouvrir', 'reunir', 'apprendre']

export function isTreeClosed() {
  try {
    return (
      hasSeveralTrees() && window.sessionStorage.getItem(CLOSED_KEY) === '1'
    )
  } catch {
    return false
  }
}

function setTreeClosed(closed) {
  try {
    if (closed) {
      window.sessionStorage.setItem(CLOSED_KEY, '1')
    } else {
      window.sessionStorage.removeItem(CLOSED_KEY)
    }
  } catch {
    // without session storage the tree cannot stay closed: nothing is lost
  }
}

export function closeTree() {
  setTreeClosed(true)
  clearMediaCaches()
  racinesPageLoader.go('/')
}

// --- Requests --------------------------------------------------------------

// The trees of the PC, the open one first
export async function fetchTrees(appState) {
  const res = await racinesGet(appState, '/api/racines/trees')
  return Array.isArray(res.data) ? res.data : []
}

// Shows the tree that the server has just opened, given its answer
export function showOpenedTree(data, path = '/', {stayClosed = false} = {}) {
  const {tokens} = data ?? {}
  if (!tokens?.access_token) return false
  storeAuthToken(tokens.access_token, Date.now() + ACCESS_TOKEN_EXPIRY_MS)
  if (tokens.refresh_token) storeRefreshToken(tokens.refresh_token)
  if (!stayClosed) setTreeClosed(false)
  clearMediaCaches()
  racinesPageLoader.go(path)
  return true
}

const treeUrl = id => `/api/racines/trees/${encodeURIComponent(id)}`

// Each returns {} or {error}; opening also loads the page again
export async function openTree(appState, id, path = '/') {
  const res = await racinesPost(appState, `${treeUrl(id)}/open`, {})
  if (res.missing) return {error: 'Cet arbre n’existe plus.'}
  if (res.error) return {error: res.error}
  showOpenedTree(res.data, path)
  return {}
}

export async function createTree(appState, name) {
  const res = await racinesPost(appState, '/api/racines/trees', {name})
  if (!res.data) return {error: res.error ?? 'Racines ne répond pas.'}
  showOpenedTree(res.data)
  return {}
}

export async function renameTree(appState, id, name) {
  const res = await racinesPut(appState, treeUrl(id), {name})
  if (res.missing) return {error: 'Cet arbre n’existe plus.'}
  return res.error ? {error: res.error} : {}
}

export async function deleteTree(appState, id) {
  const result = await appState
    .apiDelete(treeUrl(id), {dbChanged: false})
    .catch(e => ({error: e.message}))
  if (result && !('error' in result)) {
    // the deleted tree was the open one: the server has opened another
    showOpenedTree(result.data ?? result, '/arbres', {
      stayClosed: isTreeClosed(),
    })
    return {}
  }
  const res = racinesResult(result)
  return {error: res.missing ? 'Cet arbre n’existe plus.' : res.error}
}

// --- Words -----------------------------------------------------------------

export function peopleFr(count) {
  if (!count) return 'aucune personne'
  return count === 1 ? '1 personne' : `${formatNumber(count)} personnes`
}

// « 412 personnes · ouvert hier à 18 h 05 »
export function treeSummary(tree, now = new Date()) {
  const when = formatWhenFr(tree?.opened_at, now)
  return [peopleFr(tree?.people), when ? `ouvert ${when}` : '']
    .filter(Boolean)
    .join(' · ')
}

// The name of an exported file: the name of the tree without the signs that
// Windows refuses in file names
const NOT_IN_FILE_NAMES = new Set('<>:"/\\|?*')

export function exportFileName(treeName, extension) {
  const base = [...(treeName ?? '')]
    .map(c => (NOT_IN_FILE_NAMES.has(c) || c < ' ' ? ' ' : c))
    .join('')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/, '')
    .trim()
  return `${base || 'mon-arbre'}.${extension}`
}
