// Prices come from the daily snapshot in data/prices/, sharded by the first
// hex digit of the oracle id. All versions of one card share an oracle id,
// so opening a card costs exactly one small file, and changing the
// reference price in Profile never needs a network round trip.
const shards = new Map();
export let priceDate = '';

export async function loadShards(oracleIds) {
  const want = [...new Set((oracleIds || []).filter(Boolean).map(o => o[0]))]
    .filter(h => !shards.has(h));
  await Promise.all(want.map(async h => {
    shards.set(h, fetch(`data/prices/${h}.json`)
      .then(r => r.ok ? r.json() : {}).catch(() => ({})));
    shards.set(h, await shards.get(h));
  }));
  if (!priceDate) {
    fetch('data/meta.json').then(r => r.json())
      .then(m => { priceDate = m.updated; }).catch(() => {});
  }
}
export const rowFor = card => shards.get(card.oid?.[0])?.[card.id] || null;

export const SOURCES = [
  { id: 'tcg_market', label: 'TCGplayer Market', short: 'TCG Market' },
  { id: 'tcg_low', label: 'TCGplayer Low (lowest listing)', short: 'TCG Low' },
  { id: 'tcg_median', label: 'TCGplayer Median listing', short: 'TCG Median' },
  { id: 'goldfish', label: 'MTGGoldfish', short: 'Goldfish' },
  { id: 'cardkingdom', label: 'Card Kingdom', short: 'Card Kingdom' },
  { id: 'ck_buylist', label: 'Card Kingdom buylist', short: 'CK buylist' },
  { id: 'dragonshield', label: 'Dragon Shield (TCGplayer market)', short: 'Dragon Shield' },
  { id: 'cardmarket', label: 'Cardmarket (Europe, €)', short: 'Cardmarket' },
];
export const sourceLabel = id => SOURCES.find(s => s.id === id)?.short || id;

const num = v => (v == null || v === '' ? null : Number(v));
/** One price, honouring finish. Only TCGplayer's product-level low and
 *  median don't split finishes; the UI labels those honestly rather than
 *  quietly passing a regular listing off as a foil price. */
export function priceFor(card, finish = 'nonfoil', source = 'tcg_market') {
  const r = rowFor(card) || {};
  const live = card.live || {};
  const usd = amount => amount == null ? null : { amount, currency: 'USD' };
  switch (source) {
    case 'tcg_market': case 'dragonshield':
      if (finish === 'foil') return usd(r.uf ?? num(live.usd_foil));
      if (finish === 'etched') return usd(r.ue ?? num(live.usd_etched) ?? r.uf);
      return usd(r.tm ?? r.u ?? num(live.usd));
    case 'tcg_low': return usd(r.low ?? null);
    case 'tcg_median': return usd(r.med ?? null);
    case 'goldfish':
      return usd(finish === 'etched' ? r.gfe ?? null
        : finish === 'foil' ? r.gff ?? null : r.gf ?? null);
    case 'cardkingdom': return usd(finish === 'nonfoil' ? r.ck ?? null : r.ckf ?? null);
    case 'ck_buylist': return usd(finish === 'nonfoil' ? r.ckb ?? null : r.ckbf ?? null);
    case 'cardmarket': {
      const a = finish === 'nonfoil' ? (r.e ?? num(live.eur)) : (r.ef ?? num(live.eur_foil));
      return a == null ? null : { amount: a, currency: 'EUR' };
    }
    default: return null;
  }
}
export const SPLITS_FINISH = new Set(
  ['tcg_market', 'dragonshield', 'goldfish', 'cardkingdom', 'ck_buylist', 'cardmarket']);

/* Currency. Taiwanese shops usually quote NT$ off TCGplayer, so MTGBox can
   show everything converted; rates are cached and the app still works if
   the rate service is unreachable. */
export let rates = { USD: 1, TWD: 31.5, EUR: 0.86 };
try { rates = { ...rates, ...JSON.parse(localStorage.getItem('mtgbox.rates') || '{}') }; } catch {}
export async function refreshRates() {
  try {
    const d = await (await fetch(
      'https://api.frankfurter.dev/v1/latest?from=USD&to=TWD,EUR')).json();
    rates = { USD: 1, ...d.rates };
    localStorage.setItem('mtgbox.rates', JSON.stringify(rates));
  } catch { /* keep the cached rate */ }
  return rates;
}
export function convert(price, display) {
  if (!price) return null;
  if (!display || display === 'original' || display === price.currency) return price;
  const usd = price.amount / (rates[price.currency] || 1);
  return { amount: usd * (rates[display] || 1), currency: display };
}
export function money(price, display = 'original') {
  const p = convert(price, display);
  if (!p) return '—';
  if (p.currency === 'TWD') return `NT$${Math.round(p.amount).toLocaleString('en-US')}`;
  const sym = p.currency === 'EUR' ? '€' : '$';
  return sym + p.amount.toLocaleString('en-US',
    { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export function totalOf(items, settings) {
  let sum = 0, currency = settings.currency === 'original' ? null : settings.currency;
  let priced = 0;
  for (const it of items) {
    const p = priceFor(it.card, it.finish, settings.reference)
      || priceFor(it.card, it.finish, 'tcg_market');
    if (!p) continue;
    currency ||= p.currency;
    sum += convert(p, currency).amount * it.qty;
    priced += it.qty;
  }
  return { amount: sum, currency: currency || 'USD', priced };
}

/** Detail pages only. MTGBox has no cart and no buy buttons (Q5.2). */
export function externalLinks(card, finish = 'nonfoil') {
  const r = rowFor(card) || {};
  const dsName = card.name.split(' // ')[0].replace(/[^A-Za-z0-9]/g, '');
  return {
    tcg_market: card.tcg ? `https://www.tcgplayer.com/product/${card.tcg}`
      : `https://www.tcgplayer.com/search/magic/product?q=${encodeURIComponent(card.name)}`,
    goldfish: (finish === 'etched' ? r.gfue : finish === 'foil' ? r.gfuf : r.gfu)
      ? `https://www.mtggoldfish.com${finish === 'etched' ? r.gfue : finish === 'foil' ? r.gfuf : r.gfu}`
      : `https://www.mtggoldfish.com/q?query_string=${encodeURIComponent(card.name)}`,
    cardkingdom: (finish === 'nonfoil' ? r.cku : r.ckuf || r.cku)
      ? `https://www.cardkingdom.com/${finish === 'nonfoil' ? r.cku : r.ckuf || r.cku}`
      : `https://www.cardkingdom.com/catalog/search?search=basic&filter%5Bname%5D=${encodeURIComponent(card.name)}`,
    dragonshield: `https://mtg.dragonshield.com/card/${card.set}_${card.cn}_${dsName}`,
    cardmarket: card.cm
      ? `https://www.cardmarket.com/en/Magic/Products?idProduct=${card.cm}`
      : `https://www.cardmarket.com/en/Magic/Products/Search?searchString=${encodeURIComponent(card.name)}`,
    scryfall: card.scry || `https://scryfall.com/card/${card.set}/${card.cn}`,
  };
}
export function linkForSource(card, source, finish = 'nonfoil') {
  const l = externalLinks(card, finish);
  return { tcg_low: l.tcg_market, tcg_median: l.tcg_market,
           ck_buylist: l.cardkingdom }[source] || l[source] || l.scryfall;
}
