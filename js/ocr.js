// Reads the tiny set code / collector number line to tell apart printings that share the same art.
let worker, waiting = Promise.resolve();
async function ready() {
  return (worker ??= (async () => {
    const T = await import('https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.esm.min.js');
    const w = await (T.createWorker || T.default.createWorker)('eng');
    await w.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/ ', tessedit_pageseg_mode: '6' });
    return w;
  })().catch(e => { worker = null; throw e; }));
}
function prepare({ data, w, h }) {
  const c = document.createElement('canvas'), k = 3; c.width = w * k; c.height = h * k;
  const t = document.createElement('canvas'); t.width = w; t.height = h;
  const im = new ImageData(new Uint8ClampedArray(data), w, h), d = im.data;
  const lum = new Uint8Array(w * h);
  for (let i = 0; i < lum.length; i++) lum[i] = 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2];
  const s = lum.slice().sort(), lo = s[(s.length * 0.05) | 0], hi = s[(s.length * 0.98) | 0], dark = s[s.length >> 1] < (lo + hi) / 2;
  for (let i = 0; i < lum.length; i++) {
    let v = Math.max(0, Math.min(255, (255 * (lum[i] - lo)) / Math.max(1, hi - lo)));
    if (dark) v = 255 - v; // black text on white reads best
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v;
  }
  t.getContext('2d').putImageData(im, 0, 0);
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(t, 0, 0, c.width, c.height);
  return c;
}
export const readStrip = strip => (waiting = waiting.catch(() => {}).then(async () => (await (await ready()).recognize(prepare(strip))).data.text));

// Letters and digits that small print makes look alike count as equal.
const same = s => s.toUpperCase().replace(/[OQD]/g, '0').replace(/[IL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2').replace(/G/g, '6');
/** Pick the one printing the text supports, or null if it doesn't settle it. */
export function choosePrint(text, options) {
  const words = same(text).split(/[^A-Z0-9]+/).filter(Boolean);
  const nums = words.map(w => w.replace(/^[A-Z]+/, '').replace(/^0+/, '')).filter(Boolean);
  const scored = options.map(p => {
    const code = same(p.set), cn = same(p.cn).replace(/^0+/, '');
    const hasSet = words.some(w => w === code || (w.length <= code.length + 3 && w.startsWith(code)));
    const hasNum = cn && nums.includes(cn);
    return { p, s: (hasSet ? 2 : 0) + (hasNum ? 2 : 0) };
  }).sort((a, b) => b.s - a.s);
  if (!scored[0]?.s || (scored[1] && scored[1].s === scored[0].s)) return null;
  return scored[0].p;
}
