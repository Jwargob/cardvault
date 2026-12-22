// Image fingerprint shared by the browser scanner and tools/build-index.mjs.
// Both sides MUST use this file: change it and you must rebuild the index.
// 320 bits per card = 255 brightness bits + 1 spare + 32 blue-ish + 32 red-ish bits.
export const HASH_VERSION = 1;
export const WORDS = 10;
const N = 32, L = 16;
const INSET = 0.035; // ignore the very edge, where detection is least exact

const COS = (() => {
  const c = new Float32Array(L * N);
  for (let k = 0; k < L; k++) for (let x = 0; x < N; x++) c[k * N + x] = Math.cos((Math.PI * k * (2 * x + 1)) / (2 * N));
  return c;
})();

// For each output cell: which source pixels it covers and by how much.
function spans(size) {
  const a = size * INSET, step = (size * (1 - 2 * INSET)) / N, out = [];
  for (let i = 0; i < N; i++) {
    const lo = a + i * step, hi = lo + step, s = Math.floor(lo), e = Math.min(size, Math.ceil(hi)), w = [];
    for (let p = s; p < e; p++) w.push((Math.min(hi, p + 1) - Math.max(lo, p)) / step);
    out.push([s, w]);
  }
  return out;
}

function dct(src, n) {
  const tmp = new Float32Array(n * N), out = new Float32Array(n * n);
  for (let y = 0; y < N; y++) for (let k = 0; k < n; k++) {
    let s = 0;
    for (let x = 0; x < N; x++) s += src[y * N + x] * COS[k * N + x];
    tmp[k * N + y] = s;
  }
  for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) {
    let s = 0;
    for (let y = 0; y < N; y++) s += tmp[k * N + y] * COS[j * N + y];
    out[j * n + k] = s;
  }
  return out;
}

function putBits(coef, count, out, at) {
  const v = Array.from(coef.subarray(1, count + 1)), med = v.slice().sort((a, b) => a - b)[count >> 1];
  for (let i = 0; i < count; i++) if (v[i] > med) out[(at + i) >> 5] |= 1 << ((at + i) & 31);
}

/** @param px pixel bytes  @param ch channels per pixel (3 or 4), RGB order */
export function hashImage(px, w, h, ch = 4) {
  const X = spans(w), Y = spans(h);
  const lum = new Float32Array(N * N), cb = new Float32Array(N * N), cr = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    let r = 0, g = 0, b = 0;
    const [x0, wx] = X[i], [y0, wy] = Y[j];
    for (let q = 0; q < wy.length; q++) for (let p = 0; p < wx.length; p++) {
      const o = ((y0 + q) * w + x0 + p) * ch, k = wy[q] * wx[p];
      r += px[o] * k; g += px[o + 1] * k; b += px[o + 2] * k;
    }
    const y = 0.299 * r + 0.587 * g + 0.114 * b, at = j * N + i;
    lum[at] = y; cb[at] = b - y; cr[at] = r - y;
  }
  const out = new Uint32Array(WORDS);
  putBits(dct(lum, 16), 255, out, 0);
  putBits(dct(cb, 6), 32, out, 256);
  putBits(dct(cr, 6), 32, out, 288);
  return out;
}

function pop(v) {
  v -= (v >>> 1) & 0x55555555;
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function distance(a, ai, b, bi) {
  let d = 0;
  for (let i = 0; i < WORDS; i++) d += pop(a[ai + i] ^ b[bi + i]);
  return d;
}

/** Closest entries in the index, nearest first. */
export function nearest(index, hash, k = 5) {
  const best = [], n = index.length / WORDS;
  let worst = 999;
  for (let i = 0; i < n; i++) {
    let d = 0;
    const o = i * WORDS;
    for (let j = 0; j < WORDS; j++) { d += pop(index[o + j] ^ hash[j]); if (d >= worst) break; }
    if (d >= worst) continue;
    best.push({ g: i, d });
    best.sort((a, b) => a.d - b.d);
    if (best.length > k) best.pop();
    if (best.length === k) worst = best[k - 1].d;
  }
  return best;
}
