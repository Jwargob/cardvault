// Works out where cards should physically live, from what you actually own.
import { printById, priceOf, setName } from './cards.js';
import { owned, decks, settings } from './store.js';
import { plural } from './util.js';

export const DEFAULTS = { top: 50, binder: 5, box: 800, tab: 100, scheme: 'auto' };
export const prefs = () => ({ ...DEFAULTS, ...(settings().storage || {}) });
const COLOR = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green', M: 'Multicolor', C: 'Colorless', L: 'Lands' };
const KIND = { c: 'creatures', s: 'instants and sorceries', o: 'other' };
const ORDER = 'WUBRGMCL';
export const BASICS = /^Basic .*Land/;
const isToken = p => /^(Token|Emblem)|\bToken\b/.test(p.type);

const color = p => (/\bLand\b/.test(p.type) ? 'L' : p.colors.length > 1 ? 'M' : p.colors || 'C');
const kind = p => (/Creature/.test(p.type) ? 'c' : /Instant|Sorcery/.test(p.type) ? 's' : 'o');
const cnKey = p => String(parseInt(p.cn) || 0).padStart(5, '0');
const sortKey = p => p.name.toLowerCase();

/** One row per physical card record that still exists, with its printing attached. */
export const rows = () => owned().map(r => ({ r, p: printById(r.p) })).filter(x => x.p);

/** Special homes that depend on the card itself. Null means it belongs in the main boxes. */
function special(p, r, cfg) {
  const v = priceOf(p, r.f) || 0;
  // A card already filed stays put until its price falls well below the line, so small moves don't cause shuffling.
  const line = (at, name) => v >= at || (r.loc === name && v >= at * 0.7);
  if (line(cfg.top, 'Top loaders')) return 'Top loaders';
  if (line(cfg.binder, 'Value binder')) return 'Value binder';
  if (isToken(p)) return 'Tokens';
  if (BASICS.test(p.type)) return 'Basic lands';
  return null;
}

/** Which physical records are in decks marked as built. */
export function deckHomes(all = rows()) {
  const homes = new Map(), byName = new Map();
  for (const x of all) (byName.get(x.p.name) || byName.set(x.p.name, []).get(x.p.name)).push(x);
  for (const d of decks()) {
    if (!d.built) continue;
    const want = new Map(Object.entries(d.cards || {}));
    if (d.leader) want.set(d.leader, 1);
    for (const [name, n] of want) {
      let left = n;
      const at = 'Deck: ' + d.name;
      for (const x of (byName.get(name) || []).sort((a, b) => (b.r.loc === at) - (a.r.loc === at))) {
        if (!left) break;
        if (homes.has(x.r.id) || x.r.n > left) continue;
        homes.set(x.r.id, at); left -= x.r.n;
      }
    }
  }
  return homes;
}

const cap = s => s[0].toUpperCase() + s.slice(1);

/** Build a fresh plan: which sort to use, the dividers to make, and which box each goes in. */
export function makePlan(all = rows(), cfg = prefs()) {
  const homes = deckHomes(all), bulk = [], zones = {};
  for (const x of all) {
    const z = homes.get(x.r.id) || special(x.p, x.r, cfg);
    if (z) zones[z] = (zones[z] || 0) + x.r.n; else bulk.push(x);
  }
  const total = bulk.reduce((s, x) => s + x.r.n, 0);
  const setCount = {};
  for (const x of bulk) setCount[x.p.set] = (setCount[x.p.set] || 0) + x.r.n;
  const big = Object.values(setCount).sort((a, b) => b - a), top5 = big.slice(0, 5).reduce((a, b) => a + b, 0);
  const nSets = big.length, share = total ? Math.round((100 * top5) / total) : 0;
  let scheme = cfg.scheme, why;
  const setsFit = total && share >= 70 && nSets <= 15;
  if (scheme === 'auto') scheme = setsFit ? 'set' : 'color';
  why = setsFit
    ? `${share}% of your main-box cards come from just five sets, so filing by set and collector number means few dividers and quick lookups.`
    : `Your main-box cards are spread over ${plural(nSets, 'set')}, with only ${share}% in the biggest five. Filing by set would mean many thin sections. Color, then type, then name matches how you pull cards for a deck.`;

  const sections = [];
  const add = (key, list, label, keyOf) => {
    const n = list.reduce((s, x) => s + x.r.n, 0);
    if (!n) return;
    if (n <= cfg.tab * 1.3) return sections.push({ key, from: '', label, n });
    // Too thick for one divider: cut it at name or number boundaries into even parts.
    const s = list.slice().sort((a, b) => (keyOf(a.p) < keyOf(b.p) ? -1 : 1)), parts = Math.ceil(n / cfg.tab), cuts = [];
    let run = 0, last = '';
    for (const x of s) {
      const k = keyOf(x.p), c = scheme === 'set' ? k : k.replace(/[^a-z]/g, '').slice(0, 2);
      if (!cuts.length || (run >= (n / parts) * cuts.length && c > last)) cuts.push({ from: cuts.length ? c : '', n: 0 });
      cuts[cuts.length - 1].n += x.r.n; run += x.r.n; last = c;
    }
    cuts.forEach((c, i) => {
      const to = cuts[i + 1]?.from;
      const range = scheme === 'set' ? `from #${+c.from || 1}` : `${cap(c.from || 'a')} to ${to ? 'before ' + cap(to) : 'Z'}`;
      sections.push({ key, from: c.from, label: cuts.length > 1 ? `${label}, ${range}` : label, n: c.n });
    });
  };
  if (scheme === 'set') {
    const small = [];
    const by = Object.groupBy ? Object.groupBy(bulk, x => x.p.set) : bulk.reduce((m, x) => ((m[x.p.set] ??= []).push(x), m), {});
    Object.entries(by).sort((a, b) => a[1][0].p.year - b[1][0].p.year || (a[0] < b[0] ? -1 : 1))
      .forEach(([s, l]) => (setCount[s] < 15 ? small.push(...l) : add(s, l, setName(s), cnKey)));
    const n = small.reduce((s, x) => s + x.r.n, 0);
    sections.push({ key: '*', from: '', label: 'Small sets, by set name', n });
  } else {
    for (const c of ORDER) {
      const l = bulk.filter(x => color(x.p) === c), n = l.reduce((s, x) => s + x.r.n, 0);
      if (n <= cfg.tab * 1.3 || c === 'L') add(c, l, COLOR[c], sortKey);
      else for (const k of 'cso') add(c + k, l.filter(x => kind(x.p) === k), `${COLOR[c]} ${KIND[k]}`, sortKey);
    }
  }
  // Fill boxes in order, leaving 15% free so new cards fit without reshuffling.
  let box = 1, used = 0;
  for (const s of sections) {
    if (used && used + s.n > cfg.box * 0.85) { box++; used = 0; }
    s.box = box; used += s.n;
  }
  return { scheme, why, sections, zones, total, boxes: total ? box : 0, at: Date.now() };
}

const main = s => `Box ${s.box}: ${s.label}`;

/** Where a card should go, using the plan you locked in (or simple piles before that). */
export function homeFor(p, r, homes) {
  const cfg = prefs(), z = homes?.get(r.id) || special(p, r, cfg);
  if (z) return z;
  const plan = settings().plan;
  if (!plan) return COLOR[color(p)] + ' pile';
  const pick = (key, k) => plan.sections.filter(s => s.key === key && s.from <= k).pop();
  const s = plan.scheme === 'set'
    ? pick(p.set, cnKey(p)) || pick('*', '')
    : pick(color(p) + kind(p), sortKey(p).replace(/[^a-z]/g, '')) || pick(color(p), sortKey(p).replace(/[^a-z]/g, ''));
  return s ? main(s) : `Box ${plan.boxes || 1}: ${COLOR[color(p)]} (new section)`;
}
/** Records whose recorded place differs from where they should be. */
export function moves(all = rows()) {
  const homes = deckHomes(all), out = new Map();
  for (const x of all) {
    const to = homeFor(x.p, x.r, homes);
    if (x.r.loc !== to) (out.get(to) || out.set(to, []).get(to)).push(x);
  }
  return [...out].sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }));
}
