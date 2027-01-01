/*
« Plus d'outils »: everything that is not a basic action, as tiles in a
few groups, and the switch of the advanced mode.
*/

import {html, css} from 'lit'
import '@material/web/switch/switch.js'
import {
  mdiAccountMultipleCheckOutline,
  mdiCheckDecagramOutline,
  mdiFamilyTree,
  mdiFileImportOutline,
  mdiFolderMultipleOutline,
  mdiCallMerge,
  mdiDownloadOutline,
  mdiTimelineOutline,
  mdiMapOutline,
  mdiHumanMaleFemaleChild,
  mdiMapMarkerOutline,
  mdiBookOpenPageVariantOutline,
  mdiNoteTextOutline,
  mdiHistory,
  mdiBookmarkOutline,
  mdiFormatListChecks,
  mdiFileDocumentOutline,
  mdiCogOutline,
  mdiMapMarkerPath,
  mdiMapMarkerCheckOutline,
  mdiViewDashboardOutline,
  mdiPrinterOutline,
} from '@mdi/js'
import {GrampsjsView} from './GrampsjsView.js'
import {racinesStyles} from '../RacinesStyles.js'
import '../components/GrampsjsIcon.js'
import {fireEvent} from '../util.js'
import {isAdvancedMode} from '../RacinesApi.js'
import {hasSeveralTrees} from '../RacinesTrees.js'

export const MORE_TOOLS = [
  {
    title: 'Vérifier et ranger',
    items: [
      [
        '/doublons',
        mdiAccountMultipleCheckOutline,
        'Doublons possibles',
        'Retrouver les personnes en double',
      ],
      [
        '/certifiees',
        mdiCheckDecagramOutline,
        'Fiches certifiées',
        'Certifier les fiches « OK », choisir la couleur',
      ],
      [
        '/lieux-carte',
        mdiMapMarkerCheckOutline,
        'Lieux sur la carte',
        'Vérifier où sont les villes et villages',
      ],
    ],
  },
  {
    title: 'Importer, exporter, imprimer',
    items: [
      [
        '/arbres',
        mdiFolderMultipleOutline,
        'Vos arbres',
        'Ouvrir un autre arbre, en créer un',
        hasSeveralTrees,
      ],
      [
        '/reunir',
        mdiCallMerge,
        'Réunir deux arbres',
        'Par exemple un pour chaque parent',
        hasSeveralTrees,
      ],
      [
        '/importer',
        mdiFileImportOutline,
        'Importer mon ancien arbre',
        'Depuis ELIE ou un fichier .ged',
      ],
      [
        '/export',
        mdiDownloadOutline,
        'Exporter mon arbre',
        'Fichier GEDCOM pour un autre logiciel',
      ],
      [
        '/imprimer',
        mdiPrinterOutline,
        'Imprimer une branche',
        'Sur papier ou en PDF, avec un aperçu',
      ],
    ],
  },
  {
    title: 'Explorer',
    items: [
      [
        '/arbre-complet',
        mdiFamilyTree,
        'Tout l’arbre',
        'Toutes les personnes sur une page',
      ],
      [
        '/timeline',
        mdiTimelineOutline,
        'Frise chronologique',
        'Les vies côte à côte',
      ],
      ['/map', mdiMapOutline, 'Carte', 'Les lieux de la famille'],
      ['/families', mdiHumanMaleFemaleChild, 'Familles', 'Couples et enfants'],
      ['/places', mdiMapMarkerOutline, 'Lieux', 'Villes, paroisses…'],
      [
        '/sources',
        mdiBookOpenPageVariantOutline,
        'Sources',
        'Registres, actes, archives',
      ],
      ['/notes', mdiNoteTextOutline, 'Notes', 'Vos notes de recherche'],
    ],
  },
  {
    title: 'Suivi',
    items: [
      ['/recent', mdiHistory, 'Derniers consultés', 'Ce que vous avez ouvert'],
      ['/bookmarks', mdiBookmarkOutline, 'Signets', 'Vos fiches favorites'],
      ['/tasks', mdiFormatListChecks, 'Tâches', 'Recherches à faire'],
      ['/reports', mdiFileDocumentOutline, 'Rapports', 'Documents à imprimer'],
      [
        '/dashboard',
        mdiViewDashboardOutline,
        'Tableau de bord',
        'La page d’accueil de Gramps Web',
      ],
    ],
  },
  {
    title: 'Réglages et aide',
    items: [
      [
        '/settings/user',
        mdiCogOutline,
        'Réglages',
        'Fond de l’écran, thème, langue…',
      ],
      [
        '#tour',
        mdiMapMarkerPath,
        'Revoir la visite guidée',
        'Les bases en 6 étapes',
      ],
    ],
  },
]

// A fifth element tells whether the tool exists here
const isShown = ([, , , , shown]) => !shown || shown()

export class RacinesViewMoreTools extends GrampsjsView {
  static get styles() {
    return [
      super.styles,
      racinesStyles,
      css`
        :host {
          margin: 24px 48px;
        }

        section {
          margin-bottom: 28px;
        }

        .grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
          gap: 14px;
        }

        .r-tile {
          min-height: 76px;
          padding: 14px 16px;
        }

        .r-tile .r-tile-icon {
          width: 44px;
          height: 44px;
          border-radius: 12px;
        }

        .advanced {
          display: flex;
          align-items: center;
          gap: 20px;
        }

        .advanced div {
          flex: 1;
        }

        .advanced strong {
          display: block;
          font-size: 17px;
          font-weight: var(--grampsjs-font-weight-medium);
        }
      `,
    ]
  }

  renderContent() {
    return html`
      <div class="r-page">
        <h1 class="r-title">${this._("Plus d'outils")}</h1>
        <p class="r-lead">
          ${this._(
            'Les fonctions moins courantes sont rangées ici, pour garder le menu simple.'
          )}
        </p>
        ${MORE_TOOLS.map(
          group => html`<section>
            <h2 class="r-h2">${this._(group.title)}</h2>
            <div class="grid">
              ${group.items.filter(isShown).map(
                ([href, icon, label, sub]) => html`<a
                  class="r-tile"
                  href="${href === '#tour' ? '/plus-outils' : href}"
                  @click="${href === '#tour' ? this._startTour : null}"
                >
                  <span class="r-tile-icon"
                    ><grampsjs-icon
                      path="${icon}"
                      color="currentColor"
                    ></grampsjs-icon
                  ></span>
                  <span class="r-tile-text"
                    >${this._(label)}<span class="r-tile-sub"
                      >${this._(sub)}</span
                    ></span
                  >
                </a>`
              )}
            </div>
          </section>`
        )}
        <section class="r-card advanced">
          <div>
            <strong id="adv-label">${this._('Mode avancé')}</strong>
            <span class="r-muted"
              >${this._(
                'Affiche tous les menus de Gramps Web (événements, dépôts, ADN, révisions…). Vous pouvez revenir au mode simple à tout moment.'
              )}</span
            >
          </div>
          <md-switch
            aria-labelledby="adv-label"
            ?selected="${isAdvancedMode(this.appState.settings)}"
            @change="${this._toggleAdvanced}"
          ></md-switch>
        </section>
      </div>
    `
  }

  _toggleAdvanced(e) {
    this.appState.updateSettings({racinesAdvanced: e.target.selected})
  }

  _startTour(e) {
    e.preventDefault()
    fireEvent(window, 'racines:tour')
  }
}

window.customElements.define('racines-view-more-tools', RacinesViewMoreTools)
