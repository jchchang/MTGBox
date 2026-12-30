// End-to-end on an iPhone-sized viewport: MTGBOX_URL=... node tests/e2e.mjs
// Scryfall, prices and OCR are live. Only GitHub is mocked, because a test
// shouldn't write to anyone's account; the mock keeps one Gist document so
// the second browser context genuinely proves a second device picks it up.
import { chromium } from 'playwright-core';
import assert from 'node:assert';
import fs from 'node:fs';
const URL_ = process.env.MTGBOX_URL || 'http://127.0.0.1:4173/';
const exe = process.env.CHROMIUM || '/home/jchchang/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell';
const browser = await chromium.launch({ executablePath: exe });
const iphone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' };
let gist = null, patches = 0, n = 0;
const ok = (name, extra='') => console.log(`ok ${++n} ${name}${extra ? ' — '+extra : ''}`);
async function mockGitHub(page) {
  await page.route('https://api.github.com/**', route => {
    const r = route.request(), url = r.url(), method = r.method();
    const json = (body, status=200) => route.fulfill({ status, contentType:'application/json',
      headers:{'access-control-allow-origin':'*'}, body: JSON.stringify(body) });
    if (method === 'OPTIONS') return route.fulfill({ status:204, headers:{
      'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,PATCH',
      'access-control-allow-headers':'authorization,content-type,accept'} });
    if (url.endsWith('/user')) return json({ login:'jchchang', avatar_url:'icons/icon-180.png' });
    if (url.includes('/gists?')) return json(gist ? [{ id:'g1', files:{'mtgbox.json':{}} }] : []);
    if (url.endsWith('/gists') && method==='POST') { gist = JSON.parse(r.postData()).files['mtgbox.json'].content; return json({id:'g1'},201); }
    if (url.includes('/gists/g1') && method==='PATCH') { patches++; gist = JSON.parse(r.postData()).files['mtgbox.json'].content; return json({id:'g1'}); }
    if (url.includes('/gists/g1')) return json({ id:'g1', files:{'mtgbox.json':{content:gist,truncated:false}} });
    return json({},404);
  });
}
const ctx = await browser.newContext(iphone);
const p = await ctx.newPage();
const answers = [];
p.on('dialog', async d => { await d.accept(answers.length ? answers.shift() : ''); });
p.on('pageerror', e => { console.log('PAGEERROR', e.message); process.exitCode = 1; });
await mockGitHub(p);
const tab = name => p.getByRole('button', { name, exact: true }).last().click();
const text = async () => p.locator('body').innerText();

await p.goto(URL_, { waitUntil:'networkidle' });
await p.evaluate(() => localStorage.clear()); await p.reload({ waitUntil:'networkidle' });

// Q1 search: a typo still finds the card among ten closest names
await p.locator('#pane-search input[type=search]').fill('lightnng bolt');
await p.locator('#pane-search .suggest button').first().waitFor();
assert.ok(await p.locator('#pane-search .suggest button').count() <= 10);
assert.match(await p.locator('#pane-search .suggest button').first().innerText(), /Lightning Bolt/);
ok('Q1 typo typeahead', await p.locator('#pane-search .suggest button').first().innerText());
await p.locator('#pane-search .suggest button').first().click();
await p.locator('#pane-search .version').first().waitFor({ timeout: 30000 });
const versions = await p.locator('#pane-search .version').count();
await p.getByRole('button', { name: 'Magic 2010 146 Normal' }).click();
await p.waitForTimeout(600);
let body = await text();
for (const s of ['Magic 2010','TCGplayer Market','TCGplayer Low','MTGGoldfish','Card Kingdom','Dragon Shield','Cardmarket'])
  assert.ok(body.includes(s), `missing ${s}`);
assert.match(body, /TCG market \$[\d.]+ · low \$[\d.]+/);
const hrefs = await p.locator('#pane-search table.prices a.ext').evaluateAll(a => a.map(x => x.href));
for (const host of ['tcgplayer.com','mtggoldfish.com','cardkingdom.com','mtg.dragonshield.com','cardmarket.com'])
  assert.ok(hrefs.some(h => h.includes(host)), `no ${host} link`);
assert.ok(!/buy|cart/i.test(await p.locator('#pane-search').innerText().then(s=>s.replace('MTGBox has no cart.','').replace(/buylist/gi,''))), 'buy option found');
ok('Q1/Q4/Q5.2 versions and vendor prices, links only', `${versions} variations; ${(body.match(/TCG market[^\n]+/)||[])[0]}`);
console.log((await p.locator('#pane-search table.prices').innerText()).replace(/\n+/g,' | '));
assert.ok(body.includes("You don’t have this card yet"));

// add two, and the popup immediately knows
await p.getByRole('button', { name:'More' }).click();
await p.locator('#pane-search').getByRole('button', { name:'Add card' }).click();
await p.waitForTimeout(400);
assert.match(await text(), /Already yours: 2 copies/);
assert.match(await text(), /My Collection — 2× M10 146/);
ok('Q5.3 already-owned answer before adding');
await p.screenshot({ path:'test-results/card.png' });

// Q5.5: scroll Search away, change the reference in Profile, come back.
await p.locator('#pane-search').evaluate(e => e.scrollTop = 700);
const priceBefore = await p.locator('#pane-search .hero .price').innerText();
await tab('Profile');
await p.locator('#pane-profile select[aria-label=reference]').selectOption('cardkingdom');
await tab('Search');
const retained = await p.locator('#pane-search').evaluate(e => e.scrollTop);
const priceAfter = await p.locator('#pane-search .hero .price').innerText();
assert.equal(retained, 700, `scroll moved to ${retained}`);
assert.ok((await text()).includes('Magic 2010'));
assert.notEqual(priceBefore, priceAfter);
assert.equal(await p.locator('#pane-search input[type=search]').inputValue(), 'Lightning Bolt');
ok('Q5.5 tab state retained, price refreshed in place', `${priceBefore} -> ${priceAfter}, scroll ${retained}`);
await tab('Profile');
await p.locator('#pane-profile select[aria-label=reference]').selectOption('tcg_market');
await p.locator('#pane-profile select[aria-label=currency]').selectOption('TWD');
await tab('Search');
assert.match(await p.locator('#pane-search .hero .price').innerText(), /NT\$/);
await tab('Profile');
await p.locator('#pane-profile select[aria-label=currency]').selectOption('original');
ok('Q3 reference price and Taiwan dollars');

// Q1/Q2/Q5.1 collection, eye and pencil, no mana cost in the row
await tab('Collection');
assert.match(await text(), /Everything you have catalogued/);
await p.locator('#pane-collection .binder').first().click();
await p.locator('#pane-collection .item').first().waitFor();
const row = await p.locator('#pane-collection .item').first().innerText();
assert.ok(row.includes('Lightning Bolt') && !/(^|\s)\{R\}/.test(row));
assert.equal(await p.getByRole('button', { name:'View Lightning Bolt' }).count(), 1);
assert.equal(await p.getByRole('button', { name:'Modify Lightning Bolt' }).count(), 1);
ok('Q5.1 collection row', row.replace(/\n/g,' | '));
await p.screenshot({ path:'test-results/collection.png' });
await p.getByRole('button', { name:'Modify Lightning Bolt' }).click();
await p.locator('.sheet input[type=number]').first().fill('3');
await p.getByRole('button', { name:'Save changes' }).click();
assert.match(await p.locator('#pane-collection .item').first().innerText(), /3×/);
ok('Q5.1 pencil modifies the copy');
await p.getByRole('button', { name:'View Lightning Bolt' }).click();
await p.locator('.sheet .version').first().waitFor({ timeout:30000 });
assert.match(await p.locator('.sheet').innerText(), /PRICES FOR THIS PRINTING/);
await p.locator('.sheet').getByRole('button', { name:'Close' }).click();
ok('Q5.1 eye opens the search popup');

await p.getByRole('button', { name:'＋ Add card' }).click();
await p.locator('.sheet input[type=search]').fill('rhystic st');
await p.locator('.sheet .suggest button').first().click();
await p.locator('.sheet .version').first().waitFor({ timeout:30000 });
assert.match(await p.locator('.sheet').innerText(), /PRICES FOR THIS PRINTING/);
assert.ok(await p.locator('.sheet .version').count() > 3);
await p.locator('.sheet').getByRole('button', { name:'Add card' }).click();
await p.waitForTimeout(400);
await p.locator('.sheet').getByRole('button', { name:'Close' }).click();
assert.match(await text(), /Rhystic Study/);
ok('Q2 adding from a binder shows versions and prices');

// persistence across a closed browser session
await p.reload({ waitUntil:'networkidle' });
await tab('Collection');
await p.locator('#pane-collection .binder').first().click();
body = await text();
assert.ok(body.includes('Lightning Bolt') && body.includes('Rhystic Study'));
ok('Q1 signed-out data survives closing the browser');

// Q1/Q3 Commander legality and bracket
await tab('Decks');
answers.push('Kenrith test deck');
await p.getByRole('button', { name:'＋ New deck' }).click();
await p.getByRole('button', { name:'Deck options' }).click();
await p.getByRole('button', { name:'Import cards into this deck' }).click();
await p.locator('.sheet textarea').fill([
  'Commander','1 Kenrith, the Returned King','','Deck',
  '1 Mox Opal','1 Rhystic Study','1 Sol Ring','1 Time Warp',
  '1 Temporal Manipulation','1 Exquisite Blood','1 Sanguine Bond','92 Forest'].join('\n'));
await p.locator('.sheet').getByRole('button', { name:'Import', exact:true }).click();
await p.locator('.sheet').getByText(/Imported 9 lines/).waitFor({ timeout:60000 });
await p.locator('.sheet').getByRole('button', { name:'Close' }).click();
body = await text();
assert.match(body, /100\/100 cards/);
assert.match(body, /Commander legal/);
await p.getByRole('button', { name:'Legality & bracket' }).click();
await p.locator('#pane-decks .bracket').waitFor({ timeout:30000 });
body = await p.locator('#pane-decks').innerText();
assert.match(body, /Bracket 4 — High-Power/);
assert.match(body, /Permanent fast mana \(Mox Opal\)/);
assert.match(body, /two-card combo/);
assert.match(body, /2 intentional extra turns/);
assert.match(body, /Legal: 100 cards/);
ok('Q1/Q3 December 2026 bracket', (body.match(/Bracket 4[^\n]*/) || [])[0]);
console.log(body.split('WHY IT SITS THERE')[1].slice(0, 520).replace(/\n+/g,' | '));
await p.screenshot({ path:'test-results/bracket.png' });
await p.locator('#pane-decks').getByRole('button', { name:/Missing/ }).click();
assert.match(await p.locator('#pane-decks').innerText(), /aren't in your binders|aren’t in your binders/);
ok('Q10 missing cards against your binders');

// mass land denial pushes the same deck to Unlimited
await p.getByRole('button', { name:'Deck options' }).click();
await p.getByRole('button', { name:'Import cards into this deck' }).click();
await p.locator('.sheet textarea').fill('1 Blood Moon');
await p.locator('.sheet').getByRole('button', { name:'Import', exact:true }).click();
await p.locator('.sheet').getByText(/Imported 1 lines/).waitFor({ timeout:60000 });
await p.locator('.sheet').getByRole('button', { name:'Close' }).click();
await p.getByRole('button', { name:'Legality & bracket' }).click();
await p.locator('#pane-decks .bracket').waitFor();
body = await p.locator('#pane-decks').innerText();
assert.match(body, /Bracket 5 — Unlimited/);
assert.match(body, /exactly 100/);
ok('Q3 mass land denial and the 101st card');

// Q4/Q5 ManaBox export and import
await p.getByRole('button', { name:'Deck options' }).click();
await p.getByRole('button', { name:'Export for ManaBox' }).click();
const [dl] = await Promise.all([p.waitForEvent('download'),
  p.getByRole('button', { name:'Download ManaBox CSV' }).click()]);
const csvPath = 'test-results/deck.csv'; await dl.saveAs(csvPath);
const csv = fs.readFileSync(csvPath,'utf8');
assert.ok(csv.startsWith('Binder Name,Binder Type,Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID'));
assert.match(csv, /Kenrith test deck,deck,"Kenrith, the Returned King"/);
ok('Q1.4 ManaBox CSV export', `${csv.trim().split('\n').length-1} rows`);
await p.locator('.sheet').getByRole('button', { name:'Close' }).click();
await tab('Collection');
await p.locator('#pane-collection').getByRole('button', { name:'Back' }).click();
await p.getByRole('button', { name:'Import', exact:true }).click();
await p.locator('.sheet textarea').fill(
  'Binder Name,Binder Type,Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Purchase price,Misprint,Altered,Condition,Language,Purchase price currency,Added\n' +
  'From ManaBox,binder,Sol Ring,C21,Commander 2021,263,foil,uncommon,2,,,1.50,false,false,near_mint,ja,USD,2026-12-01\n' +
  'Wants,list,The One Ring,LTR,The Lord of the Rings,246,normal,mythic,1,,,,false,false,near_mint,en,USD,2026-12-01');
await p.locator('.sheet').getByRole('button', { name:'Import', exact:true }).click();
await p.locator('.sheet').getByText(/Imported 2 lines \(3 cards\)/).waitFor({ timeout:60000 });
await p.locator('.sheet').getByRole('button', { name:'Close' }).click();
body = await text();
assert.ok(body.includes('From ManaBox') || body.includes('My Collection'));
assert.match(await text(), /From ManaBox/);
assert.match(await text(), /Wants/);
ok('Q1.5 ManaBox import keeps binders and lists apart');

// Q1.7/Q1.8 sign in, then a second device
await tab('Profile');
await p.locator('#pane-profile input[type=password]').fill('ghp_testtoken');
await p.getByRole('button', { name:'Sign in with GitHub' }).click();
await p.locator('#pane-profile').getByText('jchchang').waitFor();
assert.ok(gist && JSON.parse(gist).decks.length === 1);
ok('Q1.8 private cloud file created');
await p.locator('#pane-profile select[aria-label=currency]').selectOption('TWD');
await p.waitForTimeout(2200);
assert.ok(patches >= 1, 'a later edit was written to the cloud');
await p.locator('#pane-profile select[aria-label=currency]').selectOption('original');
await p.waitForTimeout(2200);
const ctx2 = await browser.newContext(iphone);
const p2 = await ctx2.newPage();
await mockGitHub(p2);
await p2.goto(URL_, { waitUntil:'networkidle' });
await p2.getByRole('button', { name:'Profile', exact:true }).last().click();
await p2.locator('#pane-profile input[type=password]').fill('ghp_testtoken');
await p2.getByRole('button', { name:'Sign in with GitHub' }).click();
await p2.locator('#pane-profile').getByText('jchchang').waitFor();
await p2.getByRole('button', { name:'Decks', exact:true }).last().click();
assert.match(await p2.locator('body').innerText(), /Kenrith test deck/);
ok('Q1.7 a second device signs in and gets the same collection');
await ctx2.close();

// Q5.4/Q6 scan a real card image; the search popup must appear
const cardImg = await fetch('https://api.scryfall.com/cards/m10/146?format=image&version=large',
  { headers:{'User-Agent':'MTGBox tests'} });
fs.writeFileSync('test-results/lightning-bolt.jpg', Buffer.from(await cardImg.arrayBuffer()));
await tab('Scan');
await p.locator('#pane-scan input[type=file]').setInputFiles('test-results/lightning-bolt.jpg');
await p.locator('.sheet .hero').waitFor({ timeout: 180000 });
body = await p.locator('.sheet').innerText();
assert.match(body, /Scanned Lightning Bolt/);
assert.match(body, /Already yours/);
assert.match(body, /PRICES FOR THIS PRINTING/);
assert.match(body, /VARIATIONS? — TAP ONE/);
ok('Q5.4/Q6 scan opens the search popup', (body.match(/The camera read[^\n]*/) || [])[0]);
await p.screenshot({ path:'test-results/scan.png' });
await p.locator('.sheet').getByRole('button', { name:'Close' }).click();
assert.match(await text(), /SCANNED THIS SESSION/);

const overflow = await p.evaluate(() =>
  document.documentElement.scrollWidth - document.documentElement.clientWidth);
assert.ok(overflow <= 0, `horizontal overflow ${overflow}px`);
ok('iPhone layout has no horizontal overflow');
console.log(`\n${n} browser checks passed, ${patches} cloud writes`);
await browser.close();
