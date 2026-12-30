// The card finder and the card detail, shared by every tab.
//
// Search shows it inline. The scanner pops it up as a sheet (Q6), the eye
// button in a collection pops up the same sheet, and adding a card from
// inside a binder uses the same finder with the same versions and prices
// (Q2). One component means those four places can't drift apart.
import { h, toast, pips, titleCase, icon } from './util.js';
import { cardNames, printingsOf, trimCard, finishLabel, versionNote, variationsOf } from './scryfall.js';
import { bestNames } from './names.js';
import { loadShards, priceFor, money, SOURCES, linkForSource, externalLinks,
         sourceLabel, SPLITS_FINISH } from './prices.js';
import { data, whereIs, ownsVariation, addItem, createGroup } from './store.js';
import { CONDITIONS } from './interop.js';

/* Price text that can refresh in place. When Profile changes the reference
   price, MTGBox rewrites these text nodes and touches nothing else, so a
   tab keeps its card, its layout and its scroll position (Q5.5). */
const liveText = new Set();
export function live(el, fn) {
  const entry = { el, fn };
  liveText.add(entry);
  el.textContent = fn();
  return el;
}
export function refreshPrices() {
  for (const e of [...liveText]) {
    if (!e.el.isConnected) { liveText.delete(e); continue; }
    e.el.textContent = e.fn();
  }
}
export const priceText = (card, finish = 'nonfoil', source) => () => {
  const s = source || data.settings.reference;
  return money(priceFor(card, typeof finish === 'function' ? finish() : finish, s),
    data.settings.currency);
};
const ownedByName = name => [...data.binders, ...data.decks]
  .some(g => g.items.some(i => i.card.name === name));

export function ownedBox(card) {
  const hits = whereIs(card.oid, card.id);
  if (!hits.length)
    return h('div', { class: 'ownedbox none' },
      'You don’t have this card yet — it isn’t in any binder, list or deck.');
  return h('div', { class: 'ownedbox' },
    h('b', {}, `Already yours: ${hits.reduce((n, x) => n + x.qty, 0)} cop${hits.reduce((n, x) => n + x.qty, 0) === 1 ? 'y' : 'ies'}`),
    hits.map(x => h('div', { class: 'small' },
      `${x.kind === 'deck' ? 'Deck' : x.kind === 'list' ? 'List' : 'Binder'} · ${x.name} — ${x.printings.join(', ')}`,
      x.exact ? h('span', { class: 'badge owned', style: { marginLeft: '6px' } },
        'this printing') : null)));
}

export function pricesTable(card, getFinish) {
  const links = externalLinks(card);
  return h('div', {},
    h('table', { class: 'prices' }, SOURCES.map(s => h('tr', {},
      h('td', { class: 'src' },
        live(h('span'), () => (data.settings.reference === s.id ? '● ' : '')),
        s.label,
        SPLITS_FINISH.has(s.id) ? null : h('div', { class: 'tiny muted' }, 'all finishes')),
      h('td', { class: 'amt' },
        live(h('span'), priceText(card, getFinish, s.id))),
      h('td', { class: 'go' }, (() => {
        const a = h('a', { class: 'ext', target: '_blank', rel: 'noopener',
          'aria-label': `${card.name} on ${s.label}` });
        return live(a, () => { a.href = linkForSource(card, s.id, getFinish()); return '↗'; });
      })())))),
    h('div', { class: 'tiny muted', style: { paddingTop: '8px' } },
      '↗ opens that site’s page for this printing. MTGBox has no cart. ',
      h('a', { href: links.scryfall, target: '_blank', rel: 'noopener' }, 'Scryfall ↗')));
}

function destinationSelect(state) {
  const sel = h('select', { 'aria-label': 'Add to' });
  const group = (label, items, kind) => items.length
    ? h('optgroup', { label }, items.map(g =>
        h('option', { value: `${kind}:${g.id}` }, g.name))) : null;
  sel.append(
    group('Binders', data.binders.filter(b => b.type === 'binder'), 'binder') || '',
    group('Lists', data.binders.filter(b => b.type === 'list'), 'list') || '',
    group('Decks', data.decks, 'deck') || '',
    h('optgroup', { label: 'New' },
      h('option', { value: 'new:binder' }, '＋ New binder…'),
      h('option', { value: 'new:list' }, '＋ New list…'),
      h('option', { value: 'new:deck' }, '＋ New Commander deck…')));
  const wanted = state.preset ? `${state.preset.kind}:${state.preset.id}` : null;
  sel.value = [...sel.options].some(o => o.value === wanted) ? wanted
    : (data.binders[0] ? `${data.binders[0].type}:${data.binders[0].id}` : 'new:binder');
  return sel;
}

/** Renders one card with every version into `host`. Returns its state. */
export async function renderDetail(host, name, { preset = null, printingId = null,
                                                 onAdded = null } = {}) {
  host.replaceChildren(h('div', { class: 'empty' },
    h('span', { class: 'spin' }), '  Loading versions…'));
  let prints;
  try { prints = (await printingsOf(name)).map(trimCard); }
  catch (e) {
    host.replaceChildren(h('div', { class: 'empty' },
      `Scryfall didn't answer (${e.message}). Check the connection and try again.`));
    return null;
  }
  if (!prints.length) {
    host.replaceChildren(h('div', { class: 'empty' }, `No paper printings of “${name}”.`));
    return null;
  }
  await loadShards([prints[0].oid]);
  const state = { name, prints, preset,
    // Newest ordinary printing, not a foil-only Secret Lair: what a
    // scanned or searched card most likely is, and priced like it.
    card: prints.find(p => p.id === printingId)
      || prints.find(p => p.finishes.includes('nonfoil') && p.border === 'black' && !p.fullArt && !p.promo?.length)
      || prints.find(p => p.finishes.includes('nonfoil')) || prints[0],
    finish: 'nonfoil', qty: 1, condition: data.settings.condition };
  state.finish = state.card.finishes.includes(data.settings.finish)
    ? data.settings.finish : state.card.finishes[0];

  const variations = variationsOf(prints);
  const detail = h('div');
  const versions = h('div', { class: 'versions' });
  host.replaceChildren(detail,
    h('h2', { class: 'section' },
      `${prints.length} printing${prints.length > 1 ? 's' : ''} · ${variations.length} variation${variations.length > 1 ? 's' : ''} — tap one`),
    versions);

  const paintVersions = () => versions.replaceChildren(...variations.map(({ card: p, finish }) =>
    h('button', { class: `version${p.id === state.card.id && finish === state.finish ? ' on' : ''}`,
                  'aria-label': `${p.setName} ${p.cn} ${finishLabel(finish)}`,
                  onclick: () => { select(p, finish); detail.scrollIntoView({ behavior: 'smooth', block: 'start' }); } },
      h('img', { src: p.img, alt: '', loading: 'lazy' }),
      h('div', { class: 'meta' },
        h('div', { class: 'set' }, p.setName),
        h('div', { class: 'small muted' },
          `${p.set.toUpperCase()} · #${p.cn} · ${p.rarity}${versionNote(p) ? ` · ${versionNote(p)}` : ''}`),
        h('div', { class: 'row', style: { marginTop: '4px' } },
          h('span', { class: `badge${finish === 'nonfoil' ? '' : ' foil'}` }, finishLabel(finish)),
          ownsVariation(p.id, finish)
            ? h('span', { class: 'tiny muted' }, '✓ you own this variation') : null)),
      h('div', { class: 'nums' },
        h('div', { class: 'price ref' }, live(h('span'), priceText(p, finish))),
        h('div', { class: 'tiny muted' }, live(h('span'), () =>
          sourceLabel(data.settings.reference)
          + (SPLITS_FINISH.has(data.settings.reference) ? '' : ' · all finishes'))),
        h('div', { class: 'tiny muted' },
          'TCG ', live(h('span'), priceText(p, finish, 'tcg_market')),
          // TCGplayer's low is product-level. It belongs on the regular
          // row, or on a sole finish, but a $7.99 regular listing must
          // never sit beside a $324.99 foil as though it were the foil low.
          finish === 'nonfoil' || p.finishes.length === 1
            ? h('span', {}, ' / low ', live(h('span'), priceText(p, finish, 'tcg_low')))
            : null)))))

  function select(card, finish = null) {
    state.card = card;
    if (finish && card.finishes.includes(finish)) {
      state.finish = finish; state.finishChosen = true;
    } else if (!state.finishChosen || !card.finishes.includes(state.finish)) {
      // A foil-only first printing shouldn't make every later version foil.
      state.finish = card.finishes.includes(data.settings.finish)
        ? data.settings.finish : card.finishes[0];
    }
    paintDetail(); paintVersions();
  }
  state.select = select;

  function paintDetail() {
    const c = state.card;
    const owned = h('div', {}, ownedBox(c));
    const dest = destinationSelect(state);
    const board = h('select', { 'aria-label': 'Deck board' },
      h('option', { value: 'main' }, 'Main deck'),
      h('option', { value: 'commander' }, 'Commander'),
      h('option', { value: 'maybe' }, 'Maybeboard'));
    const boardWrap = h('label', { class: 'field' }, 'In the deck as', board);
    const syncBoard = () => { boardWrap.style.display =
      dest.value.startsWith('deck:') || dest.value === 'new:deck' ? '' : 'none'; };
    dest.addEventListener('change', syncBoard); syncBoard();
    if (preset?.board) board.value = preset.board;

    const qtyOut = h('output', {}, state.qty);
    const finishSeg = h('div', { class: 'seg' }, c.finishes.map(f =>
      h('button', { class: f === state.finish ? 'on' : '',
        onclick: e => { state.finish = f; state.finishChosen = true;
          finishSeg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget));
          refreshPrices(); paintVersions(); } }, finishLabel(f))));
    const cond = h('select', { 'aria-label': 'Condition',
        onchange: e => { state.condition = e.target.value; } },
      CONDITIONS.map(x => h('option', { value: x, selected: x === state.condition },
        titleCase(x))));

    detail.replaceChildren(h('div', {},
      h('div', { class: 'hero' },
        h('img', { src: c.imgNormal, alt: c.name }),
        h('div', {},
          h('h2', {}, c.name),
          h('div', { class: 'small muted' }, c.type),
          h('div', { class: 'small muted', style: { marginTop: '4px' } },
            `${c.setName} · ${c.set.toUpperCase()} #${c.cn} · `,
            live(h('span'), () => finishLabel(state.finish))),
          h('div', { class: 'row', style: { marginTop: '7px', flexWrap: 'wrap' } },
            pips(c.ci),
            c.gc ? h('span', { class: 'badge warn' }, 'Game Changer') : null,
            h('span', { class: `badge ${c.legal === 'legal' ? 'ok' : 'bad'}` },
              c.legal === 'legal' ? 'Commander legal' : `Commander ${c.legal.replace(/_/g, ' ')}`),
            c.mana ? h('span', { class: 'badge' }, c.mana.replace(/[{}]/g, ' ')) : null),
          h('div', { style: { marginTop: '12px' } },
            h('div', { class: 'price', style: { fontSize: '26px' } },
              live(h('span'), priceText(c, () => state.finish))),
            h('div', { class: 'tiny muted' },
              live(h('span'), () => sourceLabel(data.settings.reference)),
              ' · TCG market ', live(h('span'), priceText(c, () => state.finish, 'tcg_market')),
              live(h('span'), () => state.finish === 'nonfoil' || c.finishes.length === 1
                ? ' · low ' : ' · low (all finishes) '),
              live(h('span'), priceText(c, () => state.finish, 'tcg_low')))))),
      c.oracle ? h('div', { class: 'oracle card', style: { marginTop: '13px' } }, c.oracle) : null,
      h('div', { style: { marginTop: '13px' } }, owned),
      h('h2', { class: 'section' }, 'Add this printing'),
      h('div', { class: 'card stack' },
        h('div', { class: 'row' },
          h('div', { style: { flex: 1 } }, finishSeg),
          h('div', { class: 'stepper' },
            h('button', { 'aria-label': 'Fewer', onclick: () => { state.qty = Math.max(1, state.qty - 1); qtyOut.textContent = state.qty; } }, '−'),
            qtyOut,
            h('button', { 'aria-label': 'More', onclick: () => { state.qty++; qtyOut.textContent = state.qty; } }, '＋'))),
        h('label', { class: 'field' }, 'Destination', dest),
        boardWrap,
        h('label', { class: 'field' }, 'Condition', cond),
        h('button', { class: 'primary', onclick: () => {
            let [kind, id] = dest.value.split(':');
            if (kind === 'new') {
              const label = { binder: 'binder', list: 'list', deck: 'Commander deck' }[id];
              const name2 = prompt(`Name the new ${label}:`,
                id === 'deck' ? `${c.name.split(' // ')[0]} deck` : '');
              if (!name2) return;
              kind = id; id = createGroup(kind, name2).id;
            }
            const group = addItem(kind, id, c, { qty: state.qty, finish: state.finish,
              condition: state.condition,
              board: kind === 'deck' ? board.value : undefined });
            owned.replaceChildren(ownedBox(c));
            paintVersions();
            toast(`${state.qty}× ${c.name} → ${group.name}`);
            onAdded?.(group, c);
          } }, 'Add card')),
      h('h2', { class: 'section' }, 'Prices for this printing'),
      h('div', { class: 'card' }, pricesTable(c, () => state.finish))));
  }
  paintDetail(); paintVersions();
  return state;
}

/** Search box + ten closest names + detail. The returned element keeps its
 *  own state for as long as it stays in the DOM, which is the whole session. */
export function createFinder({ preset = null, placeholder = 'Search a card name…',
                               autofocus = false, onAdded = null } = {}) {
  const state = { query: '', detail: null };
  const input = h('input', { type: 'search', placeholder, autocomplete: 'off',
    autocorrect: 'off', autocapitalize: 'words', enterkeyhint: 'search',
    'aria-label': placeholder });
  const suggestions = h('div');
  const detailHost = h('div', { style: { marginTop: '14px' } });
  let names = null;
  cardNames().then(n => { names = n; if (input.value) show(); }).catch(() => {});

  const choose = async name => {
    input.value = name; state.query = name;
    suggestions.replaceChildren();
    input.blur();
    state.detail = await renderDetail(detailHost, name, { preset, onAdded });
  };
  function show() {
    const q = input.value.trim();
    state.query = q;
    if (!names || q.length < 2) { suggestions.replaceChildren(...(q.length >= 2
        ? [h('div', { class: 'small muted', style: { padding: '10px 2px' } },
            'Loading the card catalog…')] : [])); return; }
    const best = bestNames(q, names, 10);
    suggestions.replaceChildren(best.length
      ? h('div', { class: 'suggest' }, best.map(n =>
          h('button', { onclick: () => choose(n) },
            h('span', { class: 'n' }, n),
            ownedByName(n) ? h('span', { class: 'badge owned' }, '✓ owned') : null,
            h('span', { class: 'muted' }, '›'))))
      : h('div', { class: 'small muted', style: { padding: '10px 2px' } },
          `No card name comes close to “${q}”.`));
  }
  input.addEventListener('input', show);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && names) {
      const best = bestNames(input.value, names, 1);
      if (best[0]) choose(best[0]);
    }
  });
  const el = h('div', { class: 'finder' },
    h('div', { class: 'searchwrap' }, h('span', { class: 'mag' }, icon('search',17)), input),
    suggestions, detailHost);
  el._state = state; el._choose = choose; el._input = input;
  if (autofocus) setTimeout(() => input.focus(), 60);
  return el;
}
