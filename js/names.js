// Typeahead over every Magic card name.
//
// Scryfall's autocomplete only matches prefixes, so "lightnng bolt" or a
// card you half-remember as "bolt lightning" returns nothing. Instead the
// app downloads the name catalog once (~36k names) and ranks it locally:
// exact and prefix matches first, then containment, then word-level and
// whole-string edit distance. That also makes the scanner work, since OCR
// rarely reads a title perfectly.
export const normalize = s => String(s || '').toLowerCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[’‘]/g, "'").replace(/[^a-z0-9' ]+/g, ' ')
  .replace(/\s+/g, ' ').trim();

export function levenshtein(a, b, cap = 99) {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      // Adjacent transposition, the typo people actually make.
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        cur[j] = Math.min(cur[j], (levenshtein._p2?.[j - 2] ?? 99) + 1);
      }
      best = Math.min(best, cur[j]);
    }
    if (best > cap) return cap + 1;
    levenshtein._p2 = prev; prev = cur;
  }
  return prev[b.length];
}

export function score(query, name) {
  const q = normalize(query), n = normalize(name);
  if (!q) return -Infinity;
  if (n === q) return 1000;
  const front = n.split('  ')[0];
  if (front.startsWith(q)) return 900 - (n.length - q.length) * 0.6;
  const words = n.split(' ');
  if (words.some(w => w.startsWith(q)) && !q.includes(' '))
    return 800 - n.length * 0.4;
  if (n.includes(q)) return 720 - (n.length - q.length) * 0.5;
  const qWords = q.split(' ');
  if (qWords.length > 1) {
    // Every typed word should land somewhere, in any order.
    let total = 0;
    for (const qw of qWords) {
      let best = 99;
      for (const w of words) {
        if (w.startsWith(qw)) { best = 0; break; }
        best = Math.min(best, levenshtein(qw, w, 3));
      }
      if (best > 2) return -Infinity;
      total += best;
    }
    return 640 - total * 55 - Math.abs(words.length - qWords.length) * 14;
  }
  const d = levenshtein(q, n.slice(0, Math.max(q.length, 4)), 3);
  const dw = Math.min(...words.map(w => levenshtein(q, w, 3)));
  const best = Math.min(d, dw);
  return best <= 2 ? 560 - best * 90 - n.length * 0.3 : -Infinity;
}

export function bestNames(query, names, limit = 10) {
  const q = normalize(query);
  if (q.length < 2) return [];
  const out = [];
  for (const name of names) {
    const s = score(q, name);
    if (s > -Infinity) out.push([s, name]);
  }
  out.sort((a, b) => b[0] - a[0] || a[1].length - b[1].length || a[1].localeCompare(b[1]));
  return out.slice(0, limit).map(([, n]) => n);
}

/** OCR text is messy: try the whole line, then its longest windows. */
export function identifyTitle(text, names) {
  const clean = String(text || '').replace(/[^A-Za-z'’,\- ]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  if (clean.length < 3) return null;
  const words = clean.split(' ').filter(w => /[A-Za-z]{2}/.test(w));
  const tries = new Set([clean]);
  for (let n = words.length; n >= 1; n--)
    for (let i = 0; i + n <= words.length; i++) tries.add(words.slice(i, i + n).join(' '));
  let best = null;
  for (const t of tries) {
    if (t.length < 3) continue;
    for (const name of bestNames(t, names, 3)) {
      // Prefer matches that explain more of what the camera read.
      const s = score(t, name) + t.length * 2;
      if (!best || s > best.s) best = { s, name, read: t };
    }
    if (best && best.s > 880) break;
  }
  return best && best.s >= 520 ? best : null;
}
