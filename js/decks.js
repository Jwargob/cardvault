import { $, $$, html, put, usd, plural, toast, dialog, copy } from './util.js';
import * as C from './cards.js';
import { items, decks, putItems, edit, remove, restore } from './store.js';
import { rows, homeFor, deckHomes, BASICS } from './plan.js';

const FREE = 1 << 0; // commander bit in card.legal
const ROLES = [['Ramp', 1, 10], ['Card draw', 2, 10], ['Removal', 4, 8], ['Board wipes', 8, 3]];
const TYPES = ['Creature', 'Planeswalker', 'Battle', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Land'];
const typeOf = c => (/\bLand\b/.test(c.type) ? 'Land' : TYPES.find(t => c.type.includes(t)) || 'Other');
let only = true, role = 0, q = '';

/** name -> { have, free, slots } with cards in other built decks not counted as free. */
function stock(deckName) {
  const all = rows(), homes = deckHomes(all), m = new Map();
  for (const { r, p } of all) {
    const e = m.get(p.name) || m.set(p.name, { have: 0, free: 0, recs: [] }).get(p.name), h = homes.get(r.id);
    e.have += r.n; if (!h || h === 'Deck: ' + deckName) { e.free += r.n; e.recs.push({ r, p, at: r.loc || homeFor(p, r, homes) }); }
  }
  return m;
}
const cheapest = o => C.printsOf(o).flatMap(p => [p.usd, p.foil]).filter(x => x != null).sort((a, b) => a - b)[0];

export function deckView(el, id) {
  const d = id && items.get(id);
  return d ? one(el, d) : list(el);
}
function list(el) {
  const all = decks().sort((a, b) => b.u - a.u);
  put(el, html`<header class="head"><h1>Decks</h1><div class="row"><button class="go" id="new">New deck</button><button id="imp">Import a list</button></div></header>
  ${all.length ? html`<ul class="decks">${all.map(d => {
    const lead = d.leader && C.findName(d.leader), p = lead && C.usualPrint(C.printsOf(lead.o)), n = Object.values(d.cards || {}).reduce((a, b) => a + b, d.leader ? 1 : 0);
    return html`<li><a href="#deck-${d.id}">${p ? html`<img src="${C.image(p.id, 'small')}" alt="" width="146" height="204">` : ''}<b>${d.name}</b><small>${d.leader || 'No commander yet'}</small><small>${plural(n, 'card')}${d.built ? ', built' : ''}</small></a></li>`;
  })}</ul>` : html`<p class="empty">No decks yet. Start one from a commander, and the app will show which cards you already own for it.</p>`}`);
  $('#new').onclick = async () => { const [d] = await putItems([{ k: 'd', name: 'New deck', leader: '', cards: {}, built: 0, bracket: 3 }]); location.hash = 'deck-' + d.id; };
  $('#imp').onclick = () => {
    dialog(html`<h2>Import a list</h2><p>One card per line, such as “1 Sol Ring”. Exports from ManaBox, Moxfield and Archidekt work.</p><label>Deck name<input id="i-n" value="Imported deck"></label><label>Commander<input id="i-l" placeholder="Doran, Besieged by Time"></label><label>Cards<textarea id="i-t" rows="12"></textarea></label><button class="go" id="i-go">Import</button>`);
    $('#i-go').onclick = async () => {
      const { cards, bad } = parseList($('#i-t').value), lead = C.findName($('#i-l').value)?.name || '';
      delete cards[lead];
      const [d] = await putItems([{ k: 'd', name: $('#i-n').value || 'Imported deck', leader: lead, cards, built: 0, bracket: 3 }]);
      $('#dlg').close(); location.hash = 'deck-' + d.id;
      toast(bad.length ? `Imported. Not recognized: ${bad.slice(0, 4).join('; ')}` : 'Imported');
    };
  };
}
export function parseList(text) {
  const cards = {}, bad = [];
  for (let l of text.split(/\r?\n/)) {
    l = l.trim();
    if (!l || /^(\/\/|#|commander|deck|sideboard|maybeboard|companion|about|name )/i.test(l)) continue;
    const m = l.match(/^(?:(\d+)x?\s+)?(.+)$/i);
    const name = m[2].replace(/\s+\*?[FE]\*?$/, '').replace(/\s+[\[(][A-Z0-9]{2,6}[\])].*$/i, '').trim(), c = C.findName(name);
    if (c) cards[c.name] = (cards[c.name] || 0) + (+m[1] || 1); else bad.push(l);
  }
  return { cards, bad };
}

function one(el, d0) {
  const get = () => items.get(d0.id), paint = () => {
    const d = get(); if (!d) return (location.hash = 'decks');
    const lead = d.leader && C.findName(d.leader), own = stock(d.name);
    const cards = Object.entries(d.cards).map(([n, k]) => ({ ...C.findName(n), n: k, name: n })).filter(c => c.o !== undefined).sort((a, b) => a.cmc - b.cmc || a.name.localeCompare(b.name));
    const total = cards.reduce((s, c) => s + c.n, lead ? 1 : 0), spells = cards.filter(c => typeOf(c) !== 'Land');
    const everything = lead ? [{ ...lead, n: 1 }, ...cards] : cards;
    const missing = everything.map(c => ({ ...c, need: c.n - Math.min(c.n, own.get(c.name)?.free || 0) })).filter(c => c.need && !BASICS.test(c.type));
    const cost = missing.reduce((s, c) => s + (cheapest(c.o) || 0) * c.need, 0);
    const curve = Array(8).fill(0); spells.forEach(c => (curve[Math.min(7, Math.floor(c.cmc))] += c.n));
    const peak = Math.max(1, ...curve), changers = everything.filter(c => c.changer);
    const off = lead ? cards.filter(c => [...c.ci].some(x => !lead.ci.includes(x))) : [];
    const banned = everything.filter(c => !(c.legal & FREE)), dup = cards.filter(c => c.n > 1 && !BASICS.test(c.type) && !c.anyNumber);
    const limit = d.bracket <= 2 ? 0 : d.bracket === 3 ? 3 : Infinity;
    const notes = [
      total !== 100 && `${total} of 100 cards.`, !lead && 'No commander chosen.',
      off.length && `Outside your commander’s colors: ${off.map(c => c.name).join(', ')}.`, banned.length && `Not legal in Commander: ${banned.map(c => c.name).join(', ')}.`,
      dup.length && `More than one copy: ${dup.map(c => c.name).join(', ')}.`, changers.length > limit && `${changers.length} Game Changers. Bracket ${d.bracket} allows ${limit || 'none'}: ${changers.map(c => c.name).join(', ')}.`,
    ].filter(Boolean);
    const land = cards.filter(c => typeOf(c) === 'Land').reduce((s, c) => s + c.n, 0);
    const img = lead && C.usualPrint(C.printsOf(lead.o));
    put($('#deck'), html`
      <div class="lead">${img ? html`<img src="${C.image(img.id)}" alt="${lead.name}" width="488" height="680">` : ''}
        <div><p class="big">${total} <small>of 100</small></p>
        <p>${missing.length ? html`${plural(missing.reduce((s, c) => s + c.need, 0), 'card')} to buy, about ${usd(cost)} at the cheapest printings.` : 'You own every card in this deck.'}</p>
        ${notes.length ? html`<ul class="notes">${notes.map(n => html`<li>${n}</li>`)}</ul>` : html`<p>Legal for Commander.</p>`}</div></div>
      <div class="stats"><div><h3>Mana curve</h3><div class="curve">${curve.map((n, i) => html`<div><b>${n}</b><i style="height:${(n / peak) * 80}px"></i><span>${i === 7 ? '7+' : i}</span></div>`)}</div></div>
        <div><h3>Roles</h3>${[...ROLES.map(([t, bit, aim]) => [t, everything.reduce((s, c) => s + (c.roles & bit ? c.n : 0), 0), aim]), ['Lands', land, 36], ['Game Changers', changers.length, limit === Infinity ? null : limit]].map(([t, n, aim]) => html`<p class="bar"><span>${t}</span><i><u style="width:${aim ? Math.min(100, (100 * n) / aim) : n ? 100 : 0}%"></u></i><b>${n}${aim != null ? ' / ' + aim : ''}</b></p>`)}<small>Roles are read from rules text, so treat them as a guide.</small></div></div>
      ${[...TYPES, 'Other'].map(t => { const l = cards.filter(c => typeOf(c) === t); return l.length ? html`<h3>${t === 'Sorcery' ? 'Sorceries' : t === 'Other' ? t : t + 's'} (${l.reduce((s, c) => s + c.n, 0)})</h3><ul class="lines">${l.map(c => { const free = own.get(c.name)?.free || 0, have = own.get(c.name)?.have || 0; return html`<li><span class="qty"><button data-minus="${c.name}" aria-label="Remove one ${c.name}">−</button>${c.n}<button data-plus="${c.name}" aria-label="Add one ${c.name}">+</button></span><button class="link" data-show="${c.o}">${c.name}</button><small>${BASICS.test(c.type) ? '' : free >= c.n ? 'Owned' : have ? 'In another deck' : usd(cheapest(c.o))}</small></li>`; })}</ul>` : ''; })}`);
    pool();
  };
  const pool = () => {
    const d = get(), lead = d.leader && C.findName(d.leader), own = stock(d.name);
    const ok = c => (c.legal & FREE) && (!lead || [...c.ci].every(x => lead.ci.includes(x))) && (!role || c.roles & role) && !(c.name in d.cards) && c.name !== d.leader;
    let hits;
    if (only) {
      const seen = new Set(); hits = [];
      for (const [n, e] of own) { const c = C.findName(n); if (!c || !e.free || seen.has(c.o) || BASICS.test(c.type) || !ok(c) || (q && !n.toLowerCase().includes(q.toLowerCase()))) continue; seen.add(c.o); hits.push({ ...c, img: e.recs[0].p.id, at: e.recs[0].at, val: C.priceOf(e.recs[0].p, e.recs[0].r.f) || 0 }); }
      hits.sort((a, b) => b.val - a.val);
    } else hits = C.search(q, 40, ok).map(c => ({ ...c, img: C.usualPrint(C.printsOf(c.o)).id, at: own.has(c.name) ? 'Owned' : usd(cheapest(c.o)) }));
    put($('#pool'), hits.length ? hits.slice(0, 60).map(c => html`<button data-add="${c.name}"><img loading="lazy" src="${C.image(c.img, 'small')}" alt="${c.name}" width="146" height="204"><small>${c.at}</small></button>`) : html`<p class="hint">${only ? 'Nothing you own fits that yet. Scan more cards, or switch to all cards.' : 'Type at least two letters of a card name.'}</p>`);
  };
  put(el, html`<header class="head"><h1><a href="#decks">Decks</a> / <span id="d-title">${d0.name}</span></h1></header>
  <div class="batch"><label>Name<input id="k-n" value="${d0.name}"></label><label class="wide">Commander<input id="k-l" value="${d0.leader}" list="leaders" placeholder="Type a legendary creature" autocomplete="off"><datalist id="leaders"></datalist></label>
  <label>Bracket<select id="k-b">${[1, 2, 3, 4, 5].map(b => html`<option ${b === d0.bracket ? 'selected' : ''}>${b}</option>`)}</select></label></div>
  <div class="row"><button id="k-pick">Pull list</button><button id="k-buy">Copy missing cards</button><button id="k-copy">Copy deck list</button><button id="k-built" aria-pressed="${!!d0.built}">Built in paper</button><button id="k-del">Delete deck</button></div>
  <div class="build"><div id="deck"></div><aside><h2>Add cards</h2><div class="seg" role="group"><button data-own="1">Cards I own</button><button data-own="0">All cards</button></div>
  <label>Search<input id="k-q" type="search" autocomplete="off" value="${q}"></label><div class="chips"><button data-role="0">Any role</button>${ROLES.map(([t, b]) => html`<button data-role="${b}">${t}</button>`)}</div><div id="pool" class="pool"></div></aside></div>`);
  const press = () => { $$('[data-own]').forEach(b => b.setAttribute('aria-pressed', !!+b.dataset.own === only)); $$('[data-role]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.role === role)); };
  const upd = async c => { await edit(d0.id, c); paint(); };
  const count = (name, by) => { const c = { ...get().cards }; c[name] = (c[name] || 0) + by; if (c[name] <= 0) delete c[name]; return upd({ cards: c }); };
  $('#k-n').onchange = e => { $('#d-title').textContent = e.target.value; upd({ name: e.target.value || 'Untitled deck' }); };
  $('#k-l').oninput = e => put($('#leaders'), C.search(e.target.value, 12, c => c.canLead).map(c => html`<option value="${c.name}">`));
  $('#k-l').onchange = e => { const c = C.findName(e.target.value); if (e.target.value && !c) return toast('No card has that name'); const cards = { ...get().cards }; if (c) delete cards[c.name]; e.target.value = c?.name || ''; upd({ leader: c?.name || '', cards }); };
  $('#k-b').onchange = e => upd({ bracket: +e.target.value });
  $('#k-built').onclick = async e => { const b = get().built ? 0 : 1; e.target.setAttribute('aria-pressed', !!b); await upd({ built: b }); toast(b ? 'Its cards are now reserved for this deck' : 'Its cards are free for other decks'); };
  $('#k-del').onclick = async () => { const d = get(); await remove(d); location.hash = 'decks'; toast(`Deleted ${d.name}`, () => restore(d)); };
  const asText = () => { const d = get(); return [d.leader && '1 ' + d.leader, ...Object.entries(d.cards).map(([n, k]) => `${k} ${n}`)].filter(Boolean).join('\n'); };
  $('#k-copy').onclick = () => copy(asText());
  const short = () => { const d = get(), own = stock(d.name); return Object.entries({ ...d.cards, ...(d.leader ? { [d.leader]: 1 } : {}) }).map(([n, k]) => [n, k - Math.min(k, own.get(n)?.free || 0)]).filter(([n, k]) => k && !BASICS.test(C.findName(n)?.type)); };
  $('#k-buy').onclick = () => { const l = short(); l.length ? copy(l.map(([n, k]) => `${k} ${n}`).join('\n')) : toast('You own everything in this deck'); };
  $('#k-pick').onclick = () => {
    const d = get(), own = stock(d.name), at = new Map();
    for (const [n, k] of Object.entries({ ...d.cards, ...(d.leader ? { [d.leader]: 1 } : {}) })) {
      let left = k;
      for (const x of own.get(n)?.recs || []) { if (!left) break; const t = Math.min(left, x.r.n); left -= t; (at.get(x.at) || at.set(x.at, []).get(x.at)).push(`${t > 1 ? t + '× ' : ''}${n} (${x.p.set.toUpperCase()} ${x.p.cn})`); }
    }
    dialog(html`<h2>Pull list for ${d.name}</h2><p>Grouped by location, in filing order, so you go through each box once.</p>${at.size ? [...at].sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true })).map(([w, l]) => html`<h3>${w}</h3><ul class="ticks">${l.sort().map(t => html`<li><label><input type="checkbox"> ${t}</label></li>`)}</ul>`) : html`<p>None of these cards are in your collection yet.</p>`}`);
  };
  $('#k-q').oninput = e => { q = e.target.value; pool(); };
  el.onclick = e => {
    const b = e.target.closest('button'); if (!b) return; const s = b.dataset;
    if (s.own) { only = !!+s.own; press(); pool(); } else if (s.role) { role = +s.role; press(); pool(); }
    else if (s.add) count(s.add, 1); else if (s.plus) count(s.plus, 1); else if (s.minus) count(s.minus, -1);
    else if (s.show) { const p = C.usualPrint(C.printsOf(+s.show)); dialog(html`<img class="solo" src="${C.image(p.id)}" alt="${p.name}" width="488" height="680">`); }
  };
  press(); paint();
  return () => (el.onclick = null);
}
