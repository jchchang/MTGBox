// DOM and misc helpers. The app builds DOM directly rather than through a
// framework, because keeping live nodes around is exactly how each tab
// retains its state, scroll position and selection (Q5.5).
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function')
      el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(9)) {
    if (c == null || c === false || c === '') continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const debounce = (fn, ms) => {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
};
export const esc = s => String(s ?? '');
export function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
}
export function download(name, text, type = 'text/csv;charset=utf-8') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
/** Bottom sheet. Returns the body element to fill, plus a close function. */
export function sheet(title, { onClose } = {}) {
  const root = document.getElementById('sheet-root');
  const body = h('div');
  const close = () => { scrim.remove(); onClose?.(); };
  const scrim = h('div', { class: 'scrim', onclick: e => e.target === scrim && close() },
    h('div', { class: 'sheet', role: 'dialog', 'aria-label': title },
      h('div', { class: 'grab' }),
      h('div', { class: 'head' }, h('h2', {}, title),
        h('button', { class: 'iconbtn', 'aria-label': 'Close', onclick: close }, '✕')),
      body));
  root.append(scrim);
  return { body, close, scrim };
}
export const pips = colors => h('span', { class: 'pips' },
  (colors?.length ? colors : ['C']).map(c => h('span', { class: `pip ${c}` }, c)));
export const titleCase = s => String(s || '').replace(/_/g, ' ')
  .replace(/\b\w/g, c => c.toUpperCase());

/* Line icons rather than emoji, which render differently (or not at all)
   depending on the device's fonts. */
const PATHS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
  collection: '<path d="M5 3h13a1 1 0 0 1 1 1v16H6a1 1 0 0 1-1-1z"/><path d="M5 17h14"/><path d="M9 3v14"/>',
  decks: '<rect x="7" y="3" width="12" height="17" rx="2"/><path d="M5 6H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h9"/><circle cx="13" cy="11" r="2.6"/>',
  scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M4 12h16"/>',
  profile: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20c1.4-3.4 4.2-5 7.5-5s6.1 1.6 7.5 5"/>',
  eye: '<path d="M2.5 12S6 5.2 12 5.2 21.5 12 21.5 12 18 18.8 12 18.8 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  pencil: '<path d="M16.8 4.2a2.1 2.1 0 0 1 3 3L8 19l-4.2 1.2L5 16z"/><path d="m14.5 6.5 3 3"/>',
  dice: '<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><circle cx="8.2" cy="8.2" r="1.3" fill="currentColor"/><circle cx="15.8" cy="8.2" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="8.2" cy="15.8" r="1.3" fill="currentColor"/><circle cx="15.8" cy="15.8" r="1.3" fill="currentColor"/>',
  down: '<path d="M12 4v11M7 10.5 12 15.5l5-5"/><path d="M4 19h16"/>',
  up: '<path d="M12 15V4M7 8.5 12 3.5l5 5"/><path d="M4 19h16"/>',
};
export function icon(name, size = 21) {
  const span = h('span', { class: 'svgic', 'aria-hidden': 'true' });
  span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none"
    stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${PATHS[name] || ''}</svg>`;
  return span;
}
