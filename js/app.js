// MTGBox shell: five tabs, each with a pane that lives for the session.
//
// Panes are created once and hidden with [hidden]. Nothing here rebuilds a
// tab because you looked at another one, and a settings change only
// rewrites price text in place, so coming back to a tab finds the same
// card, the same deck, the same filter and the same scroll position,
// priced the new way (Q5.5).
import { h, toast, sheet, titleCase, icon } from './util.js';
import { data, save, onChange, auth, syncState, signIn, signOut, push, pull } from './store.js';
import { createFinder, renderDetail, refreshPrices } from './card.js';
import { createCollectionView, createDeckView, importSheet, exportSheet, countOf } from './views.js';
import { createScanView } from './scan.js';
import { SOURCES, refreshRates, priceDate, rates } from './prices.js';
import { CONDITIONS } from './interop.js';
import { api } from './scryfall.js';

const TABS = [
  ['search', 'search', 'Search'], ['collection', 'collection', 'Collection'],
  ['decks', 'decks', 'Decks'], ['scan', 'scan', 'Scan'], ['profile', 'profile', 'Profile'],
];
const panes = {}, buttons = {};
for (const [id] of TABS) {
  panes[id] = h('section', { class: 'pane', id: `pane-${id}`, hidden: true });
  document.getElementById('panes').append(panes[id]);
}
let active = localStorage.getItem('mtgbox.tab') || 'search';
if (!panes[active]) active = 'search';
function show(id) {
  active = id;
  localStorage.setItem('mtgbox.tab', id);
  for (const [t] of TABS) {
    panes[t].hidden = t !== id;
    buttons[t].classList.toggle('on', t === id);
    buttons[t].setAttribute('aria-selected', t === id);
  }
}
document.getElementById('tabbar').replaceChildren(...TABS.map(([id, iconName, label]) => {
  buttons[id] = h('button', { onclick: () => show(id), 'aria-label': label },
    h('span', { class: 'ic' }, icon(iconName)), label);
  return buttons[id];
}));

/* ---- Search ---- */
const finder = createFinder({ placeholder: 'Search a card name…' });
panes.search.replaceChildren(
  h('div', { class: 'top' },
    h('div', { class: 'logo', style: { flex: 1 } }, 'MTG', h('b', {}, 'Box')),
    h('button', { class: 'iconbtn', 'aria-label': 'Random card', onclick: async () => {
        const c = await api('/cards/random?q=' + encodeURIComponent('game:paper'));
        const s = sheet(c.name);
        renderDetail(s.body, c.name, { printingId: c.id });
      } }, icon('dice',20))),
  finder,
  h('div', { id: 'search-home' },
    h('h2', { class: 'section' }, 'Try'),
    h('div', { class: 'toolbar' },
      ['Lightning Bolt', 'Sol Ring', 'Rhystic Study', 'The One Ring', 'Mox Opal']
        .map(n => h('button', { class: 'pillbtn',
          onclick: () => finder._choose(n) }, n))),
    h('div', { class: 'card small muted', style: { marginTop: '6px' } },
      h('b', { style: { color: 'var(--text)' } }, 'Typos are fine. '),
      'MTGBox ranks every card name against what you typed and shows the ten closest, so “lightnng bolt” and “bolt lightning” both get there. Picking a name shows every printing with its TCGplayer market and low, plus Goldfish, Card Kingdom, Dragon Shield and Cardmarket.')));

/* ---- Collection, decks, scan ---- */
const collectionView = createCollectionView(panes.collection);
const deckView = createDeckView(panes.decks);
createScanView(panes.scan, {});

/* ---- Profile ---- */
const syncLine = h('div', { class: 'small muted' });
const paintSync = () => { syncLine.textContent = syncState.status
  + (syncState.at ? ` · ${syncState.at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''); };
function setting(label, hint, control) {
  return h('div', { class: 'setting' },
    h('div', { class: 'lab' }, h('div', { style: { fontWeight: 650 } }, label),
      hint ? h('div', { class: 'tiny muted' }, hint) : null), control);
}
function selectFor(key, options) {
  const sel = h('select', { 'aria-label': key, onchange: e => {
      data.settings[key] = e.target.value;
      save('settings');
      toast(key === 'reference' ? 'Prices updated everywhere, tabs left as they were' : 'Saved');
    } }, options.map(([v, l]) =>
      h('option', { value: v, selected: v === data.settings[key] }, l)));
  return sel;
}
function paintProfile() {
  const y = panes.profile.scrollTop;
  const tokenInput = h('input', { type: 'password', placeholder: 'Paste the token here',
    autocomplete: 'off', autocorrect: 'off' });
  const account = auth
    ? h('div', { class: 'card stack' },
        h('div', { class: 'row' },
          h('img', { class: 'avatar', src: auth.avatar, alt: '' }),
          h('div', { style: { flex: 1 } }, h('b', {}, auth.login),
            h('div', { class: 'small muted' }, 'Collection syncs to a private file on your GitHub')),
          h('span', { class: 'badge ok' }, '☁︎ cloud')),
        syncLine,
        h('div', { class: 'row' },
          h('button', { class: 'ghost', onclick: async () => { await pull(); await push(); } }, 'Sync now'),
          h('button', { class: 'ghost danger', onclick: () => {
              if (confirm('Sign out on this device? Your collection stays on GitHub and in this browser.')) signOut();
            } }, 'Sign out')))
    : h('div', { class: 'card stack' },
        h('div', {}, h('b', {}, 'Use MTGBox on every device'),
          h('div', { class: 'small muted' },
            'You\'re signed out, so everything lives in this browser. Sign in once and your collection and decks follow you, free, in a private file on your own GitHub account.')),
        h('ol', { class: 'steps' },
          h('li', {}, 'Open ',
            h('a', { href: 'https://github.com/settings/tokens/new?scopes=gist&description=MTGBox',
                     target: '_blank', rel: 'noopener' }, 'GitHub → new token ↗'),
            '. Only ', h('code', {}, 'gist'), ' is ticked, which is all MTGBox can touch.'),
          h('li', {}, 'Tap ', h('b', {}, 'Generate token'), ' at the bottom and copy it.'),
          h('li', {}, 'Paste it below. A new phone with the same token picks up the same collection.')),
        tokenInput,
        h('button', { class: 'primary', onclick: async e => { const btn = e.currentTarget;
            if (!tokenInput.value.trim()) { toast('Paste the token first'); return; }
            btn.disabled = true; btn.textContent = 'Signing in…';
            try { await signIn(tokenInput.value); toast(`Signed in as ${auth.login}`); }
            catch (err) { toast(err.message); btn.disabled = false; btn.textContent = 'Sign in with GitHub'; }
          } }, 'Sign in with GitHub'),
        syncLine);
  const cards = [...data.binders, ...data.decks].reduce((n, g) => n + countOf(g), 0);
  panes.profile.replaceChildren(
    h('div', { class: 'top' }, h('h1', {}, 'Profile')),
    account,
    h('h2', { class: 'section' }, 'Prices'),
    h('div', { class: 'card' },
      setting('Reference price', 'What totals and lists use. Every source stays visible on a card.',
        selectFor('reference', SOURCES.map(s => [s.id, s.label]))),
      setting('Show prices in', 'Taiwanese shops usually quote NT$ off TCGplayer.',
        selectFor('currency', [['original', 'Original currency'], ['USD', 'US dollars ($)'],
          ['TWD', 'Taiwan dollars (NT$)'], ['EUR', 'Euros (€)']])),
      h('div', { class: 'tiny muted', style: { paddingTop: '10px' } },
        'TCGplayer, MTGGoldfish, Card Kingdom and Dragon Shield have no live public API a browser may read, so a job refreshes them into MTGBox every day. Dragon Shield publishes no price of its own — its app defaults to TCGplayer market, which is what MTGBox shows under its name, with a link to its card page.')),
    h('h2', { class: 'section' }, 'Defaults for new cards'),
    h('div', { class: 'card' },
      setting('Finish', '', selectFor('finish',
        [['nonfoil', 'Normal'], ['foil', 'Foil'], ['etched', 'Etched']])),
      setting('Condition', '', selectFor('condition', CONDITIONS.map(c => [c, titleCase(c)]))),
      setting('Language', '', selectFor('language',
        [['en', 'English'], ['ja', 'Japanese'], ['zht', 'Chinese (Traditional)'],
         ['zhs', 'Chinese (Simplified)'], ['ko', 'Korean']]))),
    h('h2', { class: 'section' }, `Your data · ${cards} cards`),
    h('div', { class: 'stack' },
      h('button', { class: 'ghost', onclick: () => importSheet({
          repaint: () => { collectionView.repaint(); deckView.repaint(); } }) },
        'Import a ManaBox CSV or a text list'),
      h('button', { class: 'ghost', onclick: () => exportSheet(
          [...data.binders, ...data.decks.map(d => ({ ...d, type: 'deck' }))], 'MTGBox_Everything') },
        'Export everything for ManaBox')),
    h('h2', { class: 'section' }, 'About'),
    h('div', { class: 'card small muted' },
      'Cards and images from Scryfall. Commander brackets follow Wizards\' December 14, 2026 update: Exhibition, Battlecruiser, Clash, High-Power and Unlimited, with 59 Game Changers and permanent fast mana counted separately. Combos come from Commander Spellbook. MTGBox is unofficial and isn\'t endorsed by Wizards of the Coast.'));
  paintSync();
  panes.profile.scrollTop = y;
}
paintProfile();

onChange(what => {
  if (what === 'settings') { refreshPrices(); return; }
  if (what === 'sync') { paintSync(); return; }
  collectionView.repaint();
  deckView.repaint();
  paintProfile();
});
show(active);
refreshRates().then(refreshPrices);
if (auth) pull().catch(() => { syncState.status = 'couldn\'t reach GitHub; showing this device\'s copy'; paintSync(); });
if ('serviceWorker' in navigator && location.protocol === 'https:')
  navigator.serviceWorker.register('sw.js').catch(() => {});
