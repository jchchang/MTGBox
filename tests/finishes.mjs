// Regression test: a Scryfall printing can contain several purchasable
// variations. Judgment Sylvan Safekeeper is the reported case — the search
// list used to collapse it to one row and show only the regular price,
// even though MTGBox already had the foil price. Network data is stubbed
// so the assertions don't move with the market.
import { chromium } from 'playwright-core';
import assert from 'node:assert';

const URL_ = process.env.MTGBOX_URL || 'http://127.0.0.1:4173/';
const exe = process.env.CHROMIUM || '/home/jchchang/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell';
const oid = 'bddf8f4a-3149-4dd6-a9e5-7747e7e45a1c';
const img = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="63" height="88"%3E%3Crect width="63" height="88" fill="%231f2631"/%3E%3C/svg%3E';
const base = {
  object: 'card', oracle_id: oid, name: 'Sylvan Safekeeper', lang: 'en',
  layout: 'normal', games: ['paper'], type_line: 'Creature — Elf',
  oracle_text: 'Sacrifice a land: Target creature you control gains shroud until end of turn.',
  mana_cost: '{G}', cmc: 1, colors: ['G'], color_identity: ['G'],
  legalities: { commander: 'legal' }, game_changer: false, keywords: [],
  image_uris: { small: img, normal: img, art_crop: img },
  border_color: 'black', frame_effects: [], promo_types: [], full_art: false,
  scryfall_uri: 'https://scryfall.com/card/jud/133',
};
const prints = [
  { ...base, id: 'jud', set: 'jud', set_name: 'Judgment', collector_number: '133',
    rarity: 'uncommon', finishes: ['nonfoil', 'foil'], tcgplayer_id: 10293,
    prices: { usd: '14.78', usd_foil: '324.99', eur: '12.37', eur_foil: '225.81' } },
  { ...base, id: 'sta', set: 'sta', set_name: 'Strixhaven Mystical Archive',
    collector_number: '42', rarity: 'rare', finishes: ['foil', 'etched'],
    tcgplayer_id: 2, prices: { usd_foil: '20.00', usd_etched: '30.00' } },
  { ...base, id: 'c14', set: 'c14', set_name: 'Commander 2014', collector_number: '217',
    rarity: 'uncommon', finishes: ['nonfoil'], tcgplayer_id: 3,
    prices: { usd: '7.20' } },
];
const shard = {
  jud: { u: 14.78, uf: 324.99, e: 12.37, ef: 225.81, tm: 14.73, low: 7.99,
         med: 15.37, ck: 17.99, ckf: 599.99, ckb: 10, ckbf: 300, gf: 14.78, gff: 424.97,
         cku: 'mtg/judgment/sylvan-safekeeper', ckuf: 'mtg/judgment/sylvan-safekeeper-foil', gfu: '/price/judgment/133/sylvan-safekeeper', gfuf: '/price/judgment/133/sylvan-safekeeper-foil' },
  sta: { uf: 20, ue: 30, ckf: 24, gff: 21, gfe: 31 }, c14: { u: 7.2, tm: 7.2, low: 6, ck: 8.99 },
};

const browser = await chromium.launch({ executablePath: exe });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 },
  isMobile: true, hasTouch: true, serviceWorkers: 'block' });
const p = await ctx.newPage();
p.on('pageerror', e => { console.log('PAGEERROR', e.message); process.exitCode = 1; });
await p.route('https://api.scryfall.com/**', route => {
  const url = route.request().url();
  const body = url.includes('/catalog/card-names')
    ? { data: ['Sylvan Safekeeper'] }
    : { data: prints, has_more: false };
  return route.fulfill({ contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
});
await p.route('**/data/prices/b.json', route => route.fulfill({
  contentType: 'application/json', body: JSON.stringify(shard) }));
await p.route('https://api.frankfurter.dev/**', route => route.fulfill({
  contentType: 'application/json', body: JSON.stringify({ rates: { TWD: 31.5, EUR: .86 } }) }));

await p.goto(URL_, { waitUntil: 'networkidle' });
await p.evaluate(() => localStorage.clear());
await p.reload({ waitUntil: 'networkidle' });
await p.locator('#pane-search input[type=search]').fill('safekeeper');
await p.locator('#pane-search .suggest button').first().click();
await p.locator('#pane-search .version').first().waitFor();

const rows = p.locator('#pane-search .version');
assert.equal(await rows.count(), 5, '3 printings should expand to 5 finish variations');
const labels = await rows.evaluateAll(els => els.map(e => e.getAttribute('aria-label')));
assert.deepEqual(labels, [
  'Judgment 133 Normal', 'Judgment 133 Foil',
  'Strixhaven Mystical Archive 42 Foil',
  'Strixhaven Mystical Archive 42 Etched',
  'Commander 2014 217 Normal',
]);
assert.match(await p.locator('#pane-search').innerText(), /3 PRINTINGS · 5 VARIATIONS/);

const normal = await p.getByRole('button', { name: 'Judgment 133 Normal' }).innerText();
const foil = await p.getByRole('button', { name: 'Judgment 133 Foil' }).innerText();
const etched = await p.getByRole('button', { name: 'Strixhaven Mystical Archive 42 Etched' }).innerText();
assert.match(normal, /Normal[\s\S]*\$14\.73/);
assert.match(normal, /low \$7\.99/);
assert.match(foil, /Foil[\s\S]*\$324\.99/);
assert.doesNotMatch(foil, /\$7\.99/, 'the all-finishes low listing must not pose as a foil low');
assert.match(etched, /Etched[\s\S]*\$30\.00/);

// Selecting a variation must carry that finish into detail and collection.
await p.getByRole('button', { name: 'Judgment 133 Foil' }).click();
assert.match(await p.locator('#pane-search .hero').innerText(), /\$324\.99/);
assert.equal(await p.locator('#pane-search .seg button.on').innerText(), 'Foil');
const table = await p.locator('#pane-search table.prices').innerText();
assert.match(table, /Card Kingdom\s+\$599\.99/);
assert.match(table, /Cardmarket[^\n]*\s+€225\.81/);
assert.match(table, /MTGGoldfish\s+\$424\.97/, 'Goldfish foil must not reuse the regular price');
assert.match(table, /Card Kingdom buylist\s+\$300\.00/);
const hrefs = await p.locator('#pane-search table.prices a.ext').evaluateAll(a => a.map(x => x.href));
assert.ok(hrefs.some(h => h.endsWith('/price/judgment/133/sylvan-safekeeper-foil')));
assert.ok(hrefs.some(h => h.endsWith('/mtg/judgment/sylvan-safekeeper-foil')));
await p.locator('#pane-search').getByRole('button', { name: 'Add card' }).click();
await p.getByRole('button', { name: 'Collection', exact: true }).last().click();
await p.locator('#pane-collection .binder').first().click();
assert.match(await p.locator('#pane-collection .item').first().innerText(),
  /Sylvan Safekeeper[\s\S]*JUD #133[^\n]*Foil[\s\S]*\$324\.99/);

console.log('finish variations ok — Judgment Normal $14.73, Foil $324.99, Etched kept separate');
await browser.close();
