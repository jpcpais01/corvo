// CORVO mark: a raven's head in profile, hackles at the throat (Lisbon's ravens, from the city arms of São Vicente)
export const RAVEN_PATH = 'M6 31 L6.6 21 L9 14 L13.5 9.2 L18.5 7.6 L22.2 8.3 L26 9.4 L31.4 12.6 L30.6 14.6 L29.6 13.6 L24.6 15 L22.4 15.6 L22.8 18.6 L20 19 L21.4 22.2 L18 22.4 L19 25.8 L15.4 25.4 L15.8 29.2 L12 27.8 L11 31 Z';
export const RAVEN_EYE = 'M17.2 11.6 L20.6 10.9 L19.6 12.6 Z';
export const raven = (cls = 'raven') => `<svg class="${cls}" viewBox="0 0 32 32" aria-hidden="true"><path class="rv-b" d="${RAVEN_PATH}"/><path class="rv-e" d="${RAVEN_EYE}"/></svg>`;
// The logo slot. Every place the CORVO mark appears (wordmark, loading screen, palette, analyst) calls logo(): drop the
// final mark's SVG (viewBox square, one colour via currentColor or class rv-b, accent eye via rv-e) into MARK below and it
// shows everywhere. Until then the placeholder is the raven head above.
export const MARK = null;
export const logo = (cls = '') => `<span class="cv-logo ${cls}" data-slot="logo">${MARK || raven('raven')}</span>`;
