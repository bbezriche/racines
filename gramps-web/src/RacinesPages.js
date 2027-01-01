/*
The pages of Racines, rendered by <grampsjs-pages> next to the Gramps Web
views. Only the home page is imported here: the others come with
RacinesPageLoader.js, once the home page is on screen.
*/

import {html} from 'lit'
import './views/RacinesViewHome.js'

export function renderRacinesPages(pages) {
  const {appState} = pages
  const {page, pageId = ''} = appState.path
  return html`
    <racines-view-home
      class="page"
      ?active=${page === 'home'}
      .appState="${appState}"
      .dbInfo="${pages.dbInfo}"
      homePersonGrampsId="${pages.settings?.homePerson ?? ''}"
    ></racines-view-home>
    <racines-view-import
      class="page"
      ?active=${page === 'importer'}
      .appState="${appState}"
    ></racines-view-import>
    <racines-view-import
      class="page"
      ?active=${page === 'ouvrir'}
      mode="open"
      reportId="${page === 'ouvrir' ? pageId : ''}"
      .appState="${appState}"
    ></racines-view-import>
    <racines-view-trees
      class="page"
      ?active=${page === 'arbres'}
      .appState="${appState}"
    ></racines-view-trees>
    <racines-view-merge
      class="page"
      ?active=${page === 'reunir'}
      pageId="${page === 'reunir' ? pageId : ''}"
      .appState="${appState}"
    ></racines-view-merge>
    <racines-view-duplicates
      class="page"
      ?active=${page === 'doublons'}
      .appState="${appState}"
    ></racines-view-duplicates>
    <racines-view-certified
      class="page"
      ?active=${page === 'certifiees'}
      .appState="${appState}"
    ></racines-view-certified>
    <racines-view-places
      class="page"
      ?active=${page === 'lieux-carte'}
      .appState="${appState}"
    ></racines-view-places>
    <racines-view-backups
      class="page"
      ?active=${page === 'sauvegardes'}
      .appState="${appState}"
    ></racines-view-backups>
    <racines-view-print
      class="page"
      ?active=${page === 'imprimer'}
      .appState="${appState}"
    ></racines-view-print>
    <racines-view-more-tools
      class="page"
      ?active=${page === 'plus-outils'}
      .appState="${appState}"
    ></racines-view-more-tools>
    <racines-view-full-tree
      class="page"
      ?active=${page === 'arbre-complet'}
      .appState="${appState}"
      homePersonGrampsId="${pages.settings?.homePerson ?? ''}"
    ></racines-view-full-tree>
  `
}
