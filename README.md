# MTGBox

**Open MTGBox: https://jchchang.github.io/MTGBox/**

A Magic: The Gathering collection and Commander deck web app built for an iPhone first, in ManaBox's dark, card-forward style. It searches every printing, tracks binders, lists and decks, checks Commander legality and brackets, scans cards with the camera, and imports and exports ManaBox files. There's no server to pay for: GitHub Pages hosts the app, a daily GitHub Action refreshes prices, and your collection syncs to a private file on your own GitHub account.

## Sign in and use it

1. Open the link above. On iPhone, tap Share → **Add to Home Screen** so it behaves like an app.
2. Go to **Profile** and follow the three steps there. They create a GitHub token with only `gist` ticked, and you paste it in once. A new phone with the same token picks up the same collection.
3. Without signing in, everything still saves in the browser. Closing it loses nothing.
4. **Search** a name — typos are fine — then tap a Normal, Foil or Etched variation to see TCGplayer market and low, MTGGoldfish, Card Kingdom, Dragon Shield and Cardmarket. The ↗ beside a price opens that site's page for the printing.
5. **Scan** a card or use a photo. Recognition runs on the phone, and the card pops up exactly as it would from Search.
6. Before you add anything, MTGBox says whether the card is already in a binder, list or deck, and which printing.
7. In a deck, open **Legality & bracket**. MTGBox checks the Commander rules and gives the bracket with the cards that decided it.
8. **Profile → Reference price** changes what lists and totals use, including Taiwan dollars. Your tabs stay exactly where you left them.

## What it does

| Area | Details |
|---|---|
| Search | Ten closest names as you type, ranked over the whole catalog, so transpositions and word order don't matter. Every paper printing expanded into Normal, Foil and Etched variations, each priced separately. |
| Collection | Binders for owned cards and lists for wants, totals, filters, sorting, an eye to view and a pencil to modify each copy. |
| Decks | Commander, main deck and maybeboard, mana curve, missing cards against your binders, legality and bracket. |
| Scan | Live camera or photo, title recognition on-device, then the standard card popup. |
| Prices | TCGplayer market, low and median, MTGGoldfish, Card Kingdom and its buylist, Dragon Shield, and Cardmarket in euros. Links only; there's no cart. |
| Interop | ManaBox whole-collection CSV in and out, with binders, foil, condition and language, plus text decklists. |

## Commander rules, December 2026

MTGBox follows Wizards' December 14, 2026 brackets update, which plenty of tools still haven't caught up with. Bracket 2 is Battlecruiser rather than Core, 3 is Clash, 4 is High-Power, and 5 is Unlimited with cEDH inside it.

| Bracket | Game Changers | Also |
|---|---|---|
| 1 Exhibition | none | theme first; otherwise the same limits as 2 |
| 2 Battlecruiser | none | one intentional extra turn at most |
| 3 Clash | up to 3, no permanent fast mana | no two-card combos, no mass land denial |
| 4 High-Power | up to 6, at most 3 permanent fast mana | combos allowed, mass land denial isn't |
| 5 Unlimited | no limit | no deck restrictions |

The checker uses all 59 Game Changers in their five categories, Scryfall's oracle tags for mass land denial and extra turns, Commander Spellbook's two-card combos, and live Scryfall legality. Griselbrand and Sylvan Primordial therefore read as legal Game Changers, because that's what they are now. Wizards treats intent as the real test, so MTGBox reports the lowest bracket a list fits and names the cards behind the answer.

Legality itself covers exactly 100 cards, singleton (with basic lands and cards like Rat Colony and Nazgûl handled), colour identity, the ban list, and who's allowed to lead a deck under rule 903.3, including legendary Vehicles, Spacecraft with a power and toughness box, partners, Backgrounds and Doctor's companions.

## How prices stay free and current

Scryfall and Card Kingdom publish bulk data. TCGplayer, MTGGoldfish and Dragon Shield don't offer a live public API that a browser may read, since none of them send CORS headers. A daily job in [`.github/workflows/data.yml`](.github/workflows/data.yml) therefore reads each source once, joins everything onto Scryfall printings, and writes shards under `data/prices/`. All versions of a card share a shard, so opening a card costs one small file. If a source comes back nearly empty, the job refuses to publish and yesterday's prices stay up.

Dragon Shield deserves a note, because it publishes no price of its own. Its app defaults to TCGplayer with `priceField: market`, so MTGBox shows that figure under Dragon Shield's name and links to its card page. Labelling it as an independent quote would be a lie.

## Trade-offs

- **Cloud storage.** GitHub was the only free cloud reachable without creating and verifying a new account. The upside is real: your data is readable JSON that you own, with no server of mine in the middle. The cost is a token instead of a password, and last-writer-wins if you edit two devices at the same moment.
- **Prices are daily, not live.** That's the price of having TCGplayer low, Goldfish and Card Kingdom at all without a paid API or a proxy server. Scryfall card data stays live.
- **The scanner reads titles.** It identifies the card reliably and then asks you to pick the printing and foil, where ManaBox's native scanner recognises artwork. I checked raw crops against thresholding on real card images; thresholding destroyed the serif strokes, so the app doesn't do it.
- **Bracket is a floor.** A tightly tuned deck can belong higher than its restrictions suggest.

## Develop

```bash
python3 -m http.server 4173     # serve it
node tests/unit.mjs             # fuzzy search, legality, brackets, ManaBox round-trip
node tests/e2e.mjs              # iPhone viewport, live Scryfall and OCR
python3 scripts/build_data.py   # refresh prices and Commander lists
```

The browser tests mock only GitHub, since a test shouldn't write to anyone's account. They use a second browser context to prove another device picks up the same collection. I verified the real GitHub Gist create, read, patch and delete calls separately with a throwaway private file.

Unofficial. MTGBox isn't endorsed by Wizards of the Coast; card data and images come from Scryfall.
