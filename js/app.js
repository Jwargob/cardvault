import { $, $$, html, put, usd, plural, toast, dialog, save, copy, csvRows, csvCell } from './util.js';
import * as C from './cards.js';
import * as S from './store.js';
import { rows, makePlan, prefs, moves } from './plan.js';
import { scanView } from './scan.js';
import { deckView } from './decks.js';
import { openCard, FINISH } from './card-dialog.js';
import { shareBox, guestView, startPublisher } from './share.js';

const main = $('#main');
let leave, refresh = null;

// ---------- Cards: list and binder ----------
const f = { q: '', color: '', rarity: '', show: '', sort: 'value', as: innerWidth > 700 ? 'binder' : 'list', page: 0 };
const val = x => (C.priceOf(x.p, x.r.f) || 0) * x.r.n;
const SHOW = { '': 'All cards', chk: 'Printing to check', sell: 'Sell list', foil: 'Foils', dear: 'Worth $5 or more', nohome: 'Not put away yet' };
function filtered(all) {
  const q = f.q.toLowerCase();
  const l = all.filter(({ r, p }) => (!q || p.name.toLowerCase().includes(q) || p.setName.toLowerCase().includes(q) || p.set === q || p.type.toLowerCase().includes(q))
    && (!f.color || (f.color === 'M' ? p.colors.length > 1 : f.color === 'C' ? !p.colors : p.colors === f.color)) && (!f.rarity || p.rarity === f.rarity)
    && (!f.show || (f.show === 'chk' ? r.chk : f.show === 'sell' ? r.sell : f.show === 'foil' ? r.f !== 'n' : f.show === 'dear' ? (C.priceOf(p, r.f) || 0) >= 5 : !r.loc)));
  // Printing checks come with the costliest possible mix-ups first.
  const spread = x => { const v = C.printsOf(x.p.o).map(p => C.priceOf(p, x.r.f)).filter(n => n != null); return v.length ? Math.max(...v) - Math.min(...v) : 0; };
  if (f.show === 'chk') { const m = new Map(l.map(x => [x, spread(x)])); return l.sort((a, b) => m.get(b) - m.get(a)); }
  const by = { value: (a, b) => (C.priceOf(b.p, b.r.f) || 0) - (C.priceOf(a.p, a.r.f) || 0), name: (a, b) => a.p.name.localeCompare(b.p.name), added: (a, b) => b.r.t - a.r.t, set: (a, b) => a.p.set.localeCompare(b.p.set) || (parseInt(a.p.cn) || 0) - (parseInt(b.p.cn) || 0) };
  return l.sort(by[f.sort]);
}
// Same printing, finish and condition show as one line.
function stack(l) {
  const m = new Map();
  for (const x of l) { const k = [x.r.p, x.r.f, x.r.c, x.r.chk, x.r.sell].join(); const e = m.get(k); if (e) { e.n += x.r.n; e.ids.push(x.r.id); } else m.set(k, { ...x, n: x.r.n, ids: [x.r.id] }); }
  return [...m.values()];
}
function cardsView(el) {
  put(el, html`<header class="head"><div><h1>Your cards</h1><p id="sum"></p></div><div class="row"><button id="c-in">Import</button><button id="c-out">Export</button></div></header>
  <div class="batch"><label class="wide">Search<input id="f-q" type="search" value="${f.q}" placeholder="Name, set or type" autocomplete="off"></label>
  ${pick('f-show', 'Show', SHOW, f.show)}${pick('f-color', 'Color', { '': 'Any', W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green', M: 'Multicolor', C: 'Colorless' }, f.color)}
  ${pick('f-rarity', 'Rarity', { '': 'Any', m: 'Mythic', r: 'Rare', u: 'Uncommon', c: 'Common' }, f.rarity)}${pick('f-sort', 'Sort', { value: 'Value', name: 'Name', set: 'Set', added: 'Newest' }, f.sort)}</div>
  <div class="row"><div class="seg" role="group"><button data-as="binder">Binder</button><button data-as="list">List</button></div><button id="sellall">Add these to sell list</button><span id="pg"></span></div><div id="out"></div>`);
  const paint = () => {
    const all = rows(), l = filtered(all), st = stack(l), size = f.as === 'binder' ? (innerWidth > 900 ? 18 : 9) : 60, pages = Math.max(1, Math.ceil(st.length / size));
    f.page = Math.min(f.page, pages - 1);
    const now = st.slice(f.page * size, (f.page + 1) * size), n = l.reduce((s, x) => s + x.r.n, 0);
    $('#sum').textContent = `${plural(n, 'card')}, ${usd(l.reduce((s, x) => s + val(x), 0))}${l.length < all.length ? ` (${plural(all.reduce((s, x) => s + x.r.n, 0), 'card')} in total)` : ''}`;
    $$('[data-as]').forEach(b => b.setAttribute('aria-pressed', b.dataset.as === f.as));
    $('#sellall').hidden = !st.length || f.show === 'sell';
    put($('#pg'), html`<button data-go="-1" ${f.page ? '' : 'disabled'} aria-label="Previous page">‹</button> Page ${f.page + 1} of ${pages} <button data-go="1" ${f.page < pages - 1 ? '' : 'disabled'} aria-label="Next page">›</button>`);
    if (!all.length) return put($('#out'), html`<p class="empty">Nothing here yet. <a href="#scan">Scan your first cards</a>, or import a ManaBox export.</p>`);
    if (!st.length) return put($('#out'), html`<p class="empty">No cards match those filters.</p>`);
    const cell = x => html`<button class="pocket" data-id="${x.r.id}"><img loading="lazy" src="${C.image(x.p.id)}" alt="${x.p.name}" width="488" height="680"><span>${usd(C.priceOf(x.p, x.r.f))}</span>${x.n > 1 ? html`<b>×${x.n}</b>` : ''}${x.r.f !== 'n' ? html`<em>${FINISH[x.r.f]}</em>` : ''}</button>`;
    put($('#out'), f.as === 'binder'
      ? html`<div class="binder">${[0, 9].slice(0, size / 9).map(i => html`<div class="page">${now.slice(i, i + 9).map(cell)}${Array(Math.max(0, 9 - now.slice(i, i + 9).length)).fill(html`<i class="pocket"></i>`)}</div>`)}</div>`
      : html`<ul class="list">${now.map(x => html`<li><button data-id="${x.r.id}"><img loading="lazy" src="${C.image(x.p.id, 'small')}" alt="" width="146" height="204"><span><b>${x.p.name}</b><small>${x.p.setName} #${x.p.cn}, ${x.r.c}${x.r.f !== 'n' ? ', ' + FINISH[x.r.f] : ''}${x.r.chk ? ' · check printing' : ''}</small></span><span class="n">×${x.n}</span><b>${usd(C.priceOf(x.p, x.r.f))}</b></button></li>`)}</ul>`);
  };
  for (const k of ['show', 'color', 'rarity', 'sort']) $('#f-' + k).onchange = e => { f[k] = e.target.value; f.page = 0; paint(); };
  $('#f-q').oninput = e => { f.q = e.target.value; f.page = 0; paint(); };
  $('#sellall').onclick = async () => { const ids = filtered(rows()).filter(x => !x.r.sell).map(x => x.r.id); await S.edit(ids, { sell: 1 }); toast(`Added to the sell list`, () => S.edit(ids.filter(i => S.items.has(i)), { sell: 0 }).then(paint)); paint(); };
  $('#c-in').onclick = () => importBox(paint); $('#c-out').onclick = exportBox;
  el.onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.id) openCard(b.dataset.id, paint); if (b.dataset.as) { f.as = b.dataset.as; f.page = 0; paint(); } if (b.dataset.go) { f.page += +b.dataset.go; paint(); } };
  const keys = e => { if ($('#dlg').open || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return; const g = { ArrowLeft: -1, ArrowRight: 1 }[e.key], b = g && $(`[data-go="${g}"]`); if (b && !b.disabled) b.click(); };
  addEventListener('keydown', keys); paint();
  refresh = paint;
  return () => { el.onclick = null; removeEventListener('keydown', keys); };
}
const pick = (id, label, opts, cur) => html`<label>${label}<select id="${id}">${Object.entries(opts).map(([k, t]) => html`<option value="${k}" ${k === cur ? 'selected' : ''}>${t}</option>`)}</select></label>`;

const COND = { NM: 'near_mint', LP: 'excellent', MP: 'good', HP: 'played', DMG: 'poor' };
const fromCond = s => { s = (s || '').toLowerCase().replace(/[ _-]+/g, ''); return /^(mint|nearmint|nm|m)$/.test(s) ? 'NM' : /^(excellent|lightplayed|lightlyplayed|lp|ex)$/.test(s) ? 'LP' : /^(good|moderatelyplayed|mp|gd)$/.test(s) ? 'MP' : /^(played|heavilyplayed|hp|pl)$/.test(s) ? 'HP' : /^(poor|damaged|dmg|po)$/.test(s) ? 'DMG' : 'NM'; };
function importBox(done) {
  dialog(html`<h2>Import cards</h2><p>Choose a CSV exported from ManaBox, Moxfield, Archidekt or this app. Importing adds to what is already here, so import each file once.</p><input type="file" id="im" accept=".csv,text/csv">`);
  $('#im').onchange = async e => {
    try {
      const [head, ...body] = csvRows(await e.target.files[0].text()), h = head.map(x => x.trim().toLowerCase());
      const col = (...n) => h.findIndex(x => n.includes(x)), at = { id: col('scryfall id', 'scryfall_id'), name: col('name', 'card name'), set: col('set code', 'edition', 'set', 'edition code'), cn: col('collector number', 'card number'), n: col('quantity', 'count', 'qty'), f: col('foil', 'finish', 'printing'), c: col('condition') };
      if (at.id < 0 && at.name < 0) throw new Error('it needs a Name or Scryfall ID column.');
      const recs = [], bad = [];
      for (const r of body) {
        let p = at.id >= 0 && C.printById(r[at.id]), chk = 0;
        if (!p && at.name >= 0) { const c = C.findName(r[at.name] || ''); if (c) { const all = C.printsOf(c.o), inSet = all.filter(x => x.set === (r[at.set] || '').toLowerCase()); p = inSet.find(x => x.cn === r[at.cn]) || C.usualPrint(inSet.length ? inSet : all); chk = p.cn !== r[at.cn] ? 1 : 0; } }
        if (!p) { bad.push(r[at.name] || r[at.id]); continue; }
        const x = (r[at.f] || '').toLowerCase();
        recs.push({ k: 'c', p: p.id, f: /etched/.test(x) ? 'e' : /^(foil|true|yes)$/.test(x) ? 'f' : 'n', c: fromCond(r[at.c]), n: Math.max(1, +r[at.n] || 1), loc: '', chk, sell: 0 });
      }
      const saved = await S.putItems(recs); $('#dlg').close(); done();
      const n = plural(recs.reduce((s, r) => s + r.n, 0), 'card');
      bad.length ? dialog(html`<h2>Imported ${n}</h2><p>${plural(bad.length, 'row')} could not be matched:</p><p>${bad.slice(0, 60).join(', ')}</p>`) : toast(`Imported ${n}`, () => S.remove(saved).then(done));
    } catch (err) { toast('Could not import that file: ' + err.message); }
  };
}
function exportBox() {
  dialog(html`<h2>Export</h2><div class="stackd"><button id="x-csv">Whole collection, for ManaBox (CSV)</button><button id="x-sell">Sell list, for ManaBox (CSV)</button><button id="x-tcg">Copy sell list as text (TCGplayer style)</button><button id="x-all">Full backup, decks included</button></div>`);
  const csv = l => [['Name', 'Set code', 'Set name', 'Collector number', 'Foil', 'Rarity', 'Quantity', 'Scryfall ID', 'Condition', 'Language', 'Market price'], ...stack(l).map(x => [x.p.name, x.p.set.toUpperCase(), x.p.setName, x.p.cn, { n: 'normal', f: 'foil', e: 'etched' }[x.r.f], { c: 'common', u: 'uncommon', r: 'rare', m: 'mythic' }[x.p.rarity] || x.p.rarity, x.n, x.p.id, COND[x.r.c], 'en', C.priceOf(x.p, x.r.f) ?? ''])].map(r => r.map(csvCell).join(',')).join('\r\n');
  const day = new Date().toLocaleDateString('en-CA'), sell = () => rows().filter(x => x.r.sell);
  $('#x-csv').onclick = () => save(`cards-${day}.csv`, csv(rows()), 'text/csv');
  $('#x-sell').onclick = () => (sell().length ? save(`sell-list-${day}.csv`, csv(sell()), 'text/csv') : toast('Your sell list is empty'));
  $('#x-tcg').onclick = () => (sell().length ? copy(stack(sell()).map(x => `${x.n} ${x.p.name} [${x.p.set.toUpperCase()}] ${x.p.cn}`).join('\n')) : toast('Your sell list is empty'));
  $('#x-all').onclick = () => save(`cardvault-backup-${day}.json`, S.backup(), 'application/json');
}

// ---------- Storage ----------
function storageView(el) {
  const paint = () => {
    const all = rows(), cfg = prefs(), locked = S.settings().plan, fresh = makePlan(all, cfg), plan = locked || fresh;
    const zones = Object.entries(fresh.zones).sort((a, b) => b[1] - a[1]), mv = locked ? moves(all) : [], left = mv.reduce((s, [, l]) => s + l.reduce((a, x) => a + x.r.n, 0), 0);
    const n = all.reduce((s, x) => s + x.r.n, 0);
    const tip = { 'Top loaders': 'Penny sleeve plus top loader, standing in a small box.', 'Value binder': null, Tokens: 'One divider at the back of the last box.', 'Basic lands': 'One small box, split by the five types. Pull from here for every deck.' };
    const live = {}; if (locked) for (const x of all) { live[x.r.loc] = (live[x.r.loc] || 0) + x.r.n; }
    put(el, html`<header class="head"><div><h1>Where everything goes</h1><p>${!n ? 'Scan some cards and a plan built from them appears here.' : locked ? `Plan in use since ${new Date(plan.at).toLocaleDateString()}.` : `A suggestion for your ${plural(n, 'card')}. It updates as you scan until you start using it.`}</p></div>
      ${n ? html`<div class="row">${locked ? html`<button id="p-new">Make a new plan</button>` : html`<button class="go" id="p-use">Use this plan</button>`}</div>` : ''}</header>
    <div class="batch"><label>Binder from ($)<input id="s-binder" type="number" min="1" value="${cfg.binder}"></label><label>Top loader from ($)<input id="s-top" type="number" min="1" value="${cfg.top}"></label><label>Cards per box<input id="s-box" type="number" min="100" step="50" value="${cfg.box}"></label>
    ${pick('s-scheme', 'Sort main boxes by', { auto: 'Best fit', color: 'Color, type, name', set: 'Set and number' }, cfg.scheme)}</div>
    ${!n ? '' : html`<p class="why">${cfg.scheme === 'auto' || locked ? plan.why : fresh.why}</p>
    <div class="zones">${zones.map(([z, c]) => html`<div><b>${c.toLocaleString()}</b><span>${z}</span><small>${tip[z] ?? (z === 'Value binder' ? `${Math.ceil(c / 9)} nine-pocket pages, side-loading, filed by color then name.` : 'Kept together in its deck box.')}</small></div>`)}</div>
    ${plan.sections.some(s => s.n) ? html`<h2>Main boxes</h2><div class="boxes">${[...new Set(plan.sections.map(s => s.box))].map(b => { const l = plan.sections.filter(s => s.box === b && s.n), sum = l.reduce((a, s) => a + s.n, 0); return html`<section><h3>Box ${b}<small>${sum} of ${cfg.box}</small></h3><ol>${l.map(s => html`<li><span>${s.label}</span><b>${s.n}</b></li>`)}</ol></section>`; })}</div>
    ${locked ? '' : html`<h2>Quickest way to sort</h2><ol class="steps"><li>As you scan, drop each card in the pile named on the scan screen. That does the first sort for you.</li><li>Take one ${fresh.scheme === 'set' ? 'set' : 'color'} pile at a time and split it by the dividers above.</li><li>Put each divider's cards in ${fresh.scheme === 'set' ? 'number' : 'name'} order last, and only if you want to. A ${cfg.tab}-card section is quick to flip through.</li><li>Leave the last 15% of each box empty so new cards fit without reshuffling.</li></ol>`}` : ''}
    ${locked ? html`<h2>${left ? `${plural(left, 'card')} to put away` : 'Everything is put away'}</h2>${mv.map(([to, l], i) => html`<details><summary><span>${to}</span><b>${l.reduce((a, x) => a + x.r.n, 0)}</b></summary><button data-done="${i}">Mark all as put away here</button><ul class="cols">${l.slice().sort((a, b) => a.p.name.localeCompare(b.p.name)).map(x => html`<li>${x.p.name}${x.r.n > 1 ? ' ×' + x.r.n : ''} <small>${x.p.set.toUpperCase()}${x.r.loc ? ', now in ' + x.r.loc : ''}</small></li>`)}</ul></details>`)}` : ''}`}`);
    for (const k of ['binder', 'top', 'box']) $('#s-' + k).onchange = e => S.setSettings({ storage: { ...cfg, [k]: Math.max(1, +e.target.value || cfg[k]) } }).then(paint);
    $('#s-scheme').onchange = e => S.setSettings({ storage: { ...cfg, scheme: e.target.value }, ...(locked ? {} : { plan: null }) }).then(() => { paint(); if (locked) toast('Press “Make a new plan” to apply this'); });
    if ($('#p-use')) $('#p-use').onclick = () => S.setSettings({ plan: fresh }).then(() => { paint(); toast('Plan in use. The scan screen now names the exact box and divider.'); });
    if ($('#p-new')) $('#p-new').onclick = () => { const old = locked; S.setSettings({ plan: null }).then(() => { paint(); toast('Showing a new suggestion', () => S.setSettings({ plan: old }).then(paint)); }); };
    $$('[data-done]', el).forEach(b => (b.onclick = () => { const [to, l] = mv[b.dataset.done], old = l.map(x => x.r); S.edit(old.map(r => r.id), { loc: to }).then(() => { paint(); toast(`Filed in ${to}`, () => S.putItems(old).then(paint)); }); }));
  };
  paint(); refresh = null;
}

// ---------- Settings ----------
function settingsView(el) {
  const paint = () => { put(el, html`<header class="head"><h1>Settings</h1></header>
  <h2>Sync</h2><p id="sy">${S.sync.state}</p>
  ${!S.sync.on ? html`<p>To use the same collection on your phone and PC, follow part 2 of the README.</p>` : S.sync.user ? html`<p>Signed in as ${S.sync.user}.</p><button id="so">Sign out</button>` : html`<form id="si" class="batch"><label>Email<input id="e" type="email" autocomplete="username" required></label><label>Password<input id="pw" type="password" autocomplete="current-password" required></label><button class="go">Sign in</button></form>`}
  <div id="share"></div><h2>Sound</h2><label class="check"><input type="checkbox" id="mute" ${S.settings().mute ? '' : 'checked'}> Beep when a card is added</label>
  <h2>Card data</h2><p>Prices and cards as of ${new Date(C.built).toLocaleString()}. They refresh every day.</p>
  <h2>Backup</h2><div class="row"><button id="bk">Save a full backup</button><label class="btn">Restore a backup<input type="file" id="rs" accept=".json" hidden></label></div>
  <p class="fine">Card data and images come from Scryfall. Prices are market estimates, so check before you sell. Card Vault is unofficial Fan Content permitted under the Fan Content Policy. Not approved or endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.</p>`); shareBox($('#share')); };
  paint();
  let shown = S.sync.user; refresh = () => { if (shown !== S.sync.user) { shown = S.sync.user; paint(); } else if ($('#sy')) $('#sy').textContent = S.sync.state; };
  el.onclick = e => { if (e.target.id === 'so') S.signOut(); if (e.target.id === 'bk') save('cardvault-backup.json', S.backup(), 'application/json'); };
  el.onsubmit = async e => { e.preventDefault(); try { await S.signIn($('#e').value.trim(), $('#pw').value); } catch (x) { toast(/invalid|wrong|not-found/.test(x.code) ? 'That email and password do not match' : 'Could not sign in: ' + (x.message || x)); } };
  el.onchange = async e => {
    if (e.target.id === 'mute') S.setSettings({ mute: e.target.checked ? 0 : 1 });
    if (e.target.id === 'rs') try { toast(`Restored ${plural(await S.loadBackup(await e.target.files[0].text()), 'record')}`); } catch (x) { toast(x.message); }
  };
  return () => (el.onclick = el.onsubmit = el.onchange = null);
}

// ---------- Shell ----------
const VIEWS = { scan: scanView, cards: cardsView, storage: storageView, decks: deckView, options: settingsView };
function route() {
  const h = location.hash.slice(1), guest = h.match(/^view-([a-z0-9]{32})$/);
  document.body.classList.toggle('guest', !!guest);
  if (guest) { leave?.(); refresh = null; if ($('#dlg').open) $('#dlg').close(); leave = guestView(main, guest[1]); return; }
  const [name, id] = h.startsWith('deck-') ? ['decks', h.slice(5)] : [VIEWS[h] ? h : S.owned().length ? 'cards' : 'scan'];
  leave?.(); refresh = null; $('#dlg').open && $('#dlg').close();
  leave = VIEWS[name](main, id); scrollTo(0, 0);
  $$('nav a').forEach(a => (a.hash === '#' + name ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
}
S.onChange(() => { $('#sync').textContent = S.sync.on ? S.sync.state : ''; if (!$('#dlg').open && !/INPUT|SELECT/.test(document.activeElement?.tagName)) refresh?.(); });

try {
  await Promise.all([C.loadCards(n => ($('#load').textContent = `Loading card data, ${(n / 1e6).toFixed(1)} MB`)), S.openStore()]);
  addEventListener('hashchange', route); route(); startPublisher();
} catch (e) {
  put(main, e.message === 'no-index'
    ? html`<div class="empty"><h1>Card data isn't built yet</h1><p>On GitHub, open the Actions tab and wait for “Update cards and publish” to finish. The first run can take an hour or more. On your own PC, run <code>npm install</code> and then <code>npm run build</code>.</p></div>`
    : html`<div class="empty"><h1>Could not start</h1><p>${e.message}</p></div>`);
}
