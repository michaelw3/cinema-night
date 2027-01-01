/* Cinema Night server (Cloudflare Worker, single file).
   Secrets: TMDB_KEY and ADMIN_KEY (password for /admin, make it long).
   D1 database bound as DB. Never write a key in this file.
   Cloudflare deploys this file from GitHub (see wrangler.jsonc). */
const APP = "https://michaelw3.github.io/cinema-night/";
const APPEND = "credits,videos,reviews,keywords,recommendations,similar,watch/providers,translations";
const PER_MINUTE = 90;      // per network
const PER_DAY = 300;        // per user (device on a network)
const NETWORK_PER_DAY = 900; // all devices on one network together
const FLAG_AT = 150;        // shown as unusual on the admin page
const KEEP_DAYS = 30;
const BACKUP_MAX = 100000;   // characters per backup
const BACKUP_COUNT = 1000;   // backups in total
const BACKUP_DAYS = 365;     // removed if not saved again for this long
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
    env.DB.prepare("CREATE TABLE IF NOT EXISTS backups (id TEXT PRIMARY KEY, data TEXT, day TEXT) WITHOUT ROWID")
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
  const rows = (await env.DB.prepare("SELECT dev, n FROM usage WHERE day = ? AND net = ?").bind(day, net).all()).results;
  const mine = rows.find(r => r.dev === dev)?.n || 0, all = rows.reduce((a, r) => a + r.n, 0);
  if (mine >= PER_DAY || all >= NETWORK_PER_DAY) return [429, "Daily limit reached. It resets at midnight UTC."];
  await env.DB.prepare("INSERT INTO usage VALUES (?, ?, ?, 1) ON CONFLICT (day, net, dev) DO UPDATE SET n = n + 1").bind(day, net, dev).run();
  if (cleaned !== day) { cleaned = day; await env.DB.prepare("DELETE FROM usage WHERE day < ?").bind(today(KEEP_DAYS)).run();
    await env.DB.prepare("DELETE FROM backups WHERE day < ?").bind(today(BACKUP_DAYS)).run(); }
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
  if (url.pathname === "/api/search/movie") {
    const query = (url.searchParams.get("query") || "").trim().slice(0, 100), year = url.searchParams.get("primary_release_year");
    if (!query) return null;
    return { path: "/search/movie", params: /^\d{4}$/.test(year) ? { query, primary_release_year: year } : { query } };
  }
  return null;
}

async function admin(req, url, env) {
  const ask = () => new Response("Password needed", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Cinema Night admin"' } });
  const auth = req.headers.get("Authorization") || "";
  let pass = "";
  try { pass = atob(auth.replace(/^Basic /, "")).split(":").slice(1).join(":"); } catch (e) {}
  if (busy("admin|" + req.headers.get("CF-Connecting-IP"))) return new Response("Too many requests", { status: 429 });
  if (!pass || await scramble(pass, env) !== await scramble(env.ADMIN_KEY, env)) return ask();
  await setup(env);
  if (req.method === "POST") {
    if (req.headers.get("Origin") !== url.origin) return new Response("Not allowed", { status: 403 });
    const f = await req.formData(), net = String(f.get("net"));
    await env.DB.prepare(f.get("do") === "block" ? "INSERT OR IGNORE INTO blocked VALUES (?)" : "DELETE FROM blocked WHERE net = ?").bind(net).run();
    return Response.redirect(url.origin + "/admin", 303);
  }
  const rows = (await env.DB.prepare("SELECT day, net, dev, n FROM usage WHERE day >= ? ORDER BY day DESC, n DESC LIMIT 500").bind(today(6)).all()).results;
  const blocked = new Set((await env.DB.prepare("SELECT net FROM blocked").all()).results.map(r => r.net));
  const button = (net, what) => `<form method="post"><input type="hidden" name="net" value="${esc(net)}"><button name="do" value="${what}">${what === "block" ? "Block" : "Unblock"}</button></form>`;
  const now = rows.filter(r => r.day === today());
  const table = rows.map(r => `<tr${r.n >= FLAG_AT ? ' class="hot"' : ""}><td>${esc(r.day.slice(5))}</td><td>${esc(r.net.slice(0, 6))} / ${esc(r.dev.slice(0, 4))}</td><td>${r.n}${r.n >= FLAG_AT ? " ⚠" : ""}</td><td>${blocked.has(r.net) ? "blocked" : button(r.net, "block")}</td></tr>`).join("");
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cinema Night usage</title>
<style>body{font:15px system-ui;margin:16px;background:#16161a;color:#eee}table{border-collapse:collapse;width:100%}td{padding:6px;border-bottom:1px solid #333}.hot{color:#ffb454}form{display:inline}</style>
<h2>Today: ${now.length} users, ${now.reduce((a, r) => a + r.n, 0)} lookups</h2>
<p>⚠ means ${FLAG_AT} or more in a day. Limit: ${PER_DAY} per user. Names are network / device codes.</p>
<table>${table || "<tr><td>No use yet</td></tr>"}</table>
${blocked.size ? "<h3>Blocked</h3>" + [...blocked].map(n => `<p>${esc(n.slice(0, 6))} ${button(n, "unblock")}</p>`).join("") : ""}`,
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

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = new URL(APP).origin;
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
      const r = req.method === "GET" && route(url);
      if (!r) return text("Not found", 404);
      /* Search without an own key stays off until the variable OPEN is set to yes. */
      if (env.OPEN !== "yes" && /^\/api\/(search|genre)/.test(url.pathname)) return text("Search without a key is off", 404);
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
