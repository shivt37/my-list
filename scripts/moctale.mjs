#!/usr/bin/env node
/**
 * my-list moctale module - runs on GitHub Actions. Reads the operator's
 * enabled moctale lists from the worker, fetches each list's rows THROUGH
 * the worker proxy (/moctale-fetch, which injects the session cookie from
 * KV - this script never sees the cookie or hits moctale directly),
 * resolves every row to an IMDb id, writes data/moctale_<id>.json, and
 * POSTs run records to /runs.
 *
 * Usage:
 *   node moctale.mjs                       # all enabled lists
 *   node moctale.mjs --ids=moctale_ab12cd34
 *   node moctale.mjs --action=delete --delete_ids=...
 *   node moctale.mjs --dry                 # fetch + count, write nothing
 *   node moctale.mjs --selftest            # offline: fixture parse checks
 *
 * Env: WORKER_ORIGIN (required), TMDB_READ_ACCESS_TOKEN (for the resolver).
 */

import { readFileSync, writeFileSync, renameSync, existsSync, unlinkSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { resolveRow, titleKeys, isExact, kindOkFor } from "./moctale-ladder.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(__dirname, "..");
export const DATA_DIR = join(ROOT, "data");
const CACHE_FILE = join(DATA_DIR, "moctale_cache.json");

export const WORKER_ORIGIN = process.env.WORKER_ORIGIN;
const tmdbToken = () => process.env.TMDB_READ_ACCESS_TOKEN;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function arg(name) {
  const p = `--${name}=`;
  const f = process.argv.find((a) => a.startsWith(p));
  return f ? f.slice(p.length) : undefined;
}
const idsArg = arg("ids");
const actionArg = arg("action") || "generate";
const deleteIdsArg = arg("delete_ids");
const DRY = process.argv.includes("--dry");
const SELFTEST = process.argv.includes("--selftest");
// MOCTALE_LOG=full prints one line per row (cached + resolved); the default
// prints only rows that need attention, like rt's clean-rows-are-silent rule.
const LOG_FULL = String(process.env.MOCTALE_LOG || "").toLowerCase() === "full";

// ── worker proxy ──
// Every moctale read goes through the worker: it holds the session cookie,
// is host/path/param allowlisted, and requires the proxy key. This script
// NEVER talks to moctale directly - so it can never leak the cookie.
// One shared httpcloak session: it presents a real Chrome TLS/HTTP2
// fingerprint, so Cloudflare's managed challenge on the worker's own edge
// (which blocks a plain Node fetch from a runner IP — verified: bare fetch
// gets "Just a moment", httpcloak gets our JSON) does not fire.
let _sessionPromise = null;
async function getSession() {
  if (!_sessionPromise) {
    _sessionPromise = import("httpcloak").then(({ Session }) => {
      const s = new Session({ preset: "chrome-latest" });
      return s;
    }).catch(() => null);
  }
  return _sessionPromise;
}

export async function proxyJson(pathAndQuery, origin = WORKER_ORIGIN) {
  if (!origin) throw new Error("WORKER_ORIGIN is not set");
  const key = process.env.MOCTALE_PROXY_KEY || "";
  const target = "https://www.moctale.in" + pathAndQuery;
  const url = `${origin}/moctale-fetch?url=${encodeURIComponent(target)}`;
  const headers = {};
  if (key) headers["x-proxy-key"] = key;

  for (let attempt = 1; attempt <= 4; attempt++) {
    let status, text;
    try {
      const session = await getSession();
      if (session) {
        const res = await session.get(url, { headers, timeout: 120 });
        status = res.statusCode; text = res.text || "";
      } else {
        // fallback when httpcloak cannot load (should not happen in CI)
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(120000) });
        status = res.status; text = await res.text();
      }
    } catch (e) {
      if (attempt === 4) throw new Error(`proxy network error for ${pathAndQuery}: ${e.message}`);
      await sleep(5000 * attempt); continue;
    }
    if (/Just a moment|challenges\.cloudflare/i.test(text)) {
      // CF edge challenge, not our app - back off and retry
      if (attempt === 4) throw new Error(`worker edge challenge (CF) for ${pathAndQuery}`);
      await sleep(5000 * attempt * attempt); continue;
    }
    if (status === 409) throw new Error("moctale session missing - the login workflow must run first");
    if (status === 403 || status === 429 || status >= 500) {
      if (attempt === 4) throw new Error(`proxy ${status} for ${pathAndQuery} :: ${String(text).slice(0, 160)}`);
      await sleep(5000 * attempt * attempt); continue;
    }
    if (status < 200 || status >= 300) throw new Error(`proxy ${status} for ${pathAndQuery} :: ${String(text).slice(0, 160)}`);
    return JSON.parse(text);
  }
  throw new Error(`proxy failed for ${pathAndQuery}`);
}

async function postRuns(runs) {
  if (!WORKER_ORIGIN || runs.length === 0 || DRY) return;
  try {
    const res = await fetch(`${WORKER_ORIGIN}/runs`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runs }), signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) console.warn(`[runs] POST ${res.status}`);
  } catch (e) { console.warn(`[runs] POST failed: ${e.message}`); }
}

// ── schedule merge (the deterministic sort the spec demands) ──
// today block first, then day DESC (timestamp), then within a day
// NEW_SHOW before NEW_SEASON / THEATRE before OTT. Dedupe by slug,
// keeping the EARLIEST timestamp.
const DAY_ORDER = { NEW_SHOW: 0, NEW_MOVIE_THEATRE: 0, NEW_SEASON: 1, NEW_MOVIE_OTT: 1 };
export function scheduleMerge({ today = [], released = [] } = {}) {
  const seen = new Map();
  // "today" membership is tracked separately from the row copy, so a row
  // seen in BOTH streams (today ts 100, released ts 50) keeps the earliest
  // timestamp AND its today flag.
  const todaySlugs = new Set();
  const ingest = (rows) => {
    for (const r of rows || []) {
      const slug = r?.content?.slug;
      if (!slug) continue;
      const prev = seen.get(slug);
      if (!prev || Number(r.timestamp) < Number(prev.timestamp)) seen.set(slug, { ...r });
    }
  };
  for (const r of today || []) if (r?.content?.slug) todaySlugs.add(r.content.slug);
  ingest(today);
  ingest(released);
  const rows = [...seen.values()];
  for (const r of rows) r._today = todaySlugs.has(r.content.slug);
  return rows.sort((a, b) => {
    if (!!a._today !== !!b._today) return a._today ? -1 : 1;
    if (Number(b.timestamp) !== Number(a.timestamp)) return Number(b.timestamp) - Number(a.timestamp);
    return (DAY_ORDER[a.release_type_raw] ?? 9) - (DAY_ORDER[b.release_type_raw] ?? 9);
  });
}

// ── row fetching per list type ──
async function pages(origin, base, maxItems, pick) {
  const out = [];
  for (let p = 1; p < 2000; p++) {
    const j = await proxyJson(`${base}${base.includes("?") ? "&" : "?"}page=${p}`, origin);
    const arr = pick(j) || [];
    out.push(...arr);
    const next = j && typeof j === "object" ? j.next_page : undefined;
    const depleted = arr.length === 0;
    if (depleted || next === null || next === undefined) break;
    if (maxItems > 0 && out.length >= maxItems) break;
    // Pace page fetches: back-to-back paging trips moctale's limiter (429).
    await sleep(350);
  }
  return maxItems > 0 ? out.slice(0, maxItems) : out;
}

const RELEASE_MAP = { theatre: "NEW_MOVIE_THEATRE", ott: "NEW_MOVIE_OTT", new_show: "NEW_SHOW", new_season: "NEW_SEASON" };

export async function fetchRows(list, origin = WORKER_ORIGIN) {
  const { listType, type, maxItems } = list;
  const f = list.filters || {};

  if (listType === "explore") {
    const rows = await proxyJson("/api/explore", origin);
    const rail = (rows || []).find((r) => r.name === f.rail);
    if (!rail) throw new Error(`rail not found: ${f.rail}`);
    let items = rail.content_list || [];
    if (type !== "all") items = items.filter((i) => (type === "series") === !!i.is_show);
    return maxItems > 0 ? items.slice(0, maxItems) : items;
  }

  if (listType === "schedule") {
    const wantToday = f.scope !== "released";
    const wantReleased = f.scope !== "today";
    // Which release types to pull. all = films + shows according to the
    // films/shows pickers; movie = films only; series = shows only.
    const picks = [];
    if (type !== "series") {
      if (f.films === "both" || f.films === undefined) picks.push("NEW_MOVIE_THEATRE", "NEW_MOVIE_OTT");
      else picks.push(RELEASE_MAP[f.films]);
    }
    if (type !== "movie") {
      if (f.shows === "both" || f.shows === undefined) picks.push("NEW_SHOW", "NEW_SEASON");
      else picks.push(RELEASE_MAP[f.shows]);
    }
    // Fetch only as much as we will publish: a schedule list rarely wants
    // 1,400 rows, and draining every released page trips moctale's rate
    // limit. maxItems=0 (all) still drains, but that is an explicit ask.
    const cap = maxItems > 0 ? maxItems : 0;
    const streams = { today: [], released: [] };
    for (const rt of picks.filter(Boolean)) {
      if (wantToday) streams.today.push(...await pages(origin, `/api/schedule?timeFilter=today&releaseType=${rt}`, 0, (j) => j.data));
      if (wantReleased) streams.released.push(...await pages(origin, `/api/schedule?timeFilter=released&releaseType=${rt}`, cap, (j) => j.data));
    }
    const merged = scheduleMerge(streams);
    return maxItems > 0 ? merged.slice(0, maxItems) : merged;
  }

  if (listType === "collection" || listType === "franchise") {
    const m = String(list.url || "").match(/\/explore\/collection\/([A-Za-z0-9]{8})/);
    if (!m) throw new Error(`no collection code in ${list.url}`);
    const code = m[1];
    // Forward the link's filters (type/sort_by/is_editor_choice/...). The
    // worker proxy re-whitelists params, so this is safe.
    const qs = new URL(list.url).search;
    const items = await pages(origin, `/api/explore/watchlist/${code}/content${qs}`, maxItems, (j) => (Array.isArray(j) ? j : j.data));
    return maxItems > 0 ? items.slice(0, maxItems) : items;
  }

  if (listType === "ranking") {
    const u = new URL(String(list.url || "https://www.moctale.in/"));
    const verdict = u.pathname.split("/").pop() || "perfection";
    const order = { perfection: "PERFECT", goforit: "POSITIVE", timepass: "NEUTRAL", skip: "NEGATIVE" }[verdict];
    if (!order) throw new Error(`unknown verdict in ${u.pathname}`);
    const isMonthly = u.pathname.startsWith("/monthly-ranking");
    if (isMonthly) {
      const month = u.searchParams.get("month"), year = u.searchParams.get("year");
      const nowD = new Date();
      const mm = month && /^\d{1,2}-\d{4}$/.test(month) ? month
        : month ? `${String(month).padStart(2, "0")}-${year || nowD.getUTCFullYear()}`
          : `${String(nowD.getUTCMonth() + 1).padStart(2, "0")}-${nowD.getUTCFullYear()}`;
      const rows = await proxyJson(`/api/activity/monthly-ranking?month=${mm}&order_by=${order}`, origin);
      return maxItems > 0 ? rows.slice(0, maxItems) : rows;
    }
    const ct = u.searchParams.get("content_type");
    const cts = ct === "ANIME" ? ["ANIME"] : type === "series" ? ["SHOW"] : type === "movie" ? ["MOVIE"] : ["MOVIE", "SHOW"];
    const out = [];
    for (const c of cts) out.push(...await proxyJson(`/api/activity/top-hundred?order_by=${order}&content_type=${c}`, origin));
    return maxItems > 0 ? out.slice(0, maxItems) : out;
  }

  if (listType === "discover") {
    const u = new URL(String(list.url || "https://www.moctale.in/discover"));
    const qs = u.search; // already whitelisted client-side; the proxy re-filters
    const cts = type === "series" ? ["SHOW"] : type === "movie" ? ["MOVIE"] : ["MOVIE", "SHOW"];
    const per = maxItems > 0 ? Math.ceil(maxItems / cts.length) : 0;
    const out = [];
    for (const c of cts) {
      out.push(...await pages(origin, `/api/library/content-discover${qs}${qs ? "&" : "?"}type=${c}`, per, (j) => j.data));
    }
    return maxItems > 0 ? out.slice(0, maxItems) : out;
  }

  throw new Error(`unknown listType ${listType}`);
}

// ── row normalisation (schedule rows nest under `content`) ──
// Ranking rows omit a year field - the year rides in the slug suffix
// ("natsamrat-2016"), same trick as RT's slugYearOf. A slug-year is a
// strong hint; the resolver's ±1 gate still applies.
export function slugYear(slug) {
  const m = /-((?:19|20)\d{2})$/.exec(String(slug || ""));
  return m ? Number(m[1]) : null;
}

export function normalizeRow(row) {
  const c = row && row.content ? row.content : row;
  const slug = c.slug || row.slug;
  const year = Number(c.year) || Number(row.year) || slugYear(slug);
  // Crew/cast ride on the raw detail (only available when the row came from a
  // detail-shaped payload); list rows simply have none and the gate abstains.
  const crew = c.crew_list || [];
  const names = (arr) => [...new Set((arr || []).map((x) => (typeof x === "string" ? x : x && x.name)).filter(Boolean))];
  return {
    slug,
    name: c.name || row.name || c.title,
    year,
    crewNames: names(crew),
    directorNames: names(c.director_list),
    creatorNames: names(crew.filter((x) => /showrunner|creator/i.test((x.role_list || []).join(" ")))),
    castNames: names(c.actor_list),
    is_show: c.is_show !== undefined ? !!c.is_show : !!row.is_show,
    is_anime: !!c.is_anime,
    poster: c.image || c.poster || row.image || row.poster || null,
    // schedule date label; others fall back to the year
    releaseInfo: row.day && row.month && row.year
      ? `${row.day} ${row.month} ${row.year}`
      : (year != null ? String(year) : undefined),
    releaseType: row.release_type || null,
  };
}

// ── id cache (per-run object; persisted to data/moctale_cache.json) ──
export function loadCache(file = CACHE_FILE) {
  try { if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) || {}; } catch {}
  return {};
}
export function saveCache(cache, file = CACHE_FILE) {
  if (DRY) return;
  mkdirSync(DATA_DIR, { recursive: true });
  const tmp = file + ".tmp";
  writeFileSync(tmp, JSON.stringify(cache, null, 2));
  renameSync(tmp, file);
}

// ── resolver context (network adapters for moctale-ladder) ──
function tmdbPace() {
  const now = Date.now();
  const wait = Math.max(0, (tmdbPace.next || 0) - now);
  tmdbPace.next = now + wait + 340;
  return wait ? sleep(wait) : Promise.resolve();
}
async function tmdbGet(path, params = {}) {
  const token = tmdbToken();
  if (!token) throw new Error("TMDB_READ_ACCESS_TOKEN is not set");
  const url = `https://api.themoviedb.org/3${path}?${new URLSearchParams(params)}`;
  // Retries matter once evidence runs per row: a 100-row list issues ~300
  // calls and back-to-back requests do get reset (ECONNRESET) or 429'd.
  for (let attempt = 1; attempt <= 3; attempt++) {
    let res;
    try {
      res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        signal: AbortSignal.timeout(30000),
      });
    } catch (e) {
      if (attempt === 3) throw new Error(`TMDB ${path} -> ${e.message}`);
      await sleep(800 * attempt);
      continue;
    }
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await sleep(1500 * attempt);
      continue;
    }
    throw new Error(`TMDB ${path} -> ${res.status}`);
  }
}

// One moctale detail page: crew with ROLE LABELS, cast, categories. This is
// the moctale equivalent of RT's detail page and the source of the resolver's
// identity proof. Success-only memo: a transient failure must be retried next
// run, never remembered.
const detailMemo = new Map();
export async function moctaleDetail(slug, origin = WORKER_ORIGIN) {
  if (detailMemo.has(slug)) return detailMemo.get(slug);
  let out = null;
  try {
    const j = await proxyJson(`/api/library/content/${slug}`, origin);
    const c = j.content || j;
    out = {
      year: Number(c.year) || null,
      is_show: !!c.is_show,
      categories: (c.category_list || []).map((x) => x.name || x).filter(Boolean),
      country: c.country_of_origin || null,
      crew: (c.crew_list || []).map((x) => ({
        n: x.name,
        roles: (x.role_list || []).map((r) => String(r).toLowerCase()),
      })).filter((x) => x.n),
      directors: (c.director_list || []).map((x) => x.name).filter(Boolean),
      cast: (c.actor_list || []).map((x) => x.name).filter(Boolean),
    };
    detailMemo.set(slug, out);
  } catch {
    out = null; // not memoized: retried on the next run
  }
  return out;
}

export function makeCtx() {
  return {
    async tmdbSearch(kind, keys, year) {
      const out = [];
      for (const key of keys.slice(0, 3)) {
        await tmdbPace();
        const path = kind === "series" ? "/search/tv" : "/search/movie";
        const params = { query: key, include_adult: "false" };
        if (year) params.year = String(year);
        let j;
        try { j = await tmdbGet(path, params); } catch { continue; }
        for (const r of (j.results || []).slice(0, 5)) {
          const name = r.title || r.name;
          const y = Number(String(r.release_date || r.first_air_date || "").slice(0, 4)) || null;
          // STRONG only on an exact key-set hit - including the permutation /
          // parenthetical forms resolveRow generated (IMDb titles a show
          // "Steel Ball Run: JoJo's Bizarre Adventure" where moctale puts the
          // franchise first). A drifted title with an EXACT year is still a
          // candidate, but only as a WEAK vote - a second source must lift it.
          const exact = isExact(keys, name);
          const sameYear = year && y === year;
          if (!exact && !sameYear) continue;
          let imdb = null;
          try { await tmdbPace(); const ext = await tmdbGet(`/${kind === "series" ? "tv" : "movie"}/${r.id}/external_ids`); imdb = ext.imdb_id || null; } catch {}
          out.push({ id: r.id, tmdbId: r.id, imdb, name, year: y, weak: !exact, numericId: r.id, mediaType: kind === "series" ? "tv" : "movie", kind: kind === "series" ? "tvSeries" : "movie" });
        }
        if (out.length) break;
      }
      return out;
    },
    async imdbSuggest(keys, year) {
      const out = [];
      for (const key of keys.slice(0, 3)) {
        const q = encodeURIComponent(key).replace(/%20/g, " ");
        const url = `https://v3.sg.media-imdb.com/suggestion/x/${q}.json?includeVideos=0`;
        let j;
        try {
          const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30000) });
          if (!res.ok) continue;
          j = await res.json();
        } catch { continue; }
        for (const d of (j.d || []).slice(0, 8)) {
          if (!/^tt\d+$/.test(d.id || "")) continue;
          const y = Number(d.y) || null;
          if (year && y && Math.abs(y - year) > 1) continue;
          // EXACT-ONLY for a strong vote (RT's rule). A suggestion whose title
          // merely contains the query ("Train Dreams" for "Train") must not
          // count 10 - it can only corroborate as a weak 1. isExact picks up
          // the permutation form ("Steel Ball Run: JoJo's..." vs moctale's
          // franchise-first title).
          if (!isExact(keys, d.l || "")) continue;
          out.push({ id: d.id, title: d.l, year: y, kind: d.qid || d.q || "" });
        }
        if (out.length) break;
      }
      return out;
    },
    // Crew + cast for a TMDB record, for the resolver's proof gate.
    // movies -> credits Directors; series -> created_by + credits Directors/
    // Executive Producers. cast = top 10 names. Null on failure (abstain).
    async tmdbCrew(mediaType, numericId) {
      try {
        await tmdbPace();
        const out = { directors: [], creators: [], cast: [] };
        if (mediaType === "tv") {
          const det = await tmdbGet(`/tv/${numericId}`);
          for (const p of det.created_by || []) if (p && p.name) out.creators.push(p.name);
        }
        await tmdbPace();
        const cred = await tmdbGet(`/${mediaType === "tv" ? "tv" : "movie"}/${numericId}/credits`);
        for (const p of (cred.crew || [])) {
          const job = String(p.job || "");
          if (job === "Director" || (mediaType === "tv" && job === "Executive Producer")) {
            if (p.name && !out.directors.includes(p.name)) out.directors.push(p.name);
          }
        }
        for (const p of (cred.cast || []).slice(0, 10)) if (p.name) out.cast.push(p.name);
        return out;
      } catch { return null; }
    },
    async cinemeta(kind, keys, year) {
      const out = [];
      for (const key of keys.slice(0, 2)) {
        const type = kind === "series" ? "series" : "movie";
        const url = `https://v3-cinemeta.strem.io/catalog/${type}/top/search=${encodeURIComponent(key)}.json`;
        let j;
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
          if (!res.ok) continue;
          j = await res.json();
        } catch { continue; }
        for (const m of (j.metas || []).slice(0, 8)) {
          const id = m.imdb_id || m.id;
          if (!/^tt\d+$/.test(id || "")) continue;
          const y = Number(String(m.releaseInfo || m.year || "").match(/\d{4}/)?.[0]) || null;
          if (year && y && Math.abs(y - year) > 1) continue;
          // EXACT-ONLY: a search result whose name is not one of the queried
          // title's exact key forms is not evidence (Cinemeta's top-8 is
          // popularity-ranked, not exact). isExact covers permutations too.
          if (!isExact(keys, m.name || "")) continue;
          out.push({ id, name: m.name, year: y });
        }
        if (out.length) break;
      }
      return out;
    },
    // ── evidence adapters (design S3): moctale detail + TMDB credits ──
    async detail(slug) { return moctaleDetail(slug); },
    // S2 rescue: the ordinary search is kind- and year-strict, so a title the
    // sources file under the OTHER kind or a different year finds no
    // candidate at all. This searches BOTH kinds, with and without the year,
    // across the row's name forms, and keeps only hits TMDB binds to an IMDb
    // id (a candidate — evidence still has to prove it).
    async tmdbSearchAny(queries, year, rowType) {
      const seen = new Set();
      const out = [];
      const kinds = rowType === "series" ? ["tv", "movie"] : ["movie", "tv"];
      // NO early break: the exact name often matches a sibling work first
      // (Your Lie in April the 2016 FILM), while the wanted anime lives under
      // the tv search. Collect across every query/kind, both with and without
      // the year, behind the exact-year hits first.
      for (const q of queries.slice(0, 4)) {
        for (const mediaType of kinds) {
          for (const useYear of year ? [true, false] : [false]) {
            await tmdbPace();
            const params = { query: q, include_adult: "false" };
            if (useYear) params.year = String(year);
            let j;
            try { j = await tmdbGet(`/search/${mediaType}`, params); } catch { continue; }
            for (const h of (j.results || []).slice(0, 5)) {
              const hname = h.title || h.name;
              const hy = Number(String(h.release_date || h.first_air_date || "").slice(0, 4)) || null;
              // Series rows may carry a sibling work's year (moctale's anime
              // row for Your Lie in April says 2016 = the FILM, while the
              // anime is 2014). Allow a wider window for a tv record on a
              // series row; the evidence stage still proves it by binding.
              const maxGap = rowType === "series" && mediaType === "tv" ? 3 : 1;
              if (year && hy && Math.abs(hy - year) > maxGap) continue;
              const key = `${mediaType}:${h.id}`;
              if (seen.has(key)) continue;
              seen.add(key);
              await tmdbPace();
              let imdb = null;
              try { const ext = await tmdbGet(`/${mediaType}/${h.id}/external_ids`); imdb = ext.imdb_id || null; } catch { /* skip */ }
              if (!imdb) continue;
              out.push({ id: imdb, mediaType, numericId: h.id, name: hname, year: hy, exactYear: !!(year && hy === year) });
            }
          }
        }
      }
      // Exact-year hits first, then the rest; stable within.
      return out.sort((a, b) => (b.exactYear ? 1 : 0) - (a.exactYear ? 1 : 0));
    },
    // TMDB record for a numeric id: kind, date, credits, genres, AND its own
    // external_ids.imdb_id (the authoritative binding used as a proof tier).
    async tmdbEvidence(mediaType, numericId) {
      if (!numericId) return null;
      await tmdbPace();
      const d = await tmdbGet(`/${mediaType}/${numericId}`, { append_to_response: "credits,external_ids" });
      if (!d) return null;
      const crew = (d.credits && d.credits.crew) || [];
      return {
        kind: mediaType,
        title: d.title || d.name,
        date: d.release_date || d.first_air_date || null,
        imdb: (d.external_ids && d.external_ids.imdb_id) || d.imdb_id || null,
        creators: (d.created_by || []).map((x) => x.name).filter(Boolean),
        directors: crew.filter((c) => c.job === "Director").map((c) => c.name).filter(Boolean),
        writers: crew.filter((c) => /Writer|Screenplay|Story/i.test(c.job || "")).map((c) => c.name).filter(Boolean),
        producers: crew.filter((c) => /Producer/i.test(c.job || "")).map((c) => c.name).filter(Boolean),
        cast: ((d.credits && d.credits.cast) || []).slice(0, 12).map((c) => c.name).filter(Boolean),
        genres: (d.genres || []).map((g) => g.name).filter(Boolean),
      };
    },
    // Reverse binding: an IMDb id -> its TMDB record (kind + numeric id).
    async tmdbFind(tt) {
      if (!/^tt\d+$/.test(String(tt || ""))) return null;
      await tmdbPace();
      const f = await tmdbGet(`/find/${tt}`, { external_source: "imdb_id" });
      if (!f) return null;
      const tv = (f.tv_results || [])[0];
      const mv = (f.movie_results || [])[0];
      if (tv) return { mediaType: "tv", numericId: tv.id };
      if (mv) return { mediaType: "movie", numericId: mv.id };
      return null;
    },
  };
}

// ── one row -> item ──
export async function resolveOne(row, cache, ctx, log = () => {}) {
  const slug = row.slug;
  if (!slug) return null;
  const hit = cache[slug];
  if (hit && hit.v === 1 && (hit.imdb || hit.tmdb)) {
    // re-validate: the row must still describe the same work
    if ((hit.title || "") === (row.name || "") && Number(hit.year) === Number(row.year)) {
      if (LOG_FULL) log(`  [cached] ${slug}: ${hit.imdb || "tmdb:" + hit.tmdb} (0 requests)`);
      return itemFor(row, hit.imdb ? { imdb: hit.imdb, tmdb: hit.tmdb, kind: hit.kind } : { imdb: null, tmdb: hit.tmdb, kind: hit.kind });
    }
    log(`  [cache-stale] ${slug}: cached ${hit.imdb || "tmdb:" + hit.tmdb} no longer matches "${row.name}" ${row.year} - re-resolving`);
  }
  // Cache RESOLVED ids only. A miss is retried on the next run: a transient
  // TMDB blip or a title that gains an IMDb id later must not be remembered
  // as permanently unresolvable.
  const r = await resolveRow(row, ctx, log);
  if (!r) { log(`  [held-out] ${slug} (${row.is_show ? "show" : "movie"}): ${row.name} (${row.year}) - no proven id`); return null; }
  cache[slug] = { imdb: r.imdb, tmdb: r.tmdb, kind: r.kind, tier: r.tier || null, title: row.name, year: row.year, v: 1, at: Date.now() };
  return itemFor(row, r);
}

export function itemFor(row, r) {
  const id = r.imdb || (r.tmdb ? `tmdb:${r.tmdb}` : null);
  if (!id) return null;
  return {
    id,
    type: row.is_show ? "series" : "movie",
    name: row.name,
    poster: row.poster || undefined,
    releaseInfo: row.releaseInfo || undefined,
  };
}

// ── catalog file writer ──
// A type=all row yields TWO catalogs (_m/_s), each single-typed.
export function catalogIdsFor(list) {
  if (list.type === "all") return [{ id: `${list.id}_m`, type: "movie" }, { id: `${list.id}_s`, type: "series" }];
  return [{ id: list.id, type: list.type }];
}

export function writeCatalog(catalogId, list, items) {
  if (DRY) return;
  mkdirSync(DATA_DIR, { recursive: true });
  const file = join(DATA_DIR, `${catalogId}.json`);
  const type = catalogIdsFor(list).find((c) => c.id === catalogId)?.type || "movie";
  const body = { catalog_id: catalogId, name: list.name, type, scraped_at: Date.now(), items };
  const tmp = file + ".tmp";
  writeFileSync(tmp, JSON.stringify(body, null, 2));
  renameSync(tmp, file);
}

export function deleteCatalogs(ids) {
  const removed = [];
  for (const id of ids) {
    for (const catalogId of [id, `${id}_m`, `${id}_s`]) {
      const f = join(DATA_DIR, `${catalogId}.json`);
      try { if (existsSync(f)) { unlinkSync(f); removed.push(catalogId); } } catch {}
    }
  }
  return removed;
}

// ── config pull ──
export async function fetchConfig(origin = WORKER_ORIGIN) {
  if (!origin) throw new Error("WORKER_ORIGIN is not set");
  const res = await fetch(`${origin}/export-config`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`export-config ${res.status}`);
  const cfg = await res.json();
  return Array.isArray(cfg?.moctale?.lists) ? cfg.moctale.lists : [];
}

// ── selftest (offline): parse shipped fixtures so the merge/normalise path
// is exercised without network. Fixtures live in scratch/ (dev only).
export function selftest() {
  const base = join(ROOT, "scratch", "moctale", "raw");
  const pick = (f) => { try { return JSON.parse(readFileSync(join(base, f), "utf8")); } catch { return null; } };
  const sched = pick("schedule-today.json");
  let ok = 0;
  if (sched && Array.isArray(sched.data)) {
    const merged = scheduleMerge({ today: sched.data, released: [] });
    if (!merged.length) throw new Error("schedule merge produced no rows from fixture");
    if (!merged.every((r) => r.content && r.content.slug)) throw new Error("schedule rows lost their slug");
    ok++;
  }
  const rankings = pick("list-top100-movie.json");
  if (rankings && Array.isArray(rankings)) {
    if (!rankings.length) throw new Error("ranking fixture empty");
    if (!rankings[0].name) throw new Error("ranking fixture row missing name");
    ok++;
  }
  const disc = pick("list-discover-base.json");
  if (disc && Array.isArray(disc.data)) {
    if (!disc.data.length) throw new Error("discover fixture empty");
    ok++;
  }
  console.log(`selftest ok: ${ok}/3 fixture groups parsed`);
  return ok;
}

// ── main ──
export async function main({ ids = idsArg, action = actionArg, deleteIds = deleteIdsArg, dry = DRY } = {}) {
  const SANE_ID = /^moctale_[a-z0-9]{8}$/;
  if (action === "delete") {
    const idsList = String(deleteIds || "").split(",").map((s) => s.trim()).filter(Boolean);
    const bad = idsList.filter((id) => !SANE_ID.test(id));
    if (bad.length) throw new Error(`refusing to delete non-moctale ids: ${bad.join(",")}`);
    const removed = deleteCatalogs(idsList);
    console.log(`deleted: ${removed.join(",") || "(none)"}`);
    return { deleted: removed };
  }

  const lists = await fetchConfig();
  let targets;
  if (ids) {
    const wanted = new Set(String(ids).split(",").map((s) => s.trim()).filter(Boolean).filter((id) => SANE_ID.test(id)));
    targets = lists.filter((l) => l.enabled && wanted.has(l.id));
    if (!targets.length) throw new Error(`no moctale lists matched --ids="${ids}"`);
  } else {
    targets = lists.filter((l) => l.enabled);
  }
  if (!targets.length) { console.log("No enabled moctale lists."); return { refreshed: [] }; }

  const cache = loadCache();
  const ctx = makeCtx();
  const runs = [];
  const results = [];
  let consecutiveFailures = 0;

  for (const list of targets) {
    if (consecutiveFailures >= 3) { console.error("Stopping - 3 consecutive list failures."); break; }
    const startedAt = Date.now();
    const run = {
      catalog_id: list.id, started_at: startedAt, status: "failed",
      triggered_by: (process.env.INPUT_ORIGIN === "cron" || process.env.GITHUB_EVENT_NAME === "schedule") ? "scheduled" : "manual",
    };
    try {
      console.log(`[list] ${list.name} (${list.listType})`);
      const raw = await fetchRows(list);
      const rows = raw.map(normalizeRow).filter((r) => r.slug);
      if (!rows.length) throw new Error(`list ${list.name} returned no rows - refusing to overwrite`);
      const cachedN = rows.filter((r) => cache[r.slug] && cache[r.slug].v === 1 && (cache[r.slug].imdb || cache[r.slug].tmdb)).length;
      console.log(`[list] ${rows.length} rows (${cachedN} cached, ${rows.length - cachedN} to resolve)`);

      const items = [];
      const heldOut = [];
      for (let i = 0; i < rows.length; i++) {
        try {
          const it = await resolveOne(rows[i], cache, ctx, (m) => { if (LOG_FULL || !/\[cached\]/.test(m)) console.log(`[${list.name}]${m}`); });
          if (it) items.push(it); else heldOut.push(rows[i].slug);
        } catch (e) {
          heldOut.push(`${rows[i].slug} (${e.message})`);
        }
        if ((i + 1) % 25 === 0 || i + 1 === rows.length) console.log(`  [progress] ${i + 1}/${rows.length}`);
      }
      if (!items.length) throw new Error(`all ${rows.length} rows unresolvable - refusing to overwrite`);
      // Abort only on a SYSTEMIC block: >= 50% of the list held out. Curated
      // franchise/anime lists concentrate legitimately ambiguous titles
      // (untitled projects, manga-only stubs) - holding a fraction is a real
      // result, not a broken run. A genuinely failed fetch still trips the
      // all-rows guard above.
      if (heldOut.length >= Math.ceil(rows.length * 0.5)) {
        throw new Error(`${heldOut.length}/${rows.length} rows unresolvable (>=50%) - refusing partial overwrite: ${heldOut.slice(0, 3).join("; ")}`);
      }
      if (heldOut.length) {
        const shown = heldOut.slice(0, 10);
        console.warn(`  [held-out-summary] ${heldOut.length}/${rows.length} (${((heldOut.length / rows.length) * 100).toFixed(1)}%): ${shown.join("; ")}${heldOut.length > 10 ? " …" : ""}`);
      }

      // One row can write two catalogs (type=all). Split by item type.
      for (const { id: catalogId, type } of catalogIdsFor(list)) {
        const typed = list.type === "all" ? items.filter((it) => it.type === type) : items;
        writeCatalog(catalogId, { ...list, id: catalogId.replace(/_[ms]$/, "") }, typed);
      }
      saveCache(cache);

      run.status = "success";
      run.finished_at = Date.now();
      run.movies_found = items.length;
      results.push({ name: list.name, catalog: list.id, type: list.type, listType: list.listType, moviesFound: items.length, heldOut: heldOut.length });
      const byKind = items.reduce((a, it) => (a[it.type] = (a[it.type] || 0) + 1, a), {});
      console.log(`[${list.id}] success - ${items.length} items (${Object.entries(byKind).map(([k, n]) => n + " " + k).join(", ")}), ${heldOut.length} held out`);
      consecutiveFailures = 0;
    } catch (e) {
      run.finished_at = Date.now();
      run.movies_found = 0;
      run.error_message = e.message;
      results.push({ name: list.name, catalog: list.id, type: list.type, listType: list.listType, error: e.message });
      console.error(`[${list.name || list.id}] failed: ${e.message}`);
      consecutiveFailures++;
    }
    runs.push(run);
    await sleep(2000 + Math.random() * 2000);
  }

  await postRuns(runs);
  console.log("\nSummary:", JSON.stringify(results, null, 2));
  return { refreshed: results };
}

const isMain = process.argv[1] && (process.argv[1].endsWith("moctale.mjs") || process.argv[1].endsWith("moctale.mjs".replace(/\//g, "\\")));
if (isMain) {
  if (SELFTEST) { selftest(); process.exit(0); }
  main().catch((e) => { console.error(e.message); process.exitCode = 1; });
}
