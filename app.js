"use strict";
/* Australia trip journal. Plain JavaScript, no build step.

   Firestore (shared by everyone on the allow list in firestore.rules):
     journalMeta/trip        {start: "YYYY-MM-DD", len: 21}
     journalDays/{date}      {date, place, high, bite, lol, q, qans, score, photos: [{full, prev, path, ppath}], by, updated}
   Storage:
     journal/{date}/{id}.jpg       the photo as taken
     journal/{date}/{id}-p.jpg     a 1200px copy for the feed, so scrolling doesn't eat mobile data

   Photos go up through Storage's REST endpoint, which is what the Firebase library itself calls, so there is no
   storage library to vendor. Settings below only name the project (the same one as Sloth-fitness); the rules decide access. */
const FIREBASE = {
  apiKey: "AIzaSyABJk8aMxNyeXG6stWi_052ReSwNago4b0", projectId: "training-log-eed5f",
  storageBucket: "training-log-eed5f.firebasestorage.app", messagingSenderId: "538650037241", appId: "1:538650037241:web:a7e0c6af3b446e23dfcb28"
};
firebase.initializeApp(FIREBASE);
const auth = firebase.auth();
const fs = firebase.firestore();
fs.enablePersistence({ synchronizeTabs: true }).catch(() => { });   // text saves without signal and syncs later

const $ = i => document.getElementById(i) || { textContent: "", value: "", hidden: false, style: { setProperty() { } }, addEventListener() { }, querySelectorAll: () => [] };
/* Any unexpected error shows on screen under the photos, so it can be screenshotted. */
const say = t => { const e = document.getElementById("pmsg") || document.getElementById("msg"); if (e) e.textContent = t; };
addEventListener("error", e => say("Something broke: " + (e.message || e.error)));
addEventListener("unhandledrejection", e => say("Something broke: " + (e.reason && (e.reason.message || e.reason.code) || e.reason)));
const QS = ["Weirdest animal we saw?", "Best view of the day?", "Most Australian thing that happened?", "What surprised us?", "Song of the day?", "Overheard quote?", "What would we do again?", "Biggest bit of luck?", "Smallest bug, biggest drama?", "One word for today?", "Best coffee so far?", "What did we nearly miss?", "Who did we meet?", "What made us laugh hardest?", "What's the sky doing?", "Hottest moment, in degrees?", "Something we'll miss at home?", "Thing we got wrong?", "Best sound of the day?", "Tomorrow we're excited for…", "If today were a postcard, the caption?"];
/* Each day of the trip has its own stamp, in rotation. The drawings are art/{name}.svg; the colours are .g0, .g1 and so on
   in app.css, in the same order. The days in Tasmania have their own set, one each, marked by day number. */
const STAMPS = [["opera", "Opera House"], ["fish", "Coral fish"], ["orchid", "Cooktown orchid"], ["roo", "Kangaroo"], ["koala", "Koala"], ["anemone", "Anemone fish"], ["crab", "Hermit crab"]];
const ROTATE = STAMPS.length, TAS_FIRST = 6;
STAMPS.push(["devil", "Tasmanian devil"], ["cradle", "Cradle Mountain"], ["wombat", "Wombat"], ["wineglass", "Wineglass Bay"], ["platypus", "Platypus"], ["thylacine", "Tasmanian tiger"], ["lighthouse", "Southern lights"], ["penguin", "Little penguins"], ["apple", "Apple Isle"]);
const pad = n => String(n).padStart(2, "0");
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const today = () => iso(new Date());
const fmt = s => parse(s).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const okUrl = u => typeof u === "string" && u.startsWith("https://firebasestorage.googleapis.com/") ? u : "";

let trip = { start: "", len: 21 }, days = {}, photos = [], score = 0, busy = 0, uploading = 0, uploads = {}, unsub = [];
try { const t = JSON.parse(localStorage.getItem("aus.trip")); if (t && t.len) trip = t; } catch (e) { }

const dayNum = s => trip.start ? Math.round((parse(s) - parse(trip.start)) / 864e5) + 1 : null;
const turn = (s, len) => { const n = dayNum(s); return (n && n > 0 ? n - 1 : parse(s).getDate()) % len; };   // which of a rotating list a day gets
const question = s => QS[turn(s, QS.length)];
const stampNo = s => { const t = dayNum(s) - TAS_FIRST; return trip.start && t >= 0 && t < STAMPS.length - ROTATE ? ROTATE + t : turn(s, ROTATE); };
const artUrl = i => `art/${STAMPS[i][0]}.svg?v=11`;
/* What the phone remembers between visits: who is signed in and the last days seen, so the journal shows before Firebase answers. */
const keep = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } };
const kept = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
let me = kept("aus.me") || "";   // the signed-in email, trusted until Firebase says otherwise
const authReady = new Promise(ok => { const stop = auth.onAuthStateChanged(() => { ok(); setTimeout(() => stop && stop()); }); });
const firstName = () => { return me ? me.split("@")[0].split(/[._+]/)[0].replace(/^./, c => c.toUpperCase()) : ""; };

/* ---------- signing in ---------- */
const AUTH_MSG = {
  "auth/invalid-credential": "Email or password doesn't match", "auth/wrong-password": "Email or password doesn't match", "auth/user-not-found": "No account with that email yet. Tap Create account.",
  "auth/email-already-in-use": "That email already has an account. Tap Sign in.", "auth/invalid-email": "Check the email address", "auth/weak-password": "Choose a longer password",
  "auth/network-request-failed": "No signal. Try again when you're connected.", "auth/too-many-requests": "Too many tries. Wait a minute and try again."
};
async function enter(make) {
  const m = $("email").value.trim(), pw = $("pw").value;
  if (!m || pw.length < 6) { $("loginmsg").textContent = "Enter your email and a password of 6+ characters"; return; }
  $("loginmsg").textContent = make ? "Creating your account…" : "Signing in…";
  try { await auth[make ? "createUserWithEmailAndPassword" : "signInWithEmailAndPassword"](m, pw); $("pw").value = ""; }
  catch (e) { $("loginmsg").textContent = AUTH_MSG[e.code] || e.message; }
}
$("loginform").addEventListener("submit", e => { e.preventDefault(); enter(false); });
$("make").addEventListener("click", () => enter(true));
$("out").addEventListener("click", () => auth.signOut());

auth.onAuthStateChanged(u => {
  unsub.forEach(f => f()); unsub = [];
  $("wait").hidden = true; $("login").hidden = !!u;
  if (!u) {
    me = ""; days = {}; shownYet = false; pending = {}; pendDate = ""; clearTimeout(saveTimer);
    keep("aus.me"); keep("aus.days"); try { caches.delete("photos-1").catch(() => { }); } catch (e) { }
    $("daywrap").hidden = $("feedwrap").hidden = true; drawStrip(); return;
  }
  if (me && me !== u.email) { days = {}; shownYet = false; keep("aus.days"); }
  me = u.email || ""; keep("aus.me", me); show(); listen();
});
/* Puts the journal on screen, once. Runs from the phone's own copy first, and again harmlessly when sign-in is confirmed. */
let shownYet = false;
function show() {
  $("who").textContent = "Signed in as " + me;
  if (shownYet) return;
  shownYet = true; $("wait").hidden = true; $("daywrap").hidden = $("feedwrap").hidden = false;
  loadDay(today()); drawStrip(); if (Object.keys(days).length) drawFeed();
}

/* ---------- live data ---------- */
function denied(e) {
  $("feed").innerHTML = e && e.code === "permission-denied"
    ? `<p class="empty">This account isn't on the trip list yet. Add its email to the journal rules in Firebase.</p>`
    : `<p class="empty">Couldn't load your days. ${esc(e && e.message || "Try again when you have signal.")}</p>`;
}
function listen() {
  unsub.push(fs.doc("journalMeta/trip").onSnapshot(s => {
    if (!s.exists) { if (!trip.start) $("setup").hidden = false; return; }
    const t = s.data(); trip = { start: t.start || "", len: t.len || 21 };
    try { localStorage.setItem("aus.trip", JSON.stringify(trip)); } catch (e) { }
    $("start").value = trip.start; $("len").value = trip.len; if (!trip.start) $("setup").hidden = false;
    drawStrip(); drawFeed(); if (!busy && !uploading && !editing()) loadDay($("edate").value || today());
  }, () => { }));
  unsub.push(fs.collection("journalDays").onSnapshot(snap => {
    if (snap.metadata?.fromCache && snap.empty && Object.keys(days).length) return;   // no signal yet: keep what's on screen
    const fresh = {}; snap.forEach(d => { const v = d.data(); if (v && v.date) fresh[v.date] = v; });
    const cur = $("edate").value, changed = JSON.stringify(fresh[cur]) !== JSON.stringify(days[cur]);
    days = fresh; keep("aus.days", days); drawStrip(); drawFeed();
    if (changed && !busy && !uploading && !editing()) loadDay(cur);   // the other phone saved this day
  }, denied));
}
const editing = () => !!document.activeElement?.closest?.("#editor") || Object.keys(pending).length > 0;

/* ---------- header strip ---------- */
function drawStrip() {
  const n = Math.max(1, Math.min(60, +trip.len || 21)), t = today(), sel = $("edate").value;
  let h = "";
  for (let i = 0; i < n; i++) {
    const s = trip.start ? addDays(trip.start, i) : null;
    const done = s && days[s];
    h += `<button type="button" class="g${s ? stampNo(s) : 0} ${done ? "done" : ""} ${s === t ? "today" : ""}" ${s && me ? `data-d="${s}"` : "disabled"} ${s && s === sel ? `aria-current="date"` : ""} aria-label="Day ${i + 1}${s ? ", " + fmt(s) : ""}${s === t ? ", today" : ""}${done ? ", logged" : ""}"><span><small>${s ? parse(s).toLocaleDateString("en-GB", { weekday: "short" }) : "Day"}</small><b>${s ? parse(s).getDate() : i + 1}</b></span></button>`;
  }
  $("strip").innerHTML = h; centreDay();
  const logged = Object.keys(days).length;
  $("filled").textContent = logged + (logged === 1 ? " day" : " days") + " logged";
  const tn = dayNum(t);
  $("sub").textContent = !trip.start ? "Set your start date below and you're ready to go." : tn < 1 ? `${1 - tn} ${1 - tn === 1 ? "day" : "days"} to go. Bags packed?` : tn > n ? "Home again. Here's the whole thing." : `Day ${tn} of ${n}`;
}
$("strip").addEventListener("click", e => { const d = e.target.closest("button")?.dataset.d; if (d && me) goTo(d); });

/* ---------- moving between days ---------- */
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
/* The day an arrow leads to, or "" at either end of the trip. From outside the trip, it leads to the nearest trip day. */
function neighbour(s, step) {
  const to = addDays(s, step);
  if (!trip.start) return to;
  const first = trip.start, last = addDays(first, trip.len - 1);
  if (step < 0) return s <= first ? "" : to > last ? last : to;
  return s >= last ? "" : to < first ? first : to;
}
function goTo(s) {
  document.activeElement?.blur?.();   // iPhones keep the text box focused when you tap a button
  flush(); loadDay(s);
  if ($("daywrap").getBoundingClientRect().top < 0) $("daywrap").scrollIntoView();   // start the new day from its top
}
/* Mark the open day in the strip, and bring it to the middle only when it changes, so the strip never moves under a thumb. */
let centred = "";
function centreDay() {
  const s = $("edate").value, key = [s, trip.start, trip.len].join();
  let on = null;
  $("strip").querySelectorAll("button").forEach(b => { if (s && b.dataset.d === s) { on = b; b.setAttribute("aria-current", "date"); } else b.removeAttribute("aria-current"); });
  if (!on || key === centred) return;
  const smooth = centred && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  $("strip").scrollTo({ left: on.offsetLeft - ($("strip").clientWidth - on.offsetWidth) / 2, behavior: smooth ? "smooth" : "auto" });
  centred = key;
}
$("prev").addEventListener("click", () => { const s = neighbour(shown, -1); if (s) goTo(s); });
$("next").addEventListener("click", () => { const s = neighbour(shown, 1); if (s) goTo(s); });
$("totoday").addEventListener("click", () => goTo(today()));
$("edate").addEventListener("click", e => { try { e.target.showPicker(); } catch (err) { } });   // computers only open it from the small icon otherwise
$("edate").addEventListener("change", () => { const s = $("edate").value; if (s) { flush(); loadDay(s); } else $("edate").value = shown; });
$("setbtn").addEventListener("click", () => { $("setup").hidden = !$("setup").hidden; if (!$("setup").hidden) scrollTo({ top: 0, behavior: "smooth" }); });
function saveTrip() {
  trip = { start: $("start").value || "", len: Math.max(1, Math.min(60, +$("len").value || 21)) };
  try { localStorage.setItem("aus.trip", JSON.stringify(trip)); } catch (e) { }
  drawStrip(); drawFeed(); loadDay($("edate").value || today());
  fs.doc("journalMeta/trip").set(trip).catch(() => { });
}
$("start").addEventListener("change", saveTrip);
$("len").addEventListener("change", saveTrip);

/* ---------- editor ---------- */
$("score").innerHTML = [1, 2, 3, 4, 5].map(n => `<button type="button" data-n="${n}" aria-pressed="false">${n}</button>`).join("");
const drawScore = () => $("score").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(+b.dataset.n === score)));
$("score").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; score = +b.dataset.n === score ? 0 : +b.dataset.n; drawScore(); queue({ score }, true); });

function drawThumbs() {
  $("thumbs").innerHTML = photos.map((p, i) => `<div><img src="${esc(okUrl(p.prev) || okUrl(p.full))}" alt=""><button type="button" data-i="${i}" aria-label="Remove photo">×</button></div>`).join("")
    + Array.from({ length: uploads[shown] || 0 }, () => `<div class="up">Uploading…</div>`).join("");
}
$("thumbs").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; photos.splice(+b.dataset.i, 1); drawThumbs(); queue({ photos: photos.map(p => ({ ...p })) }, true); });

let shown = today();
function loadDay(s) {
  shown = s; $("edate").value = s;
  const d = days[s] || {};
  photos = (d.photos || []).map(p => ({ ...p })); score = d.score || 0;
  say("");
  $("place").value = d.place || ""; $("high").value = d.high || ""; $("bite").value = d.bite || ""; $("lol").value = d.lol || ""; $("qans").value = d.qans || "";
  $("qtext").textContent = d.q || question(s);
  const n = dayNum(s);
  $("ehead").textContent = s === today() ? "Today" : (n && n > 0 ? "Day " + n : fmt(s));
  $("msg").textContent = days[s] ? "Saves as you type." : "Saves as you type. Start anywhere.";
  $("edatetext").textContent = (s === today() && n && n > 0 ? "Day " + n + " · " : "") + fmt(s);
  $("art").src = artUrl(stampNo(s)); $("drop").className = "drop g" + stampNo(s);
  $("prev").disabled = !neighbour(s, -1); $("next").disabled = !neighbour(s, 1); $("totoday").hidden = s === today();
  drawThumbs(); drawScore(); centreDay();
}

/* A smaller JPEG for the feed. Falls back to the original if the phone can't decode it. */
async function preview(file, max = 1200, q = .82) {
  try {
    const url = URL.createObjectURL(file);
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const r = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * r); c.height = Math.round(img.naturalHeight * r);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
    return await new Promise(ok => c.toBlob(ok, "image/jpeg", q));
  } catch (e) { return null; }
}
async function putFile(path, blob) {
  await authReady;
  const token = await auth.currentUser.getIdToken();
  const base = `https://firebasestorage.googleapis.com/v0/b/${FIREBASE.storageBucket}/o`;
  const res = await fetch(`${base}?uploadType=media&name=${encodeURIComponent(path)}`, {
    method: "POST", headers: { Authorization: "Firebase " + token, "Content-Type": blob.type || "image/jpeg" }, body: blob
  });
  if (!res.ok) {
    let why = ""; try { why = (await res.json())?.error?.message || ""; } catch (e) { }
    throw new Error((res.status === 403 ? "Storage said no: check your email is in the Storage rules." : res.status === 404 ? "Storage isn't switched on in Firebase yet." : "Upload failed.") + " (" + res.status + (why ? ": " + why : "") + ")");
  }
  const meta = await res.json();
  const t = (meta.downloadTokens || "").split(",")[0];
  return `${base}/${encodeURIComponent(path)}?alt=media&token=${encodeURIComponent(t)}`;
}
$("files").addEventListener("change", async e => {
  const files = [...e.target.files]; e.target.value = "";
  if (!files.length) return;
  if (!navigator.onLine) { say("Photos need signal. Add them tonight; the words can go in now."); return; }
  const s = $("edate").value || today();
  let failed = 0;
  uploading += files.length; uploads[s] = (uploads[s] || 0) + files.length; drawThumbs(); say("Uploading " + files.length + (files.length === 1 ? " photo…" : " photos…"));
  for (const f of files) {
    try {
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const path = `journal/${s}/${id}.jpg`, ppath = `journal/${s}/${id}-p.jpg`;
      const small = await preview(f);
      // The original as a high-quality JPEG at up to 4032px (a normal iPhone photo's full size): huge 48MP, RAW and
      // HEIC files become something both phones can show and the Storage rules accept. The untouched file is the fallback.
      const big = await preview(f, 4032, .92);
      const full = await putFile(path, big || (f.type ? f : new Blob([f], { type: "image/jpeg" })))
        .catch(err => { throw new Error(err.message + " [" + (f.type || "no type") + ", " + Math.round(f.size / 1e5) / 10 + " MB]"); });
      const prev = small ? await putFile(ppath, small) : full;
      if (small) try { await (await caches.open("photos-1")).put(prev, new Response(small, { headers: { "Content-Type": "image/jpeg" } })); } catch (err) { }   // no need to download our own photo
      const photo = { full, prev, path, ppath: small ? ppath : path };
      // Photos are the precious bit: each is kept as it lands, on the day it was picked for, even if another day is open now.
      if (shown === s) { photos.push(photo); queue({ photos: photos.map(p => ({ ...p })) }, true); }
      else write(s, { photos: [...(days[s]?.photos || []), photo] });
    } catch (err) { failed++; say("Photo didn't upload. " + (err && err.message === "Failed to fetch" ? "Couldn't reach Firebase Storage (no signal, or Storage isn't set up)." : (err.message || "Try again."))); }
    uploading--; uploads[s]--; drawThumbs();
  }
  if (!failed && shown === s) say("");
});

/* Saving as you go. Each change waits for a second of quiet, then only the boxes that changed are written, merged
   into the day, so two phones editing different boxes of the same day don't overwrite each other. A day's first write
   carries every field, because the rules want date and photos on every day. */
let pending = {}, pendDate = "", saveTimer = 0;
function queue(fields, now) {
  const s = $("edate").value || today();
  if (pendDate && pendDate !== s) flush();
  pendDate = s; Object.assign(pending, fields);
  $("msg").textContent = "Saving…";
  clearTimeout(saveTimer); saveTimer = setTimeout(flush, now ? 0 : 1000);
}
function flush() {
  clearTimeout(saveTimer);
  if (!pendDate || !Object.keys(pending).length) return;
  const s = pendDate, fields = pending; pending = {}; pendDate = "";
  write(s, fields);   // not queued behind the last save: on weak signal that can take minutes, and Firestore keeps them in order
}
async function write(s, fields) {
  const had = days[s], stamp = { by: firstName(), updated: Date.now() };
  let data;
  if (had) data = { ...fields, ...stamp };
  else {
    data = { date: s, place: "", high: "", bite: "", lol: "", q: question(s), qans: "", score: 0, photos: [], ...fields, ...stamp };
    if (!data.photos.length && !data.place && !data.high && !data.bite && !data.lol && !data.qans && !data.score) { $("msg").textContent = "Saves as you type."; return; }
  }
  busy++;
  const p = fs.doc("journalDays/" + s).set(data, { merge: true });
  days[s] = { ...(had || {}), ...data }; keep("aus.days", days); drawStrip(); drawFeed();
  // Offline, Firestore keeps the write and sends it later, so the promise waits for signal: don't wait with it.
  const online = navigator.onLine;
  try {
    if (online) await p;
    if (!Object.keys(pending).length) $("msg").textContent = online ? "Saved" : "Saved on this phone. It'll sync when you get signal.";
    if (fields.photos) say(online ? "Photos saved." : "");
  } catch (err) {
    const m = err.code === "permission-denied" ? "Didn't save: this email isn't in the database rules yet." : "Didn't save: " + (err.message || "try again");
    $("msg").textContent = m; if (fields.photos) say(m);
  }
  busy--;
}
const TEXT = ["place", "high", "bite", "lol", "qans"];
$("editor").addEventListener("input", e => { if (TEXT.includes(e.target.id)) queue({ [e.target.id]: e.target.value.trim() }); });
$("editor").addEventListener("focusout", e => { if (TEXT.includes(e.target.id)) flush(); });
addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
addEventListener("pagehide", () => flush());

/* ---------- feed ---------- */
/* The date as a cancellation mark: a double ring with wavy lines running off it. */
const postmark = (s, n) => { const d = parse(s); return `<svg class="mark" viewBox="0 0 150 100" role="img" aria-label="${esc(fmt(s))}"><g fill="none" stroke="currentColor" stroke-width="2"><circle cx="50" cy="50" r="47"/><circle cx="50" cy="50" r="31" stroke-width="1.5"/>${[30, 43, 56, 69].map(y => `<path d="M${y === 30 || y === 69 ? 94 : 98} ${y}q7-7 14 0t14 0t14 0t10-3"/>`).join("")}</g><g fill="currentColor" text-anchor="middle"><text class="rt"><textPath href="#ring" startOffset="50%">${n && n > 0 ? "DAY " + n : "AUSTRALIA"}</textPath></text><text x="50" y="41" class="s">${d.toLocaleDateString("en-GB", { weekday: "short" }).toUpperCase()}</text><text x="50" y="59" class="d">${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "short" }).slice(0, 3).toUpperCase()}</text><text x="50" y="72" class="s">${d.getFullYear()}</text></g></svg>`; };
function drawFeed() {
  const list = Object.values(days).sort((a, b) => b.date.localeCompare(a.date));
  if (!list.length) { cards.clear(); $("feed").innerHTML = `<p class="empty">Nothing yet. Your first day will show up here.</p>`; return; }
  if (!cards.size) $("feed").innerHTML = "";
  const seen = new Set(list.map(d => d.date));
  for (const [k, c] of cards) if (!seen.has(k)) { c.el.remove(); cards.delete(k); }
  list.forEach((d, i) => {
    const html = cardHtml(d), old = cards.get(d.date);
    let el = old && old.el;
    if (!old || old.html !== html) {
      const box = document.createElement("div"); box.innerHTML = html; el = box.firstElementChild;
      const was = old && old.el.querySelector(".pics"), now = el.querySelector(".pics");
      if (old) {
        const x = was ? was.scrollLeft : 0, same = was && now && old.pics === now.innerHTML;
        const pics = now ? now.innerHTML : ""; if (same) now.replaceWith(was);   // the words changed: keep the loaded photos
        old.el.replaceWith(el); if (same) was.scrollLeft = x;
        cards.set(d.date, { html, el, pics });
      } else cards.set(d.date, { html, el, pics: now ? now.innerHTML : "" });
      if (ahead) ahead.observe(el); else loadPics(el);
    }
    if ($("feed").children[i] !== el) $("feed").insertBefore(el, $("feed").children[i] || null);
  });
}
/* Cards are kept and only changed ones rebuilt, so saving a word doesn't reload every photo.
   All of a day's photos start loading when it is still about two screens away, including those off to the side. */
const cards = new Map();
const loadPics = el => el.querySelectorAll("img").forEach(im => { im.loading = "eager"; });
const ahead = "IntersectionObserver" in window ? new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { ahead.unobserve(e.target); loadPics(e.target); } }), { rootMargin: "1800px 0px" }) : null;
for (const ev of ["load", "error"]) $("feed").addEventListener(ev, e => { if (e.target.matches?.(".pics img")) e.target.classList.add("in"); }, true);
function cardHtml(d) {
    const n = dayNum(d.date), ph = (d.photos || []).filter(p => okUrl(p.prev) || okUrl(p.full));
    const facts = [["Best bite", d.bite], ["Funniest bit", d.lol], [d.q, d.qans]].filter(f => f[1]);
    const g = stampNo(d.date), title = d.place || (ph.length ? "" : STAMPS[g][1]);
    return `<article class="card g${g}">
      <div class="ground">
      <div class="head"><span class="val">${n && n > 0 ? `${n}<small>day</small>` : `${parse(d.date).getDate()}<small>${parse(d.date).toLocaleDateString("en-GB", { month: "short" })}</small>`}</span>${title ? `<h3>${esc(title)}</h3>` : ""}</div>
      ${ph.length ? `<div class="pics ${ph.length > 1 ? "many" : ""}">${ph.map(p => `<img loading="lazy" decoding="async" src="${esc(okUrl(p.prev) || okUrl(p.full))}" data-full="${esc(okUrl(p.full))}" alt="Photo from ${esc(fmt(d.date))}">`).join("")}</div>` : `<img class="art" loading="lazy" src="${artUrl(g)}" alt="">`}
      <div class="aus" aria-hidden="true">${g < ROTATE ? "Australia" : "Tasmania"}</div>
      </div>
      <div class="body">
        ${postmark(d.date, n)}
        ${d.score ? `<span class="dots" role="img" aria-label="Scored ${+d.score} out of 5">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= d.score ? "on" : ""}"></i>`).join("")}</span>` : ""}
        ${d.high ? `<p class="hl">${esc(d.high)}</p>` : ""}
        ${facts.length ? `<dl class="facts">${facts.map(f => `<div><dt>${esc(f[0])}</dt><dd>${esc(f[1])}</dd></div>`).join("")}</dl>` : ""}
        <div class="end"><button type="button" class="edit" data-d="${esc(d.date)}">Edit</button> ${d.by ? `<span class="by">Last saved by ${esc(d.by)}</span>` : ""}</div>
      </div></article>`;
}
$("feed").addEventListener("click", e => {
  const b = e.target.closest(".edit");
  if (b) { goTo(b.dataset.d); return; }
  const im = e.target.closest(".pics img");
  if (im) { $("lbimg").src = im.src;   // the feed's copy at once, then the sharp one when it arrives
    const full = im.dataset.full; if (full && full !== im.src) { const big = new Image(); big.onload = () => { if ($("lb").classList.contains("open") && $("lbimg").src === im.src) $("lbimg").src = full; }; big.src = full; }
    $("lb").classList.add("open"); $("lbx").focus(); }
});
const closeLb = () => { $("lb").classList.remove("open"); $("lbimg").removeAttribute("src"); };
$("lbx").addEventListener("click", closeLb);
$("lb").addEventListener("click", e => { if (e.target === $("lb")) closeLb(); });
addEventListener("keydown", e => { if (e.key === "Escape") closeLb(); });

/* ---------- opening ---------- */
drawStrip();
if (me) { days = kept("aus.days") || {}; show(); }
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => { });
  // A new version has been fetched: switch to it now if nothing is being written or uploaded, otherwise next time the app is opened.
  navigator.serviceWorker.addEventListener("message", e => { if (e.data === "updated" && !busy && !uploading && !editing() && !$("lb").classList.contains("open") && scrollY < 200) location.reload(); });
}
