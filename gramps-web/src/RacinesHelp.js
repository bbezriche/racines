/*
The « Aide » button of the app bar: explains the current screen in two
sentences, offers the videos about it and can start the guided tour again.
*/

import {html, css, LitElement} from 'lit'
import '@material/web/button/text-button.js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/dialog/dialog.js'
import {
  mdiHelpCircleOutline,
  mdiMapMarkerPath,
  mdiPlayCircle,
  mdiPlayCircleOutline,
} from '@mdi/js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from './SharedStyles.js'
import {fireEvent} from './util.js'
import './components/GrampsjsIcon.js'
import {relief, reliefPressed} from './RacinesRelief.js'
import {isTreeClosed} from './RacinesTrees.js'
import {videoUrl, videosFor} from './RacinesVideos.js'

// Two sentences per screen, by page
export const HELP_TEXTS = {
  home: [
    'Accueil',
    'L’accueil rassemble les actions de base : chercher une personne, voir l’arbre, ajouter une personne ou une photo. Plus bas, vous retrouvez les dernières fiches modifiées et l’état de votre sauvegarde.',
  ],
  tree: [
    'Arbre',
    'Cliquez sur une personne pour centrer l’arbre sur elle ; « Afficher tout » montre tout le monde sur une seule page, et « Personnaliser » change les couleurs, les photos et le nombre de générations ; un clic droit sur une bulle change sa couleur, celle de toutes les bulles certifiées ou non certifiées, ou ce qu’elle dit, ou supprime la personne. Pour modifier l’arbre, cliquez sur le crayon en bas à droite, puis sur un petit « + » : un enfant à gauche de la personne, un parent à droite, un frère, une sœur ou un conjoint en haut ; le « + » du coin ouvre aussi sa fiche ; les cartes en couleur avec un sceau sont les fiches certifiées.',
  ],
  'arbre-complet': [
    'Tout l’arbre',
    'Toutes les personnes de votre arbre sont sur cette page. Pour agrandir, tournez la molette de la souris ou cliquez sur « + » ; pour vous déplacer, faites glisser la page. Posez la souris sur une personne pour lire l’essentiel de sa vie ; cliquez dessus pour voir ses ancêtres et ses descendants en couleur, ou faites un clic droit pour changer la couleur de sa carte, la modifier ou la supprimer. Sur les côtés, l’échelle donne les années de naissance de chaque ligne. « Choisir plusieurs personnes » montre leurs liens de parenté. Les cartes en couleur avec un sceau sont les fiches certifiées. La flèche en haut d’une fiche la replie, pour mieux voir l’arbre. Si votre arbre vient de deux arbres réunis, décochez le nom de l’un d’eux, en bas, pour le griser et ne voir que l’autre. « Tout voir » remet l’arbre entier à l’écran.',
  ],
  people: [
    'Personnes',
    'Toutes les personnes de votre arbre, par ordre alphabétique. Cliquez sur un nom pour ouvrir sa fiche.',
  ],
  person: [
    'Fiche d’une personne',
    'Vous y trouvez tout ce que vous savez d’une personne : dates, lieux, famille, photos et sources. Le crayon en bas à droite permet de modifier la fiche ; « Certifier cette fiche » lui donne un sceau quand tout est sûr à 100 %.',
  ],
  search: [
    'Recherche',
    'Tapez un nom, un prénom ou un lieu pour retrouver une fiche. Les résultats s’affichent au fur et à mesure.',
  ],
  medialist: [
    'Photos et documents',
    'Toutes vos photos et vos actes numérisés. Pour en ajouter une, utilisez le bouton « + » ou « Ajouter une photo » sur l’accueil.',
  ],
  new_person: [
    'Ajouter une personne',
    'Remplissez au moins le prénom et le nom, puis enregistrez. Vous pourrez compléter la fiche plus tard.',
  ],
  new_media: [
    'Ajouter une photo',
    'Choisissez une photo ou un document sur votre ordinateur, puis enregistrez. Vous pourrez ensuite la rattacher à une personne.',
  ],
  sauvegardes: [
    'Sauvegardes',
    'Racines sauvegarde votre arbre chaque jour, et en garde une copie sur votre disque externe quand il est branché. Si besoin, « Restaurer » remet l’arbre tel qu’il était à cette date.',
  ],
  importer: [
    'Importer mon ancien arbre',
    'Exportez votre arbre depuis ELIE au format GEDCOM (.ged), puis choisissez ce fichier ici. Racines vous montre ce qu’il contient avant d’importer, puis un rapport de ce qui a été repris.',
  ],
  arbres: [
    'Vos arbres',
    'Chaque arbre est à part, avec ses photos et ses sauvegardes. Cliquez sur « Ouvrir » pour passer de l’un à l’autre : votre travail est toujours enregistré. « Fermer » ferme l’arbre sans quitter Racines.',
  ],
  ouvrir: [
    'Ouvrir un fichier',
    'Choisissez un fichier .ged, par exemple exporté d’ELIE : Racines en fait un arbre à part. Vos autres arbres et votre fichier ne changent pas.',
  ],
  reunir: [
    'Réunir deux arbres',
    'Racines cherche les personnes présentes dans les deux arbres, vous vérifiez, puis il crée un troisième arbre qui contient tout le monde. Vos deux arbres de départ restent tels quels.',
  ],
  doublons: [
    'Doublons possibles',
    'Racines repère les personnes saisies deux fois. Pour chaque paire, dites si c’est la même personne : Racines réunit alors les deux fiches, après une sauvegarde.',
  ],
  certifiees: [
    'Fiches certifiées',
    'Une fiche certifiée porte un sceau : vous êtes sûre de tout ce qu’elle dit. Ici, certifiez d’un coup les fiches que vous aviez notées « OK », retrouvez celles à revérifier et choisissez la couleur des cartes certifiées.',
  ],
  map: [
    'Carte',
    'Les villes et villages de votre arbre se placent tout seuls sur la carte : cliquez sur un point pour voir ce qui s’y est passé. Si un nom laisse un doute, le bouton « à vérifier » vous demande où il se trouve.',
  ],
  'lieux-carte': [
    'Lieux sur la carte',
    'Racines met sur la carte les lieux dont il est sûr ; pour les autres, cliquez sur le bon endroit ou cherchez la commune. Les noms que vous avez écrits ne changent jamais, seule leur position est ajoutée.',
  ],
  imprimer: [
    'Imprimer une branche',
    'Choisissez une personne, puis ses ancêtres ou ses descendants. À droite, vous voyez les pages telles qu’elles sortiront de l’imprimante. « Générations par page » règle ce que montre chaque feuille : quand la branche continue, la case indique la page où trouver la suite. Les personnes vivantes sont masquées, sauf si vous en décidez autrement.',
  ],
  export: [
    'Exporter mon arbre',
    'Cet écran crée un fichier de votre arbre, pour le donner à quelqu’un ou l’ouvrir dans un autre logiciel. Laissez les personnes vivantes masquées, puis cliquez sur « Générer » et sur « Télécharger ».',
  ],
  settings: [
    'Réglages',
    'Dans le cadre « Fond de l’écran », cliquez sur une couleur ou une image : elle s’affiche tout de suite. « Choisir une photo sur ce PC » met votre propre photo. « Remettre le fond d’origine » annule tout.',
  ],
  'plus-outils': [
    'Plus d’outils',
    'Les fonctions moins courantes sont rangées ici. Le mode avancé, en bas de page, affiche tous les menus.',
  ],
}

const FALLBACK = [
  'Aide',
  'Cet écran fait partie des outils avancés. Pour revenir à l’essentiel, cliquez sur « Accueil », en haut à gauche.',
]

// Version de Racines, injectée dans la page par le lanceur ; à donner à
// Brice en cas de souci
export function racinesVersion() {
  return window.__RACINES__?.version ?? ''
}

export function helpFor(page) {
  return HELP_TEXTS[page] ?? FALLBACK
}

class RacinesHelpButton extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        :host {
          display: inline-block;
        }

        md-text-button {
          --md-text-button-label-text-color: var(--md-sys-color-on-surface);
          --md-text-button-icon-color: var(--md-sys-color-primary);
          --md-text-button-label-text-size: 16px;
        }

        /* the icon alone, in the middle of a round button */
        :host([compact]) md-text-button {
          --md-text-button-with-leading-icon-leading-space: 13px;
          --md-text-button-with-leading-icon-trailing-space: 5px;
          min-width: 44px;
        }

        md-dialog {
          max-width: 520px;
          max-height: min(720px, calc(100% - 32px));
        }

        .help-text {
          font-size: 17px;
          line-height: 1.55;
          margin: 0;
        }

        .videos {
          display: grid;
          gap: 8px;
          margin: 20px 0 0;
          padding: 0;
          list-style: none;
        }

        .videos a {
          display: flex;
          align-items: center;
          gap: 12px;
          min-height: 48px;
          box-sizing: border-box;
          padding: 8px 16px;
          border-radius: 12px;
          background-color: var(--md-sys-color-surface-container-highest);
          color: var(--md-sys-color-on-surface);
          font-size: 17px;
          line-height: 1.3;
          text-decoration: none;
          ${relief}
        }

        .videos grampsjs-icon {
          color: var(--md-sys-color-primary);
        }

        .videos a:active {
          ${reliefPressed}
        }

        .videos a:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        .online {
          margin: 8px 0 0;
          font-size: 15px;
          color: var(--md-sys-color-on-surface-variant);
        }

        .version {
          margin: 16px 0 0;
          font-size: 14px;
          color: var(--md-sys-color-on-surface-variant);
        }
      `,
    ]
  }

  static get properties() {
    return {
      compact: {type: Boolean, reflect: true},
      _open: {state: true},
    }
  }

  constructor() {
    super()
    this.compact = false
    this._open = false
  }

  render() {
    const page = this.appState?.path?.page
    // without an open tree, the home page is the list of the trees
    const shown = page === 'home' && isTreeClosed() ? 'arbres' : page
    const [title, text] = helpFor(shown)
    return html`
      <md-text-button
        data-tour="help-button"
        aria-haspopup="dialog"
        aria-label="${this._('Aide')}"
        @click="${() => {
          this._open = true
        }}"
      >
        <grampsjs-icon
          slot="icon"
          path="${mdiHelpCircleOutline}"
          color="currentColor"
        ></grampsjs-icon>
        ${this.compact ? '' : this._('Aide')}
      </md-text-button>
      <md-dialog
        ?open="${this._open}"
        @closed="${() => {
          this._open = false
        }}"
      >
        <div slot="headline">${this._(title)}</div>
        <div slot="content">
          <p class="help-text">${this._(text)}</p>
          ${this._renderVideos(shown)}
          ${racinesVersion()
            ? html`<p class="version">Racines ${racinesVersion()}</p>`
            : ''}
        </div>
        <div slot="actions">
          ${isTreeClosed()
            ? ''
            : html`<md-outlined-button @click="${this._tour}">
                <grampsjs-icon
                  slot="icon"
                  path="${mdiMapMarkerPath}"
                  color="currentColor"
                ></grampsjs-icon>
                ${this._('Revoir la visite guidée')}
              </md-outlined-button>`}
          <md-filled-button
            @click="${() => {
              this._open = false
            }}"
            >${this._('J’ai compris')}</md-filled-button
          >
        </div>
      </md-dialog>
    `
  }

  _renderVideos(page) {
    const link = (id, title, icon) => html`<li>
      <a
        href="${videoUrl(id)}"
        target="_blank"
        rel="noopener"
        @click="${() => {
          this._open = false
        }}"
        ><grampsjs-icon path="${icon}" color="currentColor"></grampsjs-icon
        >${title}</a
      >
    </li>`
    return html`<ul class="videos">
        ${videosFor(page).map(([id, title]) =>
          link(id, `${this._('Vidéo :')} ${title}`, mdiPlayCircle)
        )}
        ${link('', this._('Toutes les vidéos'), mdiPlayCircleOutline)}
      </ul>
      <p class="online">
        ${this._('Les vidéos s’ouvrent dans une autre fenêtre, par Internet.')}
      </p>`
  }

  _tour() {
    this._open = false
    fireEvent(window, 'racines:tour')
  }
}

window.customElements.define('racines-help-button', RacinesHelpButton)
