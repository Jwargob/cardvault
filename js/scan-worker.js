// Card detection and matching, off the main thread so the camera view stays smooth.
import { identify, flatten } from './detect.js';
const SRC = 'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js';
const SRI = 'sha384-XsTfGA62I8LzqS3D7IcgiSOCrJuECWLcg4s1M0AnrkDCcJ8lXX+j+qdg+o6t7KZa';
let cv, hashes, groupOracle;

async function start(msg) {
  hashes = msg.hashes; groupOracle = msg.groupOracle;
  const r = await fetch(SRC, { integrity: SRI });
  if (!r.ok) throw new Error('The scanning library did not download');
  (0, eval)(await r.text());
  while (!self.cv?.Mat) await new Promise(ok => setTimeout(ok, 30));
  cv = self.cv;
  postMessage({ type: 'ready' });
}
function frame({ data, w, h, many, guide, id }) {
  const src = cv.matFromImageData({ data: new Uint8ClampedArray(data), width: w, height: h });
  try {
    const hits = identify(cv, src, hashes, (a, b) => groupOracle[a] === groupOracle[b], { many, guide });
    const out = hits.map((x, i) => {
      const o = { g: x.g, d: x.d, margin: x.margin, sure: x.sure, quad: x.quad, near: x.near };
      if (x.sure && (many || i === 0)) {
        // Bottom-left corner, enlarged: that is where the set code and collector number are printed.
        const m = flatten(cv, src, x.quad, 750, 1050), s = m.roi(new cv.Rect(22, 962, 360, 72));
        o.strip = { data: new Uint8ClampedArray(s.clone().data), w: 360, h: 72 };
        m.delete(); s.delete();
      }
      return o;
    });
    postMessage({ type: 'hits', id, hits: out });
  } finally { src.delete(); }
}
onmessage = async ({ data }) => {
  try { if (data.type === 'start') await start(data); else frame(data); }
  catch (e) { postMessage({ type: 'error', id: data.id, message: e?.message || String(e) }); }
};
