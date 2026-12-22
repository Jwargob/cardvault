import { $, $$, html, put, usd, dialog, toast } from './util.js';
import * as C from './cards.js';
import { items, edit, remove, restore } from './store.js';
import { homeFor } from './plan.js';
export const CONDITIONS = ['NM', 'LP', 'MP', 'HP', 'DMG'];
export const FINISH = { n: 'Normal', f: 'Foil', e: 'Etched foil' };

/** View and correct one owned card. */
export function openCard(id, done = () => {}) {
  const r = items.get(id), p = r && C.printById(r.p);
  if (!p) return;
  const all = C.printsOf(p.o).sort((a, b) => b.year - a.year);
  const change = async c => { await edit(id, c); done(); openCard(id, done); };
  dialog(html`<div class="detail"><img src="${C.image(p.id)}" alt="${p.name}" width="488" height="680">
    <div><h2>${p.name}</h2><p>${p.type}</p><p>${p.setName} (${p.set.toUpperCase()} #${p.cn}), ${p.year}</p>
      <p class="price">${usd(C.priceOf(p, r.f))}</p><p>Goes in <b>${homeFor(p, r)}</b>${r.loc ? html`<br>Last filed in ${r.loc}` : ''}</p>
      ${r.chk ? html`<p class="chk">Several printings share this art. Pick the right one below, or <button id="d-ok" class="link">this one is right</button>.</p>` : ''}
      <div class="batch"><label>Copies<input id="d-n" type="number" min="1" value="${r.n}"></label>
      <label>Finish<select id="d-f">${Object.entries(FINISH).filter(([k]) => p.fin & { n: 1, f: 2, e: 4 }[k] || k === r.f).map(([k, t]) => html`<option value="${k}" ${k === r.f ? 'selected' : ''}>${t}</option>`)}</select></label>
      <label>Condition<select id="d-c">${CONDITIONS.map(c => html`<option ${c === r.c ? 'selected' : ''}>${c}</option>`)}</select></label></div>
      <div class="row"><button id="d-sell" aria-pressed="${!!r.sell}">${r.sell ? 'On sell list' : 'Add to sell list'}</button><button id="d-del">Delete</button><a href="https://scryfall.com/card/${p.set}/${encodeURIComponent(p.cn)}" target="_blank" rel="noopener">Open on Scryfall</a></div>
    </div></div>
    <h3>Printings (${all.length})</h3><div class="prints">${all.slice(0, 120).map(x => html`<button data-p="${x.id}" aria-pressed="${x.id === p.id}"><img loading="lazy" src="${C.image(x.id, 'small')}" alt="" width="146" height="204"><span>${x.set.toUpperCase()} ${x.cn}</span><small>${x.year} · ${usd(C.priceOf(x, r.f))}</small></button>`)}</div>`);
  $('#d-n').onchange = e => change({ n: Math.max(1, Math.floor(+e.target.value) || 1) });
  $('#d-f').onchange = e => change({ f: e.target.value });
  $('#d-c').onchange = e => change({ c: e.target.value });
  $('#d-sell').onclick = () => change({ sell: r.sell ? 0 : 1 });
  if ($('#d-ok')) $('#d-ok').onclick = () => change({ chk: 0 });
  $('#d-del').onclick = async () => { await remove(items.get(id)); $('#dlg').close(); done(); toast(`Deleted ${p.name}`, async () => { await restore(r); done(); }); };
  $$('[data-p]', $('#dlg')).forEach(b => (b.onclick = () => {
    const x = C.printById(b.dataset.p), bit = { n: 1, f: 2, e: 4 };
    change({ p: x.id, chk: 0, f: x.fin & bit[r.f] ? r.f : x.fin & 1 ? 'n' : x.fin & 2 ? 'f' : 'e' });
  }));
}
