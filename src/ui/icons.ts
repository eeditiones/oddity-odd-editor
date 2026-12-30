// ── 14px stroke icons for the ODD form, drawn like the ones in index.html ───
import { svg } from 'lit';

const icon = (d: ReturnType<typeof svg>) =>
  svg`<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">${d}</svg>`;

export const COPY = icon(svg`<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5"/>`);
export const PASTE = icon(svg`<rect x="3" y="3" width="10" height="11" rx="1.5"/><path d="M6 3V2h4v1M6 7h4M6 10h4"/>`);
export const TRASH = icon(svg`<path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.7 8.6A1 1 0 0 0 5.7 14h4.6a1 1 0 0 0 1-.9l.7-8.6"/>`);
export const ADD = icon(svg`<path d="M8 3v10M3 8h10"/>`);
export const SEARCH = icon(svg`<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/>`);
/** Angle brackets: show in the XML source. */
export const SOURCE = icon(svg`<path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M9 3L7 13"/>`);
/** A pencil: start customizing. */
export const EDIT = icon(svg`<path d="M10.5 2.5l3 3L6 13H3v-3z"/><path d="M9 4l3 3"/>`);
/** An arrow turning back: undo a customization. */
export const RESTORE = icon(svg`<path d="M3 4.5v3.5h3.5"/><path d="M3.4 8A5 5 0 1 1 5 11.6"/>`);
/** A cross: close a panel. */
export const CLOSE = icon(svg`<path d="M4 4l8 8M12 4l-8 8"/>`);
