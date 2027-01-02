/* Cinema Night server (Cloudflare Worker, single file).
   Secrets: TMDB_KEY and ADMIN_KEY (password for /admin, make it long).
   D1 database bound as DB. Never write a key in this file.
   Cloudflare deploys this file from GitHub (see wrangler.jsonc). */
const APP = "https://michaelw3.github.io/cinema-night/";
const ANDROID = "https://localhost"; // where pages inside the Android app come from
const APPEND = "credits,videos,reviews,keywords,recommendations,similar,watch/providers,translations";
const PER_MINUTE = 90;      // per network
const PER_DAY = 300;        // per user (device on a network)
const NETWORK_PER_DAY = 900; // all devices on one network together
const FEEDBACK_MAX = 160000; // characters in one request, picture included
const PICTURE_COUNT = 500;   // pictures kept in total
const FLAG_AT = 150;        // shown as unusual on the admin page
const KEEP_DAYS = 30;
const BACKUP_MAX = 100000;   // characters per backup
const BACKUP_COUNT = 1000;   // backups in total
const BACKUP_DAYS = 365;     // removed if not saved again for this long
const NIGHT_COUNT = 500;       // movie nights in total
const NIGHT_DAYS = 60;         // removed if unchanged for this long
const minutes = new Map();
let ready = false, cleaned = "";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const img = (size, path) => /^\/[\w.-]+$/.test(path || "") ? "https://image.tmdb.org/t/p/" + size + path : "";
const today = (ago = 0) => new Date(Date.now() - ago * 864e5).toISOString().slice(0, 10);

function busy(ip) {
  const minute = Math.floor(Date.now() / 60000);
  if (minutes.size > 5000) minutes.clear();
  const h = minutes.get(ip);
  if (!h || h.minute !== minute) { minutes.set(ip, { minute, n: 1 }); return false; }
  return ++h.n > PER_MINUTE;
}

/* Network addresses are never stored, only a scrambled form of them. */
async function scramble(text, env) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(env.ADMIN_KEY + "|" + text));
  return [...new Uint8Array(h)].slice(0, 8).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function setup(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS usage (day TEXT, net TEXT, dev TEXT, n INTEGER, PRIMARY KEY (day, net, dev)) WITHOUT ROWID"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS blocked (net TEXT PRIMARY KEY) WITHOUT ROWID"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS backups (id TEXT PRIMARY KEY, data TEXT, day TEXT) WITHOUT ROWID"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS nights (id TEXT PRIMARY KEY, data TEXT, ver INTEGER, day TEXT) WITHOUT ROWID"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS feedback (id INTEGER PRIMARY KEY, day TEXT, name TEXT, text TEXT, ver TEXT, lang TEXT, kind TEXT, status TEXT, reply TEXT, token TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS followups (id INTEGER PRIMARY KEY, fid INTEGER, who TEXT, text TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS extras (fid INTEGER PRIMARY KEY, device TEXT, ask INTEGER DEFAULT 0, asks INTEGER DEFAULT 0)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pictures (id INTEGER PRIMARY KEY, fid INTEGER, image TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS removed (fid INTEGER PRIMARY KEY)")
  ]);
  ready = true;
}

/* Counts one lookup. Returns an error message if it is not allowed. One database write per lookup. */
async function count(req, url, env) {
  const ip = req.headers.get("CF-Connecting-IP") || "?";
  if (busy(ip)) return [429, "Too many requests. Try again in a minute."];
  await setup(env);
  const day = today(), net = await scramble(ip, env), c = url.searchParams.get("c") || "";
  const dev = /^[a-z0-9]{8,20}$/.test(c) ? c : "-";
  if (await env.DB.prepare("SELECT 1 FROM blocked WHERE net = ?").bind(net).first()) return [403, "Access from this network is blocked."];
  /* One phone or browser, on any network. Kept in the same table with a "dev:" mark */
  if (dev !== "-" && await env.DB.prepare("SELECT 1 FROM blocked WHERE net = ?").bind("dev:" + dev).first()) return [403, "This device is blocked."];
  const rows = (await env.DB.prepare("SELECT dev, n FROM usage WHERE day = ? AND net = ?").bind(day, net).all()).results;
  const mine = rows.find(r => r.dev === dev)?.n || 0, all = rows.reduce((a, r) => a + r.n, 0);
  if (mine >= PER_DAY || all >= NETWORK_PER_DAY) return [429, "Daily limit reached. It resets at midnight UTC."];
  await env.DB.prepare("INSERT INTO usage VALUES (?, ?, ?, 1) ON CONFLICT (day, net, dev) DO UPDATE SET n = n + 1").bind(day, net, dev).run();
  if (cleaned !== day) { cleaned = day; await env.DB.prepare("DELETE FROM usage WHERE day < ?").bind(today(KEEP_DAYS)).run();
    await env.DB.prepare("DELETE FROM backups WHERE day < ?").bind(today(BACKUP_DAYS)).run();
    await env.DB.prepare("DELETE FROM nights WHERE day < ?").bind(today(NIGHT_DAYS)).run(); }
  return null;
}

/* Only the requests built here are possible, so the key can't be used for anything else. */
function tmdb(path, params, env) {
  const u = new URL("https://api.themoviedb.org/3" + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const opt = { cf: { cacheTtl: 86400, cacheEverything: true } };
  if (env.TMDB_KEY.length > 40) opt.headers = { Authorization: "Bearer " + env.TMDB_KEY };
  else u.searchParams.set("api_key", env.TMDB_KEY);
  return fetch(u.toString(), opt);
}

function route(url) {
  const movie = url.pathname.match(/^\/(api\/movie|m)\/([1-9]\d{0,9})$/);
  if (movie) return movie[1] === "m"
    ? { page: true, path: "/movie/" + movie[2], params: {} }
    : { path: "/movie/" + movie[2], params: { append_to_response: APPEND, include_video_language: "en,null" } };
  if (url.pathname === "/api/genre/movie/list") return { path: "/genre/movie/list", params: {} };
  if (url.pathname === "/api/providers") {
    const region = url.searchParams.get("region") || "";
    return /^[A-Z]{2}$/.test(region) ? { path: "/watch/providers/movie", params: { watch_region: region } } : null;
  }
  if (url.pathname === "/api/discover/movie") {
    const params = { sort_by: "popularity.desc", include_adult: "false" };
    const take = (name, ok) => { const v = url.searchParams.get(name) || ""; if (ok.test(v)) params[name] = v; };
    take("with_genres", /^\d{1,6}$/);
    take("watch_region", /^[A-Z]{2}$/);
    take("with_watch_providers", /^\d{1,5}(\|\d{1,5}){0,39}$/);
    take("with_watch_monetization_types", /^flatrate\|free\|ads$/);
    take("with_runtime.lte", /^\d{2,3}$/);
    take("vote_count.gte", /^\d{1,4}$/);
    take("primary_release_year", /^\d{4}$/);
    take("primary_release_date.gte", /^\d{4}-\d\d-\d\d$/);
    take("primary_release_date.lte", /^\d{4}-\d\d-\d\d$/);
    take("page", /^([1-9]|1\d|20)$/);
    take("language", /^he-IL$/);
    return { path: "/discover/movie", params };
  }
  if (url.pathname === "/api/search/movie") {
    const query = (url.searchParams.get("query") || "").trim().slice(0, 100), year = url.searchParams.get("primary_release_year");
    if (!query) return null;
    const params = /^\d{4}$/.test(year) ? { query, primary_release_year: year } : { query };
    if (url.searchParams.get("language") === "he-IL") params.language = "he-IL";
    const page = url.searchParams.get("page");
    if (/^([1-9]|1\d|20)$/.test(page)) params.page = page;
    return { path: "/search/movie", params };
  }
  return null;
}

/* Feedback from the app. Also sent to the owner's Telegram if TG_TOKEN and TG_CHAT are set */
async function feedback(req, url, env, text) {
  if (Number(req.headers.get("Content-Length")) > FEEDBACK_MAX) return text("Too big", 413);
  let b;
  try { const raw = await req.text(); if (raw.length > FEEDBACK_MAX) return text("Too big", 413); b = JSON.parse(raw); } catch (e) { return text("Bad request", 400); }
  const message = String(b?.text ?? "").trim().slice(0, 1000);
  if (!message) return text("Write something first.", 400);
  const image = asPicture(b.image);
  if (image === null) return text("This is not a picture.", 400);
  const no = await count(req, url, env);
  if (no) return text(no[1], no[0]);
  if (image && await noRoom(env)) return text("The server has no room for more pictures. Send without one.", 507);
  if ((await env.DB.prepare("SELECT COUNT(*) AS n FROM feedback WHERE day = ?").bind(today()).first()).n >= 100) return text("Too much feedback today. Try again tomorrow.", 429);
  const name = clip(b.name, 80), ver = clip(b.ver, 12), lang = clip(b.lang, 5);
  const kind = ["problem", "idea", "question"].includes(b.kind) ? b.kind : "idea";
  /* Only a scrambled form of the sender's key is kept */
  const token = /^[a-z0-9]{20,64}$/.test(b.key) ? await sha256(b.key) : "";
  await env.DB.prepare("INSERT INTO feedback (day, name, text, ver, lang, kind, status, reply, token) VALUES (?, ?, ?, ?, ?, ?, 'new', '', ?)").bind(today(), name, message, ver, lang, kind, token).run();
  const device = kind === "problem" ? clip(b.device, 240) : "";
  if (device || image) {
    const row = await env.DB.prepare("SELECT MAX(id) AS id FROM feedback WHERE token = ?").bind(token).first();
    await env.DB.prepare("INSERT OR REPLACE INTO extras (fid, device, ask, asks) VALUES (?, ?, 0, 0)").bind(row.id, device).run();
    if (image) await env.DB.prepare("INSERT INTO pictures (fid, image) VALUES (?, ?)").bind(row.id, image).run();
  }
  await env.DB.prepare("DELETE FROM feedback WHERE day < ?").bind(today(365)).run();
  await env.DB.prepare("DELETE FROM followups WHERE fid NOT IN (SELECT id FROM feedback)").run();
  await env.DB.prepare("DELETE FROM extras WHERE fid NOT IN (SELECT id FROM feedback)").run();
  await env.DB.prepare("DELETE FROM pictures WHERE fid NOT IN (SELECT id FROM feedback)").run();
  await env.DB.prepare("DELETE FROM removed WHERE fid NOT IN (SELECT id FROM feedback)").run();
  await tell(env, "Cinema Night " + kind + " (" + ver + ", " + lang + ")\n" + (name ? "From: " + name + "\n" : "") + (device ? device + "\n" : "") + (image ? "With a picture\n" : "") + "\n" + message);
  return text("ok", 200);
}

/* Telegram notice to the owner, when set up */
async function tell(env, message) {
  if (!env.TG_TOKEN || !env.TG_CHAT) return;
  try {
    await fetch("https://api.telegram.org/bot" + env.TG_TOKEN + "/sendMessage", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: env.TG_CHAT, text: message }) });
  } catch (e) {} // it is saved either way
}

/* Only a small JPEG, as the app makes it. Null if it is something else */
const asPicture = v => !v ? "" : typeof v === "string" && v.length <= 150000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(v) ? v : null;
const noRoom = async env => (await env.DB.prepare("SELECT COUNT(*) AS n FROM pictures").first()).n >= PICTURE_COUNT;

/* The sender writes again under their own request */
async function feedbackMore(req, url, env, text) {
  if (Number(req.headers.get("Content-Length")) > FEEDBACK_MAX) return text("Too big", 413);
  let b;
  try { const raw = await req.text(); if (raw.length > FEEDBACK_MAX) return text("Too big", 413); b = JSON.parse(raw); } catch (e) { return text("Bad request", 400); }
  const message = String(b?.text ?? "").trim().slice(0, 1000);
  const image = asPicture(b.image);
  if (image === null) return text("This is not a picture.", 400);
  if (!message && !image) return text("Write something first.", 400);
  if (!/^[a-z0-9]{20,64}$/.test(b.key)) return text("Bad request", 400);
  const no = await count(req, url, env);
  if (no) return text(no[1], no[0]);
  const row = await env.DB.prepare("SELECT id, status, text FROM feedback WHERE token = ?").bind(await sha256(b.key)).first();
  /* Writing under a closed request opens it again */
  if (!row) return text("This request was removed.", 404);
  if ((await env.DB.prepare("SELECT COUNT(*) AS n FROM followups WHERE fid = ?").bind(row.id).first()).n >= 20) return text("This conversation is full.", 429);
  if (image) {
    if (!(await env.DB.prepare("SELECT ask FROM extras WHERE fid = ?").bind(row.id).first())?.ask) return text("A picture was not asked for.", 403);
    if (await noRoom(env)) return text("The server has no room for more pictures. Send without one.", 507);
    await env.DB.prepare("INSERT INTO pictures (fid, image) VALUES (?, ?)").bind(row.id, image).run();
    await env.DB.prepare("UPDATE extras SET ask = 0 WHERE fid = ?").bind(row.id).run();
  }
  await env.DB.prepare("INSERT INTO followups (fid, who, text) VALUES (?, 'user', ?)").bind(row.id, message || "📎").run();
  await env.DB.prepare("UPDATE feedback SET status = 'new' WHERE id = ?").bind(row.id).run();
  await tell(env, "Cinema Night: " + (row.status === "closed" ? "reopened" : "a new message under") + " \"" + row.text.slice(0, 80) + "\"\n\n" + (image ? "With a picture\n" : "") + message);
  return text("ok", 200);
}

/* The sender took a request off their phone. It stays here until the owner deletes it */
async function feedbackRemove(req, env, text) {
  if (busy(req.headers.get("CF-Connecting-IP") || "?")) return text("Too many requests", 429);
  if (Number(req.headers.get("Content-Length")) > 200) return text("Too big", 413);
  let key;
  try { key = JSON.parse(await req.text()).key; } catch (e) { return text("Bad request", 400); }
  if (!/^[a-z0-9]{20,64}$/.test(key)) return text("Bad request", 400);
  await setup(env);
  await env.DB.prepare("INSERT OR IGNORE INTO removed SELECT id FROM feedback WHERE token = ?").bind(await sha256(key)).run();
  return text("ok", 200);
}

/* The status and answer for the requests this phone sent */
async function feedbackStatus(req, env, text) {
  if (busy(req.headers.get("CF-Connecting-IP") || "?")) return text("Too many requests", 429);
  if (Number(req.headers.get("Content-Length")) > 3000) return text("Too big", 413);
  let keys;
  try { keys = JSON.parse(await req.text()).keys.filter(k => /^[a-z0-9]{20,64}$/.test(k)).slice(0, 20); } catch (e) { return text("Bad request", 400); }
  await setup(env);
  const out = [];
  for (const key of keys) {
    const row = await env.DB.prepare("SELECT id, status, reply FROM feedback WHERE token = ?").bind(await sha256(key)).first();
    const more = row ? (await env.DB.prepare("SELECT who, text FROM followups WHERE fid = ? ORDER BY id").bind(row.id).all()).results : [];
    const x = row ? await env.DB.prepare("SELECT ask, asks FROM extras WHERE fid = ?").bind(row.id).first() : null;
    out.push({ key, status: row?.status || "gone", reply: row?.reply || "", more, ask: x?.ask && row.status !== "closed" ? x.asks : 0 });
  }
  return text(JSON.stringify(out), 200);
}

async function admin(req, url, env) {
  const ask = () => new Response("Password needed", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Cinema Night admin"' } });
  const auth = req.headers.get("Authorization") || "";
  let pass = "";
  try { pass = atob(auth.replace(/^Basic /, "")).split(":").slice(1).join(":"); } catch (e) {}
  if (busy("admin|" + req.headers.get("CF-Connecting-IP"))) return new Response("Too many requests", { status: 429 });
  if (!pass || await scramble(pass, env) !== await scramble(env.ADMIN_KEY, env)) return ask();
  await setup(env);
  if (req.method === "GET" && url.searchParams.has("picture")) {
    const row = await env.DB.prepare("SELECT image FROM pictures WHERE id = ?").bind(Number(url.searchParams.get("picture"))).first();
    if (!row?.image) return new Response("No picture", { status: 404 });
    return new Response(Uint8Array.from(atob(row.image.split(",")[1]), c => c.charCodeAt(0)), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  }
  if (req.method === "POST") {
    if (req.headers.get("Origin") !== url.origin) return new Response("Not allowed", { status: 403 });
    const f = await req.formData(), net = String(f.get("net"));
    const what = f.get("do"), id = Number(f.get("id")), reply = String(f.get("reply") ?? "").trim().slice(0, 1000);
    if (["reply", "close", "reopen", "delfb", "delpic", "askpic"].includes(what)) {
      if (what === "delpic") await env.DB.prepare("DELETE FROM pictures WHERE id = ?").bind(Number(f.get("picture"))).run();
      else if (what === "delfb") {
        await env.DB.prepare("DELETE FROM extras WHERE fid = ?").bind(id).run();
        await env.DB.prepare("DELETE FROM pictures WHERE fid = ?").bind(id).run();
        await env.DB.prepare("DELETE FROM removed WHERE fid = ?").bind(id).run();
        await env.DB.prepare("DELETE FROM feedback WHERE id = ?").bind(id).run();
        await env.DB.prepare("DELETE FROM followups WHERE fid = ?").bind(id).run();
      } else {
        /* A typed reply is saved with Reply and with Close */
        if (reply) {
          /* The first answer can be edited until the sender writes again. After that each answer is a new message */
          const talk = await env.DB.prepare("SELECT 1 FROM followups WHERE fid = ?").bind(id).first();
          if (talk) await env.DB.prepare("INSERT INTO followups (fid, who, text) VALUES (?, 'owner', ?)").bind(id, reply).run();
          else await env.DB.prepare("UPDATE feedback SET reply = ? WHERE id = ?").bind(reply, id).run();
          await env.DB.prepare("UPDATE feedback SET status = 'answered' WHERE id = ?").bind(id).run();
        }
        /* Opens room for one more picture */
        if (what === "askpic") await env.DB.prepare("INSERT INTO extras (fid, device, ask, asks) VALUES (?, '', 1, 1) ON CONFLICT (fid) DO UPDATE SET ask = 1, asks = asks + 1").bind(id).run();
        if (what === "close") await env.DB.prepare("UPDATE feedback SET status = 'closed' WHERE id = ?").bind(id).run();
        if (what === "reopen") await env.DB.prepare("UPDATE feedback SET status = CASE WHEN COALESCE((SELECT who FROM followups WHERE fid = feedback.id ORDER BY id DESC LIMIT 1), CASE WHEN reply = '' THEN 'user' ELSE 'owner' END) = 'owner' THEN 'answered' ELSE 'new' END WHERE id = ?").bind(id).run();
      }
      return Response.redirect(url.origin + "/admin" + url.search, 303);
    }
    await env.DB.prepare(f.get("do") === "block" ? "INSERT OR IGNORE INTO blocked VALUES (?)" : "DELETE FROM blocked WHERE net = ?").bind(net).run();
    return Response.redirect(url.origin + "/admin" + url.search, 303);
  }
  const rows = (await env.DB.prepare("SELECT day, net, dev, n FROM usage WHERE day >= ? ORDER BY day DESC, n DESC LIMIT 2000").bind(today(KEEP_DAYS)).all()).results;
  const blocked = new Set((await env.DB.prepare("SELECT net FROM blocked").all()).results.map(r => r.net));
  /* A key is a network code, or "dev:" and a device code */
  const button = key => {
    const off = blocked.has(key), ask = key.startsWith("dev:") ? "Block this device? It will be stopped on any network." : "Block this network? Every device on it will be blocked.";
    return `<form method="post"><input type="hidden" name="net" value="${esc(key)}"><button name="do" value="${off ? "unblock" : "block"}"${off ? ' class="bad"' : ` onclick="return confirm('${ask}')"`}>${off ? "Unblock" : "Block"}</button></form>`;
  };
  const now = rows.filter(r => r.day === today());
  const all = (await env.DB.prepare("SELECT id, day, name, text, ver, lang, kind, status, reply FROM feedback ORDER BY id DESC LIMIT 200").all()).results;
  const open = all.filter(n => n.status !== "closed");
  const tabs = [["problem", "Problems"], ["idea", "Ideas"], ["question", "Questions"], ["closed", "Closed"], ["usage", "Usage"]];
  const inTab = k => k === "closed" ? all.filter(n => n.status === "closed") : open.filter(n => n.kind === k);
  const asked = url.searchParams.get("tab");
  /* Without a choice, the first group that has something waiting */
  const tab = tabs.some(([k]) => k === asked) ? asked : (["problem", "idea", "question"].find(k => inTab(k).length) || "problem");
  const nav = tabs.map(([k, title]) => `<a href="/admin?tab=${k}"${k === tab ? ' class="on" aria-current="page"' : ""}><b>${k === "usage" ? new Set(now.map(r => r.dev === "-" ? r.net : r.dev)).size : inTab(k).length}</b>${title}</a>`).join("");
  const talk = new Map();
  for (const m of (await env.DB.prepare("SELECT fid, who, text FROM followups ORDER BY id").all()).results) talk.set(m.fid, [...(talk.get(m.fid) || []), m]);
  const extra = new Map((await env.DB.prepare("SELECT fid, device, ask FROM extras").all()).results.map(r => [r.fid, r]));
  const pics = new Map();
  for (const p of (await env.DB.prepare("SELECT id, fid FROM pictures ORDER BY id").all()).results) pics.set(p.fid, [...(pics.get(p.fid) || []), p.id]);
  /* A form holds one picture id, so each Delete picture button is its own small form after the card */
  const attached = n => {
    const x = extra.get(n.id);
    return (x?.device ? `<small class="dev">${esc(x.device)}</small>` : "") + (pics.get(n.id) || []).map(p =>
      `<a href="/admin?picture=${p}" target="_blank"><img class="shot" loading="lazy" alt="Picture sent with this request" src="/admin?picture=${p}"></a>` +
      `<button name="picture" value="${p}" form="del${p}" class="bad wide">Delete picture</button>`).join("");
  };
  const removers = n => (pics.get(n.id) || []).map(p => `<form method="post" id="del${p}" onsubmit="return confirm('Delete this picture for good?')"><input type="hidden" name="do" value="delpic"><input type="hidden" name="id" value="${Number(n.id)}"></form>`).join("");
  const asking = n => extra.get(n.id)?.ask ? `<p class="none">Waiting for one more picture</p>` : act("askpic", "Ask for a picture", "wide");
  /* Requests their sender has removed from their own list */
  const dropped = new Set((await env.DB.prepare("SELECT fid FROM removed").all()).results.map(r => r.fid));
  const erase = `<button name="do" value="delfb" class="bad" onclick="return confirm('Delete this request for good?')">Delete</button>`;
  const bubble = (who, words) => `<p class="${who === "owner" ? "answer" : "theirs"}" dir="auto"><small>${who === "owner" ? "You" : "Them"}</small>${esc(words)}</p>`;
  const act = (what, label, style) => `<button name="do" value="${what}"${style ? ` class="${style}"` : ""}>${label}</button>`;
  const kinds = { problem: "Problem", idea: "Idea", question: "Question" };
  const note = n => `<form method="post" class="card"><input type="hidden" name="id" value="${Number(n.id)}">` +
    `<header><span>${tab === "closed" ? esc(kinds[n.kind] || "Idea") + " · " : ""}${esc(n.day)}</span><em class="${esc(n.status)}">${esc(n.status)}</em></header>` +
    `<p dir="auto">${esc(n.text)}</p><small>${n.name ? esc(n.name) + " · " : ""}version ${esc(n.ver)} · ${esc(n.lang)}</small>` + attached(n) +
    (n.status === "closed" || talk.has(n.id) || dropped.has(n.id) ? (n.reply ? bubble("owner", n.reply) : "") + (talk.get(n.id) || []).map(m => bubble(m.who, m.text)).join("") : "") +
    (dropped.has(n.id) ? `<p class="gone">Removed by the user. Only you still see it.</p>` : "") +
    (n.status === "closed" ? `<div class="two">${act("reopen", "Reopen")}${erase}</div>`
      : dropped.has(n.id) ? `<div class="two">${act("close", "Close")}${erase}</div>`
      : `<textarea name="reply" dir="auto" maxlength="1000" rows="3" placeholder="Your reply" aria-label="Your reply">${talk.has(n.id) ? "" : esc(n.reply)}</textarea><div class="two">${act("close", "Close")}${act("reply", "Reply", "main")}</div>${asking(n)}<div class="only">${erase}</div>`) + "</form>" + removers(n);
  const requests = () => inTab(tab).map(note).join("") || `<p class="none">${tab === "closed" ? "Nothing closed yet" : "Nothing waiting"}</p>`;
  const usage = () => {
    const sum = list => list.reduce((a, r) => a + r.n, 0);
    const days = [...new Set([today(), ...rows.map(r => r.day)])], users = [...new Set(rows.map(r => r.dev).filter(d => d !== "-"))].sort();
    const nets = [...new Set(rows.map(r => r.net))].sort();
    /* A day, a network, a device, or any mix. Nothing chosen shows the last 7 days */
    const day = days.includes(url.searchParams.get("day")) ? url.searchParams.get("day") : "";
    const user = users.includes(url.searchParams.get("user")) ? url.searchParams.get("user") : "";
    const net = nets.includes(url.searchParams.get("net")) ? url.searchParams.get("net") : "";
    const list = rows.filter(r => (!user || r.dev === user) && (!net || r.net === net) && (day ? r.day === day : user || net ? true : r.day >= today(6)));
    /* A tap on a column heading sorts by it, a second tap turns the order around. Default: newest day, busiest first */
    const columns = [["day", "Day"], ["net", "Network"], ["dev", "Device"], ["n", "Lookups"]];
    const sort = columns.some(([k]) => k === url.searchParams.get("sort")) ? url.searchParams.get("sort") : "";
    const dir = url.searchParams.get("dir") === "asc" ? "asc" : "desc";
    if (sort) list.sort((a, b) => (sort === "n" ? a.n - b.n : a[sort].localeCompare(b[sort])) * (dir === "asc" ? 1 : -1) || b.day.localeCompare(a.day) || b.n - a.n);
    /* The download gets the same rows as the table */
    if (url.searchParams.has("export")) return list;
    /* Lookups per day for the last two weeks, following the network and device filters. Tap a day to pick it */
    const series = [...Array(14)].map((_, i) => { const d = today(13 - i); return [d, sum(rows.filter(r => r.day === d && (!user || r.dev === user) && (!net || r.net === net)))]; });
    const top = Math.max(1, ...series.map(([, n]) => n));
    const chart = `<div class="card"><h3>Lookups per day</h3><svg class="chart" viewBox="0 0 322 132" role="img" aria-label="Lookups per day, last 14 days">` + series.map(([d, n], i) => {
      const x = i * 23, h = n ? Math.max(3, Math.round(n / top * 92)) : 0, to = new URLSearchParams({ tab: "usage", day: d === day ? "" : d, net, user, sort, dir });
      return `<a href="/admin?${esc(to.toString())}" aria-label="${d}: ${n}"><title>${d}: ${n}</title><rect x="${x}" y="0" width="23" height="132" fill="transparent"/>` +
        (n ? `<rect x="${x + 3}" y="${112 - h}" width="17" height="${h}" rx="3" fill="#85b7eb"${day && d !== day ? ' opacity=".35"' : ""}/><text x="${x + 11.5}" y="${107 - h}">${n}</text>` : "") +
        `<text x="${x + 11.5}" y="128" class="d">${d.slice(8)}</text></a>`;
    }).join("") + `<line x1="0" x2="322" y1="112.5" y2="112.5" stroke="#444"/></svg></div>`;
    const save = `<a class="save" href="/admin?${esc(new URLSearchParams({ tab: "usage", day, net, user, sort, dir, export: "csv" }).toString())}" download>Download spreadsheet (CSV)</a>`;
    const head = columns.map(([k, title]) => {
      const on = (sort || "day") === k, next = on ? (dir === "asc" ? "desc" : "asc") : k === "net" || k === "dev" ? "asc" : "desc";
      const to = new URLSearchParams({ tab: "usage", day, net, user, sort: k, dir: next });
      return `<th${on ? ` aria-sort="${dir === "asc" ? "ascending" : "descending"}"` : ""}><a href="/admin?${esc(to.toString())}">${title}${on ? (dir === "asc" ? " ▲" : " ▼") : ""}</a></th>`;
    }).join("");
    const options = (all, chosen, first, label) => `<option value="">${first}</option>` + all.map(v => `<option value="${esc(v)}"${v === chosen ? " selected" : ""}>${esc(label(v))}</option>`).join("");
    const filters = `<form method="get" class="filters"><input type="hidden" name="tab" value="usage">` +
      (sort ? `<input type="hidden" name="sort" value="${sort}"><input type="hidden" name="dir" value="${dir}">` : "") +
      `<label>Day<select name="day" onchange="this.form.submit()">${options(days, day, "All", v => v.slice(5))}</select></label>` +
      `<label>Network<select name="net" onchange="this.form.submit()">${options(nets, net, "All", v => v.slice(0, 6))}</select></label>` +
      `<label>Device<select name="user" onchange="this.form.submit()">${options(users, user, "All", v => v.slice(0, 4))}</select></label></form>`;
    const table = list.map(r => `<tr${r.n >= FLAG_AT ? ' class="hot"' : ""}><td>${esc(r.day.slice(5))}</td><td>${esc(r.net.slice(0, 6))}${button(r.net)}</td><td>${esc(r.dev.slice(0, 4))}${r.dev === "-" ? "" : button("dev:" + r.dev)}</td><td>${r.n}${r.n >= FLAG_AT ? " ⚠" : ""}</td></tr>`).join("");
    const stats = day || user || net ? [[new Set(list.map(r => r.dev === "-" ? r.net : r.dev)).size, "users"], [sum(list), "lookups"], [new Set(list.map(r => r.day)).size, "active days"]]
      : [[new Set(now.map(r => r.dev === "-" ? r.net : r.dev)).size, "users today"], [sum(now), "lookups today"], [sum(list), "last 7 days"]];
    return filters + `<div class="stats">${stats.map(([n, label]) => `<div><b>${n}</b>${n === 1 ? label.replace(/(user|lookup|day)s\b/, "$1") : label}</div>`).join("")}</div>` + chart +
      `<div class="card"><table class="use">${table ? `<tr>${head}</tr>` + table : "<tr><td>No use</td></tr>"}</table></div>` + save +
      (blocked.size ? `<h2>Blocked</h2><div class="card"><table>${[...blocked].map(n => `<tr><td>${n.startsWith("dev:") ? "Device " + esc(n.slice(4, 8)) : "Network " + esc(n.slice(0, 6))}</td><td>${button(n)}</td></tr>`).join("")}</table></div>` : "") +
      `<p class="none">⚠ means ${FLAG_AT} or more in a day. Limit: ${PER_DAY} per user. Network is a scrambled internet address, shared by everyone on the same Wi-Fi. Device is one phone or browser. Block under a network stops everyone on it. Block under a device stops that one on any network, until its browser data is cleared.</p>`;
  };
  if (url.searchParams.get("export") === "csv") {
    url.searchParams.set("tab", "usage");
    /* The codes are only letters and digits, so nothing here can turn into a spreadsheet formula */
    const csv = "\uFEFFDay,Network,Device,Lookups\r\n" + usage().map(r => [r.day, r.net.slice(0, 6), r.dev === "-" ? "" : r.dev.slice(0, 4), r.n].join(",")).join("\r\n");
    return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="cinema-night-usage-${today()}.csv"`, "Cache-Control": "no-store" } });
  }
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#222229"><title>Cinema Night admin</title>
<style>*{box-sizing:border-box}body{font:15px system-ui,sans-serif;margin:0;background:#16161a;color:#eee}
.top{position:sticky;top:0;background:#222229;box-shadow:0 2px 6px #0006}.top>div,main{max-width:640px;margin:0 auto}
h1{font-size:18px;margin:0;padding:14px 16px 8px}nav{display:flex}nav a{flex:1;min-width:0;text-align:center;padding:6px 2px 8px;font-size:12px;color:#aaa;text-decoration:none;border-bottom:3px solid transparent}
nav b{display:block;font-size:18px;color:#eee}nav a.on{color:#85b7eb;border-bottom-color:#85b7eb}
main{padding:12px}h2{font-size:14px;color:#aaa;margin:18px 4px 8px}
.card{display:block;background:#222229;border-radius:12px;padding:12px;margin:0 0 12px}.card header{display:flex;justify-content:space-between;color:#999;font-size:13px}
em{font-style:normal;font-weight:600;text-transform:capitalize}em.new{color:#85b7eb}em.answered{color:#ffb454}
.card p{white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0}small{color:#999}.answer{border-left:3px solid #85b7eb;padding-left:8px}
textarea{display:block;width:100%;margin:10px 0 0;background:#16161a;color:#eee;border:1px solid #444;border-radius:8px;padding:10px;font:inherit;resize:vertical}
button{height:40px;background:#2c2c34;color:#eee;border:1px solid #444;border-radius:8px;padding:0 14px;font:inherit}button.main{background:#0c447c;border-color:#85b7eb}button.bad{color:#f0997b}
.two{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px}.stats div{background:#222229;border-radius:12px;padding:10px 4px;text-align:center;font-size:12px;color:#aaa}.stats b{display:block;font-size:22px;color:#eee}
table{border-collapse:collapse;width:100%}td{padding:4px;border-bottom:1px solid #333;height:49px}td:last-child{text-align:right}tr:last-child td{border:0}.hot{color:#ffb454}td form{margin:0}
th{font-size:12px;font-weight:400;text-align:left;padding:0;border-bottom:1px solid #333}th a{display:block;padding:8px 4px;color:#999;text-decoration:none;white-space:nowrap}th[aria-sort] a{color:#85b7eb}.use td{white-space:nowrap;vertical-align:top;padding:8px 4px}.use td:last-child{text-align:left}.use button{display:block;height:34px;width:76px;padding:0;margin:4px 0 0;font-size:13px}.filters{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:12px}.filters label{font-size:12px;color:#999}.filters select{display:block;margin-top:4px;color:#eee;font-size:15px}select{height:40px;width:100%;background:#222229;color:#eee;border:1px solid #444;border-radius:8px;padding:0 8px;font:inherit}.theirs{border-left:3px solid #777;padding-left:8px}.card p small{display:block}
.dev{display:block}.shot{display:block;max-width:100%;max-height:260px;margin:10px auto 8px;border-radius:8px}button.wide{width:100%;margin-top:8px}.card>.wide{display:block}form[id^=del]{display:none}
h3{font-size:13px;font-weight:400;color:#999;margin:0 0 8px}.chart{display:block;width:100%;height:auto}.chart text{fill:#eee;font-size:10px;text-anchor:middle}.chart text.d{fill:#999}.save{display:flex;align-items:center;justify-content:center;height:40px;margin:0 0 12px;background:#2c2c34;color:#eee;border:1px solid #444;border-radius:8px;text-decoration:none}
.gone{color:#ffb454;font-size:13px}.only button{width:100%;margin-top:8px}
.none{color:#999;text-align:center;margin:24px 8px;font-size:13px}</style>
<div class="top"><div><h1>Cinema Night · Admin</h1><nav>${nav}</nav></div></div>
<main>${tab === "usage" ? usage() : requests()}</main></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

/* Backups arrive already encrypted by the app; the server can't read them.
   GET reads, POST saves, POST with an empty body deletes. */
async function backup(req, id, env, text) {
  if (req.method === "GET") {
    const row = await env.DB.prepare("SELECT data FROM backups WHERE id = ?").bind(id).first();
    return row ? text(row.data, 200) : text("No backup for that code", 404);
  }
  if (Number(req.headers.get("Content-Length")) > BACKUP_MAX) return text("Backup is too big", 413);
  const data = await req.text();
  if (!data) { await env.DB.prepare("DELETE FROM backups WHERE id = ?").bind(id).run(); return text("Deleted", 200); }
  if (data.length > BACKUP_MAX) return text("Backup is too big", 413);
  if (!/^[A-Za-z0-9._-]+$/.test(data)) return text("Not a backup", 400);
  if (!await env.DB.prepare("SELECT 1 FROM backups WHERE id = ?").bind(id).first()
    && (await env.DB.prepare("SELECT COUNT(*) AS n FROM backups").first()).n >= BACKUP_COUNT) return text("The server has no room for new backups", 507);
  await env.DB.prepare("INSERT INTO backups VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data, day = excluded.day").bind(id, data, today()).run();
  return text("Saved", 200);
}

/* Movie nights: one row per night holding a small document.
   Members are known by a random secret made on their phone; only its hash is kept. */
const sha256 = async t => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map(b => b.toString(16).padStart(2, "0")).join("");
const random = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => (b % 36).toString(36)).join("");
const clip = (v, n) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, n);
const whole = (v, min, max, other) => Number.isInteger(v) && v >= min && v <= max ? v : other;

function details(d, b) {
  d.title = clip(b.title, 60) || d.title || "Movie night";
  d.when = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(b.when) ? b.when : "";
  d.place = clip(b.place, 80);
  d.address = clip(b.address, 160);
  const point = typeof b.lat === "number" && typeof b.lon === "number" && Math.abs(b.lat) <= 90 && Math.abs(b.lon) <= 180;
  d.lat = point ? b.lat : null; d.lon = point ? b.lon : null;
}

/* A movie as the app sends it, cleaned. Null if it is not one */
const asMovie = (x, by) => Number.isInteger(x?.id) && x.id >= 1 && clip(x.title, 200) ? { id: x.id, title: clip(x.title, 200), year: clip(x.year, 4), runtime: whole(x.runtime, 1, 900, 0), poster: /^\/[\w.-]+$/.test(x.poster || "") ? x.poster : "", by, votes: [] } : null;

/* When only the host chooses, every movie of the night is in the lineup */
function hostLineup(d) {
  const ids = d.movies.map(m => m.id);
  d.lineup = [...(d.lineup || []).filter(v => ids.includes(v)), ...ids.filter(v => !(d.lineup || []).includes(v))];
  d.winner = d.lineup[0] || null;
}

/* Who chooses. Changing it opens voting again, or puts everything suggested into the lineup */
function setMode(d, mode) {
  if (mode !== "host" && mode !== "vote") return;
  const was = d.mode || "vote";
  d.mode = mode;
  if (mode === "host") hostLineup(d);
  else if (was === "host") { d.winner = null; d.lineup = []; }
}

/* Changes the night. Returns an error message if that is not allowed. */
function change(d, me, b, hash) {
  const host = me && me.id === d.host;
  if (b.do === "join") {
    if (me) return null;
    const name = clip(b.name, 30);
    if (!name) return "Type your name.";
    /* Somebody the host already added by name takes that place */
    const added = d.members.find(m => m.guest && m.name.toLowerCase() === name.toLowerCase());
    if (added) { added.h = hash; delete added.guest; return null; }
    if (d.members.length >= 30) return "This movie night is full.";
    d.members.push({ id: random(6), name, h: hash, rsvp: "" });
    return null;
  }
  if (!me) return "Join this movie night first.";
  const movie = d.movies.find(m => m.id === b.movie?.id || m.id === b.id);
  const item = d.items.find(i => i.id === b.id);
  const drop = who => {
    d.members = d.members.filter(m => m.id !== who);
    d.movies.forEach(m => { m.votes = m.votes.filter(v => v !== who); });
    d.items.forEach(i => { if (i.by === who) i.by = null; });
  };
  if (b.do === "rsvp") me.rsvp = ["yes", "no"].includes(b.v) ? b.v : "";
  else if (b.do === "suggest") {
    const added = asMovie(b.movie, me.id);
    if (d.mode === "host") { if (!host) return "The host chooses the movies."; }
    else if (d.winner) return "Voting is closed.";
    if (!added) return "Not a movie.";
    if (movie) return "Already suggested.";
    if (d.mode !== "host" && d.movies.filter(m => m.by === me.id).length >= d.maxSuggest) return "You have no suggestions left.";
    if (d.movies.length >= 40) return "The list is full.";
    d.movies.push(added);
    if (d.mode === "host") hostLineup(d);
  } else if (b.do === "unsuggest") {
    if (d.mode === "host") { if (!host) return "Only the host can do that."; }
    else if (d.winner) return "Voting is closed.";
    if (movie && (host || movie.by === me.id)) d.movies = d.movies.filter(m => m !== movie);
    if (d.mode === "host") hostLineup(d);
  } else if (b.do === "vote") {
    if (d.mode === "host") return "The host chooses the movies.";
    if (d.winner) return "Voting is closed.";
    if (!movie) return null;
    if (movie.votes.includes(me.id)) movie.votes = movie.votes.filter(v => v !== me.id);
    else if (d.maxVotes && d.movies.filter(m => m.votes.includes(me.id)).length >= d.maxVotes) return "You have no votes left.";
    else movie.votes.push(me.id);
  } else if (b.do === "addItem") {
    const text = clip(b.text, 60);
    if (!text) return null;
    if (d.items.length >= 50) return "The list is full.";
    d.items.push({ id: random(6), text, added: me.id, by: null });
  } else if (b.do === "take") {
    if (!item) return null;
    if (item.by === me.id) item.by = null;
    else if (item.by && d.members.some(m => m.id === item.by)) return "Someone already took that.";
    else item.by = me.id;
  } else if (b.do === "removeItem") {
    if (item && (host || item.added === me.id)) d.items = d.items.filter(i => i !== item);
  } else if (b.do === "say") {
    const text = clip(b.text, 300);
    if (text) d.chat = [...d.chat, { by: me.id, name: me.name, text, at: Date.now() }].slice(-100);
  } else if (b.do === "leave") {
    if (host) return "The host can't leave. End the movie night instead.";
    drop(me.id);
  } else if (!host) return "Only the host can do that.";
  else if (b.do === "addGuest") {
    const name = clip(b.name, 30);
    if (!name) return "Type your name.";
    if (d.members.length >= 30) return "This movie night is full.";
    if (d.members.some(m => m.name.toLowerCase() === name.toLowerCase())) return "That name is already on the list.";
    d.members.push({ id: random(6), name, h: "", guest: true, rsvp: "yes" });
  } else if (b.do === "settings") {
    details(d, b);
    d.maxSuggest = whole(b.maxSuggest, 1, 10, d.maxSuggest);
    d.maxVotes = whole(b.maxVotes, 0, 20, d.maxVotes);
    d.count = whole(b.count, 1, 40, d.count || 1);
    d.gap = whole(b.gap, 0, 60, d.gap ?? 10);
    setMode(d, b.mode);
  } else if (b.do === "pick") { if (movie) { d.winner = movie.id; d.lineup = [movie.id]; } }
  else if (b.do === "lineup") {
    /* The movies of the night, in viewing order. Setting it closes voting */
    const ids = [...new Set(Array.isArray(b.ids) ? b.ids : [])].filter(v => d.movies.some(m => m.id === v));
    if (!ids.length) return "The lineup is empty.";
    d.lineup = ids; d.winner = ids[0];
    if (d.mode === "host") d.movies = d.movies.filter(m => ids.includes(m.id));
  }
  else if (b.do === "reopen") { if (d.mode !== "host") { d.winner = null; d.lineup = []; } }
  else if (b.do === "kick") { if (b.id !== me.id) drop(b.id); }
  else return "Unknown action.";
  return null;
}

/* What one person may see */
function view(d, me) {
  const host = d.members.find(m => m.id === d.host);
  if (!me) return { joined: false, title: d.title, when: d.when, host: host?.name || "" };
  const { members, ...rest } = d;
  return { ...rest, joined: true, you: me.id, members: members.map(({ h, ...m }) => m) };
}

async function night(req, url, id, env, text) {
  if (Number(req.headers.get("Content-Length")) > 12000) return text("Too big", 413);
  let b;
  try { const raw = await req.text(); if (raw.length > 12000) return text("Too big", 413); b = JSON.parse(raw); } catch (e) { return text("Bad request", 400); }
  if (!b || !/^[a-z0-9]{20,64}$/.test(b.token)) return text("Bad request", 400);
  /* Looking is free; changing counts against the daily limit */
  if (b.do === "get") { if (busy(req.headers.get("CF-Connecting-IP") || "?")) return text("Too many requests. Try again in a minute.", 429); await setup(env); }
  else { const no = await count(req, url, env); if (no) return text(no[1], no[0]); }
  const hash = await sha256(b.token);

  if (!id) {
    if (b.do !== "create") return text("Bad request", 400);
    const name = clip(b.name, 30);
    if (!name) return text("Type your name.", 400);
    if ((await env.DB.prepare("SELECT COUNT(*) AS n FROM nights").first()).n >= NIGHT_COUNT) return text("The server has no room for new movie nights", 507);
    const me = { id: random(6), name, h: hash, rsvp: "yes" };
    const d = { host: me.id, maxSuggest: 2, maxVotes: 0, winner: null, count: 1, gap: 10, lineup: [], members: [me], movies: [], items: [], chat: [] };
    details(d, b);
    /* Movies the host picked on their list before creating the night */
    for (const x of (Array.isArray(b.movies) ? b.movies : []).slice(0, 20)) { const m = asMovie(x, me.id); if (m && !d.movies.some(v => v.id === m.id)) d.movies.push(m); }
    setMode(d, b.mode);
    const key = random(16);
    await env.DB.prepare("INSERT INTO nights VALUES (?, ?, 1, ?)").bind(key, JSON.stringify(d), today()).run();
    return text(JSON.stringify({ id: key, ver: 1, ...view(d, me) }), 200);
  }

  /* Retried if somebody else changed the night in the same moment */
  for (let tries = 0; tries < 5; tries++) {
    const row = await env.DB.prepare("SELECT data, ver FROM nights WHERE id = ?").bind(id).first();
    if (!row) return text("This movie night is over.", 404);
    const d = JSON.parse(row.data), me = d.members.find(m => m.h === hash);
    if (b.do === "get") return text(JSON.stringify({ id, ver: row.ver, ...view(d, me) }), 200);
    if (b.do === "end") {
      if (me?.id !== d.host) return text("Only the host can do that.", 403);
      await env.DB.prepare("DELETE FROM nights WHERE id = ?").bind(id).run();
      return text("{}", 200);
    }
    const no = change(d, me, b, hash);
    if (no) return text(no, 400);
    const done = await env.DB.prepare("UPDATE nights SET data = ?, ver = ver + 1, day = ? WHERE id = ? AND ver = ?").bind(JSON.stringify(d), today(), id, row.ver).run();
    if ((done.meta?.changes ?? done.changes) === 1) return text(JSON.stringify({ id, ver: row.ver + 1, ...view(d, d.members.find(m => m.h === hash)) }), 200);
  }
  return text("Busy, try again.", 503);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), web = new URL(APP).origin;
    const origin = req.headers.get("Origin") === ANDROID ? ANDROID : web; // the only two callers allowed
    const cors = { "Access-Control-Allow-Origin": origin, Vary: "Origin" };
    const text = (msg, status) => new Response(msg, { status, headers: { ...cors, "Content-Type": "text/plain; charset=utf-8" } });
    const missing = ["TMDB_KEY", "ADMIN_KEY", "DB"].filter(k => !env[k]);
    if (missing.length) return text("Server setup is missing: " + missing.join(", "), 500);
    try {
      if (url.pathname === "/admin") return await admin(req, url, env);
      const b = url.pathname.match(/^\/api\/backup\/([a-f0-9]{64})$/);
      if (b && (req.method === "GET" || req.method === "POST")) {
        if (req.headers.get("Origin") !== origin) return text("Not allowed", 403);
        const no = await count(req, url, env);
        return no ? text(no[1], no[0]) : await backup(req, b[1], env, text);
      }
      /* Country of the connection, for the app's streaming setting. Nothing is stored. */
      if (req.method === "GET" && url.pathname === "/api/country") {
        if (req.headers.get("Origin") !== origin) return text("Not allowed", 403);
        if (busy(req.headers.get("CF-Connecting-IP") || "?")) return text("Too many requests", 429);
        return text(req.cf?.country || "", 200);
      }
      if (req.method === "POST" && url.pathname === "/api/feedback/more") {
        if (req.headers.get("Origin") !== origin) return text("Not allowed", 403);
        return await feedbackMore(req, url, env, text);
      }
      if (req.method === "POST" && url.pathname === "/api/feedback/remove") {
        if (req.headers.get("Origin") !== origin) return text("Not allowed", 403);
        return await feedbackRemove(req, env, text);
      }
      if (req.method === "POST" && url.pathname === "/api/feedback/status") {
        if (req.headers.get("Origin") !== origin) return text("Not allowed", 403);
        return await feedbackStatus(req, env, text);
      }
      if (req.method === "POST" && url.pathname === "/api/feedback") {
        if (req.headers.get("Origin") !== origin) return text("Not allowed", 403);
        return await feedback(req, url, env, text);
      }
      const n = url.pathname.match(/^\/api\/night(?:\/([a-z0-9]{16}))?$/);
      if (n && req.method === "POST") {
        if (req.headers.get("Origin") !== origin) return text("Not allowed", 403);
        return await night(req, url, n[1], env, text);
      }
      /* What this person used today. Reading it costs nothing from the limit. */
      if (req.method === "GET" && url.pathname === "/api/usage") {
        if (req.headers.get("Origin") !== origin) return text("Not allowed", 403);
        const ip = req.headers.get("CF-Connecting-IP") || "?";
        if (busy(ip)) return text("Too many requests", 429);
        await setup(env);
        const c = url.searchParams.get("c") || "", dev = /^[a-z0-9]{8,20}$/.test(c) ? c : "-";
        const row = await env.DB.prepare("SELECT n FROM usage WHERE day = ? AND net = ? AND dev = ?").bind(today(), await scramble(ip, env), dev).first();
        return text(JSON.stringify({ used: row?.n || 0, limit: PER_DAY }), 200);
      }
      const r = req.method === "GET" && route(url);
      if (!r) return text("Not found", 404);
      /* Search without an own key stays off until the variable OPEN is set to yes. */
      if (env.OPEN !== "yes" && /^\/api\/(search|discover|genre)/.test(url.pathname)) return text("Search without a key is off", 404);
      /* Only the app may call /api. This stops other websites, not a determined script. */
      if (!r.page && req.headers.get("Origin") !== origin) return text("Not allowed", 403);
      const no = await count(req, url, env);
      if (no) return text(no[1], no[0]);

      const res = await tmdb(r.path, r.params, env);
      if (!res.ok) return text(res.status === 404 ? "Movie not found" : "TMDB error", res.status === 404 ? 404 : 502);
      if (!r.page) return new Response(res.body, { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "private, max-age=3600" } });
      return preview(await res.json(), url);
    } catch (e) {
      return text("Server error. Try again later.", 503);
    }
  }
};

function preview(d, url) {
  const rating = ["loved", "good", "meh", "bad"].includes(url.searchParams.get("r")) ? url.searchParams.get("r") : "";
  const note = (url.searchParams.get("n") || "").slice(0, 140);
  const title = d.title + (d.release_date ? " (" + d.release_date.slice(0, 4) + ")" : "");
  const about = [d.vote_count ? "★ " + Number(d.vote_average).toFixed(1) : "", (d.genres || []).map(g => g.name).join(", "), d.overview || ""]
    .filter(Boolean).join(" · ").slice(0, 200);
  const picture = img("w780", d.backdrop_path) || img("w500", d.poster_path);
  const target = APP + "#/t/" + d.id + "/" + (rating || "-") + "/" + encodeURIComponent(note);
  return new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta property="og:type" content="website">
<meta property="og:site_name" content="Cinema Night">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(note ? "“" + note + "” · " + about : about)}">
${picture ? `<meta property="og:image" content="${picture}">\n<meta name="twitter:card" content="summary_large_image">` : ""}
<meta http-equiv="refresh" content="0;url=${esc(target)}">
</head><body><p><a href="${esc(target)}">Open ${esc(title)} in Cinema Night</a></p></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, max-age=3600" } });
}
