export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = s => new Raw(s);
const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const part = v => (v == null || v === false ? '' : v instanceof Raw ? v.s : Array.isArray(v) ? v.map(part).join('') : esc(v));
/** Template tag: every value is escaped unless it is itself html`` or raw(). */
export const html = (s, ...v) => new Raw(s.reduce((o, t, i) => o + t + (i < v.length ? part(v[i]) : ''), ''));
export const put = (el, h) => { el.innerHTML = part(h); return el; };
export const usd = n => (n == null ? 'no price' : n >= 1000 ? '$' + Math.round(n).toLocaleString('en-US') : '$' + n.toFixed(2));
export const plural = (n, w) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

let toastT;
export function toast(msg, undo) {
  const t = $('#toast');
  put(t, html`<span>${msg}</span>${undo ? html`<button id="toast-undo">Undo</button>` : ''}`);
  t.hidden = false;
  if (undo) $('#toast-undo').onclick = () => { t.hidden = true; undo(); };
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), undo ? 7000 : 4000);
}
export function dialog(content) {
  const d = $('#dlg');
  put(d, html`<button class="x" aria-label="Close" id="dlg-x">×</button>${content}`);
  $('#dlg-x').onclick = () => d.close();
  d.onclick = e => { if (e.target === d) d.close(); };
  if (!d.open) d.showModal();
  return d;
}
export function save(name, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); }
  catch { dialog(html`<h2>Copy this</h2><textarea rows="14" readonly>${text}</textarea>`); }
}
export function csvRows(text) {
  const rows = []; let row = [], cell = '', q = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(x => x)) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some(x => x)) rows.push(row);
  return rows;
}
export const csvCell = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
