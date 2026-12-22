// The catalog of every printing, built by tools/build-index.mjs.
let D, byId = new Map(), byOracle = [], byName = new Map(), groupPrints = [], cachePrint = [];
export let groupOracle, hashes, built, formats = [], setList = [];

export async function loadCards(onBytes) {
  const r = await fetch('data/cards.json');
  if (!r.ok) throw new Error('no-index');
  const chunks = []; let n = 0;
  for (const rd = r.body.getReader(); ;) { const { done, value } = await rd.read(); if (done) break; chunks.push(value); onBytes?.(n += value.length); }
  D = JSON.parse(await new Blob(chunks).text());
  built = D.built; formats = D.formats;
  const hb = await fetch('data/hashes.bin');
  if (!hb.ok) throw new Error('no-index');
  hashes = new Uint32Array(await hb.arrayBuffer());
  groupOracle = new Int32Array(hashes.length / 10).fill(-1);
  D.oracle.forEach((o, i) => {
    byOracle.push([]);
    const k = o[0].toLowerCase(), isToken = /^(Basic )?(Token|Emblem)/.test(o[1]);
    if (!byName.has(k) || !isToken) byName.set(k, i);
    const front = k.split(' // ')[0];
    if (front !== k && !byName.has(front)) byName.set(front, i);
  });
  D.prints.forEach((p, i) => {
    byId.set(p[0], i); byOracle[p[1]].push(i);
    if (p[9] >= 0) { groupOracle[p[9]] = p[1]; (groupPrints[p[9]] ??= []).push(i); }
  });
  setList = Object.entries(D.sets).map(([code, [name, year]]) => ({ code, name, year })).sort((a, b) => b.year - a.year || a.name.localeCompare(b.name));
}

export function card(o) {
  const [name, type, cmc, ci, colors, cost, legal, roles, flags] = D.oracle[o];
  return { o, name, type, cmc, ci, colors, cost, legal, roles, changer: !!(flags & 1), anyNumber: !!(flags & 2), canLead: !!(flags & 4) || /Legendary.*Creature/.test(type) };
}
export function print(i) {
  if (cachePrint[i]) return cachePrint[i];
  const [id, o, set, cn, r, usd, foil, etched, fin, g, promo] = D.prints[i];
  return (cachePrint[i] = { ...card(o), i, id, set, cn, rarity: r, usd, foil, etched, fin, g, promo, setName: D.sets[set][0], year: +D.sets[set][1] });
}
export const printById = id => (byId.has(id) ? print(byId.get(id)) : null);
export const printsOf = o => byOracle[o].map(print);
export const printsOfGroup = g => (groupPrints[g] || []).map(print);
export const findName = n => { const o = byName.get(n.trim().toLowerCase()); return o === undefined ? null : card(o); };
export const setName = c => D.sets[c]?.[0] || c;
export const image = (id, size = 'normal') => `https://cards.scryfall.io/${size}/front/${id[0]}/${id[1]}/${id}.jpg`;
export const priceOf = (p, f = 'n') => (f === 'f' ? p.foil ?? p.etched : f === 'e' ? p.etched ?? p.foil : p.usd);

/** Name search: whole-name starts first, then word starts, then anywhere. */
export function search(q, limit = 30, ok = () => true) {
  q = q.trim().toLowerCase();
  if (q.length < 2) return [];
  const m = q.match(/^([a-z0-9]{3,6})\s+#?(\w+)$/);
  if (m && D.sets[m[1]]) {
    const hit = D.prints.findIndex(p => p[2] === m[1] && p[3].toLowerCase() === m[2]);
    if (hit >= 0 && ok(card(D.prints[hit][1]))) return [{ ...card(D.prints[hit][1]), pick: D.prints[hit][0] }];
  }
  const out = [[], [], []];
  for (let i = 0; i < D.oracle.length; i++) {
    const n = D.oracle[i][0].toLowerCase(), at = n.indexOf(q);
    if (at < 0) continue;
    const c = card(i);
    if (ok(c)) out[at === 0 ? 0 : /\W/.test(n[at - 1]) ? 1 : 2].push(c);
  }
  for (const l of out) l.sort((a, b) => a.name.length - b.name.length);
  return out.flat().slice(0, limit);
}
/** A sensible printing when only the name is known: newest regular one. */
export function usualPrint(list) {
  return list.slice().sort((a, b) => a.promo - b.promo || (b.fin & 1) - (a.fin & 1) || (b.usd != null) - (a.usd != null) || b.year - a.year || (a.usd ?? 1e9) - (b.usd ?? 1e9))[0];
}
