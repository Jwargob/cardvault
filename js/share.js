// View-only links. Friends read a separate snapshot holding only card, finish and count (plus decks),
// so private details never leave your own records.
import { $, html, put, usd, plural, toast, copy, dialog } from './util.js';
import * as C from './cards.js';
import * as S from './store.js';
import { FINISH } from './card-dialog.js';

const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
const linkFor = id => location.href.split('#')[0] + '#view-' + id;
const SENT = 'cardvault-shared-';

function snapshot(o) {
  const m = new Map();
  for (const r of S.owned()) { const k = r.p + r.f; const e = m.get(k); if (e) e[2] += r.n; else m.set(k, [r.p, r.f, r.n]); }
  const cards = JSON.stringify([...m.values()].sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1)));
  const decks = JSON.stringify(o.decks ? S.decks().map(d => ({ name: d.name, leader: d.leader || '', cards: d.cards || {} })).sort((a, b) => (a.name < b.name ? -1 : 1)) : []);
  if (cards.length + decks.length > 950000) throw new Error('the collection is too large for one link');
  return { owner: S.sync.uid, title: o.title, prices: !!o.prices, cards, decks };
}
async function send(o, first) {
  const { f, fdb } = await S.fire(), data = snapshot(o), sig = JSON.stringify(data), key = SENT + o.id;
  if (!first && localStorage.getItem(key) === sig) return;
  // Updates never recreate a link: if it was stopped on another device, it stays stopped.
  await (first ? f.setDoc : f.updateDoc)(f.doc(fdb, 'shares', o.id), { ...data, at: Date.now() });
  localStorage.setItem(key, sig);
}
/** Keeps a live link current, once this device has everything from the others. */
export function startPublisher() {
  let t;
  const run = () => { const o = S.settings().share; if (o && S.sync.uid && S.sync.caughtUp && !S.sync.pending) send(o).catch(e => console.warn('Shared link not updated:', e.message)); };
  S.onChange(() => { clearTimeout(t); t = setTimeout(run, 6000); });
}

export function shareBox(el) {
  const o = S.settings().share;
  const why = e => (/permission/i.test(e.code + e.message) ? 'Firebase refused. Publish the new firestore.rules first (README, part 3).' : e.message);
  if (!S.sync.uid) return put(el, html`<h2>Share your collection</h2><p>${S.sync.on ? 'Sign in above to make a view-only link for friends.' : 'Turn on sync first, then you can make a view-only link for friends.'}</p>`);
  put(el, html`<h2>Share your collection</h2><p>${o ? 'Anyone with this link can look, and nobody can change anything.' : 'Make a link friends can use to browse your cards. They need no account and can’t change anything.'}</p>
  <div class="share">${o ? html`<label>View-only link<input id="sh-url" readonly value="${linkFor(o.id)}"></label>` : ''}
  <label>Title friends see<input id="sh-t" maxlength="60" value="${o?.title || 'My Magic collection'}"></label>
  <label class="check"><input type="checkbox" id="sh-d" ${!o || o.decks ? 'checked' : ''}> Include my decks</label><label class="check"><input type="checkbox" id="sh-p" ${o?.prices ? 'checked' : ''}> Show prices</label>
  <div class="row">${o ? html`<button class="go" id="sh-copy">Copy link</button><button id="sh-stop">Stop sharing</button>` : html`<button class="go" id="sh-go">Create a link</button>`}</div>
  <small>Storage locations, conditions and your sell list are never included.</small></div>`);
  const read = id => ({ id, title: $('#sh-t').value.trim() || 'My Magic collection', decks: $('#sh-d').checked ? 1 : 0, prices: $('#sh-p').checked ? 1 : 0 });
  if (o) {
    for (const id of ['sh-t', 'sh-d', 'sh-p']) $('#' + id).onchange = async () => { const n = read(o.id); try { await send(n); await S.setSettings({ share: n }); toast('Link updated'); } catch (e) { toast('Could not update the link: ' + why(e)); shareBox(el); } };
    $('#sh-copy').onclick = () => copy(linkFor(o.id));
    $('#sh-stop').onclick = async () => {
      try { const { f, fdb } = await S.fire(); await f.deleteDoc(f.doc(fdb, 'shares', o.id)); localStorage.removeItem(SENT + o.id); await S.setSettings({ share: null }); shareBox(el); toast('Sharing stopped. The old link no longer works.'); }
      catch (e) { toast('Still shared. Could not stop it: ' + why(e)); }
    };
  } else $('#sh-go').onclick = async e => {
    if (!S.sync.caughtUp) return toast('Still syncing. Try again in a moment.');
    e.target.disabled = true; const n = read(newId());
    // Remember the link first, so it can always be stopped even if this page closes midway.
    try { await S.setSettings({ share: n }); await send(n, true); shareBox(el); toast('Link created'); }
    catch (x) { await S.setSettings({ share: null }); shareBox(el); toast('Could not create the link: ' + why(x)); }
  };
}

// ---------- What friends see ----------
export function guestView(el, id) {
  let gone = false;
  const say = (h, p) => put(el, html`<div class="empty"><h1>${h}</h1><p>${p}</p></div>`);
  say('Opening the collection', 'One moment.');
  (async () => {
    if (!S.sync.on) return say('This link can’t open', 'Sharing is not set up on this copy of the app.');
    const { f, fdb } = await S.fire(), d = await f.getDoc(f.doc(fdb, 'shares', id));
    if (gone) return;
    if (!d.exists()) return say('This link has ended', 'The owner stopped sharing, or the address is incomplete.');
    show(el, d.data());
  })().catch(() => gone || say('Could not open the collection', 'Check your connection and reload the page.'));
  return () => { gone = true; el.onclick = null; };
}
function show(el, s) {
  const cards = JSON.parse(s.cards).map(([p, f, n]) => ({ p: C.printById(p), f, n: Math.max(1, Math.floor(+n) || 1) })).filter(x => x.p);
  const decks = JSON.parse(s.decks || '[]'), price = x => C.priceOf(x.p, x.f) || 0, total = cards.reduce((a, x) => a + x.n, 0);
  const st = { q: '', color: '', sort: 'name', page: 0 };
  document.title = s.title;
  put(el, html`<header class="head"><div><h1>${s.title}</h1><p>${plural(total, 'card')}${s.prices ? ', ' + usd(cards.reduce((a, x) => a + price(x) * x.n, 0)) : ''}. Updated ${new Date(s.at).toLocaleDateString()}. View only.</p></div></header>
  ${decks.length ? html`<h2>Decks</h2><div class="row">${decks.map((d, i) => html`<button data-deck="${i}">${d.name}</button>`)}</div><h2>Cards</h2>` : ''}
  <div class="batch"><label class="wide">Search<input id="g-q" type="search" placeholder="Name, set or type" autocomplete="off"></label>
  <label>Color<select id="g-color">${Object.entries({ '': 'Any', W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green', M: 'Multicolor', C: 'Colorless' }).map(([k, t]) => html`<option value="${k}">${t}</option>`)}</select></label>
  <label>Sort<select id="g-sort"><option value="name">Name</option><option value="set">Set</option>${s.prices ? html`<option value="value">Value</option>` : ''}</select></label></div>
  <div class="row"><span id="g-pg"></span></div><div id="g-out"></div>`);
  const size = innerWidth > 900 ? 18 : 9;
  const paint = () => {
    const q = st.q.toLowerCase(), l = cards.filter(({ p }) => (!q || p.name.toLowerCase().includes(q) || p.setName.toLowerCase().includes(q) || p.set === q || p.type.toLowerCase().includes(q)) && (!st.color || (st.color === 'M' ? p.colors.length > 1 : st.color === 'C' ? !p.colors : p.colors === st.color)))
      .sort({ name: (a, b) => a.p.name.localeCompare(b.p.name), set: (a, b) => a.p.set.localeCompare(b.p.set) || (parseInt(a.p.cn) || 0) - (parseInt(b.p.cn) || 0), value: (a, b) => price(b) - price(a) }[st.sort]);
    const pages = Math.max(1, Math.ceil(l.length / size)); st.page = Math.min(st.page, pages - 1);
    const now = l.slice(st.page * size, (st.page + 1) * size);
    put($('#g-pg'), html`<button data-go="-1" ${st.page ? '' : 'disabled'} aria-label="Previous page">‹</button> Page ${st.page + 1} of ${pages} <button data-go="1" ${st.page < pages - 1 ? '' : 'disabled'} aria-label="Next page">›</button>`);
    put($('#g-out'), l.length ? html`<div class="binder">${[0, 9].slice(0, size / 9).map(i => now.slice(i, i + 9)).filter(x => x.length).map(pg => html`<div class="page">${pg.map(x => html`<button class="pocket" data-id="${x.p.id}" data-f="${x.f}"><img loading="lazy" src="${C.image(x.p.id)}" alt="${x.p.name}" width="488" height="680">${s.prices ? html`<span>${usd(C.priceOf(x.p, x.f))}</span>` : ''}${x.n > 1 ? html`<b>×${x.n}</b>` : ''}${x.f !== 'n' ? html`<em>${FINISH[x.f] || ''}</em>` : ''}</button>`)}</div>`)}</div>` : html`<p class="empty">No cards match.</p>`);
  };
  $('#g-q').oninput = e => { st.q = e.target.value; st.page = 0; paint(); };
  for (const k of ['color', 'sort']) $('#g-' + k).onchange = e => { st[k] = e.target.value; st.page = 0; paint(); };
  el.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.go) { st.page += +b.dataset.go; paint(); }
    if (b.dataset.id) { const x = cards.find(c => c.p.id === b.dataset.id && c.f === b.dataset.f); dialog(html`<div class="detail"><img src="${C.image(x.p.id)}" alt="${x.p.name}" width="488" height="680"><div><h2>${x.p.name}</h2><p>${x.p.type}</p><p>${x.p.setName} (${x.p.set.toUpperCase()} #${x.p.cn}), ${x.p.year}</p><p>${plural(x.n, 'copy').replace('copys', 'copies')}, ${FINISH[x.f] || 'Normal'}</p>${s.prices ? html`<p class="price">${usd(C.priceOf(x.p, x.f))}</p>` : ''}</div></div>`); }
    if (b.dataset.deck) {
      const d = decks[b.dataset.deck], l = [...(d.leader ? [[d.leader, 1]] : []), ...Object.entries(d.cards)].map(([n, k]) => ({ c: C.findName(n), n: k })).filter(x => x.c);
      dialog(html`<h2>${d.name}</h2><p>${d.leader ? 'Commander: ' + d.leader + '. ' : ''}${plural(l.reduce((a, x) => a + x.n, 0), 'card')}.</p><div class="prints">${l.map(x => { const p = C.usualPrint(C.printsOf(x.c.o)); return html`<div><img loading="lazy" src="${C.image(p.id, 'small')}" alt="${x.c.name}" width="146" height="204"><small>${x.n > 1 ? x.n + '× ' : ''}${x.c.name}</small></div>`; })}</div>`);
    }
  };
  paint();
}
