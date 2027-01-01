/*
Loads the pages in two steps (ADR 0014): the home page comes with the
application, the others once it is on screen, without anyone waiting for them.
A page asked for earlier is loaded at once: its element is already in the
document and comes alive as soon as its class is defined.
*/

const HOME = 'home'

// Steps of the background loading, most likely pages first
const STEPS = [
  () => import('./RacinesMainPages.js'),
  () => import('./RacinesSecondaryPages.js'),
]

const loading = new Map()

function loadStep(step) {
  if (!loading.has(step)) {
    const promise = step().catch(error => {
      // the next request for a page tries again
      loading.delete(step)
      throw error
    })
    loading.set(step, promise)
  }
  return loading.get(step)
}

export function loadAllPages() {
  return Promise.all(STEPS.map(loadStep))
}

export function loadPage(page) {
  return page === HOME ? Promise.resolve() : loadAllPages()
}

function whenIdle() {
  return new Promise(resolve => {
    if (window.requestIdleCallback) {
      window.requestIdleCallback(resolve, {timeout: 1000})
    } else {
      setTimeout(resolve, 50)
    }
  })
}

// One step per idle moment: the home page stays responsive in between
export function loadPagesInBackground() {
  return STEPS.reduce(
    (before, step) => before.then(whenIdle).then(() => loadStep(step)),
    Promise.resolve()
  )
}

window.addEventListener(
  'racines:affiche',
  // a failure shows when the page is asked for, see GrampsjsPages.js
  () => loadPagesInBackground().catch(() => {}),
  {once: true}
)
