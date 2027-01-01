/*
Shared styles of the Racines screens: page layout, cards, big action
buttons, status pills and empty states.
*/

import {css} from 'lit'
import {relief, reliefPressed, reliefSolid} from './RacinesRelief.js'

export const racinesStyles = css`
  :host {
    --racines-page-max: 1080px;
    color: var(--md-sys-color-on-surface);
  }

  .r-page {
    max-width: var(--racines-page-max);
    margin: 0 auto;
    padding: 8px 0 96px 0;
  }

  .r-title {
    font-family: var(--grampsjs-heading-font-family);
    font-size: 32px;
    line-height: 1.2;
    font-weight: var(--grampsjs-font-weight-heading);
    letter-spacing: -0.01em;
    margin: 8px 0 6px 0;
  }

  .r-lead {
    font-size: 18px;
    line-height: 1.5;
    color: var(--racines-muted-color);
    margin: 0 0 28px 0;
    max-width: 60ch;
  }

  h2.r-h2 {
    font-family: var(--grampsjs-heading-font-family);
    font-size: 20px;
    font-weight: var(--grampsjs-font-weight-heading);
    margin: 0 0 12px 0;
    letter-spacing: -0.005em;
  }

  .r-card {
    background-color: var(--racines-card-color);
    border: 1px solid var(--racines-card-border);
    border-radius: var(--racines-radius-l);
    box-shadow: var(--racines-shadow-1);
    padding: 24px;
    box-sizing: border-box;
  }

  .r-muted {
    color: var(--racines-muted-color);
  }

  .r-small {
    font-size: 15px;
  }

  .r-row {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }

  .r-actions {
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
    margin-top: 20px;
  }

  .r-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 12px;
    border-radius: 999px;
    font-size: 15px;
    font-weight: var(--grampsjs-font-weight-medium);
    background-color: var(--md-sys-color-surface-container-highest);
    color: var(--md-sys-color-on-surface);
  }

  .r-pill.ok {
    background-color: var(--racines-success-container);
    color: var(--racines-success-color);
  }

  .r-pill.warning {
    background-color: var(--racines-warning-container);
    color: var(--racines-warning-color);
  }

  .r-pill.danger {
    background-color: var(--racines-danger-container);
    color: var(--racines-danger-color);
  }

  .r-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 8px;
    padding: 40px 24px;
    color: var(--racines-muted-color);
  }

  .r-empty grampsjs-icon {
    color: var(--md-sys-color-primary);
    opacity: 0.8;
  }

  .r-empty strong {
    color: var(--md-sys-color-on-surface);
    font-size: 18px;
    font-weight: var(--grampsjs-font-weight-medium);
  }

  /* a native button or link that looks like a big tile */
  .r-tile {
    position: relative;
    display: flex;
    align-items: center;
    gap: 16px;
    min-height: 88px;
    padding: 18px 20px;
    box-sizing: border-box;
    border: 1px solid var(--racines-card-border);
    border-radius: var(--racines-radius-l);
    background-color: var(--racines-card-color);
    ${relief}
    color: var(--md-sys-color-on-surface);
    font: inherit;
    font-size: 17px;
    font-weight: var(--grampsjs-font-weight-medium);
    text-align: left;
    text-decoration: none;
    cursor: pointer;
    transition: box-shadow var(--racines-duration) var(--racines-ease),
      transform var(--racines-duration) var(--racines-ease);
    outline: none;
  }

  a.r-tile:link,
  a.r-tile:visited,
  a.r-tile:hover {
    color: var(--md-sys-color-on-surface);
    text-decoration: none;
  }

  a.r-tile.primary:link,
  a.r-tile.primary:visited,
  a.r-tile.primary:hover {
    color: var(--md-sys-color-on-primary);
  }

  .r-tile:hover {
    box-shadow: var(--racines-relief-shadow), var(--racines-shadow-2);
    transform: translateY(-1px);
  }

  .r-tile:focus-visible {
    outline: 3px solid var(--md-sys-color-primary);
    outline-offset: 2px;
  }

  .r-tile .r-tile-icon {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 52px;
    height: 52px;
    border-radius: 16px;
    background-color: var(--grampsjs-tonal-color);
    color: var(--md-sys-color-primary);
  }

  .r-tile.primary {
    background-color: var(--md-sys-color-primary);
    border-color: transparent;
    ${reliefSolid}
    color: var(--md-sys-color-on-primary);
  }

  .r-tile.primary:hover {
    box-shadow: var(--racines-relief-solid-shadow), var(--racines-shadow-2);
  }

  .r-tile:active,
  .r-tile.primary:active {
    ${reliefPressed}
    transform: none;
  }

  .r-tile.primary .r-tile-icon {
    background-color: rgba(255, 255, 255, 0.16);
    color: var(--md-sys-color-on-primary);
  }

  .r-tile .r-tile-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .r-tile .r-tile-sub {
    font-size: 15px;
    font-weight: var(--grampsjs-font-weight-body);
    opacity: 0.85;
  }

  a.r-link,
  a.r-link:visited {
    color: var(--grampsjs-color-link-font);
    font-weight: var(--grampsjs-font-weight-medium);
    text-decoration: none;
  }

  a.r-link:hover {
    text-decoration: underline;
  }

  a.r-link:focus-visible {
    outline: 3px solid var(--md-sys-color-primary);
    outline-offset: 2px;
    border-radius: 4px;
  }

  md-filled-button,
  md-outlined-button,
  md-text-button,
  md-filled-tonal-button {
    --md-filled-button-label-text-weight: 600;
  }

  details.r-details {
    border-top: 1px solid var(--md-sys-color-outline-variant);
    margin-top: 20px;
    padding-top: 8px;
  }

  details.r-details summary {
    display: flex;
    align-items: center;
    min-height: 44px;
    cursor: pointer;
    font-weight: var(--grampsjs-font-weight-medium);
    color: var(--md-sys-color-primary);
    border-radius: 8px;
  }

  details.r-details summary:focus-visible {
    outline: 3px solid var(--md-sys-color-primary);
    outline-offset: 2px;
  }

  table.r-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 16px;
  }

  table.r-table th,
  table.r-table td {
    text-align: left;
    padding: 10px 8px;
    border-bottom: 1px solid var(--md-sys-color-outline-variant);
  }

  table.r-table th {
    font-weight: var(--grampsjs-font-weight-medium);
    color: var(--racines-muted-color);
    font-size: 15px;
  }

  table.r-table td.num,
  table.r-table th.num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  @media (prefers-reduced-motion: reduce) {
    .r-tile {
      transition: none;
    }

    .r-tile:hover {
      transform: none;
    }
  }
`
