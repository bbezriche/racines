/*
The navigation of the simple mode: the basic actions only, with everything
else behind « Plus d'outils ». Shown in place of the Gramps Web menu unless
the advanced mode is on.
*/

import {html, css, LitElement} from 'lit'
import '@material/web/ripple/ripple.js'
import '@material/web/focus/md-focus-ring.js'
import {
  mdiAccountMultiple,
  mdiAccountMultipleOutline,
  mdiAccountPlus,
  mdiAccountPlusOutline,
  mdiCloudCheck,
  mdiCloudCheckOutline,
  mdiDotsHorizontalCircle,
  mdiDotsHorizontalCircleOutline,
  mdiFamilyTree,
  mdiHome,
  mdiHomeOutline,
  mdiImageMultiple,
  mdiImageMultipleOutline,
  mdiMagnify,
  mdiPrinter,
  mdiPrinterOutline,
} from '@mdi/js'
import {sharedStyles} from './SharedStyles.js'
import {relief, reliefPressed} from './RacinesRelief.js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import './components/GrampsjsIcon.js'
import './components/GrampsjsTooltip.js'

// The pages under « Plus d'outils »
export const MORE_TOOLS_PAGES = [
  'plus-outils',
  'doublons',
  'certifiees',
  'lieux-carte',
  'importer',
  'arbres',
  'ouvrir',
  'reunir',
  'timeline',
  'map',
  'families',
  'family',
  'events',
  'event',
  'places',
  'place',
  'sources',
  'source',
  'citations',
  'citation',
  'repositories',
  'repository',
  'notes',
  'note',
  'export',
  'recent',
  'settings',
  'help',
  'bookmarks',
  'tasks',
  'task',
  'reports',
  'report',
  'blog',
  'dashboard',
]

// The destinations of the simple mode. `tour` names the element for the
// guided tour.
export const SIMPLE_MENU = [
  {
    id: 'home',
    href: '/',
    pages: ['home'],
    label: 'Accueil',
    icons: [mdiHomeOutline, mdiHome],
  },
  {
    id: 'tree',
    href: '/tree',
    pages: ['tree', 'arbre-complet'],
    label: 'Arbre',
    icons: [mdiFamilyTree],
    tour: 'nav-tree',
  },
  {
    id: 'people',
    href: '/people',
    pages: ['people', 'person'],
    label: 'Personnes',
    icons: [mdiAccountMultipleOutline, mdiAccountMultiple],
  },
  {
    id: 'search',
    href: '/search',
    pages: ['search'],
    label: 'Recherche',
    icons: [mdiMagnify],
  },
  {
    id: 'photos',
    href: '/medialist',
    pages: ['medialist', 'media', 'new_media'],
    label: 'Photos',
    icons: [mdiImageMultipleOutline, mdiImageMultiple],
  },
  {
    id: 'print',
    href: '/imprimer',
    pages: ['imprimer'],
    label: 'Imprimer',
    icons: [mdiPrinterOutline, mdiPrinter],
  },
  {
    id: 'add',
    href: '/new_person',
    pages: ['new_person'],
    label: 'Ajouter une personne',
    icons: [mdiAccountPlusOutline, mdiAccountPlus],
    accent: true,
  },
  {
    id: 'backup',
    href: '/sauvegardes',
    pages: ['sauvegardes'],
    label: 'Sauvegarde',
    icons: [mdiCloudCheckOutline, mdiCloudCheck],
  },
  {
    id: 'more',
    href: '/plus-outils',
    pages: MORE_TOOLS_PAGES,
    label: "Plus d'outils",
    icons: [mdiDotsHorizontalCircleOutline, mdiDotsHorizontalCircle],
    tour: 'nav-more',
  },
]

// The destination selected on a page
export function selectedSimpleItem(page) {
  return SIMPLE_MENU.find(item => item.pages.includes(page))?.id ?? ''
}

class RacinesSimpleMenu extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        :host {
          display: block;
        }

        nav {
          display: flex;
          flex-direction: column;
          gap: 8px;
          padding: 8px 12px 16px 12px;
        }

        .sep {
          height: 1px;
          margin: 10px 12px;
          background-color: var(--md-sys-color-outline-variant);
        }

        a,
        a:link,
        a:visited,
        a:hover {
          position: relative;
          display: flex;
          align-items: center;
          gap: 14px;
          min-height: 48px;
          padding: 0 12px;
          border-radius: 12px;
          color: var(--md-sys-color-on-surface);
          text-decoration: none;
          font-size: 16px;
          font-weight: var(--grampsjs-font-weight-medium);
          outline: none;
          white-space: nowrap;
          overflow: hidden;
          --md-ripple-hover-color: var(--md-sys-color-on-surface);
          --md-ripple-pressed-color: var(--md-sys-color-on-surface);
          --md-focus-ring-shape: 12px;
          ${relief}
        }

        a grampsjs-icon {
          flex: 0 0 auto;
          color: var(--md-sys-color-on-surface-variant);
        }

        a[aria-current='page'] {
          background-color: var(--racines-card-color, #fff);
          color: var(--md-sys-color-primary);
          font-weight: var(--grampsjs-font-weight-heading);
        }

        a:active {
          ${reliefPressed}
        }

        a[aria-current='page'] grampsjs-icon,
        a.accent grampsjs-icon {
          color: var(--md-sys-color-primary);
        }

        a.accent {
          color: var(--md-sys-color-primary);
        }

        .label {
          overflow: hidden;
          text-overflow: ellipsis;
          transition: opacity 150ms linear;
        }

        :host([rail]) .label {
          opacity: 0;
        }

        :host([rail]) .sep {
          margin: 10px 4px;
        }

        @media (prefers-reduced-motion: reduce) {
          .label {
            transition: none;
          }
        }
      `,
    ]
  }

  static get properties() {
    return {
      rail: {type: Boolean, reflect: true},
    }
  }

  constructor() {
    super()
    this.rail = false
  }

  _link(item, selected) {
    const [outline, filled = outline] = item.icons
    const text = this._(item.label)
    return html`
      <a
        id="nav-${item.id}"
        href="${item.href}"
        class="${item.accent ? 'accent' : ''}"
        aria-current="${selected ? 'page' : 'false'}"
        data-tour="${item.tour ?? `nav-${item.id}`}"
      >
        <md-focus-ring inward></md-focus-ring>
        <md-ripple></md-ripple>
        <grampsjs-icon
          path="${selected ? filled : outline}"
          color="currentColor"
        ></grampsjs-icon>
        <span class="label">${text}</span>
      </a>
      ${this.rail
        ? html`<grampsjs-tooltip
            for="nav-${item.id}"
            placement="right"
            .appState="${this.appState}"
            >${text}</grampsjs-tooltip
          >`
        : ''}
    `
  }

  render() {
    const selected = selectedSimpleItem(this.appState?.path?.page)
    const items = SIMPLE_MENU.filter(
      item => item.id !== 'add' || this.appState?.permissions?.canAdd
    )
    return html`
      <nav aria-label="${this._('Menu')}" data-tour="nav">
        ${items.map(
          item =>
            html`${['add', 'more'].includes(item.id)
              ? html`<div class="sep" role="presentation"></div>`
              : ''}${this._link(item, item.id === selected)}`
        )}
      </nav>
    `
  }
}

window.customElements.define('racines-simple-menu', RacinesSimpleMenu)
