// Scryfall is the card database: free, keyless, CORS-open, and it carries
// every printing plus Commander legality and Game Changer flags.
const API = 'https://api.scryfall.com';
const cache = new Map();
let queue = Promise.resolve();

export function api(path) {
  if (cache.has(path)) return cache.get(path);
  const run = queue.then(async () => {
    const r = await fetch(path.startsWith('http') ? path : API + path,
      { headers: { Accept: 'application/json' } });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`Scryfall ${r.status}`);
    return r.json();
  });
  queue = run.then(() => new Promise(s => setTimeout(s, 90)), () => {});
  cache.set(path, run);
  run.catch(() => cache.delete(path));
  return run;
}

let namesPromise;
export function cardNames() {
  namesPromise ||= (async () => {
    try {
      const hit = JSON.parse(localStorage.getItem('mtgbox.names') || 'null');
      if (hit && Date.now() - hit.at < 14 * 864e5) return hit.names;
    } catch { /* refetch below */ }
    const d = await api('/catalog/card-names');
    try {
      localStorage.setItem('mtgbox.names', JSON.stringify({ at: Date.now(), names: d.data }));
    } catch { /* catalog is a cache, not a requirement */ }
    return d.data;
  })();
  return namesPromise;
}

/** Every paper printing of an exact card name, newest first. */
export async function printingsOf(name) {
  const q = encodeURIComponent(`!"${name}"`);
  let url = `/cards/search?q=${q}&unique=prints&order=released&dir=desc&include_extras=true`;
  const out = [];
  while (url) {
    const d = await api(url);
    if (!d) break;
    out.push(...d.data.filter(c => (c.games || []).includes('paper')
      && !['token', 'double_faced_token', 'emblem', 'art_series'].includes(c.layout)));
    url = d.has_more ? d.next_page : null;
  }
  return out;
}
export const cardById = id => api(`/cards/${id}`);
export const cardBySetNumber = (set, cn) =>
  api(`/cards/${encodeURIComponent(set.toLowerCase())}/${encodeURIComponent(cn)}`);
export async function cardBySetName(set, name) {
  const d = await api(`/cards/search?q=${encodeURIComponent(`set:${set} !"${name}"`)}&unique=prints`);
  return d?.data?.[0] || null;
}
export const namedCard = name =>
  api(`/cards/named?exact=${encodeURIComponent(name)}`);

/** Batch lookup for imports, 75 identifiers per request. */
export async function collection(identifiers) {
  const out = [];
  for (let i = 0; i < identifiers.length; i += 75) {
    const r = await fetch(`${API}/cards/collection`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifiers: identifiers.slice(i, i + 75) }),
    });
    if (!r.ok) throw new Error(`Scryfall import ${r.status}`);
    const d = await r.json();
    out.push(...d.data);
    await new Promise(s => setTimeout(s, 120));
  }
  return out;
}

const face = c => c.card_faces?.[0] || c;
export const imageOf = (c, size = 'normal') =>
  (c.image_uris || face(c).image_uris || {})[size]
  || (c.image_uris || face(c).image_uris || {}).normal || '';

/** The slice of a Scryfall card MTGBox stores, so decks validate offline
 *  and a big collection still fits comfortably in a private Gist. */
export function trimCard(c) {
  const f = face(c);
  return {
    id: c.id, oid: c.oracle_id, name: c.name, set: c.set, setName: c.set_name,
    cn: c.collector_number, rarity: c.rarity, img: imageOf(c, 'small'),
    imgNormal: imageOf(c, 'normal'), art: imageOf(c, 'art_crop'),
    type: c.type_line || f.type_line || '', cmc: c.cmc ?? 0,
    mana: c.mana_cost || f.mana_cost || '', ci: c.color_identity || [],
    colors: c.colors || f.colors || [], legal: c.legalities?.commander || 'not_legal',
    gc: !!c.game_changer, keywords: c.keywords || [],
    oracle: c.oracle_text || (c.card_faces || []).map(x => x.oracle_text || '').join('\n'),
    finishes: c.finishes || ['nonfoil'], tcg: c.tcgplayer_id || null,
    tcgEtched: c.tcgplayer_etched_id || null, cm: c.cardmarket_id || null,
    scry: c.scryfall_uri, power: c.power ?? f.power ?? null,
    released: c.released_at, border: c.border_color, frame: c.frame_effects || [],
    promo: c.promo_types || [], fullArt: !!c.full_art,
    live: c.prices || {},
  };
}
export const finishLabel = f =>
  ({ nonfoil: 'Normal', foil: 'Foil', etched: 'Etched' })[f] || f;
export function versionNote(c) {
  const bits = [];
  if (c.fullArt) bits.push('full art');
  if (c.border === 'borderless') bits.push('borderless');
  if (c.frame?.includes('showcase')) bits.push('showcase');
  if (c.frame?.includes('extendedart')) bits.push('extended art');
  const promo = (c.promo || []).filter(x => !['universesbeyond', 'boosterfun', 'sourcematerial'].includes(x));
  if (promo.length) bits.push(promo.join(' ').replace(/_/g, ' '));
  return bits.join(' · ');
}

/* A Scryfall printing isn't the same thing as a card you can buy: Judgment
   Sylvan Safekeeper is one printing, but its regular and foil copies are
   hundreds of dollars apart. Lists therefore expand printings into one
   variation per finish, always in Normal, Foil, Etched order. */
export function variationsOf(prints) {
  const order = ['nonfoil', 'foil', 'etched'];
  return prints.flatMap(card => [
    ...order.filter(f => card.finishes.includes(f)),
    ...card.finishes.filter(f => !order.includes(f)),
  ].map(finish => ({ card, finish })));
}
