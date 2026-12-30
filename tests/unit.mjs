// Pure-logic tests: node tests/unit.mjs
import assert from 'node:assert';
import { bestNames, identifyTitle, levenshtein } from '../js/names.js';
import { validateCommander, bracketOf, canBeCommander, copyLimit } from '../js/rules.js';
import { toManaBoxCSV, parseCSV, rowsToEntries, parseTextList, deckToText, MANABOX_HEADERS } from '../js/interop.js';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };

const NAMES = ['Lightning Bolt', 'Lightning Greaves', 'Lightning Helix', 'Sol Ring',
  'Rhystic Study', 'The One Ring', 'Atraxa, Praetors\' Voice', 'Mox Opal',
  'Counterspell', 'Swords to Plowshares', 'Forest', 'Griselbrand', 'Blood Moon'];
t('typeahead survives typos, transpositions and word order', () => {
  assert.equal(bestNames('lightnng bolt', NAMES)[0], 'Lightning Bolt');
  assert.equal(bestNames('lighnting bolt', NAMES)[0], 'Lightning Bolt');
  assert.equal(bestNames('bolt lightning', NAMES)[0], 'Lightning Bolt');
  assert.equal(bestNames('rhystic', NAMES)[0], 'Rhystic Study');
  assert.equal(bestNames('sol rign', NAMES)[0], 'Sol Ring');
  assert.ok(bestNames('lightning', NAMES).length <= 10);
  assert.equal(levenshtein('bolt', 'bolt'), 0);
});
t('scanner title matching ignores OCR noise', () => {
  assert.equal(identifyTitle('Lightning Bolt R', NAMES)?.name, 'Lightning Bolt');
  assert.equal(identifyTitle('Rhystic 5tudy', NAMES)?.name, 'Rhystic Study');
  assert.equal(identifyTitle('###', NAMES), null);
});
const card = (name, o = {}) => ({ name, type: 'Creature — Elf', ci: ['G'], legal: 'legal',
  oracle: '', keywords: [], cmc: 2, ...o });
const deck = cards => [
  { card: card('Boss', { type: 'Legendary Creature — Elf', ci: ['G', 'U', 'B', 'R'] }), qty: 1, board: 'commander' },
  ...cards.map(c => typeof c === 'string' ? { card: card(c), qty: 1, board: 'main' } : c)];
const fill = (items, total = 100) => {
  const have = items.reduce((a, i) => a + i.qty, 0);
  return [...items, { card: card('Forest', { type: 'Basic Land — Forest', ci: [] }),
    qty: total - have, board: 'main' }];
};
t('a clean 100 is legal, and basic lands are exempt from singleton', () => {
  const v = validateCommander(fill(deck(['Sol Ring', 'Counterspell'])));
  assert.equal(v.legal, true, v.problems.join('; '));
});
t('legality reports every problem at once', () => {
  const v = validateCommander(deck([
    { card: card('Sol Ring'), qty: 2, board: 'main' },
    { card: card('Black Lotus', { legal: 'banned' }), qty: 1, board: 'main' },
    { card: card('White Card', { ci: ['W'] }), qty: 1, board: 'main' }]));
  assert.equal(v.legal, false);
  assert.ok(v.problems.some(p => /exactly 100/.test(p)));
  assert.ok(v.problems.some(p => /singleton/.test(p)));
  assert.ok(v.problems.some(p => /banned/.test(p)));
  assert.ok(v.problems.some(p => /colour identity/.test(p)));
});
t('commander eligibility follows rule 903.3', () => {
  assert.ok(canBeCommander(card('X', { type: 'Legendary Creature — Elf' })));
  assert.ok(canBeCommander(card('X', { type: 'Legendary Artifact — Vehicle' })));
  assert.ok(canBeCommander(card('X', { type: 'Legendary Artifact — Spacecraft', power: '3' })));
  assert.ok(!canBeCommander(card('X', { type: 'Legendary Artifact — Spacecraft' })));
  assert.ok(!canBeCommander(card('X', { type: 'Legendary Planeswalker' })));
  assert.ok(canBeCommander(card('X', { type: 'Legendary Planeswalker',
    oracle: 'X can be your commander.' })));
});
t('copy limits read the card text', () => {
  assert.equal(copyLimit(card('Rat Colony', { oracle: 'A deck can have any number of cards named Rat Colony.' })), Infinity);
  assert.equal(copyLimit(card('Nazgûl', { oracle: 'A deck can have up to nine cards named Nazgûl.' })), 9);
  assert.equal(copyLimit(card('Sol Ring')), 1);
});
const RULES = { gameChangers: { 'Permanent fast mana': ['Mox Opal', 'Mana Vault', 'Ancient Tomb', 'Chrome Mox'],
    Tutors: ['Demonic Tutor', 'Vampiric Tutor'], 'Resource advantage': ['Rhystic Study', 'The One Ring', 'Griselbrand'],
    Disruption: ['Cyclonic Rift', 'Farewell'], 'Combo pieces': ['Thassa\'s Oracle'] },
  gameChangersUncategorised: [], massLandDenial: ['Blood Moon', 'Armageddon'],
  extraTurns: ['Time Warp', 'Temporal Manipulation'],
  combos: [['Thassa\'s Oracle', 'Demonic Consultation', '742-1295'], ['Exquisite Blood', 'Sanguine Bond', '1']] };
const bracket = names => bracketOf(fill(deck(names)), RULES).bracket;
t('December 2026 brackets, threshold by threshold', () => {
  assert.equal(bracket([]), 2);
  assert.equal(bracketOf(fill(deck([])), RULES, { exhibition: true }).bracket, 1);
  assert.equal(bracket(['Rhystic Study']), 3, 'one Game Changer is Clash');
  assert.equal(bracket(['Rhystic Study', 'The One Ring', 'Griselbrand']), 3);
  assert.equal(bracket(['Rhystic Study', 'The One Ring', 'Griselbrand', 'Cyclonic Rift']), 4, 'four Game Changers');
  assert.equal(bracket(['Mox Opal']), 4, 'permanent fast mana skips Clash entirely');
  assert.equal(bracket(['Time Warp']), 2, 'one extra turn is allowed low');
  assert.equal(bracket(['Time Warp', 'Temporal Manipulation']), 4);
  assert.equal(bracket(['Exquisite Blood', 'Sanguine Bond']), 4, 'two-card combo');
  assert.equal(bracket(['Blood Moon']), 5, 'mass land denial is Unlimited only');
  assert.equal(bracket(['Mox Opal', 'Mana Vault', 'Ancient Tomb', 'Chrome Mox']), 5, 'four fast mana');
  assert.equal(bracket(['Rhystic Study', 'The One Ring', 'Griselbrand', 'Cyclonic Rift',
    'Farewell', 'Demonic Tutor', 'Vampiric Tutor']), 5, 'seven Game Changers');
  const b = bracketOf(fill(deck(['Mox Opal'])), RULES);
  assert.equal(b.name, 'High-Power');
  assert.ok(b.why[0].includes('Mox Opal'));
});
t('ManaBox CSV round-trips through its own headers', () => {
  const c = { name: 'Atraxa, Praetors\' Voice', set: '2x2', setName: 'Double Masters 2022',
    cn: '190', rarity: 'mythic', id: 'abc-123' };
  const csv = toManaBoxCSV([{ name: 'Binder, One', type: 'binder',
    items: [{ card: c, qty: 2, finish: 'foil', condition: 'near_mint', language: 'ja' }] }]);
  assert.equal(csv.split('\n')[0], MANABOX_HEADERS.join(','));
  const [e] = rowsToEntries(parseCSV(csv));
  assert.deepEqual([e.binder, e.binderType, e.name, e.set, e.cn, e.qty, e.finish, e.scryfallId, e.language],
    ['Binder, One', 'binder', c.name, '2x2', '190', 2, 'foil', 'abc-123', 'ja']);
});
t('text lists keep sections, printings and foil', () => {
  const entries = parseTextList('Commander\n1 Atraxa, Praetors\' Voice (2X2) 190\n\nDeck\n1 Sol Ring (C21) 263 *F*\n36 Forest\n\nMaybeboard\n1 Mox Opal');
  assert.deepEqual(entries.map(e => [e.board, e.qty, e.name, e.set, e.cn, e.finish]), [
    ['commander', 1, "Atraxa, Praetors' Voice", '2x2', '190', 'nonfoil'],
    ['main', 1, 'Sol Ring', 'c21', '263', 'foil'],
    ['main', 36, 'Forest', '', '', 'nonfoil'],
    ['maybe', 1, 'Mox Opal', '', '', 'nonfoil']]);
  const txt = deckToText({ items: entries.map(e => ({ qty: e.qty, board: e.board,
    finish: e.finish, card: { name: e.name, set: e.set || 'm10', cn: e.cn || '1' } })) });
  assert.ok(txt.startsWith('Commander\n1 Atraxa'));
});
console.log(`\n${n} unit tests passed`);
