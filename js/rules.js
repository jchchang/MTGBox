// Commander legality and brackets, as of Wizards' December 14, 2026 update.
//
// The December update is the one most tools still haven't caught up with:
// Bracket 2 is Battlecruiser (not Core), 3 is Clash, 4 is High-Power and
// 5 is Unlimited with cEDH inside it. Game Changers grew to 59 in five
// categories, permanent fast mana now has its own limit, and Griselbrand
// and Sylvan Primordial came off the ban list. Banning comes from
// Scryfall's live legality, so those two are legal here without a code edit.
export const BRACKETS = {
  1: { name: 'Exhibition', turns: 'about 9 turns of setup',
       blurb: 'Theme first. The deck sacrifices power for flavour, novelty or the joke.' },
  2: { name: 'Battlecruiser', turns: 'about 8 turns of setup',
       blurb: 'Low-pressure and proactive, with incremental, telegraphed win conditions.' },
  3: { name: 'Clash', turns: 'about 7 turns of setup',
       blurb: 'Dynamic and splashy: consistent game plans, regular disruption, up to three Game Changers and no permanent fast mana.' },
  4: { name: 'High-Power', turns: 'about 5 turns of setup',
       blurb: 'Explosive and abrupt, with fast mana and combos. Up to six Game Changers, still no mass land denial.' },
  5: { name: 'Unlimited', turns: 'games can end on any turn',
       blurb: 'No deck restrictions. This is where cEDH lives, though it isn’t limited to cEDH.' },
};
export const isBasic = c => /\bBasic\b.*\bLand\b/.test(c.type || '');
export function copyLimit(c) {
  if (isBasic(c)) return Infinity;
  const o = c.oracle || '';
  if (/A deck can have any number of cards named/i.test(o)) return Infinity;
  const m = o.match(/A deck can have up to (seven|nine|\d+) cards named/i);
  if (m) return { seven: 7, nine: 9 }[m[1].toLowerCase()] || Number(m[1]);
  return 1;
}
export function canBeCommander(c) {
  const t = c.type || '';
  if (/can be your commander/i.test(c.oracle || '')) return true;
  if (!/\bLegendary\b/.test(t)) return false;
  // Rule 903.3: legendary creature, Vehicle, or Spacecraft with a P/T box.
  return /\bCreature\b/.test(t) || /\bVehicle\b/.test(t)
    || (/\bSpacecraft\b/.test(t) && c.power != null);
}
const has = (c, re) => re.test(c.oracle || '') || (c.keywords || []).some(k => re.test(k));
export function commanderPairing(a, b) {
  if (!b) return { ok: true };
  const pair = (x, y) => {
    if (has(x, /Choose a Background/i) && /\bBackground\b/.test(y.type)) return 'Background';
    if (has(x, /Doctor's companion/i) && /\bTime Lord\b/.test(y.type)
        && /\bDoctor\b/.test(y.type)) return "Doctor's companion";
    const specific = (x.oracle || '').match(/Partner with ([^(\n]+)/i);
    if (specific && specific[1].trim().replace(/\.$/, '') === y.name) return 'Partner with';
    return null;
  };
  if (/^Partner$/m.test(a.oracle || '') && /^Partner$/m.test(b.oracle || ''))
    return { ok: true, how: 'Partner' };
  if ((a.keywords || []).includes('Partner') && (b.keywords || []).includes('Partner')
      && !/Partner with/i.test((a.oracle || '') + (b.oracle || '')))
    return { ok: true, how: 'Partner' };
  if (has(a, /Friends forever/i) && has(b, /Friends forever/i))
    return { ok: true, how: 'Friends forever' };
  const how = pair(a, b) || pair(b, a);
  return how ? { ok: true, how }
    : { ok: false, why: `${a.name} and ${b.name} can't be commanders together. Two commanders need Partner, a Background, Doctor's companion, or Friends forever.` };
}

/** Items are {card, qty, board}. Returns every problem, not just the first. */
export function validateCommander(items) {
  const problems = [], notes = [];
  const main = items.filter(i => i.board !== 'maybe');
  const commanders = main.filter(i => i.board === 'commander');
  const total = main.reduce((n, i) => n + i.qty, 0);
  if (total !== 100)
    problems.push(`The deck has ${total} cards. Commander needs exactly 100, commander included (rule 903.5a) — that's ${total < 100 ? `${100 - total} more` : `${total - 100} fewer`}.`);
  if (!commanders.length) problems.push('No commander is set yet.');
  if (commanders.length > 2) problems.push('A deck can have at most two commanders.');
  for (const c of commanders) {
    if (c.qty > 1) problems.push(`${c.card.name} is in the command zone ${c.qty} times.`);
    if (!canBeCommander(c.card) && !/\bBackground\b/.test(c.card.type))
      problems.push(`${c.card.name} can't be a commander. Rule 903.3 wants a legendary creature, a legendary Vehicle, a legendary Spacecraft with power and toughness, or a card that says it can be your commander.`);
  }
  if (commanders.length === 2) {
    const p = commanderPairing(commanders[0].card, commanders[1].card);
    if (!p.ok) problems.push(p.why); else notes.push(`Two commanders via ${p.how}.`);
  }
  const identity = [...new Set(commanders.flatMap(i => i.card.ci || []))];
  const byName = new Map();
  for (const i of main) byName.set(i.card.name,
    { card: i.card, qty: (byName.get(i.card.name)?.qty || 0) + i.qty });
  for (const { card, qty } of byName.values()) {
    if (card.legal === 'banned')
      problems.push(`${card.name} is banned in Commander.`);
    else if (card.legal !== 'legal')
      problems.push(`${card.name} isn't legal in Commander (${String(card.legal).replace(/_/g, ' ')}).`);
    const limit = copyLimit(card);
    if (qty > limit)
      problems.push(limit === 1
        ? `${qty} copies of ${card.name}. Commander is singleton, apart from basic lands and cards that say otherwise.`
        : `${qty} copies of ${card.name}, but a deck may have ${limit}.`);
    if (commanders.length) {
      const outside = (card.ci || []).filter(c => !identity.includes(c));
      if (outside.length)
        problems.push(`${card.name} is outside the colour identity (${identity.join('') || 'colourless'}); it adds ${outside.join('')}.`);
    }
  }
  return { legal: problems.length === 0, problems, notes, total, identity,
           commanders: commanders.map(i => i.card) };
}

/* Bracket from the restrictions themselves, with the cards that decided it.
   Wizards is explicit that intent matters most and that an automated check
   finds the lowest bracket a list can sit in, so MTGBox says exactly that
   instead of pretending to know how a deck plays. Brackets 1 and 2 share
   every hard limit, which means only the builder can tell them apart. */
export function bracketOf(items, rules, { exhibition = false } = {}) {
  const names = [...new Set(items.filter(i => i.board !== 'maybe').map(i => i.card.name))];
  const present = new Set(names);
  const categories = {};
  for (const [group, cards] of Object.entries(rules.gameChangers || {}))
    categories[group] = cards.filter(n => present.has(n));
  const uncategorised = (rules.gameChangersUncategorised || []).filter(n => present.has(n));
  const fastMana = categories['Permanent fast mana'] || [];
  const gameChangers = [...new Set([...Object.values(categories).flat(), ...uncategorised])];
  const massLandDenial = (rules.massLandDenial || []).filter(n => present.has(n));
  const extraTurns = (rules.extraTurns || []).filter(n => present.has(n));
  const combos = (rules.combos || [])
    .filter(([a, b]) => present.has(a) && present.has(b))
    .map(([a, b, id]) => ({ cards: [a, b], id,
      url: `https://commanderspellbook.com/combo/${id}/` }));

  const gc = gameChangers.length, fast = fastMana.length;
  let bracket, why = [];
  if (massLandDenial.length || gc > 6 || fast > 3) {
    bracket = 5;
    if (massLandDenial.length) why.push(`Mass land denial (${massLandDenial.join(', ')}) isn't allowed below Bracket 5.`);
    if (gc > 6) why.push(`${gc} Game Changers; Bracket 4 stops at six.`);
    if (fast > 3) why.push(`${fast} permanent fast mana Game Changers; Bracket 4 stops at three.`);
  } else if (gc > 3 || fast > 0 || combos.length || extraTurns.length > 1) {
    bracket = 4;
    if (fast) why.push(`Permanent fast mana (${fastMana.join(', ')}) starts at Bracket 4 — Clash doesn't allow any.`);
    if (gc > 3) why.push(`${gc} Game Changers; Clash allows three.`);
    if (combos.length) why.push(`${combos.length} known two-card combo${combos.length > 1 ? 's' : ''} that loops, locks or wins.`);
    if (extraTurns.length > 1) why.push(`${extraTurns.length} intentional extra turns (${extraTurns.join(', ')}); Brackets 1–3 allow one.`);
  } else if (gc > 0) {
    bracket = 3;
    why.push(`${gc} Game Changer${gc > 1 ? 's' : ''} (${gameChangers.join(', ')}), none of them permanent fast mana.`);
  } else {
    bracket = exhibition ? 1 : 2;
    why.push(exhibition
      ? 'Nothing pushes it up, and you marked it theme-first, which is what separates Bracket 1 from 2.'
      : 'No Game Changers, no mass land denial, no known two-card combo, and at most one extra turn. Brackets 1 and 2 share those limits, so this reads as 2 unless the deck is theme-first.');
  }
  return { bracket, ...BRACKETS[bracket], why, categories, uncategorised,
           gameChangers, fastMana, massLandDenial, extraTurns, combos };
}

export function deckStats(items) {
  const main = items.filter(i => i.board !== 'maybe');
  const curve = Array(8).fill(0);
  const types = {}, colors = {};
  let lands = 0, nonland = 0, cmcTotal = 0;
  for (const { card, qty } of main) {
    const type = ['Creature', 'Instant', 'Sorcery', 'Artifact', 'Enchantment',
      'Planeswalker', 'Battle', 'Land'].find(t => new RegExp(`\\b${t}\\b`).test(card.type || ''))
      || 'Other';
    types[type] = (types[type] || 0) + qty;
    if (type === 'Land') lands += qty;
    else { curve[Math.min(7, Math.floor(card.cmc || 0))] += qty; nonland += qty; cmcTotal += (card.cmc || 0) * qty; }
    for (const c of card.ci || []) colors[c] = (colors[c] || 0) + qty;
  }
  return { curve, types, colors, lands,
           averageCmc: nonland ? cmcTotal / nonland : 0,
           total: main.reduce((n, i) => n + i.qty, 0) };
}
