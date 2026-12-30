// Collection and deck views, plus the sheets they share.
//
// A view object holds its navigation (which binder or deck is open, the
// filter you typed, the sort you picked) outside the DOM. Repainting after
// a card is added from another tab therefore restores the same screen at
// the same scroll offset, and switching tabs on its own repaints nothing
// at all — the pane is simply shown again.
import { h, toast, sheet, download, pips, titleCase, icon } from './util.js';
import { data, save, createGroup, removeGroup, findGroup, whereIs } from './store.js';
import { loadShards, priceFor, money, totalOf, sourceLabel } from './prices.js';
import { live, priceText, renderDetail, createFinder, refreshPrices } from './card.js';
import { trimCard, collection, printingsOf, finishLabel, variationsOf } from './scryfall.js';
import { toManaBoxCSV, deckToText, parseCSV, rowsToEntries, parseTextList,
         CONDITIONS, LANGUAGES } from './interop.js';
import { validateCommander, bracketOf, deckStats, BRACKETS } from './rules.js';

export const countOf = g => g.items.reduce((n, i) => n + i.qty, 0);
export const groupValue = g => () =>
  money(totalOf(g.items, data.settings), data.settings.currency);
let rulesPromise;
export const loadRules = () => rulesPromise ||=
  fetch('data/rules.json').then(r => r.json());

export async function ensurePrices(groups) {
  await loadShards(groups.flatMap(g => g.items.map(i => i.card.oid)));
  refreshPrices();
}
/** The eye: exactly the popup Search and Scan show. */
export function viewCard(item, preset = null) {
  const s = sheet(item.card.name);
  renderDetail(s.body, item.card.name, { preset, printingId: item.card.id });
  return s;
}

export function editItem(group, item, kind, repaint) {
  const s = sheet(`Modify — ${item.card.name}`);
  const qty = h('input', { type: 'number', min: 0, value: item.qty, inputmode: 'numeric' });
  const finish = h('select', {}, item.card.finishes.map(f =>
    h('option', { value: f, selected: f === item.finish }, finishLabel(f))));
  const condition = h('select', {}, CONDITIONS.map(c =>
    h('option', { value: c, selected: c === item.condition }, titleCase(c))));
  const language = h('select', {}, Object.entries(LANGUAGES).map(([k, v]) =>
    h('option', { value: k, selected: k === item.language }, v)));
  const paid = h('input', { type: 'number', step: '0.01', min: 0,
    value: item.purchasePrice ?? '', placeholder: 'Optional', inputmode: 'decimal' });
  const board = kind === 'deck' ? h('select', {},
    [['main', 'Main deck'], ['commander', 'Commander'], ['maybe', 'Maybeboard']]
      .map(([v, l]) => h('option', { value: v, selected: v === (item.board || 'main') }, l))) : null;
  const prints = h('div');
  s.body.replaceChildren(h('div', { class: 'stack' },
    h('div', { class: 'row' },
      h('img', { src: item.card.img, alt: '', style: { width: '54px', borderRadius: '6px' } }),
      h('div', {}, h('b', {}, item.card.name),
        h('div', { class: 'small muted' },
          `${item.card.setName} · ${item.card.set.toUpperCase()} #${item.card.cn}`))),
    h('label', { class: 'field' }, 'Quantity', qty),
    h('label', { class: 'field' }, 'Finish', finish),
    h('label', { class: 'field' }, 'Condition', condition),
    h('label', { class: 'field' }, 'Language', language),
    board ? h('label', { class: 'field' }, 'In the deck as', board) : null,
    h('label', { class: 'field' }, 'What you paid', paid),
    h('button', { class: 'ghost', onclick: async e => { const btn = e.currentTarget;
        btn.textContent = 'Loading versions…';
        const all = (await printingsOf(item.card.name)).map(trimCard);
        await loadShards([item.card.oid]);
        prints.replaceChildren(h('h2', { class: 'section' }, 'Change to this variation'),
          h('div', { class: 'versions' }, variationsOf(all).map(({ card: p, finish: chosen }) =>
            h('button', { class: `version${p.id === item.card.id && chosen === item.finish ? ' on' : ''}`,
              'aria-label': `${p.setName} ${p.cn} ${finishLabel(chosen)}`,
              onclick: () => { item.card = p; item.finish = chosen;
                save(); s.close(); repaint();
                toast(`Variation changed to ${p.set.toUpperCase()} #${p.cn} ${finishLabel(chosen)}`); } },
              h('img', { src: p.img, alt: '', loading: 'lazy' }),
              h('div', { class: 'meta' }, h('div', { class: 'set' }, p.setName),
                h('div', { class: 'small muted' }, `${p.set.toUpperCase()} · #${p.cn}`),
                h('div', { style: { marginTop: '4px' } },
                  h('span', { class: `badge${chosen === 'nonfoil' ? '' : ' foil'}` },
                    finishLabel(chosen)))),
              h('div', { class: 'nums' },
                live(h('span', { class: 'price' }), priceText(p, chosen)))))));
        btn.remove();
      } }, 'Change printing or finish…'),
    prints,
    h('button', { class: 'primary', onclick: () => {
        item.qty = Math.max(0, Number(qty.value) || 0);
        item.finish = finish.value; item.condition = condition.value;
        item.language = language.value;
        item.purchasePrice = paid.value || undefined;
        if (board) item.board = board.value;
        if (!item.qty) group.items = group.items.filter(i => i !== item);
        save(); s.close(); repaint();
      } }, 'Save changes'),
    h('button', { class: 'ghost danger', onclick: () => {
        if (!confirm(`Remove ${item.card.name} from ${group.name}?`)) return;
        group.items = group.items.filter(i => i !== item);
        save(); s.close(); repaint();
      } }, 'Remove from this list')));
}

/* One collection row. No mana cost (Q5.1): where it used to sit there are
   two small symbols, an eye that opens the search popup and a pencil that
   modifies this copy. */
export function itemRow(group, item, kind, repaint, extra = null) {
  return h('div', { class: 'item' },
    h('img', { src: item.card.img, alt: '', loading: 'lazy' }),
    h('div', { class: 'meta' },
      h('div', { class: 'name' }, item.card.name),
      h('div', { class: 'sub' },
        `${item.card.set.toUpperCase()} #${item.card.cn} · ${item.card.rarity}`,
        item.finish !== 'nonfoil' ? h('span', { class: 'foilflag' }, ` · ${finishLabel(item.finish)}`) : '',
        item.condition && item.condition !== 'near_mint' ? ` · ${titleCase(item.condition)}` : '',
        extra || '')),
    h('div', { class: 'right' },
      h('div', {}, h('span', { class: 'qty' }, `${item.qty}×`)),
      h('div', { class: 'price small' },
        live(h('span'), () => {
          const p = priceFor(item.card, item.finish, data.settings.reference)
            || priceFor(item.card, item.finish, 'tcg_market');
          return p ? money({ ...p, amount: p.amount * item.qty }, data.settings.currency) : '—';
        }))),
    h('div', { class: 'acts' },
      h('button', { class: 'iconbtn small', 'aria-label': `View ${item.card.name}`,
        onclick: () => viewCard(item, { kind, id: group.id }) }, icon('eye',17)),
      h('button', { class: 'iconbtn small', 'aria-label': `Modify ${item.card.name}`,
        onclick: () => editItem(group, item, kind, repaint) }, icon('pencil',16))));
}

async function resolveEntries(entries) {
  const identifiers = entries.map(e => e.scryfallId ? { id: e.scryfallId }
    : e.set && e.cn ? { set: e.set, collector_number: String(e.cn) }
    : e.set ? { name: e.name, set: e.set } : { name: e.name });
  const found = (await collection(identifiers)).map(trimCard);
  const byId = new Map(found.map(c => [c.id, c]));
  const bySet = new Map(found.map(c => [`${c.set}|${c.cn}`, c]));
  const byName = new Map();
  for (const c of found) if (!byName.has(c.name.toLowerCase())) byName.set(c.name.toLowerCase(), c);
  const ok = [], bad = [];
  for (const e of entries) {
    const card = byId.get(e.scryfallId) || bySet.get(`${e.set}|${e.cn}`)
      || (!e.cn && byName.get((e.name || '').toLowerCase()));
    (card ? ok : bad).push(card ? { ...e, card } : e);
  }
  return { ok, bad };
}

/** Import a ManaBox CSV, another site's CSV, or a pasted list. */
export function importSheet({ deck = null, binder = null, repaint }) {
  const s = sheet(deck ? `Import into ${deck.name}` : 'Import cards');
  const text = h('textarea', { rows: 7,
    placeholder: deck ? 'Commander\n1 Atraxa, Praetors\' Voice (2X2) 190\n\nDeck\n1 Sol Ring'
      : 'Paste a ManaBox CSV or a text list…' });
  const result = h('div');
  const file = h('input', { type: 'file', accept: '.csv,.txt,text/csv,text/plain',
    style: { display: 'none' } });
  file.addEventListener('change', async () => {
    if (file.files[0]) text.value = await file.files[0].text();
  });
  s.body.replaceChildren(h('div', { class: 'stack' },
    h('p', { class: 'small muted', style: { margin: 0 } },
      'ManaBox collection CSVs keep their binders, lists and decks, along with foil, condition and language. Text lists work too.'),
    h('button', { class: 'ghost', onclick: () => file.click() }, 'Choose a .csv or .txt file'),
    file, text, result,
    h('button', { class: 'primary', onclick: async e => { const btn = e.currentTarget;
        const raw = text.value.trim();
        if (!raw) return;
        btn.disabled = true; btn.textContent = 'Matching cards on Scryfall…';
        try {
          const isCSV = /(^|\n)[^\n]*\b(name|scryfall id)\b[^\n]*,/i.test(raw.split('\n')[0]);
          const entries = isCSV ? rowsToEntries(parseCSV(raw)) : parseTextList(raw);
          if (!entries.length) throw new Error('No card lines stood out in that text.');
          const { ok, bad } = await resolveEntries(entries);
          let cards = 0;
          for (const e2 of ok) {
            let group, kind;
            if (deck) { group = deck; kind = 'deck'; }
            else if (e2.binder) {
              kind = e2.binderType === 'deck' ? 'deck'
                : e2.binderType === 'list' ? 'list' : 'binder';
              group = (kind === 'deck' ? data.decks : data.binders)
                .find(g => g.name === e2.binder) || createGroup(kind, e2.binder);
            } else { group = binder || data.binders[0] || createGroup('binder', 'Imported'); kind = group.type || 'binder'; }
            const item = { uid: Math.random().toString(36).slice(2), card: e2.card,
              qty: e2.qty, finish: e2.card.finishes.includes(e2.finish) ? e2.finish : e2.card.finishes[0],
              condition: CONDITIONS.includes(e2.condition) ? e2.condition : 'near_mint',
              language: e2.language || 'en', purchasePrice: e2.purchasePrice,
              purchaseCurrency: e2.purchaseCurrency, added: e2.added,
              board: kind === 'deck' ? (e2.board || 'main') : undefined };
            const same = group.items.find(i => i.card.id === item.card.id
              && i.finish === item.finish && (i.board || '') === (item.board || ''));
            if (same) same.qty += item.qty; else group.items.push(item);
            cards += e2.qty;
          }
          save(); await ensurePrices([...data.binders, ...data.decks]); repaint();
          result.replaceChildren(h('div', { class: 'ownedbox' },
            h('b', {}, `Imported ${ok.length} lines (${cards} cards).`),
            bad.length ? h('div', { class: 'small', style: { marginTop: '6px' } },
              `${bad.length} didn't match a paper printing: `,
              bad.slice(0, 8).map(b => `line ${b.line} ${b.name || b.scryfallId}`).join('; ')) : null));
          toast(`Imported ${cards} cards`);
        } catch (err) {
          result.replaceChildren(h('div', { class: 'card small danger' }, err.message));
        } finally {
          btn.disabled = false; btn.textContent = 'Import';
        }
      } }, 'Import')));
}
export function exportSheet(groups, label) {
  const s = sheet(`Export ${label}`);
  const deck = groups.length === 1 && groups[0].type === 'deck' ? groups[0] : null;
  s.body.replaceChildren(h('div', { class: 'stack' },
    h('p', { class: 'small muted', style: { margin: 0 } },
      'The CSV uses ManaBox\'s own columns, so ManaBox reads it back with binders, printings, foil and condition intact.'),
    h('button', { class: 'primary', onclick: () => {
        download(`${label.replace(/[^\w-]+/g, '_')}_ManaBox.csv`, toManaBoxCSV(groups));
        toast('ManaBox CSV downloaded'); } }, 'Download ManaBox CSV'),
    deck ? h('button', { class: 'ghost', onclick: () => {
        download(`${label.replace(/[^\w-]+/g, '_')}.txt`, deckToText(deck), 'text/plain');
      } }, 'Download text decklist') : null,
    deck ? h('button', { class: 'ghost', onclick: async () => {
        await navigator.clipboard.writeText(deckToText(deck)); toast('Decklist copied');
      } }, 'Copy text decklist') : null));
}

export function createCollectionView(pane) {
  const state = { openId: null, filter: '', sort: 'name' };
  function repaint(keepScroll = true) {
    const y = pane.scrollTop;
    const group = data.binders.find(b => b.id === state.openId);
    if (state.openId && !group) state.openId = null;
    pane.replaceChildren(...(group ? binderScreen(group) : homeScreen()));
    if (keepScroll) pane.scrollTop = y;
    ensurePrices(data.binders);
  }
  function homeScreen() {
    const all = data.binders.flatMap(b => b.items);
    return [
      h('div', { class: 'top' }, h('h1', {}, 'Collection'),
        h('button', { class: 'iconbtn', 'aria-label': 'Import',
          onclick: () => importSheet({ repaint }) }, icon('down',19)),
        h('button', { class: 'iconbtn', 'aria-label': 'Export everything',
          onclick: () => exportSheet(data.binders, 'MTGBox_Collection') }, icon('up',19))),
      h('div', { class: 'totalbar' },
        h('div', { class: 'small muted' }, 'Everything you have catalogued'),
        h('div', { class: 'amount' },
          live(h('span'), () => money(totalOf(all, data.settings), data.settings.currency))),
        h('div', { class: 'small muted' },
          `${all.reduce((n, i) => n + i.qty, 0)} cards · ${new Set(all.map(i => i.card.oid)).size} different cards · `,
          live(h('span'), () => sourceLabel(data.settings.reference)))),
      h('h2', { class: 'section' }, 'Binders and lists'),
      data.binders.length ? h('div', { class: 'grid2' }, data.binders.map(b =>
        h('button', { class: 'binder', onclick: () => { state.openId = b.id; state.filter = ''; repaint(false); } },
          h('div', { class: 'cover',
            style: b.items[0] ? { backgroundImage: `url(${b.items[0].card.art || b.items[0].card.img})` } : {} }),
          h('div', { class: 'body' },
            h('div', { class: 'name' }, b.name),
            h('div', { class: 'value' }, live(h('span'), groupValue(b))),
            h('div', { class: 'tiny muted' },
              `${countOf(b)} cards · ${b.type === 'list' ? 'list (want / watch)' : 'binder (owned)'}`))))) 
        : h('div', { class: 'empty' }, h('div', { class: 'big' }, icon('collection',42)),
            'No binders yet. Make one, then scan or search cards into it.'),
      h('div', { class: 'row', style: { marginTop: '16px' } },
        h('button', { class: 'ghost', onclick: () => {
            const n = prompt('Binder name:'); if (n) { createGroup('binder', n); repaint(); } } }, '＋ Binder'),
        h('button', { class: 'ghost', onclick: () => {
            const n = prompt('List name (cards you want or watch):');
            if (n) { createGroup('list', n); repaint(); } } }, '＋ List')),
    ];
  }
  function binderScreen(group) {
    const filter = h('input', { type: 'search', placeholder: `Filter ${countOf(group)} cards…`,
      value: state.filter, autocomplete: 'off' });
    const list = h('div', { class: 'list' });
    const paintList = () => {
      const q = state.filter.toLowerCase();
      let items = group.items.filter(i => !q
        || i.card.name.toLowerCase().includes(q) || i.card.setName.toLowerCase().includes(q)
        || (i.card.type || '').toLowerCase().includes(q));
      const val = i => (priceFor(i.card, i.finish, data.settings.reference)?.amount || 0) * i.qty;
      items = [...items].sort({ name: (a, b) => a.card.name.localeCompare(b.card.name),
        price: (a, b) => val(b) - val(a), set: (a, b) =>
          a.card.set.localeCompare(b.card.set) || String(a.card.cn).localeCompare(String(b.card.cn), undefined, { numeric: true }),
        qty: (a, b) => b.qty - a.qty }[state.sort]);
      list.replaceChildren(...(items.length
        ? items.map(i => itemRow(group, i, group.type, repaint))
        : [h('div', { class: 'empty' }, state.filter ? 'Nothing matches that filter.'
            : 'Empty so far. Add a card below, or scan one.')]));
    };
    filter.addEventListener('input', () => { state.filter = filter.value; paintList(); });
    const sort = h('select', { 'aria-label': 'Sort',
        onchange: e => { state.sort = e.target.value; paintList(); } },
      [['name', 'Name'], ['price', 'Price'], ['set', 'Set'], ['qty', 'Quantity']]
        .map(([v, l]) => h('option', { value: v, selected: v === state.sort }, l)));
    paintList();
    return [
      h('div', { class: 'top' },
        h('button', { class: 'iconbtn', 'aria-label': 'Back',
          onclick: () => { state.openId = null; repaint(false); } }, '‹'),
        h('h1', {}, group.name),
        h('button', { class: 'iconbtn', 'aria-label': 'Binder options', onclick: () => {
            const s = sheet(group.name);
            s.body.replaceChildren(h('div', { class: 'stack' },
              h('button', { class: 'ghost', onclick: () => { s.close();
                importSheet({ binder: group, repaint }); } }, 'Import into this binder'),
              h('button', { class: 'ghost', onclick: () => { s.close();
                exportSheet([group], group.name); } }, 'Export for ManaBox'),
              h('button', { class: 'ghost', onclick: () => {
                const n = prompt('Rename:', group.name);
                if (n) { group.name = n; save(); s.close(); repaint(); } } }, 'Rename'),
              h('button', { class: 'ghost danger', onclick: () => {
                if (confirm(`Delete “${group.name}” and its ${countOf(group)} cards?`)) {
                  removeGroup(group.type, group.id); state.openId = null; s.close(); repaint(false);
                } } }, 'Delete binder')));
          } }, '⋯')),
      h('div', { class: 'totalbar' },
        h('div', { class: 'small muted' },
          `${countOf(group)} cards · ${group.items.length} different printings`),
        h('div', { class: 'amount' }, live(h('span'), groupValue(group))),
        h('div', { class: 'small muted' },
          live(h('span'), () => `at ${sourceLabel(data.settings.reference)}`))),
      h('div', { class: 'row', style: { margin: '13px 0 10px' } },
        h('div', { style: { flex: 1 } }, filter),
        h('div', { style: { width: '118px' } }, sort)),
      list,
      h('button', { class: 'fab', onclick: () => {
          // Q2: adding from inside a binder is the Search tab's finder,
          // versions and prices included, aimed at this binder.
          const s = sheet(`Add to ${group.name}`);
          s.body.replaceChildren(createFinder({
            preset: { kind: group.type, id: group.id },
            placeholder: 'Card name…', autofocus: true,
            onAdded: () => repaint() }));
        } }, '＋ Add card'),
    ];
  }
  repaint(false);
  return { repaint, state };
}

function missingFrom(deck) {
  return deck.items.filter(i => i.board !== 'maybe').map(item => {
    const owned = data.binders.filter(b => b.type === 'binder')
      .flatMap(b => b.items).filter(i => i.card.oid === item.card.oid)
      .reduce((n, i) => n + i.qty, 0);
    return { item, owned, short: Math.max(0, item.qty - owned) };
  }).filter(x => x.short > 0);
}

export function createDeckView(pane) {
  const state = { openId: null, segment: 'cards' };
  function repaint(keepScroll = true) {
    const y = pane.scrollTop;
    const deck = data.decks.find(d => d.id === state.openId);
    if (state.openId && !deck) state.openId = null;
    pane.replaceChildren(...(deck ? deckScreen(deck) : homeScreen()));
    if (keepScroll) pane.scrollTop = y;
    ensurePrices(data.decks);
  }
  function homeScreen() {
    return [
      h('div', { class: 'top' }, h('h1', {}, 'Decks'),
        h('button', { class: 'iconbtn', 'aria-label': 'Import a deck', onclick: () => {
            const n = prompt('Name the imported deck:', 'Imported deck');
            if (!n) return;
            const d = createGroup('deck', n); state.openId = d.id; repaint(false);
            importSheet({ deck: d, repaint }); } }, icon('down',19))),
      data.decks.length ? h('div', { class: 'grid2' }, data.decks.map(d => {
        const cmd = d.items.find(i => i.board === 'commander') || d.items[0];
        const v = validateCommander(d.items);
        return h('button', { class: 'binder',
            onclick: () => { state.openId = d.id; state.segment = 'cards'; repaint(false); } },
          h('div', { class: 'cover',
            style: cmd ? { backgroundImage: `url(${cmd.card.art || cmd.card.img})` } : {} }),
          h('div', { class: 'body' },
            h('div', { class: 'name' }, d.name),
            h('div', { class: 'value' }, live(h('span'), groupValue(d))),
            h('div', { class: 'tiny muted' }, `${v.total}/100 cards`),
            h('div', { style: { marginTop: '5px' } },
              h('span', { class: `badge ${v.legal ? 'ok' : 'warn'}` },
                v.legal ? '✓ Commander legal' : `${v.problems.length} to fix`))));
      })) : h('div', { class: 'empty' }, h('div', { class: 'big' }, icon('decks',42)),
          'No decks yet. Start one, set a commander, and MTGBox checks the Commander rules and bracket as you build.'),
      h('button', { class: 'fab', onclick: () => {
          const n = prompt('Commander deck name:');
          if (n) { state.openId = createGroup('deck', n).id; repaint(false); } } },
        '＋ New deck'),
    ];
  }
  function deckScreen(deck) {
    const v = validateCommander(deck.items);
    const stats = deckStats(deck.items);
    const missing = missingFrom(deck);
    const cmd = deck.items.filter(i => i.board === 'commander');
    const segBar = h('div', { class: 'seg', style: { margin: '13px 0' } },
      [['cards', 'Cards'], ['bracket', 'Legality & bracket'], ['missing', `Missing ${missing.length || ''}`]]
        .map(([id, label]) => h('button', { class: state.segment === id ? 'on' : '',
          onclick: () => { state.segment = id; repaint(false); } }, label)));
    const body = state.segment === 'bracket' ? bracketScreen(deck, v)
      : state.segment === 'missing' ? missingScreen(deck, missing)
      : cardsScreen(deck, stats, cmd, v);
    return [
      h('div', { class: 'top' },
        h('button', { class: 'iconbtn', 'aria-label': 'Back',
          onclick: () => { state.openId = null; repaint(false); } }, '‹'),
        h('h1', {}, deck.name),
        h('button', { class: 'iconbtn', 'aria-label': 'Deck options', onclick: () => {
            const s = sheet(deck.name);
            s.body.replaceChildren(h('div', { class: 'stack' },
              h('button', { class: 'ghost', onclick: () => { s.close();
                importSheet({ deck, repaint }); } }, 'Import cards into this deck'),
              h('button', { class: 'ghost', onclick: () => { s.close();
                exportSheet([{ ...deck, type: 'deck' }], deck.name); } }, 'Export for ManaBox'),
              h('button', { class: 'ghost', onclick: () => {
                const n = prompt('Rename:', deck.name);
                if (n) { deck.name = n; save(); s.close(); repaint(); } } }, 'Rename'),
              h('button', { class: 'ghost danger', onclick: () => {
                if (confirm(`Delete the deck “${deck.name}”?`)) {
                  removeGroup('deck', deck.id); state.openId = null; s.close(); repaint(false);
                } } }, 'Delete deck')));
          } }, '⋯')),
      h('div', { class: 'totalbar' },
        h('div', { class: 'row' },
          h('div', { style: { flex: 1 } },
            h('div', { class: 'small muted' },
              cmd.length ? cmd.map(i => i.card.name).join(' + ') : 'No commander set'),
            h('div', { class: 'amount' }, live(h('span'), groupValue(deck))),
            h('div', { class: 'small muted' },
              `${v.total}/100 cards · ${stats.lands} lands · average mana value ${stats.averageCmc.toFixed(2)}`)),
          cmd[0] ? h('img', { src: cmd[0].card.img, alt: '',
            style: { width: '58px', borderRadius: '7px' } }) : null),
        h('div', { class: 'row', style: { marginTop: '9px', flexWrap: 'wrap' } },
          pips(v.identity),
          h('span', { class: `badge ${v.legal ? 'ok' : 'warn'}` },
            v.legal ? '✓ Commander legal' : `${v.problems.length} rule problem${v.problems.length > 1 ? 's' : ''}`))),
      segBar, body,
      h('button', { class: 'fab', onclick: () => {
          const s = sheet(`Add to ${deck.name}`);
          s.body.replaceChildren(createFinder({
            preset: { kind: 'deck', id: deck.id, board: cmd.length ? 'main' : 'commander' },
            placeholder: cmd.length ? 'Card name…' : 'Search your commander…',
            autofocus: true, onAdded: () => repaint() }));
        } }, '＋ Add card'),
    ];
  }
  function cardsScreen(deck, stats, cmd, v) {
    const order = ['Commander', 'Creature', 'Instant', 'Sorcery', 'Artifact',
      'Enchantment', 'Planeswalker', 'Battle', 'Land', 'Other', 'Maybeboard'];
    const groups = new Map();
    for (const i of deck.items) {
      const g = i.board === 'commander' ? 'Commander' : i.board === 'maybe' ? 'Maybeboard'
        : order.find(t => new RegExp(`\\b${t}\\b`).test(i.card.type || '')) || 'Other';
      groups.set(g, [...(groups.get(g) || []), i]);
    }
    const peak = Math.max(1, ...stats.curve);
    return h('div', {},
      deck.items.length ? h('div', { class: 'card' },
        h('div', { class: 'spread small muted' }, h('span', {}, 'Mana curve (nonlands)'),
          h('span', {}, `${stats.lands} lands`)),
        h('div', { class: 'curve' }, stats.curve.map((n, i) =>
          h('div', { class: 'col' }, h('div', { class: 'tiny muted' }, n || ''),
            h('div', { class: 'bar', style: { height: `${Math.max(4, n / peak * 44)}px` } }),
            h('div', { class: 'lab' }, i === 7 ? '7+' : i))))) : null,
      !cmd.length ? h('div', { class: 'card small muted', style: { marginTop: '12px' } },
        'Set a commander first. Tap ＋ Add card, search the legendary creature, and leave “In the deck as” on Commander.') : null,
      ...order.filter(g => groups.has(g)).flatMap(g => [
        h('h2', { class: 'section' },
          `${g}${g === 'Commander' || g === 'Maybeboard' ? '' : 's'} · ${groups.get(g).reduce((n, i) => n + i.qty, 0)}`),
        h('div', { class: 'list' }, groups.get(g)
          .sort((a, b) => (a.card.cmc - b.card.cmc) || a.card.name.localeCompare(b.card.name))
          .map(i => itemRow(deck, i, 'deck', repaint,
            i.card.gc ? ' · Game Changer' : '')))]),
      deck.items.length ? null : h('div', { class: 'empty' }, 'An empty deck, full of potential.'));
  }
  function missingScreen(deck, missing) {
    if (!deck.items.length) return h('div', { class: 'empty' }, 'Add cards first.');
    if (!missing.length) return h('div', { class: 'ownedbox' },
      h('b', {}, '✓ You own every card in this deck.'),
      h('div', { class: 'small' }, 'MTGBox compared the deck against your binders by card, not by printing, because a different printing still plays.'));
    const cost = missing.reduce((n, x) => n
      + (priceFor(x.item.card, x.item.finish, data.settings.reference)?.amount || 0) * x.short, 0);
    return h('div', {},
      h('div', { class: 'card' },
        h('b', {}, `${missing.reduce((n, x) => n + x.short, 0)} cards aren't in your binders`),
        h('div', { class: 'small muted' },
          'About ', live(h('span', { class: 'price' }),
            () => money(totalOf(missing.map(x => ({ ...x.item, qty: x.short })), data.settings),
              data.settings.currency)),
          ' at ', live(h('span'), () => sourceLabel(data.settings.reference)),
          '. Lists don\'t count as owned.')),
      h('h2', { class: 'section' }, 'Still to get'),
      h('div', { class: 'list' }, missing.map(x =>
        itemRow(deck, x.item, 'deck', repaint,
          ` · short ${x.short}${x.owned ? `, you have ${x.owned}` : ''}`))),
      h('button', { class: 'ghost', style: { marginTop: '14px' }, onclick: () => {
          download(`${deck.name.replace(/[^\w-]+/g, '_')}_missing_ManaBox.csv`,
            toManaBoxCSV([{ name: `${deck.name} missing`, type: 'list',
              items: missing.map(x => ({ ...x.item, qty: x.short })) }]));
        } }, 'Export missing cards for ManaBox'));
  }
  function bracketScreen(deck, v) {
    const host = h('div', {}, h('div', { class: 'empty' },
      h('span', { class: 'spin' }), '  Checking the December 2026 lists…'));
    loadRules().then(rules => {
      const b = bracketOf(deck.items, rules, { exhibition: !!deck.exhibition });
      const line = (ok, text) => h('div', { class: 'check' },
        h('span', { class: 'mark' }, ok === null ? '·' : ok ? '✅' : '⚠️'), h('div', {}, text));
      host.replaceChildren(h('div', {},
        h('div', { class: 'card bracket' },
          h('div', { class: 'num' }, b.bracket),
          h('div', {},
            h('div', { style: { fontSize: '19px', fontWeight: 750 } },
              `Bracket ${b.bracket} — ${b.name}`),
            h('div', { class: 'small muted' }, `${b.blurb} Players expect ${b.turns}.`))),
        h('h2', { class: 'section' }, 'Why it sits there'),
        h('div', { class: 'card' },
          b.why.map(w => line(null, w)),
          h('div', { class: 'tiny muted', style: { marginTop: '8px' } },
            'Wizards treats intent as the real test, so this is the lowest bracket the list fits. A tightly tuned deck can belong higher than its restrictions suggest.')),
        b.bracket <= 2 ? h('label', { class: 'card row', style: { marginTop: '12px' } },
          h('input', { type: 'checkbox', checked: !!deck.exhibition,
            style: { width: '22px', height: '22px' },
            onchange: e => { deck.exhibition = e.target.checked; save(); repaint(); } }),
          h('span', { class: 'small' },
            h('b', {}, 'Theme first (Bracket 1). '),
            'Tick this if the deck gives up power for flavour or a joke. Brackets 1 and 2 share every hard limit.')) : null,
        h('h2', { class: 'section' }, `Game Changers · ${b.gameChangers.length} of 59`),
        h('div', { class: 'card' },
          b.gameChangers.length
            ? [...Object.entries(b.categories).filter(([, c]) => c.length)
                .map(([g, c]) => line(g !== 'Permanent fast mana' || b.bracket >= 4,
                  `${g}: ${c.join(', ')}`)),
               b.uncategorised.length ? line(null, `Newly listed: ${b.uncategorised.join(', ')}`) : null]
            : line(true, 'None. Brackets 1 and 2 don\'t allow any, Clash allows three (no permanent fast mana), High-Power allows six with at most three fast mana.')),
        h('h2', { class: 'section' }, 'The other restrictions'),
        h('div', { class: 'card' },
          line(!b.massLandDenial.length, b.massLandDenial.length
            ? `Mass land denial: ${b.massLandDenial.join(', ')}. Only Unlimited allows it.`
            : 'No mass land denial.'),
          line(b.extraTurns.length <= 1, b.extraTurns.length
            ? `${b.extraTurns.length} intentional extra turn${b.extraTurns.length > 1 ? 's' : ''}: ${b.extraTurns.join(', ')}.`
            : 'No extra turns.'),
          line(!b.combos.length, b.combos.length
            ? h('span', {}, `${b.combos.length} known two-card combo${b.combos.length > 1 ? 's' : ''}: `,
                b.combos.flatMap((c, i) => [i ? '; ' : '',
                  h('a', { href: c.url, target: '_blank', rel: 'noopener' },
                    c.cards.join(' + '))]))
            : 'No known two-card combo from Commander Spellbook\'s list.')),
        h('h2', { class: 'section' }, 'Commander legality'),
        h('div', { class: 'card' },
          v.legal ? line(true, `Legal: ${v.total} cards, singleton, inside the ${v.identity.join('') || 'colourless'} identity, nothing banned.`)
            : v.problems.map(p => line(false, p)),
          v.notes.map(n => line(null, n)),
          h('div', { class: 'tiny muted', style: { marginTop: '8px' } },
            `${rules.bracketsSource}. Ban list and Game Changer flags come from Scryfall, mass land denial and extra turns from its oracle tags, combos from Commander Spellbook. Lists refreshed ${rules.updated}.`))));
    }).catch(() => host.replaceChildren(h('div', { class: 'card small danger' },
      'The rules snapshot didn\'t load, so MTGBox won\'t guess at a bracket.')));
    return host;
  }
  repaint(false);
  return { repaint, state };
}
