/*
The slight relief of every button: a light edge at the top, a darker one at
the bottom and a small shadow below, as if the button stood out of the page.
Under the finger it sinks. The colours of the buttons do not change: the
relief is only white and black, very transparent, over them.

Its values are tokens of RacinesTheme.js, by theme:
- "relief" for light or see-through buttons (white tiles, menus, icons);
- "relief-solid" for those filled with the main colour.

Material buttons draw their surface in their own shadow root, out of reach of
the style sheets of the screens. The relief is therefore added to the styles of
their classes, once, which gives it to all of them on every screen. GrampsJs.js
imports this module before anything is on screen. Buttons of our own take
`relief` or `reliefSolid` inside their rule. See docs/adr/0016.
*/

import {css} from 'lit'
import {MdFilledButton} from '@material/web/button/filled-button.js'
import {MdFilledTonalButton} from '@material/web/button/filled-tonal-button.js'
import {MdOutlinedButton} from '@material/web/button/outlined-button.js'
import {MdTextButton} from '@material/web/button/text-button.js'
import {MdIconButton} from '@material/web/iconbutton/icon-button.js'
import {MdFilledIconButton} from '@material/web/iconbutton/filled-icon-button.js'
import {MdFilledTonalIconButton} from '@material/web/iconbutton/filled-tonal-icon-button.js'
import {MdAssistChip} from '@material/web/chips/assist-chip.js'
import {MdFilterChip} from '@material/web/chips/filter-chip.js'
import {MdFab} from '@material/web/fab/fab.js'

// For the rule of a button. Write it after any `background` shorthand, which
// would take the sheen away.
export const relief = css`
  background-image: var(--racines-relief-sheen);
  background-origin: border-box;
  box-shadow: var(--racines-relief-shadow);
`

export const reliefSolid = css`
  background-image: var(--racines-relief-solid-sheen);
  background-origin: border-box;
  box-shadow: var(--racines-relief-solid-shadow);
`

// For the rule of a button held down
export const reliefPressed = css`
  background-image: none;
  box-shadow: var(--racines-relief-pressed-shadow);
`

// A disabled button stays flat: it cannot be pressed
const buttonRelief = look => css`
  :host(:not([disabled], [soft-disabled])) .background {
    ${look}
  }

  :host(:active:not([disabled], [soft-disabled])) .background {
    ${reliefPressed}
  }
`

// Material draws the surface of icon buttons in ::before. The small cross at
// the end of a text field stays flat: it belongs to the field.
const iconButtonRelief = look => css`
  :host(:not([slot='trailing-icon']))
    .icon-button:not(:disabled, [aria-disabled='true'])::before {
    ${look}
  }

  :host(:active:not([slot='trailing-icon']))
    .icon-button:not(:disabled, [aria-disabled='true'])::before {
    ${reliefPressed}
  }
`

// Plain icon buttons have no surface and often touch each other: theirs is
// drawn 2px smaller than the button, which moves nothing on the screens
const plainIconSurface = css`
  .icon-button::before {
    content: '';
    position: absolute;
    inset: 2px;
    z-index: -1;
    border-radius: var(--md-icon-button-state-layer-shape, 50%);
  }

  md-ripple {
    inset: 2px;
  }
`

const fabRelief = css`
  .fab {
    ${relief}
  }

  .fab:active {
    ${reliefPressed}
  }
`

// The chips that one clicks: choices and actions, not the labels one removes
const chipRelief = css`
  .container:not(.disabled)::before {
    ${relief}
  }

  .container.selected:not(.disabled)::before {
    ${reliefSolid}
  }

  :host(:active) .container:not(.disabled)::before {
    ${reliefPressed}
  }
`

export const RELIEF_STYLES = new Map([
  [MdFilledButton, buttonRelief(reliefSolid)],
  [MdFilledTonalButton, buttonRelief(relief)],
  [MdOutlinedButton, buttonRelief(relief)],
  [MdTextButton, buttonRelief(relief)],
  [
    MdIconButton,
    css`
      ${plainIconSurface}
      ${iconButtonRelief(relief)}
    `,
  ],
  [MdFilledIconButton, iconButtonRelief(reliefSolid)],
  [MdFilledTonalIconButton, iconButtonRelief(relief)],
  [MdFab, fabRelief],
  [MdAssistChip, chipRelief],
  [MdFilterChip, chipRelief],
])

// Lit reads elementStyles each time it creates a button
export function installRelief(styles = RELIEF_STYLES) {
  for (const [element, sheet] of styles) {
    if (!element.elementStyles.includes(sheet)) {
      element.elementStyles.push(sheet)
    }
  }
}

installRelief()
