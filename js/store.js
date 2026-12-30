// State, local persistence, and free cloud sync.
//
// Signed out, MTGBox saves to this browser, so closing it loses nothing.
// Signed in, the same document lives in a private GitHub Gist on your own
// account. GitHub was the only free cloud reachable without asking you to
// create and verify a new account, and a Gist has a useful property a
// hosted database wouldn't: the data is yours, it's readable JSON, and no
// server of mine sits between your phone and it. The trade-off is the
// sign-in, which is a token you generate once rather than a password.
import { uid, debounce } from './util.js';

const KEY = 'mtgbox.data', AUTH = 'mtgbox.auth';
const blank = () => ({
  // Epoch, not now: a fresh phone hasn't edited anything, and claiming it
  // has would make an empty collection win over the real one on sign-in.
  v: 1, updatedAt: '1970-01-01T00:00:00.000Z',
  settings: { reference: 'tcg_market', currency: 'original',
              condition: 'near_mint', language: 'en', finish: 'nonfoil' },
  binders: [{ id: uid(), name: 'My Collection', type: 'binder', items: [] }],
  decks: [],
});
export let data = blank();
try {
  const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
  if (saved?.v === 1) data = { ...blank(), ...saved,
    settings: { ...blank().settings, ...saved.settings } };
} catch { /* a corrupt local copy shouldn't brick the app */ }

export let auth = null;
try { auth = JSON.parse(localStorage.getItem(AUTH) || 'null'); } catch {}
export const syncState = { status: auth ? 'signed in' : 'this device only', at: null };

const listeners = new Set();
export const onChange = fn => (listeners.add(fn), () => listeners.delete(fn));
export function emit(what = 'data') { for (const fn of listeners) fn(what); }
export function save(what = 'data') {
  data.updatedAt = new Date().toISOString();
  try { localStorage.setItem(KEY, JSON.stringify(data)); }
  catch { syncState.status = 'this browser is out of storage'; }
  emit(what);
  if (auth?.gistId) pushSoon();
}

/* ---- collection and deck operations ---- */
export const allGroups = () => [
  ...data.binders.map(b => ({ ...b, kind: b.type })),
  ...data.decks.map(d => ({ ...d, kind: 'deck', type: 'deck' })),
];
export const findGroup = (kind, id) => kind === 'deck'
  ? data.decks.find(d => d.id === id) : data.binders.find(b => b.id === id);

/** Where a card already lives, before you add another copy (Q5.3).
 *  ManaBox answers this in the scanner; MTGBox answers it everywhere,
 *  because "do I own this?" is the question standing in a card shop. */
export function whereIs(oracleId, printingId) {
  const hits = [];
  const scan = (group, kind) => {
    let qty = 0, exact = 0; const printings = [];
    for (const it of group.items) if (it.card.oid === oracleId) {
      qty += it.qty;
      if (it.card.id === printingId) exact += it.qty;
      printings.push(`${it.qty}× ${it.card.set.toUpperCase()} ${it.card.cn}${it.finish === 'foil' ? ' foil' : ''}`);
    }
    if (qty) hits.push({ name: group.name, kind, qty, exact, printings });
  };
  data.binders.forEach(b => scan(b, b.type));
  data.decks.forEach(d => scan(d, 'deck'));
  return hits;
}
export const ownsOracle = oid => whereIs(oid, null).some(h => h.kind !== 'list');
export const ownsVariation = (printingId, finish) =>
  [...data.binders, ...data.decks].some(g => g.items.some(
    i => i.card.id === printingId && i.finish === finish));

export function addItem(kind, groupId, card, opts = {}) {
  const group = findGroup(kind, groupId);
  if (!group) throw new Error('That binder or deck no longer exists.');
  const entry = { uid: uid(), card, qty: opts.qty || 1,
    finish: opts.finish || 'nonfoil',
    condition: opts.condition || data.settings.condition,
    language: opts.language || data.settings.language,
    board: opts.board, purchasePrice: opts.purchasePrice,
    purchaseCurrency: opts.purchaseCurrency, misprint: !!opts.misprint,
    altered: !!opts.altered, added: new Date().toISOString().slice(0, 10) };
  const same = group.items.find(i => i.card.id === card.id
    && i.finish === entry.finish && i.condition === entry.condition
    && i.language === entry.language && (i.board || '') === (entry.board || ''));
  if (same) same.qty += entry.qty; else group.items.push(entry);
  save();
  return group;
}
export function createGroup(kind, name) {
  const g = kind === 'deck'
    ? { id: uid(), name, format: 'commander', exhibition: false, items: [] }
    : { id: uid(), name, type: kind, items: [] };
  (kind === 'deck' ? data.decks : data.binders).push(g);
  save();
  return g;
}
export function removeGroup(kind, id) {
  if (kind === 'deck') data.decks = data.decks.filter(d => d.id !== id);
  else data.binders = data.binders.filter(b => b.id !== id);
  save();
}

/* ---- GitHub Gist cloud ---- */
const FILE = 'mtgbox.json';
async function gh(path, token, opts = {}) {
  const r = await fetch(`https://api.github.com${path}`, {
    ...opts,
    headers: { Authorization: `Bearer ${token}`,
               Accept: 'application/vnd.github+json',
               ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  if (r.status === 401) throw new Error('GitHub rejected that token. It may have expired or been revoked.');
  if (r.status === 403) throw new Error('That token can\'t reach Gists. Generate it with only the "gist" box ticked.');
  if (!r.ok) throw new Error(`GitHub answered ${r.status}.`);
  return r.status === 204 ? null : r.json();
}
const gistBody = () => JSON.stringify({
  description: 'MTGBox collection and decks (private — MTGBox writes this file)',
  public: false,
  files: { [FILE]: { content: JSON.stringify(data, null, 1) } },
});

export async function signIn(token) {
  token = token.trim();
  const user = await gh('/user', token);
  // Find an existing MTGBox file before creating a second one, which is
  // what makes a new phone pick up the collection you already have.
  let gistId = null, remote = null;
  for (let page = 1; page <= 5 && !gistId; page++) {
    const gists = await gh(`/gists?per_page=100&page=${page}`, token);
    if (!gists.length) break;
    gistId = gists.find(g => g.files?.[FILE])?.id || null;
  }
  if (gistId) {
    const g = await gh(`/gists/${gistId}`, token);
    const file = g.files[FILE];
    remote = JSON.parse(file.truncated
      ? await (await fetch(file.raw_url)).text() : file.content);
  }
  auth = { token, login: user.login, avatar: user.avatar_url, gistId };
  if (remote?.v === 1) {
    // Whichever side was edited last wins, and the app says which it took.
    const localEmpty = ![...data.binders, ...data.decks].some(g => g.items.length);
    if (localEmpty || new Date(remote.updatedAt) >= new Date(data.updatedAt)) {
      data = remote;
      localStorage.setItem(KEY, JSON.stringify(data));
      syncState.status = 'loaded your collection from GitHub';
    } else {
      syncState.status = 'this device was newer, so it went up to GitHub';
    }
  }
  if (!gistId) {
    const created = await gh('/gists', token, { method: 'POST', body: gistBody() });
    auth.gistId = created.id;
    syncState.status = 'created your private MTGBox file on GitHub';
  }
  localStorage.setItem(AUTH, JSON.stringify(auth));
  if (remote && syncState.status.startsWith('this device')) await push();
  syncState.at = new Date();
  emit('data');
  return auth;
}
export async function push() {
  if (!auth?.gistId) return;
  syncState.status = 'saving to GitHub…'; emit('sync');
  try {
    await gh(`/gists/${auth.gistId}`, auth.token,
      { method: 'PATCH', body: gistBody() });
    syncState.status = 'saved to GitHub'; syncState.at = new Date();
  } catch (e) {
    // A failed cloud write must never look like a successful one.
    syncState.status = `not saved to GitHub — ${e.message} Your changes are safe on this device.`;
  }
  emit('sync');
}
const pushSoon = debounce(push, 1400);
export async function pull() {
  if (!auth?.gistId) return;
  const g = await gh(`/gists/${auth.gistId}`, auth.token);
  const file = g.files[FILE];
  const remote = JSON.parse(file.truncated
    ? await (await fetch(file.raw_url)).text() : file.content);
  if (remote?.v === 1 && new Date(remote.updatedAt) > new Date(data.updatedAt)) {
    data = remote;
    localStorage.setItem(KEY, JSON.stringify(data));
    syncState.status = 'updated from GitHub'; syncState.at = new Date();
    emit('data');
  } else { syncState.status = 'already up to date'; emit('sync'); }
}
export function signOut() {
  auth = null;
  localStorage.removeItem(AUTH);
  syncState.status = 'this device only';
  emit('data');
}
