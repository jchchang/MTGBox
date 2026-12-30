// ManaBox interop.
//
// Export writes ManaBox's own whole-collection CSV, headers and value
// spellings included (Foil: normal/foil/etched, Condition: near_mint and
// friends, Binder Type: binder/list/deck), so ManaBox imports it as-is and
// keeps your binders apart. Decks also export as the text list ManaBox and
// most sites read. Import accepts that CSV, looser CSVs from other sites,
// and pasted text decklists.
export const MANABOX_HEADERS = ['Binder Name', 'Binder Type', 'Name', 'Set code',
  'Set name', 'Collector number', 'Foil', 'Rarity', 'Quantity', 'ManaBox ID',
  'Scryfall ID', 'Purchase price', 'Misprint', 'Altered', 'Condition',
  'Language', 'Purchase price currency', 'Added'];
export const CONDITIONS = ['mint', 'near_mint', 'excellent', 'good', 'light_played',
  'played', 'poor'];
export const LANGUAGES = { en: 'English', ja: 'Japanese', zhs: 'Chinese (Simplified)',
  zht: 'Chinese (Traditional)', ko: 'Korean', de: 'German', fr: 'French',
  it: 'Italian', es: 'Spanish', pt: 'Portuguese', ru: 'Russian' };

const cell = v => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function toManaBoxCSV(groups) {
  const lines = [MANABOX_HEADERS.join(',')];
  for (const g of groups) for (const it of g.items) {
    const c = it.card;
    lines.push([g.name, g.type, c.name, c.set.toUpperCase(), c.setName, c.cn,
      it.finish === 'nonfoil' ? 'normal' : it.finish, c.rarity, it.qty, '',
      c.id, it.purchasePrice ?? '', it.misprint ? 'true' : 'false',
      it.altered ? 'true' : 'false', it.condition || 'near_mint',
      it.language || 'en', it.purchaseCurrency || 'USD',
      it.added || new Date().toISOString().slice(0, 10)].map(cell).join(','));
  }
  return lines.join('\n') + '\n';
}
export function deckToText(deck) {
  const line = it => `${it.qty} ${it.card.name} (${it.card.set.toUpperCase()}) ${it.card.cn}`
    + (it.finish === 'foil' ? ' *F*' : it.finish === 'etched' ? ' *E*' : '');
  const part = (title, items) => items.length ? [title, ...items.map(line), ''] : [];
  return [...part('Commander', deck.items.filter(i => i.board === 'commander')),
          ...part('Deck', deck.items.filter(i => !i.board || i.board === 'main')),
          ...part('Maybeboard', deck.items.filter(i => i.board === 'maybe')),
  ].join('\n').trim() + '\n';
}

export function parseCSV(text) {
  const rows = []; let row = [], field = '', quoted = false;
  const s = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(c => c.trim())) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some(c => c.trim())) rows.push(row);
  if (!rows.length) return [];
  const heads = rows[0].map(x => x.trim().toLowerCase());
  return rows.slice(1).map(r => Object.fromEntries(heads.map((k, i) => [k, (r[i] ?? '').trim()])));
}
const pick = (r, ...keys) => keys.map(k => r[k]).find(v => v !== undefined && v !== '') ?? '';
export function rowsToEntries(rows) {
  return rows.map((r, i) => {
    const foil = pick(r, 'foil', 'finish', 'printing').toLowerCase();
    return {
      line: i + 2,
      binder: pick(r, 'binder name', 'binder', 'folder name', 'list'),
      binderType: pick(r, 'binder type').toLowerCase(),
      name: pick(r, 'name', 'card name', 'cardname'),
      set: pick(r, 'set code', 'set', 'edition code', 'set_code').toLowerCase(),
      setName: pick(r, 'set name', 'edition'),
      cn: pick(r, 'collector number', 'card number', 'number', 'collector_number'),
      scryfallId: pick(r, 'scryfall id', 'scryfall_id'),
      qty: Math.max(1, parseInt(pick(r, 'quantity', 'qty', 'count') || '1', 10) || 1),
      finish: foil.includes('etched') ? 'etched'
        : (foil === 'foil' || foil === 'true' || foil === 'yes') ? 'foil' : 'nonfoil',
      condition: pick(r, 'condition').toLowerCase().replace(/[\s-]/g, '_') || 'near_mint',
      language: pick(r, 'language', 'lang') || 'en',
      purchasePrice: pick(r, 'purchase price', 'price bought') || undefined,
      purchaseCurrency: pick(r, 'purchase price currency', 'purchase currency') || 'USD',
      added: pick(r, 'added', 'date bought') || undefined,
    };
  }).filter(e => e.name || e.scryfallId);
}
/** Pasted lists: "1 Sol Ring (C21) 263 *F*", sections optional. */
export function parseTextList(text) {
  const out = []; let board = 'main';
  for (const [i, raw] of String(text).split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('//') || line.startsWith('#')) continue;
    const head = line.toLowerCase().replace(/[:\s]+$/, '');
    if (['commander', 'commanders'].includes(head)) { board = 'commander'; continue; }
    if (['deck', 'mainboard', 'main deck', 'main'].includes(head)) { board = 'main'; continue; }
    if (['maybeboard', 'maybe', 'sideboard', 'considering'].includes(head)) { board = 'maybe'; continue; }
    const m = line.match(/^(?:(\d+)\s*x?\s+)?(.+?)(?:\s+\(([A-Za-z0-9]{2,6})\)\s*([\w-]+)?)?(\s+\*[FE]\*)?\s*$/);
    if (!m) continue;
    out.push({ line: i + 1, board, qty: Number(m[1] || 1),
      name: m[2].replace(/\s+\*[FE]\*$/, '').trim(),
      set: (m[3] || '').toLowerCase(), cn: m[4] || '',
      finish: /\*E\*/.test(line) ? 'etched' : /\*F\*/.test(line) ? 'foil' : 'nonfoil',
      scryfallId: '', binder: '', condition: 'near_mint', language: 'en' });
  }
  return out;
}
