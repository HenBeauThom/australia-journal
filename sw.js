/* Keeps the app and the feed's photos on the phone, so it opens straight away and works on weak signal.

   App: always opened from the phone's copy. Each time it opens, index.html is checked in the background; if it has
   changed, every file it names is fetched first and only then does the new version replace the old one, and the page
   is told. So a release must change index.html: bump the ?v= numbers there.
   Photos: only the 1200px feed copies. They never change, so once fetched they are kept (newest 300). */
const APP = "app-1", PHOTOS = "photos-1", KEEP = 300;
const HOME = new URL("./", self.location).href;

let checking = null;
const refresh = () => checking || (checking = update().finally(() => { checking = null; }));
async function update() {
  const app = await caches.open(APP), res = await fetch(HOME, { cache: "no-cache" });
  if (!res.ok) throw new Error("index " + res.status);
  const html = await res.clone().text(), old = await app.match(HOME), was = old ? await old.text() : "";
  if (html === was) return false;
  const files = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map(m => new URL(m[1], HOME).href);
  await Promise.all([...new Set(files)].map(async u => {
    if (await app.match(u)) return;
    const r = await fetch(u, { cache: "no-cache" });
    if (!r.ok) throw new Error(u + " " + r.status);
    await app.put(u, r);
  }));
  await app.put(HOME, res);
  const now = new Set(files.map(f => new URL(f).search));   // clear out files from earlier releases
  for (const k of await app.keys()) { const v = new URL(k.url).search; if (v && !now.has(v)) await app.delete(k); }
  return !!was;
}
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(refresh()); });
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (![APP, PHOTOS].includes(k)) await caches.delete(k);
  await self.clients.claim();
})()));

const isPhoto = u => u.hostname === "firebasestorage.googleapis.com" && u.pathname.endsWith("-p.jpg");
async function photo(req) {
  const box = await caches.open(PHOTOS), hit = await box.match(req.url);
  if (hit) return hit;
  let r;
  try { r = await fetch(req.url, { mode: "cors", credentials: "omit" }); } catch (err) { return fetch(req); }
  if (r.ok) {
    const copy = r.clone();
    box.put(req.url, copy).then(async () => { const k = await box.keys(); for (const old of k.slice(0, Math.max(0, k.length - KEEP))) await box.delete(old); }).catch(() => { });
  }
  return r;
}
async function file(req) {
  const app = await caches.open(APP), hit = await app.match(req.url);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) app.put(req.url, r.clone()).catch(() => { });
  return r;
}
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (isPhoto(u)) { e.respondWith(photo(e.request)); return; }
  if (!e.request.url.startsWith(HOME)) return;
  if (e.request.mode === "navigate") {
    if (u.pathname !== new URL(HOME).pathname && !u.pathname.endsWith("/index.html")) return;
    e.respondWith(caches.open(APP).then(c => c.match(HOME)).then(hit => hit || fetch(e.request)));
    e.waitUntil(refresh().then(async changed => {
      if (changed) for (const c of await self.clients.matchAll({ includeUncontrolled: true })) c.postMessage("updated");
    }).catch(() => { }));
    return;
  }
  e.respondWith(file(e.request));
});
