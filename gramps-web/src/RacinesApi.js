/*
Helpers for the Racines endpoints (/api/racines/...) and the Racines
settings. The endpoints are added step by step: every helper tells an
endpoint that does not exist yet (404) apart from other errors, so that the
screens can show a calm empty state instead of an error.
*/

export const RACINES_PAGES = {
  'arbre-complet': 'Tout l’arbre',
  importer: 'Importer mon ancien arbre',
  arbres: 'Vos arbres',
  ouvrir: 'Ouvrir un fichier',
  reunir: 'Réunir deux arbres',
  doublons: 'Doublons possibles',
  certifiees: 'Fiches certifiées',
  'lieux-carte': 'Lieux sur la carte',
  sauvegardes: 'Sauvegardes',
  'plus-outils': "Plus d'outils",
  imprimer: 'Imprimer une branche',
}

// --- Settings --------------------------------------------------------------

export function isAdvancedMode(settings) {
  return settings?.racinesAdvanced === true
}

// Raccourcis clavier de Gramps Web (« n » nouvelle note, « g » puis « h »…) :
// seulement en mode avancé, pour qu'une frappe hors d'une case ne fasse rien
export function racinesShortcutsEnabled(settings) {
  return isAdvancedMode(settings)
}

export function isTourDone(settings) {
  return settings?.racinesTourDone === true
}

export function showTreePhotos(settings) {
  return settings?.racinesTreePhotos !== false
}

// --- Requests --------------------------------------------------------------

// The result of an apiGet/apiPost call as {data}, {missing} when the endpoint
// does not exist (yet), or {error}
export function racinesResult(result) {
  if (result && 'data' in result) {
    return {data: result.data}
  }
  const status = result?.errorDetail?.status
  if (status === 404 || status === 405 || status === 501) {
    return {missing: true}
  }
  // the server's own message and kind of error, when it gives them (e.g.
  // « already_imported » with the choices to offer)
  const serverError = result?.errorDetail?.response?.error
  if (serverError?.type) {
    return {
      error: serverError.message || result?.error || 'Erreur inconnue',
      errorType: serverError.type,
      errorInfo: serverError,
    }
  }
  return {error: result?.error || 'Erreur inconnue'}
}

export async function racinesGet(appState, endpoint) {
  return racinesResult(
    await appState.apiGet(endpoint, {background: true}).catch(e => ({
      error: e.message,
    }))
  )
}

export async function racinesPost(appState, endpoint, payload, options = {}) {
  const result = await appState
    .apiPost(endpoint, payload, {dbChanged: false, ...options})
    .catch(e => ({error: e.message}))
  if (result && !('error' in result)) {
    return {data: result.data ?? result}
  }
  return racinesResult(result)
}

// « Sauvegarder maintenant », or a safety backup before a change; `reason`
// (« manuelle », « avant-fusion »…) goes in the name of the backup file
export function racinesBackupNow(appState, reason = 'manuelle') {
  return racinesPost(appState, '/api/racines/backup/run', {reason})
}

export async function racinesPut(appState, endpoint, payload) {
  const result = await appState
    .apiPut(endpoint, payload, {dbChanged: false})
    .catch(e => ({error: e.message}))
  if (result && !('error' in result)) {
    return {data: result.data ?? result}
  }
  return racinesResult(result)
}

export async function racinesDelete(appState, endpoint) {
  const result = await appState
    .apiDelete(endpoint, {dbChanged: false})
    .catch(e => ({error: e.message}))
  if (result && !('error' in result)) {
    return {data: result.data ?? result}
  }
  return racinesResult(result)
}

// Restore a backup chosen in the list: its name and where it is, nothing else
// (« asNewTree »: the backup of another tree becomes a separate tree)
export function racinesRestoreBackup(appState, backup, asNewTree = false) {
  return racinesPost(
    appState,
    '/api/racines/backup/restore',
    {
      file: backup.file,
      location: backup.location ?? 'local',
      ...(asNewTree ? {as_new_tree: true} : {}),
    },
    {dbChanged: true}
  )
}

// Where a backup is, in plain French
export function backupLocationFr(location) {
  return location === 'external' ? 'Sur le disque externe' : 'Sur ce PC'
}

// Whether the backups are already copied to this drive: the setting is the
// root of the drive or a folder on it
export function isDriveUsed(externalDir, drive) {
  if (!externalDir || !drive?.path) return false
  const norm = p =>
    String(p)
      .replace(/[\\/]+$/, '')
      .toLowerCase()
  const dir = norm(externalDir)
  const root = norm(drive.path)
  return (
    dir === root || dir.startsWith(`${root}\\`) || dir.startsWith(`${root}/`)
  )
}

// The pairs of possible duplicates that do not involve a person (after that
// person has been merged into another one and no longer exists)
export function pairsWithout(pairs, handle) {
  return (pairs ?? []).filter(p => p.handle1 !== handle && p.handle2 !== handle)
}

// Why a backup was made, in plain French, for the list of backups
const BACKUP_REASONS = {
  manuelle: 'Faite à la main',
  'avant-import': "Avant l'import d'un arbre",
  'avant-fusion': 'Avant la réunion de deux fiches',
  'avant-restauration': 'Avant une restauration',
  'avant-suppression': "Avant la suppression d'un arbre",
  'avant-suppression-fiche': "Avant la suppression d'une personne",
  'avant-mise-a-jour': 'Avant une mise à jour de Racines',
}

export function backupReasonFr(reason) {
  if (!reason) return 'Sauvegarde automatique'
  return BACKUP_REASONS[reason] ?? 'Sauvegarde automatique'
}

// --- Formatting ------------------------------------------------------------

const nf = new Intl.NumberFormat('fr-FR')

export function formatNumber(n) {
  return nf.format(n ?? 0)
}

function sameDay(a, b) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

// « 9 h 12 », with no-break spaces so that it never wraps
export function formatTimeFr(date) {
  const m = String(date.getMinutes()).padStart(2, '0')
  return `${date.getHours()}\u00a0h\u00a0${m}`
}

// « aujourd'hui à 9 h 12 », « hier à 18 h 05 », « le 3 décembre à 9 h 12 »
export function formatWhenFr(value, now = new Date()) {
  if (!value) return ''
  const date =
    typeof value === 'number' ? new Date(value * 1000) : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  let day
  if (sameDay(date, now)) {
    day = "aujourd'hui"
  } else if (sameDay(date, yesterday)) {
    day = 'hier'
  } else {
    const opts = {day: 'numeric', month: 'long'}
    if (date.getFullYear() !== now.getFullYear()) opts.year = 'numeric'
    day = `le ${date.toLocaleDateString('fr-FR', opts)}`
  }
  return `${day} à ${formatTimeFr(date)}`
}

// Days since a date, rounded down; Infinity without a date
export function daysSince(value, now = new Date()) {
  if (!value) return Infinity
  const date =
    typeof value === 'number' ? new Date(value * 1000) : new Date(value)
  if (Number.isNaN(date.getTime())) return Infinity
  return Math.floor((now - date) / 86400000)
}

const MONTHS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
]

// « 29 août 1987 » for the ISO dates of Gramps (« 1987-08-29 »), with the
// unknown day or month left out; other dates are kept as they are
export function formatDateFr(date) {
  const m = /^(\d{3,4})-(\d{2})-(\d{2})$/.exec(date ?? '')
  if (!m) return date ?? ''
  const [, y, mo, d] = m
  const month = MONTHS[parseInt(mo, 10) - 1]
  if (!month) return String(parseInt(y, 10))
  const day = parseInt(d, 10)
  if (!day) return `${month} ${parseInt(y, 10)}`
  return `${day === 1 ? '1er' : day} ${month} ${parseInt(y, 10)}`
}

export function capitalize(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''
}

// Plain names of the GEDCOM tags of a migration report
export const GEDCOM_TAG_LABELS = {
  INDI: 'Personnes',
  FAM: 'Familles',
  NAME: 'Noms',
  BIRT: 'Naissances',
  CHR: 'Baptêmes',
  BAPM: 'Baptêmes',
  DEAT: 'Décès',
  BURI: 'Inhumations',
  MARR: 'Mariages',
  DIV: 'Divorces',
  DATE: 'Dates',
  PLAC: 'Lieux',
  SOUR: 'Sources',
  REPO: 'Dépôts d’archives',
  NOTE: 'Notes',
  OBJE: 'Photos et documents',
  OCCU: 'Professions',
  RESI: 'Domiciles',
  EVEN: 'Autres événements',
}

export function gedcomTagLabel(tag) {
  if (tag in GEDCOM_TAG_LABELS) return `${GEDCOM_TAG_LABELS[tag]} (${tag})`
  if (tag?.startsWith('_')) return `${tag} (propre à l’ancien logiciel)`
  return tag ?? ''
}

// « 12,4 Mo »
export function formatSize(bytes) {
  if (!bytes && bytes !== 0) return ''
  if (bytes < 1024) return `${bytes} octets`
  const units = ['Ko', 'Mo', 'Go']
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i += 1
  }
  return `${v.toLocaleString('fr-FR', {maximumFractionDigits: 1})} ${units[i]}`
}

function plural(n, one, many) {
  return `${formatNumber(n)} ${n > 1 ? many : one}`
}

// The warnings of an analysis or a report that the user should read: not the
// « info » ones (lines kept in notes, technical remarks of Gramps)
export function warningsToCheck(warnings) {
  return (warnings ?? [])
    .filter(w => typeof w === 'string' || w?.level !== 'info')
    .map(w => (typeof w === 'string' ? w : w.message_fr))
}

// The warnings shown in the detail of a report: all but the technical
// remarks of the Gramps importer, in English and meaningless to the user
// (they stay in the saved report for the helper)
export function reportWarnings(warnings) {
  return (warnings ?? []).filter(
    w => !(w?.level === 'info' && /^Remarque technique/.test(w.message_fr))
  )
}

// The one-line summary of a GEDCOM analysis, such as « 2 345 personnes, de
// 1452 à 2024, 3 points à vérifier ». The lines of the old software kept in
// notes are not « points à vérifier »: nothing is lost with them.
export function analysisSummary(analysis) {
  if (!analysis) return ''
  const parts = [plural(analysis.people ?? 0, 'personne', 'personnes')]
  const {min, max} = analysis.date_range ?? {}
  const y = v => (v ? String(v).slice(0, 4) : '')
  if (y(min) && y(max)) parts.push(`de ${y(min)} à ${y(max)}`)
  const points = warningsToCheck(analysis.warnings).length
  parts.push(
    points === 0
      ? 'rien à vérifier'
      : plural(points, 'point à vérifier', 'points à vérifier')
  )
  return parts.join(', ')
}

// « 4 familles, 26 événements, 1 source, 1 photo ou document. »
export function analysisContents(analysis) {
  const a = analysis ?? {}
  return `${[
    plural(a.families ?? 0, 'famille', 'familles'),
    plural(a.events ?? 0, 'événement', 'événements'),
    plural(a.sources ?? 0, 'source', 'sources'),
    plural(a.media ?? 0, 'photo ou document', 'photos ou documents'),
  ].join(', ')}.`
}

// « en moins d'une seconde », « en 12 secondes »
export function durationFr(seconds) {
  if (seconds === undefined || seconds === null) return ''
  if (seconds < 1) return "en moins d'une seconde"
  const n = Math.round(seconds)
  return `en ${plural(n, 'seconde', 'secondes')}`
}

// The person to start the tree from after an import: the one suggested by
// the report (smallest Sosa number), unless the user already chose one
export function homePersonAfterImport(settings, report) {
  if (settings?.homePerson) return ''
  return report?.suggested_home_person ?? ''
}

// Whether a migration report says that everything was taken over
export function reportIsComplete(report) {
  return (report?.summary?.lost ?? 0) === 0
}

// The share of the lines of a report that were kept, converted or kept as
// a note, in percent
export function reportKeptPercent(report) {
  const s = report?.summary
  if (!s?.lines_total) return 100
  const kept = (s.kept ?? 0) + (s.converted ?? 0) + (s.kept_as_note ?? 0)
  return Math.round((1000 * kept) / s.lines_total) / 10
}

// The status of the backups, as {level, text} for the home page and the
// backups page
export function backupStatus(lastBackup, now = new Date()) {
  if (!lastBackup) {
    return {
      level: 'warning',
      text: "Aucune sauvegarde pour l'instant",
    }
  }
  const when = formatWhenFr(lastBackup, now)
  const days = daysSince(lastBackup, now)
  return {
    level: days > 7 ? 'warning' : 'ok',
    text: `Dernière sauvegarde : ${when}`,
  }
}

// The number of generations of ancestors of a person, found with the
// ancestor filter of Gramps and the total count of the people it returns:
// the smallest N for which the people less than N generations away are all
// the ancestors
export async function countGenerations(appState, grampsId, max = 40) {
  const count = async n => {
    const rules = JSON.stringify({
      rules: [
        {
          name: 'IsLessThanNthGenerationAncestorOf',
          values: [grampsId, String(n)],
        },
      ],
    })
    const res = await appState.apiGet(
      `/api/people/?keys=handle&page=1&pagesize=1&rules=${encodeURIComponent(
        rules
      )}`,
      {background: true}
    )
    if (!('data' in res)) throw new Error(res.error)
    return parseInt(res.total_count, 10)
  }
  const all = await count(max + 1)
  let lo = 1
  let hi = max + 1
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    // one request after the other, each halves the range
    if ((await count(mid)) >= all) {
      hi = mid
    } else {
      lo = mid + 1
    }
  }
  // the filter counts the person as the first generation
  return lo
}
