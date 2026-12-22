// Builds data/cards.json (every paper printing, with prices) and data/hashes.bin (image fingerprints)
// from Scryfall's daily bulk file. Fingerprints are cached, so only new cards are downloaded after the first run.
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import readline from 'node:readline';
import sharp from 'sharp';
import { hashImage, WORDS, HASH_VERSION } from '../js/hash.js';

const API = process.env.SCRYFALL_API || 'https://api.scryfall.com';
const HEAD = { 'User-Agent': 'CardVault/1.0 (personal collection app)', Accept: '*/*' };
const CACHE = '.cache/hashes.json', AT_ONCE = 16;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url, tries = 4) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: HEAD, signal: AbortSignal.timeout(i ? 60000 : 30000) });
      if (r.ok) return r;
      if (r.status === 404) return null;
      throw new Error('HTTP ' + r.status);
    } catch (e) { if (i >= tries - 1) throw new Error(`${url}: ${e.message}`); await sleep(1500 * 2 ** i); }
  }
}

// The bulk file is ~500 MB, too big for one JSON.parse, so read it a card per line.
async function* bulkCards() {
  const meta = await (await get(API + '/bulk-data/default-cards')).json();
  const url = meta.jsonl_download_uri || meta.download_uri; // Scryfall renamed this field in 2026
  const res = await fetch(url, { headers: HEAD });
  if (!res.ok) throw new Error('Bulk download failed: HTTP ' + res.status);
  let stream = Readable.fromWeb(res.body);
  if (/\.gz($|\?)/.test(url) && !res.headers.get('content-encoding')) stream = stream.pipe(createGunzip());
  for await (let line of readline.createInterface({ input: stream, crlfDelay: Infinity })) {
    line = line.trim().replace(/,$/, '');
    if (line.startsWith('{')) yield JSON.parse(line);
  }
}

const FORMATS = ['commander', 'standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper'];
function roles(type, text) {
  let r = 0;
  if (!/\bLand\b/.test(type) && /add \{|adds? (one|two|three|x) mana|search your library for .{0,40}\bland|put .{0,40}land cards? .{0,40}onto the battlefield/i.test(text)) r |= 1;
  if (/draws? (a|an additional|two|three|four|five|six|seven|x|that many) cards?/i.test(text)) r |= 2;
  if (/(destroy|exile) (up to (one|two) )?(other )?target (?!player)|damage to (any target|target creature)|counter target|target creature gets -/i.test(text)) r |= 4;
  if (/(destroy|exile) all|all creatures get -|damage to each (other )?creature|return all .{0,30}to their owners/i.test(text)) r |= 8;
  return r;
}

const oracle = [], oracleAt = new Map(), sets = {}, prints = [], groups = [], groupAt = new Map();
let skipped = 0;
for await (const c of bulkCards()) {
  if (!c.games?.includes('paper') || c.digital || c.oversized || c.set_type === 'memorabilia') { skipped++; continue; }
  const f = c.card_faces?.[0] || {}, faces = c.card_faces || [c];
  const img = c.image_uris?.small || f.image_uris?.small;
  const type = c.type_line || f.type_line || '', key = c.oracle_id || f.oracle_id || c.name;
  if (!oracleAt.has(key)) {
    oracleAt.set(key, oracle.length);
    const colors = c.colors || f.colors || [];
    const legal = FORMATS.reduce((m, x, i) => m | (['legal', 'restricted'].includes(c.legalities?.[x]) ? 1 << i : 0), 0);
    const text = faces.map(x => x.oracle_text || '').join('\n');
    const flags = (c.game_changer ? 1 : 0) | (/any number of cards named|up to \w+ cards named/i.test(text) ? 2 : 0) | (/can be your commander/i.test(text) ? 4 : 0);
    oracle.push([c.name, type, c.cmc || 0, (c.color_identity || []).join(''), colors.join(''), c.mana_cost || f.mana_cost || '', legal, roles(type, text), flags]);
  }
  sets[c.set] ??= [c.set_name, (c.released_at || '').slice(0, 4)];
  let g = -1;
  if (img && !['missing', 'placeholder'].includes(c.image_status)) {
    // Printings that look the same share one fingerprint.
    const gk = [key, c.illustration_id || f.illustration_id || c.id, c.frame, c.border_color, c.full_art ? 1 : 0, (c.frame_effects || []).join('.')].join('|');
    if (!groupAt.has(gk)) { groupAt.set(gk, groups.length); groups.push({ gk, img }); }
    g = groupAt.get(gk);
  }
  const p = c.prices || {}, num = x => (x == null ? null : +x);
  const fin = (c.finishes || []).reduce((m, x) => m | ({ nonfoil: 1, foil: 2, etched: 4 }[x] || 0), 0);
  prints.push([c.id, oracleAt.get(key), c.set, c.collector_number, (c.rarity || 'c')[0], num(p.usd), num(p.usd_foil), num(p.usd_etched), fin, g, c.promo ? 1 : 0]);
}
console.log(`${prints.length} printings of ${oracle.length} cards, ${groups.length} distinct looks (${skipped} non-paper skipped)`);
if (prints.length < (+process.env.MIN_PRINTS || 50000)) throw new Error('Far fewer cards than expected. The data format may have changed, so keeping the old index.');

let cache = {};
try { const c = JSON.parse(fs.readFileSync(CACHE)); if (c.v === HASH_VERSION) cache = c.h; } catch {}
const save = () => { fs.mkdirSync('.cache', { recursive: true }); fs.writeFileSync(CACHE, JSON.stringify({ v: HASH_VERSION, h: cache })); };
const todo = groups.filter(g => !cache[g.gk]);
console.log(`${todo.length} images to fingerprint`);
let next = 0, done = 0, failed = 0;
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  while (next < todo.length) {
    const g = todo[next++];
    try {
      const r = await get(g.img);
      if (!r) throw new Error('404');
      const { data, info } = await sharp(Buffer.from(await r.arrayBuffer())).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
      cache[g.gk] = Buffer.from(hashImage(data, info.width, info.height, info.channels).buffer).toString('base64');
    } catch (e) { if (failed++ < 5) console.warn('skip', g.img, e.message); }
    if (++done % 2000 === 0) { console.log(`${done}/${todo.length}`); save(); }
  }
}));
save();
if (failed > todo.length * 0.05 && failed > 50) throw new Error(`${failed} images failed`);

const bin = new Uint32Array(groups.length * WORDS);
groups.forEach((g, i) => {
  const h = cache[g.gk];
  if (h) { const b = Buffer.from(h, 'base64'); for (let w = 0; w < WORDS; w++) bin[i * WORDS + w] = b.readUInt32LE(w * 4); }
  // A card with no picture gets a pattern nothing will match closely.
  else for (let w = 0; w < WORDS; w++) bin[i * WORDS + w] = (i * 2654435761 + w * 0x9e3779b9) >>> 0;
});
fs.mkdirSync('data', { recursive: true });
fs.writeFileSync('data/hashes.bin', Buffer.from(bin.buffer));
fs.writeFileSync('data/cards.json', JSON.stringify({ v: HASH_VERSION, built: new Date().toISOString(), formats: FORMATS, sets, oracle, prints }));
console.log(`Done. ${failed} images failed.`);
