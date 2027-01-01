/*
What the window shows when no tree is open: the trees of the PC, with the
« Fichier » menu, as any program does once its document is closed.
*/

import {html, css, LitElement} from 'lit'
import {mdiFamilyTree} from '@mdi/js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from './SharedStyles.js'
import {racinesStyles} from './RacinesStyles.js'
import './components/GrampsjsIcon.js'
import './RacinesFileMenu.js'
import './RacinesHomeButton.js'
import './RacinesThemeToggle.js'
import './RacinesHelp.js'
import './RacinesTreeList.js'
import './views/RacinesViewImport.js'
import './views/RacinesViewMerge.js'
import './views/RacinesViewVideos.js'

export class RacinesClosedShell extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      racinesStyles,
      css`
        :host {
          display: block;
          min-height: 100dvh;
          background-color: var(
            --racines-shell-color,
            var(--md-sys-color-surface)
          );
        }

        header {
          position: sticky;
          top: 0;
          z-index: 5;
          display: flex;
          align-items: center;
          gap: 8px;
          height: 64px;
          padding: 0 16px;
          background-color: var(--grampsjs-top-app-bar-background-color);
          color: var(--md-sys-color-on-surface);
        }

        .brand {
          display: flex;
          align-items: center;
          gap: 10px;
          margin-right: 8px;
          font-family: var(--grampsjs-heading-font-family);
          font-size: 20px;
          font-weight: var(--grampsjs-font-weight-heading);
        }

        .brand grampsjs-icon {
          color: var(--md-sys-color-primary);
        }

        .spacer {
          flex: 1;
        }

        main {
          padding: 24px 32px;
        }

        /* over a wallpaper, the pages lie on a sheet */
        .r-page {
          box-sizing: border-box;
          padding: var(--racines-page-padding, 8px 0 96px 0);
          background-color: var(--racines-page-color, transparent);
          border-radius: var(--racines-page-radius, 0);
          box-shadow: var(--racines-page-shadow, none);
        }

        racines-view-import,
        racines-view-merge {
          display: block;
          padding: var(--racines-page-padding, 0);
          border-radius: var(--racines-page-radius, 0);
          box-shadow: var(--racines-page-shadow, none);
        }

        racines-view-videos {
          display: block;
          margin: -24px -32px;
        }

        .r-page {
          max-width: 860px;
        }

        @media (max-width: 600px) {
          header {
            padding: 0 8px;
          }

          .brand .name {
            display: none;
          }

          main {
            padding: 16px;
          }

          racines-view-videos {
            margin: -16px;
          }
        }
      `,
    ]
  }

  render() {
    return html`
      <header>
        <span class="brand"
          ><grampsjs-icon
            path="${mdiFamilyTree}"
            color="currentColor"
          ></grampsjs-icon
          ><span class="name">Racines</span></span
        >
        <racines-home-button
          .appState="${this.appState}"
          ?labelled="${this.appState.screenSize !== 'small'}"
        ></racines-home-button>
        <racines-file-menu
          .appState="${this.appState}"
          labelled
        ></racines-file-menu>
        <span class="spacer"></span>
        <racines-theme-toggle
          .appState="${this.appState}"
        ></racines-theme-toggle>
        <racines-help-button .appState="${this.appState}"></racines-help-button>
      </header>
      <main>${this._renderPage()}</main>
    `
  }

  _renderPage() {
    const {page, pageId} = this.appState.path
    if (page === 'ouvrir') {
      return html`<racines-view-import
        active
        mode="open"
        reportId="${pageId}"
        .appState="${this.appState}"
      ></racines-view-import>`
    }
    if (page === 'reunir') {
      return html`<racines-view-merge
        active
        pageId="${pageId}"
        .appState="${this.appState}"
      ></racines-view-merge>`
    }
    if (page === 'apprendre') {
      return html`<racines-view-videos
        active
        pageId="${pageId ?? ''}"
        .appState="${this.appState}"
      ></racines-view-videos>`
    }
    return html`
      <div class="r-page">
        <h1 class="r-title">${this._('Aucun arbre n’est ouvert')}</h1>
        <p class="r-lead">
          ${this._(
            'Votre travail est enregistré. Choisissez l’arbre à ouvrir.'
          )}
        </p>
        <racines-tree-list .appState="${this.appState}"></racines-tree-list>
      </div>
    `
  }
}

window.customElements.define('racines-closed-shell', RacinesClosedShell)
