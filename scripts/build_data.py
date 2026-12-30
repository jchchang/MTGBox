#!/usr/bin/env python3
"""Build MTGBox's daily price + Commander-rules snapshot.

Why a snapshot at all: Scryfall and Card Kingdom publish bulk data, but
TCGplayer (market/low), MTGGoldfish and Dragon Shield have no public API
and send no CORS headers, so a browser on GitHub Pages cannot read them
live. This script reads each source once a day in GitHub Actions, joins
everything onto Scryfall printings, and writes small shards the phone can
load on demand. If any major source comes back nearly empty the script
exits without touching data/, so a bad night keeps yesterday's prices.

Sources
  Scryfall bulk default_cards   TCGplayer market (usd), Cardmarket (eur)
  Card Kingdom pricelist API    retail + buylist, normal and foil
  TCGplayer search              lowest and median listing per product
  MTGGoldfish All Cards pages   normal/foil/etched paper prices
  Scryfall oracle tags          mass land denial, extra turns
  Commander Spellbook           known two-card combos
Dragon Shield ships no price of its own: its app's default provider is
TCGplayer with priceField=market, which the app labels as such.
"""
import concurrent.futures as cf
import gzip
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache"
DATA = ROOT / "data"
UA = {"User-Agent": "MTGBox/1.0 (personal collection tool; daily snapshot)",
      "Accept": "application/json, text/html"}
GAME_CHANGERS = {  # Wizards, December 14, 2026 — 59 cards in five groups
    "Disruption": ["Aura Shards", "Braids, Cabal Minion", "Cyclonic Rift",
        "Drannith Magistrate", "Farewell", "Fierce Guardianship", "Force of Will",
        "Glacial Chasm", "Grand Arbiter Augustin IV", "Humility",
        "Narset, Parter of Veils", "Notion Thief", "Opposition Agent",
        "Orcish Bowmasters", "Teferi's Protection",
        "Tergrid, God of Fright // Tergrid's Lantern",
        "The Tabernacle at Pendrell Vale"],
    "Tutors": ["Crop Rotation", "Demonic Consultation", "Demonic Tutor",
        "Enlightened Tutor", "Entomb", "Gamble", "Gifts Ungiven", "Imperial Seal",
        "Intuition", "Mystical Tutor", "Natural Order", "Survival of the Fittest",
        "Tainted Pact", "Vampiric Tutor", "Worldly Tutor"],
    "Resource advantage": ["Bolas's Citadel", "Field of the Dead", "Griselbrand",
        "Jeska's Will", "Mana Drain", "Necropotence", "Rhystic Study",
        "Seedborn Muse", "Smothering Tithe", "Sylvan Primordial", "The One Ring"],
    "Permanent fast mana": ["Ancient Tomb", "Chrome Mox", "Gaea's Cradle",
        "Gemstone Caverns", "Grim Monolith", "Lion's Eye Diamond", "Mana Vault",
        "Mishra's Workshop", "Mox Amber", "Mox Diamond", "Mox Opal",
        "Serra's Sanctum"],
    "Combo pieces": ["Ad Nauseam", "Displacer Kitten", "Thassa's Oracle",
        "Underworld Breach"],
}


def fetch(url, data=None, headers=None, timeout=60, tries=3):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, data=data,
                                         headers={**UA, **(headers or {})})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001 - retry any transport error
            last = e
            if isinstance(e, urllib.error.HTTPError) and e.code == 404:
                raise
            time.sleep(2 * (i + 1))
    raise last


def cached(name, producer, max_age=20 * 3600):
    CACHE.mkdir(exist_ok=True)
    p = CACHE / name
    if p.exists() and time.time() - p.stat().st_mtime < max_age:
        print(f"cache {name}", flush=True)
        return json.loads(p.read_text())
    value = producer()
    p.write_text(json.dumps(value))
    return value


def scryfall_cards():
    meta = json.loads(fetch("https://api.scryfall.com/bulk-data/default-cards"))
    print("scryfall bulk", meta["jsonl_download_uri"], flush=True)
    raw = fetch(meta["jsonl_download_uri"], timeout=300)
    cards = []
    for line in gzip.decompress(raw).splitlines():
        c = json.loads(line)
        if "paper" not in (c.get("games") or []) or c.get("layout") in (
                "token", "double_faced_token", "emblem", "art_series"):
            continue
        cards.append({k: c.get(k) for k in (
            "id", "oracle_id", "name", "set", "collector_number",
            "tcgplayer_id", "tcgplayer_etched_id", "prices")})
    print("scryfall paper printings", len(cards), flush=True)
    return cards


def card_kingdom():
    d = json.loads(fetch("https://api.cardkingdom.com/api/pricelist", timeout=180))
    out = {}
    for x in d["data"]:
        sid = x.get("scryfall_id")
        if not sid:
            continue
        row = out.setdefault(sid, {})
        foil = str(x.get("is_foil")) == "true"
        suffix = "f" if foil else ""
        # Keep the first (regular) row if CK lists variants of one printing.
        if f"ck{suffix}" in row:
            continue
        row[f"ck{suffix}"] = float(x["price_retail"])
        row[f"ckb{suffix}"] = float(x["price_buy"])
        row[f"cku{suffix}"] = x["url"]
    print("card kingdom printings", len(out), "as of", d["meta"]["created_at"], flush=True)
    return out


def _tcg_request(body):
    return json.loads(fetch(
        "https://mp-search-api.tcgplayer.com/v1/search/request?q=&isList=false",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"}))


def _tcg_body(set_name, start, size=50):
    return {"algorithm": "salesrelbucket", "from": start, "size": size,
            "filters": {"term": {"productLineName": ["magic"],
                                 "setName": [set_name]},
                        "range": {}, "match": {}},
            "listingSearch": {"context": {"cart": {}},
                              "filters": {"term": {"sellerStatus": ["Live"],
                                                   "channelId": [0]},
                                          "range": {"quantity": {"gte": 1}},
                                          "exclude": {"channelExclusion": 0}}},
            "context": {"shippingCountry": "US", "userProfile": {}},
            "settings": {"useFuzzySearch": True, "didYouMean": {}},
            "sort": {"field": "product-name", "order": "asc"}}


def tcgplayer():
    """Lowest/median listing per product, paged 50 at a time by set."""
    probe = _tcg_request(_tcg_body("magic-2010-m10", 0, 1))
    sets = [(s["urlValue"], int(s["count"]))
            for s in probe["results"][0]["aggregations"]["setName"]]
    jobs = [(name, start) for name, n in sets
            for start in range(0, n, 50)]
    print(f"tcgplayer {len(sets)} sets, {len(jobs)} pages", flush=True)
    out, done = {}, 0

    def page(job):
        name, start = job
        try:
            d = _tcg_request(_tcg_body(name, start))
            return d["results"][0]["results"]
        except Exception as e:  # noqa: BLE001
            print("tcg page failed", job, e, flush=True)
            return []

    with cf.ThreadPoolExecutor(6) as ex:
        for rows in ex.map(page, jobs):
            done += 1
            if done % 500 == 0:
                print(f"tcgplayer {done}/{len(jobs)}", flush=True)
            for x in rows:
                pid = x.get("productId")
                if pid and (x.get("lowestPrice") or x.get("marketPrice")):
                    out[str(int(pid))] = [x.get("marketPrice"),
                                          x.get("lowestPrice"),
                                          x.get("medianPrice")]
    print("tcgplayer products", len(out), flush=True)
    return out


def _norm(name):
    return re.sub(r"[^a-z0-9]", "", name.lower().split(" // ")[0])


class _Cards(HTMLParser):
    def __init__(self):
        super().__init__()
        self.cards = []
        self.all_cards = None

    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        if tag == "a" and (d.get("href") or "").endswith("/All+Cards"):
            self.all_cards = d["href"]
        if d.get("data-react-class") == "CardsContainer":
            try:
                self.cards += json.loads(d["data-react-props"])["cards"]
            except (ValueError, KeyError):
                pass


def _goldfish_finish(c):
    # Goldfish calls etched copies foil and puts the distinction in the
    # subset; Scryfall treats etched as its own finish, and so must we.
    if "etched" in (c.get("subset_id") or ""):
        return "etched"
    return "foil" if c.get("foil") or c.get("finish") == "foil" else "nonfoil"


def goldfish(codes):
    print(f"goldfish {len(codes)} set pages", flush=True)
    out, done = {}, 0

    def one(code):
        try:
            html = fetch(f"https://www.mtggoldfish.com/sets/{code.upper()}",
                         timeout=30, tries=2).decode("utf-8", "ignore")
        except Exception:  # noqa: BLE001 - many promo sets simply 404
            return code, []
        p = _Cards()
        p.feed(html)
        # The set landing page is only the main regular subset. Its
        # All Cards sibling carries foils, etched and special treatments;
        # Judgment Safekeeper's foil simply doesn't exist on the former.
        if p.all_cards:
            try:
                html = fetch("https://www.mtggoldfish.com" + p.all_cards,
                             timeout=45, tries=2).decode("utf-8", "ignore")
                every = _Cards()
                every.feed(html)
                if every.cards:
                    return code, every.cards
            except Exception:  # noqa: BLE001 - main subset beats nothing
                pass
        return code, p.cards

    with cf.ThreadPoolExecutor(6) as ex:
        for code, cards in ex.map(one, codes):
            done += 1
            if done % 200 == 0:
                print(f"goldfish {done}/{len(codes)}", flush=True)
            for c in cards:
                paper = (c.get("prices") or {}).get("paper") or {}
                price = paper.get("current_price")
                if price is None or c.get("card_num") is None:
                    continue
                key = (f"{code}|{c['card_num']}|{_norm(c['display_name'])}"
                       f"|{_goldfish_finish(c)}")
                # A serialized or promo row can share a collector number;
                # prefer the ordinary treatment when both claim one key.
                rank = 2 if c.get("subset_id") == "serialized" else 0
                old = out.get(key)
                if old is None or rank < old[2]:
                    out[key] = [float(price),
                                (c.get("links") or {}).get("default", ""), rank]
    print("goldfish variations", len(out), flush=True)
    return out


def scryfall_names(query):
    names, url = [], ("https://api.scryfall.com/cards/search?"
                      + urllib.parse.urlencode({"q": query, "unique": "cards"}))
    while url:
        d = json.loads(fetch(url))
        names += [c["name"] for c in d["data"]]
        url = d.get("next_page") if d.get("has_more") else None
        time.sleep(0.12)
    return sorted(set(names))


def combos():
    out, offset = [], 0
    while True:
        q = urllib.parse.urlencode({"q": "cards=2", "limit": 100,
                                    "offset": offset})
        d = json.loads(fetch(
            f"https://backend.commanderspellbook.com/variants/?{q}", timeout=90))
        for v in d["results"]:
            names = [u["card"]["name"] for u in v["uses"]]
            # cards=2 already excludes combos that need a third card or a
            # template ("any Zombie"); includes points at the combo family.
            if (len(names) == 2 and not v.get("requires")
                    and v.get("status") == "OK"
                    and v.get("legalities", {}).get("commander")):
                out.append([names[0], names[1], v["id"]])
        if not d.get("next") or offset > 30000:
            break
        offset += 100
        if offset % 2000 == 0:
            print("combos", offset, len(out), flush=True)
    # One entry per unordered pair; Spellbook keeps many variants of a pair.
    seen, unique = set(), []
    for a, b, i in out:
        k = tuple(sorted((a, b)))
        if k not in seen:
            seen.add(k)
            unique.append([a, b, i])
    print("two-card combos", len(unique), flush=True)
    return unique


def main():
    cards = cached("scryfall.json", scryfall_cards)
    ck = cached("ck.json", card_kingdom)
    tcg = cached("tcg.json", tcgplayer)
    codes = sorted({c["set"] for c in cards})
    gf = cached("gf.json", lambda: goldfish(codes))
    for label, n, floor in (("scryfall", len(cards), 80000), ("ck", len(ck), 60000),
                            ("tcg", len(tcg), 60000), ("goldfish", len(gf), 40000)):
        if n < floor:
            sys.exit(f"refusing to publish: {label} only returned {n}")
    shards = {h: {} for h in "0123456789abcdef"}
    stats = {"printings": 0, "tcg_low": 0, "ck": 0, "goldfish": 0, "goldfishFoil": 0}
    for c in cards:
        p, row = c.get("prices") or {}, {}
        for src, dst in (("usd", "u"), ("usd_foil", "uf"), ("usd_etched", "ue"),
                         ("eur", "e"), ("eur_foil", "ef")):
            if p.get(src):
                row[dst] = float(p[src])
        t = tcg.get(str(c["tcgplayer_id"])) if c.get("tcgplayer_id") else None
        if t:
            if t[0]:
                row["tm"] = t[0]
            if t[1]:
                row["low"] = t[1]; stats["tcg_low"] += 1
            if t[2]:
                row["med"] = t[2]
        if c["id"] in ck:
            row.update(ck[c["id"]]); stats["ck"] += 1
        num = re.match(r"\d+", str(c["collector_number"]))
        if num:
            found = False
            for finish, suffix in (("nonfoil", ""), ("foil", "f"), ("etched", "e")):
                g = gf.get(f"{c['set']}|{int(num.group())}|{_norm(c['name'])}|{finish}")
                if g:
                    row[f"gf{suffix}"], row[f"gfu{suffix}"] = g[0], g[1]
                    found = True
                    if finish != "nonfoil":
                        stats["goldfishFoil"] += 1
            if found:
                stats["goldfish"] += 1
        if row and c.get("oracle_id"):
            shards[c["oracle_id"][0]][c["id"]] = row
            stats["printings"] += 1
    DATA.mkdir(exist_ok=True)
    (DATA / "prices").mkdir(exist_ok=True)
    for h, shard in shards.items():
        (DATA / "prices" / f"{h}.json").write_text(
            json.dumps(shard, separators=(",", ":")))
    gc_live = scryfall_names("is:gamechanger")
    known = {n for group in GAME_CHANGERS.values() for n in group}
    rules = {
        "updated": time.strftime("%Y-%m-%d"),
        "bracketsSource": "Wizards Commander Brackets Beta update, December 14, 2026",
        "gameChangers": GAME_CHANGERS,
        # Cards Wizards adds later show up here until someone categorises
        # them; the app still counts them, just without a category.
        "gameChangersUncategorised": sorted(set(gc_live) - known),
        "massLandDenial": scryfall_names("otag:mass-land-denial f:commander"),
        "extraTurns": scryfall_names("otag:extra-turn f:commander"),
        "combos": cached("combos.json", combos, max_age=7 * 24 * 3600),
        "priceStats": stats,
    }
    (DATA / "rules.json").write_text(json.dumps(rules, separators=(",", ":")))
    (DATA / "meta.json").write_text(json.dumps(
        {"updated": rules["updated"], "stats": stats}, indent=1))
    print("published", stats, "gc live", len(gc_live),
          "mld", len(rules["massLandDenial"]), "et", len(rules["extraTurns"]))


if __name__ == "__main__":
    main()
