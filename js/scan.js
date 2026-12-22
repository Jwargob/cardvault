import { $, $$, html, put, usd, plural, toast, uid } from './util.js';
import * as C from './cards.js';
import { items, putItems, edit, remove, restore, settings } from './store.js';
import { homeFor } from './plan.js';
import { readStrip, choosePrint } from './ocr.js';
import { openCard, CONDITIONS, FINISH } from './card-dialog.js';

let worker, ready = false, busy = false, stream, video, timer, root, wake, frameNo = 0, live = false, starting = null;
const waiting = new Map();
let batch = { f: 'n', c: 'NM', sets: '', mode: 'one' };
let session = []; // record ids, newest first
let seen = { o: -1, n: 0 }, last = { o: -1, gone: true, away: 0 };

function startWorker() {
  return (starting ??= new Promise((ok, no) => {
    worker = new Worker(new URL('./scan-worker.js', import.meta.url), { type: 'module' });
    worker.onerror = e => { starting = null; no(new Error(e.message || 'Scanner could not start')); };
    worker.onmessage = ({ data }) => {
      if (data.type === 'ready') { ready = true; ok(); return; }
      const w = waiting.get(data.id); waiting.delete(data.id);
      if (data.type === 'error') { if (w) w.no(new Error(data.message)); else { starting = null; no(new Error(data.message)); } }
      else w?.ok(data.hits);
    };
    worker.postMessage({ type: 'start', hashes: C.hashes, groupOracle: C.groupOracle });
  }));
}
const look = (img, many, guide) => new Promise((ok, no) => {
  const id = ++frameNo; waiting.set(id, { ok, no });
  worker.postMessage({ type: 'frame', id, data: img.data.buffer, w: img.width, h: img.height, many, guide }, [img.data.buffer]);
});
const cnv = document.createElement('canvas');
function grab(src, w, h, max) {
  const k = Math.min(1, max / Math.max(w, h));
  cnv.width = Math.round(w * k); cnv.height = Math.round(h * k);
  const x = cnv.getContext('2d', { willReadFrequently: true });
  x.drawImage(src, 0, 0, cnv.width, cnv.height);
  return x.getImageData(0, 0, cnv.width, cnv.height);
}
// The outline drawn on screen, used when the card's own edge can't be seen.
function guideFor(w, h) {
  const gh = Math.min(h * 0.86, w * 0.86 * 1.397), gw = gh / 1.397, x = (w - gw) / 2, y = (h - gh) / 2;
  return [{ x, y }, { x: x + gw, y }, { x: x + gw, y: y + gh }, { x, y: y + gh }];
}

/** Turn a match into a printing: narrow by look, then by your set list, then by the printed code. */
function printings(hit) {
  const o = C.groupOracle[hit.g];
  let list = hit.near.filter(n => C.groupOracle[n.g] === o && n.d <= hit.d + 10).flatMap(n => C.printsOfGroup(n.g));
  const only = batch.sets.toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (only.length) {
    const alike = list.filter(p => only.includes(p.set)), any = C.printsOf(o).filter(p => only.includes(p.set));
    if (alike.length) list = alike; else if (any.length) list = any;
  }
  return list;
}
const fits = (p, f) => (f === 'n' && !(p.fin & 1) ? (p.fin & 2 ? 'f' : 'e') : f !== 'n' && !(p.fin & 6) ? 'n' : f);

async function commit(hits) {
  const recs = [], ask = [];
  for (const h of hits) {
    const opts = printings(h), p = C.usualPrint(opts), id = uid();
    recs.push({ id, k: 'c', p: p.id, f: fits(p, batch.f), c: batch.c, n: 1, loc: '', chk: opts.length > 1 ? 1 : 0, sell: 0, t: Date.now() + recs.length });
    if (opts.length > 1 && h.strip) ask.push({ id, opts, strip: h.strip });
  }
  await putItems(recs);
  session.unshift(...recs.map(r => r.id).reverse());
  beep(recs.length > 1 ? 880 : 660); navigator.vibrate?.(40); draw();
  for (const a of ask) {
    readStrip(a.strip).then(text => {
      const p = choosePrint(text, a.opts), r = items.get(a.id);
      // Leave it alone if you already changed it by hand.
      if (p && r?.chk) edit(a.id, { p: p.id, f: fits(p, r.f), chk: 0 }).then(draw);
    }).catch(() => {});
  }
}

let audio;
function beep(hz) {
  if (!settings().mute) try {
    audio ??= new AudioContext();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = hz; g.gain.setValueAtTime(0.08, audio.currentTime); g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.14);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.15);
  } catch {}
}

async function tick() {
  clearTimeout(timer);
  if (!live) return;
  if (!busy && video?.readyState >= 2 && !document.hidden && !$('#dlg').open) {
    busy = true;
    try {
      const many = batch.mode === 'many';
      const img = grab(video, video.videoWidth, video.videoHeight, many ? 1280 : 1920), w = img.width, h = img.height;
      const hits = await look(img, many, many ? null : guideFor(w, h));
      if (live) {
        outline(hits, w, h, many);
        if (many) $('#count') && ($('#count').textContent = plural(hits.filter(x => x.sure).length, 'card') + ' in view');
        else await one(hits.find(x => x.sure));
      }
    } catch (e) { status('Scanner problem: ' + e.message); }
    busy = false;
  }
  timer = setTimeout(tick, batch.mode === 'many' ? 350 : 60);
}
async function one(hit) {
  const now = performance.now();
  if (!hit) { seen = { o: -1, n: 0 }; last.away ||= now; if (now - last.away > 500) last.gone = true; status(last.gone ? 'Ready for the next card' : ''); return; }
  const o = C.groupOracle[hit.g];
  seen = seen.o === o ? { o, n: seen.n + 1 } : { o, n: 1 };
  if (o === last.o && !last.gone) { last.away = 0; return status('Added. Swap in the next card'); }
  if (seen.n < 2) return; // must agree twice in a row
  last = { o, gone: false, away: 0 };
  await commit([hit]);
}
const status = t => { const e = $('#status'); if (e && e.textContent !== t) e.textContent = t; };

function outline(hits, w, h, many) {
  const c = $('#over'); if (!c) return;
  c.width = w; c.height = h;
  const x = c.getContext('2d'); x.lineWidth = Math.max(3, w / 260); x.lineJoin = 'round';
  const path = q => { x.beginPath(); q.forEach((p, i) => (i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y))); x.closePath(); };
  if (!many && !hits.some(k => k.sure)) { x.setLineDash([w / 60, w / 80]); x.strokeStyle = 'rgba(255,255,255,.75)'; path(guideFor(w, h)); x.stroke(); x.setLineDash([]); }
  for (const k of hits) {
    if (!k.sure) continue;
    path(k.quad); x.strokeStyle = '#ff6b3d'; x.stroke();
    if (many) {
      const s = Math.max(12, w / 70); x.font = `600 ${s}px sans-serif`;
      const n = C.card(C.groupOracle[k.g]).name, cx = (k.quad[0].x + k.quad[2].x) / 2, cy = (k.quad[0].y + k.quad[2].y) / 2, tw = x.measureText(n).width;
      x.fillStyle = 'rgba(29,17,33,.85)'; x.fillRect(cx - tw / 2 - 6, cy - s, tw + 12, s * 1.6); x.fillStyle = '#fff'; x.fillText(n, cx - tw / 2, cy + s * 0.2);
    }
  }
}

async function openCamera(id) {
  stopCamera();
  const say = t => put($('#cam-msg'), html`<p>${t}</p>`);
  $('#cam-msg').hidden = false;
  if (!navigator.mediaDevices?.getUserMedia) return say('This browser blocks the camera here. Open the app over https (or localhost).');
  say('Starting the camera and scanner. The first time downloads about 10 MB.');
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...(id ? { deviceId: { exact: id } } : { facingMode: { ideal: 'environment' } }), width: { ideal: 1920 }, height: { ideal: 1080 } } });
    if (!root?.isConnected) return s.getTracks().forEach(t => t.stop());
    stream = s; video = $('#cam'); video.srcObject = s; await video.play();
    const track = s.getVideoTracks()[0], can = track.getCapabilities?.() || {};
    if (can.focusMode?.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
    $('#torch').hidden = !can.torch;
    let lit = false; $('#torch').onclick = () => track.applyConstraints({ advanced: [{ torch: (lit = !lit) }] }).catch(() => toast('The light is not available'));
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
    put($('#which'), cams.map((d, i) => html`<option value="${d.deviceId}" ${d.deviceId === track.getSettings().deviceId ? 'selected' : ''}>${d.label || 'Camera ' + (i + 1)}</option>`));
    $('#which').hidden = cams.length < 2;
    await startWorker();
    if (!root?.isConnected) return stopCamera();
    $('#cam-msg').hidden = true; live = true;
    wake = await navigator.wakeLock?.request('screen').catch(() => null);
    tick();
  } catch (e) {
    say(e.name === 'NotAllowedError' ? 'Camera access was blocked. Allow it in your browser’s site settings, then press Start camera.' : e.name === 'NotFoundError' ? 'No camera found. Plug one in, or add photos instead.' : 'Could not start: ' + e.message);
  }
}
export function stopCamera() {
  live = false; clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()); stream = null; wake?.release?.(); wake = null;
}

async function snap() {
  if (!ready || !video?.videoWidth) return toast('Start the camera first');
  while (busy) await new Promise(r => setTimeout(r, 40));
  busy = true;
  try { await addAll(await look(grab(video, video.videoWidth, video.videoHeight, 2600), true)); } finally { busy = false; }
}
async function addAll(hits) {
  const sure = hits.filter(h => h.sure);
  if (!sure.length) return toast('No cards recognized. Leave a gap between cards and avoid glare.');
  await commit(sure);
  const ids = session.slice(0, sure.length);
  toast(`Added ${plural(sure.length, 'card')}`, () => undo(ids));
}
async function photos(files) {
  status('Reading photos');
  try {
    await startWorker();
    for (const f of files) { const b = await createImageBitmap(f); await addAll(await look(grab(b, b.width, b.height, 2600), true)); b.close(); }
  } catch (e) { toast('Could not read that photo: ' + e.message); }
  status('');
}
async function undo(ids) {
  const recs = ids.map(i => items.get(i)).filter(Boolean);
  await remove(recs); session = session.filter(i => !ids.includes(i)); draw();
  return recs;
}

function draw() {
  if (!root?.isConnected || !$('#feed')) return;
  const list = session.map(id => items.get(id)).filter(Boolean).map(r => ({ r, p: C.printById(r.p) })).filter(x => x.p);
  const n = list.reduce((s, x) => s + x.r.n, 0), v = list.reduce((s, x) => s + (C.priceOf(x.p, x.r.f) || 0) * x.r.n, 0);
  $('#tally').textContent = `${plural(n, 'card')} this session, ${usd(v)}`;
  const [a] = list;
  put($('#latest'), !a ? html`<p class="hint">Scanned cards appear here, with where to put each one.</p>` : html`
    <img src="${C.image(a.p.id, 'small')}" alt="" width="146" height="204">
    <div><h2>${a.p.name}</h2><p>${a.p.setName}, #${a.p.cn}${a.r.f !== 'n' ? ', ' + FINISH[a.r.f] : ''}</p>
    <p class="price">${usd(C.priceOf(a.p, a.r.f))}</p><p class="dest">${homeFor(a.p, a.r)}</p>
    ${a.r.chk ? html`<p class="chk">More than one printing looks like this. Check the set.</p>` : ''}
    <div class="row"><button data-act="plus">+1</button><button data-act="foil">${a.r.f === 'n' ? 'Foil' : 'Not foil'}</button><button data-act="edit">Edit</button><button data-act="undo">Undo</button></div></div>`);
  put($('#feed'), list.slice(1, 60).map(x => html`<li><button data-id="${x.r.id}"><span>${x.p.name}${x.r.n > 1 ? ' ×' + x.r.n : ''}</span><small>${x.p.set.toUpperCase()} ${x.p.cn}${x.r.f !== 'n' ? ' ' + FINISH[x.r.f] : ''}${x.r.chk ? ' · check printing' : ''}</small><b>${usd(C.priceOf(x.p, x.r.f))}</b></button></li>`));
}

export function scanView(el) {
  root = el; live = false;
  put(el, html`
  <section class="scan">
    <div class="stage">
      <div class="lens"><video id="cam" playsinline muted></video><canvas id="over"></canvas><div id="cam-msg"><button class="go" id="start">Start camera</button><p>Lay the card on a plain surface that contrasts with its border.</p></div></div>
      <p id="status" role="status"></p>
      <div class="row">
        <div class="seg" role="group" aria-label="How to scan"><button data-mode="one">One at a time</button><button data-mode="many">Whole layout</button></div>
        <button class="go" id="snap">Add all cards in view</button><span id="count"></span>
        <select id="which" aria-label="Camera" hidden></select><button id="torch" hidden>Light</button>
        <label class="btn">Add from photos<input type="file" id="files" accept="image/*" multiple hidden></label>
      </div>
      <div class="batch">
        <label>Finish<select id="b-f">${Object.entries(FINISH).map(([k, t]) => html`<option value="${k}">${t}</option>`)}</select></label>
        <label>Condition<select id="b-c">${CONDITIONS.map(c => html`<option>${c}</option>`)}</select></label>
        <label class="wide">Only these sets<input id="b-s" placeholder="Set codes, such as stx sta" autocomplete="off" autocapitalize="off"></label>
      </div>
      <label class="wide">Add by hand<input id="hand" type="search" placeholder="Card name, or set and number (stx 42)" autocomplete="off"></label><ul id="hand-hits" class="hits"></ul>
    </div>
    <div class="side"><p id="tally"></p><div id="latest"></div><ul id="feed" class="feed"></ul></div>
  </section>`);
  const mode = m => {
    batch.mode = m; $$('[data-mode]', el).forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === m));
    $('#snap').hidden = $('#count').hidden = m !== 'many'; seen = { o: -1, n: 0 }; $('#over').width = 1; status('');
  };
  $$('[data-mode]', el).forEach(b => (b.onclick = () => mode(b.dataset.mode))); mode(batch.mode);
  $('#start').onclick = () => openCamera(); $('#snap').onclick = snap;
  $('#which').onchange = e => openCamera(e.target.value);
  $('#files').onchange = e => { photos([...e.target.files]); e.target.value = ''; };
  for (const k of ['f', 'c']) { $('#b-' + k).value = batch[k]; $('#b-' + k).onchange = e => (batch[k] = e.target.value); }
  $('#b-s').value = batch.sets; $('#b-s').oninput = e => (batch.sets = e.target.value);
  $('#hand').oninput = e => {
    const hits = C.search(e.target.value, 8);
    put($('#hand-hits'), hits.map(c => html`<li><button data-o="${c.o}" data-pick="${c.pick || ''}">${c.name}<small>${c.type}</small></button></li>`));
  };
  $('#hand-hits').onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    const all = C.printsOf(+b.dataset.o), only = batch.sets.toLowerCase().split(/[\s,]+/), set = all.filter(p => only.includes(p.set));
    const p = b.dataset.pick ? C.printById(b.dataset.pick) : C.usualPrint(set.length ? set : all);
    const [r] = await putItems([{ k: 'c', p: p.id, f: fits(p, batch.f), c: batch.c, n: 1, loc: '', chk: !b.dataset.pick && (set.length || all.length) > 1 ? 1 : 0, sell: 0 }]);
    session.unshift(r.id); $('#hand').value = ''; put($('#hand-hits'), ''); $('#hand').focus(); draw();
  };
  $('#latest').onclick = async e => {
    const act = e.target.dataset.act, r = items.get(session.find(i => items.has(i))); if (!act || !r) return;
    if (act === 'plus') { await edit(r.id, { n: r.n + 1 }); draw(); }
    if (act === 'foil') { const p = C.printById(r.p); await edit(r.id, { f: r.f === 'n' ? (p.fin & 2 ? 'f' : p.fin & 4 ? 'e' : 'n') : p.fin & 1 ? 'n' : r.f }); draw(); }
    if (act === 'edit') openCard(r.id, draw);
    if (act === 'undo') { const gone = await undo([r.id]); toast('Removed', async () => { await restore(gone); session.unshift(r.id); draw(); }); }
  };
  $('#feed').onclick = e => { const b = e.target.closest('[data-id]'); if (b) openCard(b.dataset.id, draw); };
  draw();
  return stopCamera;
}
