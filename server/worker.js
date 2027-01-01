/* Cinema Night sharing server (Cloudflare Worker, single file, no database).
   Needs one secret: TMDB_KEY. Never write the key in this file. */
const APP = "https://michaelw3.github.io/cinema-night/";
const APPEND = "credits,videos,reviews,keywords,recommendations,similar,watch/providers";
const LIMIT = 60; // requests per minute per visitor (best effort)
const hits = new Map();

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const img = (size, path) => /^\/[\w.-]+$/.test(path || "") ? "https://image.tmdb.org/t/p/" + size + path : "";

function busy(ip) {
  const minute = Math.floor(Date.now() / 60000);
  if (hits.size > 5000) hits.clear();
  const h = hits.get(ip);
  if (!h || h.minute !== minute) { hits.set(ip, { minute, n: 1 }); return false; }
  return ++h.n > LIMIT;
}

/* Only the movie lookup is possible, so the key can't be used for anything else. */
function movie(id, env, full) {
  const u = new URL("https://api.themoviedb.org/3/movie/" + id);
  if (full) { u.searchParams.set("append_to_response", APPEND); u.searchParams.set("include_video_language", "en,null"); }
  const opt = { cf: { cacheTtl: 86400, cacheEverything: true } };
  if (env.TMDB_KEY.length > 40) opt.headers = { Authorization: "Bearer " + env.TMDB_KEY };
  else u.searchParams.set("api_key", env.TMDB_KEY);
  return fetch(u.toString(), opt);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = { "Access-Control-Allow-Origin": new URL(APP).origin, Vary: "Origin" };
    const text = (msg, status) => new Response(msg, { status, headers: { ...cors, "Content-Type": "text/plain; charset=utf-8" } });
    const api = url.pathname.match(/^\/api\/movie\/([1-9]\d{0,9})$/);
    const page = url.pathname.match(/^\/m\/([1-9]\d{0,9})$/);
    if (req.method !== "GET" || !(api || page)) return text("Not found", 404);
    if (!env.TMDB_KEY) return text("The server has no TMDB_KEY secret yet.", 500);
    if (busy(req.headers.get("CF-Connecting-IP") || "?")) return text("Too many requests. Try again in a minute.", 429);

    const r = await movie((api || page)[1], env, !!api);
    if (!r.ok) return text(r.status === 404 ? "Movie not found" : "TMDB error", r.status === 404 ? 404 : 502);

    if (api) return new Response(r.body, { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" } });

    const d = await r.json();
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
      { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
  }
};
