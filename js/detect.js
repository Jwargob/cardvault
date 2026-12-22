// Finds card-shaped quadrilaterals in a frame and identifies them. Needs OpenCV.js passed in as `cv`.
import { hashImage, nearest } from './hash.js';
export const W = 240, H = 336;       // size a card is flattened to before fingerprinting
export const SURE = 78, MARGIN = 14; // match limits, set from tests on real photos (see README)

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function order(p) { // clockwise from top-left
  const cx = (p[0].x + p[1].x + p[2].x + p[3].x) / 4, cy = (p[0].y + p[1].y + p[2].y + p[3].y) / 4;
  const s = p.slice().sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  // make side 0-1 a short side
  if (dist(s[0], s[1]) + dist(s[2], s[3]) > dist(s[1], s[2]) + dist(s[3], s[0])) s.push(s.shift());
  return s;
}

function plausible(q, area) {
  const a = (dist(q[0], q[1]) + dist(q[2], q[3])) / 2, b = (dist(q[1], q[2]) + dist(q[3], q[0])) / 2;
  if (a < 24) return false;
  const r = b / a;
  return r > 1.02 && r < 1.95 && area > 0.55 * a * b;
}

const grow = (q, f) => {
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4, cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  return q.map(p => ({ x: cx + (p.x - cx) * f, y: cy + (p.y - cy) * f }));
};

const quadArea = q => Math.abs(q.reduce((s, p, i) => { const n = q[(i + 1) % 4]; return s + p.x * n.y - n.x * p.y; }, 0)) / 2;

/** Card-shaped outlines, largest first, in the coordinates of `src` (RGBA Mat). */
export function findQuads(cv, src, { side = 720, minArea = 0.02, max = 6 } = {}) {
  const k = Math.min(1, side / Math.max(src.cols, src.rows));
  const small = new cv.Mat(), gray = new cv.Mat(), bin = new cv.Mat(), hier = new cv.Mat();
  cv.resize(src, small, new cv.Size(Math.round(src.cols * k), Math.round(src.rows * k)), 0, 0, cv.INTER_AREA);
  const total = small.cols * small.rows, quads = [];
  const kern = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
  const collect = () => {
    const cs = new cv.MatVector();
    cv.findContours(bin, cs, hier, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < cs.size(); i++) {
      const c = cs.get(i), hull = new cv.Mat();
      cv.convexHull(c, hull);
      const area = cv.contourArea(hull);
      if (area > total * minArea && area < total * 0.97) {
        const per = cv.arcLength(hull, true), ap = new cv.Mat();
        let q = null;
        for (const e of [0.02, 0.035, 0.05, 0.07]) {
          cv.approxPolyDP(hull, ap, e * per, true);
          if (ap.rows === 4) { q = [0, 1, 2, 3].map(j => ({ x: ap.data32S[j * 2], y: ap.data32S[j * 2 + 1] })); break; }
          if (ap.rows < 4) break;
        }
        // Rounded corners shave the polygon, so for flat-on cards the fitted rectangle is more exact.
        const rect = cv.minAreaRect(hull), ra = rect.size.width * rect.size.height;
        if (area / ra > 0.93) q = cv.RotatedRect.points(rect);
        if (q) { const o = order(q); if (plausible(o, area)) quads.push({ q: o, area: quadArea(o) }); }
        ap.delete();
      }
      hull.delete(); c.delete();
    }
    cs.delete();
  };
  cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY);
  cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
  cv.Canny(gray, bin, 25, 80); cv.dilate(bin, bin, kern); collect();
  cv.Canny(gray, bin, 70, 180); cv.dilate(bin, bin, kern); collect();
  cv.threshold(gray, bin, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU); collect();
  cv.threshold(gray, bin, 0, 255, cv.THRESH_BINARY_INV + cv.THRESH_OTSU); collect();
  for (const m of [small, gray, bin, hier, kern]) m.delete();
  quads.sort((a, b) => b.area - a.area);
  const keep = [];
  for (const c of quads) {
    if (keep.some(o => c.q.every((p, i) => Math.min(...o.q.map(r => dist(p, r))) < 5))) continue;
    keep.push(c);
    if (keep.length >= max) break;
  }
  return keep.map(c => c.q.map(p => ({ x: p.x / k, y: p.y / k })));
}

/** Flatten a quad to an upright w x h RGBA image. */
export function flatten(cv, src, q, w = W, h = H) {
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, q.flatMap(p => [p.x, p.y]));
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w, 0, w, h, 0, h]);
  const m = cv.getPerspectiveTransform(from, to), out = new cv.Mat();
  cv.warpPerspective(src, out, m, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
  from.delete(); to.delete(); m.delete();
  return out;
}

const inside = (p, q) => {
  let s = 0;
  for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; s += Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)); }
  return Math.abs(s) === 4;
};

/**
 * Identify the cards in a frame.
 * sameCard(g1, g2): true when two index entries are the same Magic card in different printings.
 * Returns [{ g, d, margin, quad, near }], most certain first.
 */
export function identify(cv, src, index, sameCard, { many = false, guide = null } = {}) {
  // Working at ~1200px keeps this quick without costing accuracy.
  const quads = findQuads(cv, src, many ? { side: 1400, minArea: 0.002, max: 120 } : { side: 640, minArea: 0.03, max: 5 });
  if (guide && !many) quads.push(guide);
  const found = [];
  for (const q0 of quads) {
    let best = null;
    // The outline may be the card edge or the line just inside its border, so try slightly larger too.
    for (const f of many ? [1, 1.06] : [1, 1.03, 1.07, 0.97]) {
      const q = f === 1 ? q0 : grow(q0, f), m = flatten(cv, src, q);
      for (const flip of [0, 1]) {
        if (flip) cv.rotate(m, m, cv.ROTATE_180);
        const near = nearest(index, hashImage(m.data, W, H, 4), 24);
        if (near.length && (!best || near[0].d < best.d)) {
          const other = near.find(n => !sameCard(n.g, near[0].g));
          best = { g: near[0].g, d: near[0].d, margin: other ? other.d - near[0].d : 99, near, quad: flip ? [q[2], q[3], q[0], q[1]] : q };
        }
      }
      m.delete();
      if (best.d < 40) break;
    }
    if (best) found.push({ ...best, sure: best.d <= SURE && best.margin >= MARGIN });
  }
  found.sort((a, b) => a.d - b.d);
  const out = [];
  for (const f of found) {
    const c = { x: (f.quad[0].x + f.quad[2].x) / 2, y: (f.quad[0].y + f.quad[2].y) / 2 };
    if (out.some(o => inside(c, o.quad) || inside(o.c, f.quad))) continue;
    out.push({ ...f, c });
  }
  return out;
}
