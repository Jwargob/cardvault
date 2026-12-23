// Everything you own, kept on this device (IndexedDB) and optionally synced through Firebase.
// Each scan is its own record, so two devices adding cards at once can never overwrite each other's counts.
import { firebaseConfig } from '../config.js';
import { uid } from './util.js';
const FB = 'https://www.gstatic.com/firebasejs/12.19.0/';
let db, fs, auth, authMod, col, stopWatch, pushT, pushing = false;
export const items = new Map();
export const sync = { on: !!firebaseConfig, user: null, state: firebaseConfig ? 'Signed out' : 'This device only', pending: 0 };
const subs = new Set();
export const onChange = f => subs.add(f);
let queued = false;
const tell = () => { if (!queued) { queued = true; queueMicrotask(() => { queued = false; subs.forEach(f => f()); }); } };

const wrap = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const tx = (mode = 'readonly') => db.transaction('items', mode).objectStore('items');
function writeAll(list) {
  return new Promise((ok, no) => {
    const t = db.transaction('items', 'readwrite'), s = t.objectStore('items');
    list.forEach(i => s.put(i)); t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error || new Error('Could not save'));
  });
}
const keep = i => (i.x ? items.delete(i.id) : items.set(i.id, i));

export async function openStore() {
  const r = indexedDB.open('cardvault', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'id' });
  db = await wrap(r);
  for (const i of await wrap(tx().getAll())) keep(i);
  navigator.storage?.persist?.().catch(() => {});
  if (firebaseConfig) startSync().catch(e => { sync.state = 'Sync could not start: ' + e.message; tell(); });
}

/** Save records. Resolves once they are safely on this device. */
export async function putItems(list) {
  const now = Date.now();
  const recs = list.map(i => ({ ...i, id: i.id || uid(), t: i.t || now, u: now, dirty: 1 }));
  await writeAll(recs); recs.forEach(keep); tell(); schedulePush();
  return recs;
}
export const edit = (ids, change) => putItems([].concat(ids).map(id => ({ ...items.get(id), ...change })));
export const remove = recs => putItems([].concat(recs).map(r => ({ ...r, x: 1 })));
export const restore = recs => putItems([].concat(recs).map(({ x, ...r }) => r));
export const owned = () => [...items.values()].filter(i => i.k === 'c');
export const decks = () => [...items.values()].filter(i => i.k === 'd');
export const settings = () => items.get('settings') || { id: 'settings', k: 's' };
export const setSettings = c => putItems([{ ...settings(), ...c }]);
export const backup = () => JSON.stringify({ app: 'cardvault', at: new Date().toISOString(), items: [...items.values()].map(({ dirty, ...i }) => i) });
export async function loadBackup(text) {
  const b = JSON.parse(text);
  if (b.app !== 'cardvault' || !Array.isArray(b.items)) throw new Error('That is not a Card Vault backup file.');
  const good = b.items.filter(i => i && typeof i.id === 'string' && ['c', 'd', 's'].includes(i.k));
  await putItems(good); return good.length;
}

let fireP;
/** Loads Firebase once. Also used by share.js, which needs no sign-in to read a shared link. */
export const fire = () => (fireP ??= (async () => {
  const [app, a, f] = await Promise.all(['app', 'auth', 'firestore'].map(m => import(`${FB}firebase-${m}.js`)));
  const inst = app.initializeApp(firebaseConfig);
  return { a, f, inst, fdb: f.getFirestore(inst) };
})().catch(e => { fireP = null; throw e; }));
async function startSync() {
  const { a, f, inst, fdb } = await fire();
  authMod = a; fs = f; auth = a.getAuth(inst);
  a.onAuthStateChanged(auth, u => {
    stopWatch?.(); stopWatch = null; sync.user = u?.email || null; sync.uid = u?.uid || null; sync.caughtUp = false;
    if (!u) { sync.state = 'Signed out'; col = null; return tell(); }
    col = f.collection(fdb, 'users', u.uid, 'items'); sync.state = 'Connecting'; tell();
    watch(u.uid); push();
  });
  addEventListener('online', () => push());
}
export const signIn = (email, pw) => authMod.signInWithEmailAndPassword(auth, email, pw);
export const signOut = () => authMod.signOut(auth);

function watch(who) {
  // Only ask for what changed since last time, with a little overlap for clock differences.
  const key = 'cardvault-seen-' + who;
  let seen = +localStorage.getItem(key) || 0;
  const q = fs.query(col, fs.where('s', '>', fs.Timestamp.fromMillis(Math.max(0, seen - 60000))), fs.orderBy('s'));
  let chain = Promise.resolve();
  stopWatch = fs.onSnapshot(q, snap => {
    chain = chain.then(async () => {
      const take = [];
      for (const ch of snap.docChanges()) {
        if (ch.type === 'removed' || ch.doc.metadata.hasPendingWrites) continue;
        const { s, ...i } = ch.doc.data();
        seen = Math.max(seen, s?.toMillis?.() || 0);
        const mine = items.get(i.id) || await wrap(tx().get(i.id));
        if (!mine || i.u > mine.u) take.push(i);
      }
      if (take.length) { await writeAll(take); take.forEach(keep); }
      localStorage.setItem(key, seen);
      if (!snap.metadata?.fromCache) sync.caughtUp = true;
      if (!sync.pending) sync.state = 'Synced';
      tell();
    }).catch(e => { sync.state = 'Sync problem: ' + e.message; tell(); });
  }, e => { sync.state = 'Sync stopped: ' + e.message; tell(); });
}

const schedulePush = () => { clearTimeout(pushT); pushT = setTimeout(push, 1200); };
async function push() {
  if (!col || pushing) return;
  pushing = true;
  try {
    for (;;) {
      const dirty = (await wrap(tx().getAll())).filter(i => i.dirty);
      sync.pending = dirty.length;
      if (!dirty.length) { sync.state = 'Synced'; break; }
      sync.state = `Syncing ${dirty.length}`; tell();
      const part = dirty.slice(0, 400), b = fs.writeBatch(col.firestore);
      part.forEach(({ dirty: _, ...i }) => b.set(fs.doc(col, i.id), { ...i, s: fs.serverTimestamp() }));
      await b.commit();
      // Clear the flag only where nothing changed while we were sending.
      const now = await Promise.all(part.map(i => wrap(tx().get(i.id))));
      const clean = now.filter((n, k) => n && n.u === part[k].u).map(({ dirty: _, ...i }) => i);
      await writeAll(clean); clean.forEach(keep);
    }
  } catch (e) { sync.state = navigator.onLine ? 'Sync problem: ' + e.message : 'Offline. Changes are saved here and will sync later'; }
  pushing = false; tell();
}
