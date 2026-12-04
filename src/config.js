// Config + scrape-run-history storage in KV (binding STORE).
// Scraper module: each list = { id, name, url, type, maxPages, enabled }.
// id = mdb_scrape_<8 random alnum chars>, generated once at creation, permanent.
// Official module: 3 fixed MDBList official lists, never editable/deletable,
// only enabled-toggled. Their catalog files live in data/mdboff_*_*.json.
// TVStats module: each list = { id, name, url, kind, maxItems, enabled }.
// id = tvstats_<8 alnum chars derived from the chart URL>, permanent.
// Only televisionstats.com Attention-chart families accepted (see
// TVSTATS_MOVIE_RES / TVSTATS_SHOW_RES); kind auto-detects from the URL.
// RT module: each list = { id, name, url, type, maxItems, enabled }.
// id = rt_<8 alnum chars derived from the chart URL>, permanent.
// Any rottentomatoes.com/browse/... URL accepted; type is operator-chosen
// (movie or series), never derived from the URL.

import { createHash } from "node:crypto";
import { normalizeSchedules } from "./schedule.js";

const CONFIG_KEY = "config";
const RUNS_SCRAPER_KEY = "runs:scraper";
const RUNS_OFFICIAL_KEY = "runs:official";
const RUNS_SIMKL_KEY = "runs:simkl";
const RUNS_TMDB_KEY = "runs:tmdb";
const RUNS_TVSTATS_KEY = "runs:tvstats";
const RUNS_RT_KEY = "runs:rt";
const RUNS_MOCTALE_KEY = "runs:moctale";
const RUNS_MAX = 30;
const HEALED_KEY = "healed";
const RANDOM_ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

export function runsKeyFor(catalogId) {
  if (catalogId.startsWith("mdboff_")) return RUNS_OFFICIAL_KEY;
  if (catalogId.startsWith("simkl_")) return RUNS_SIMKL_KEY;
  if (catalogId.startsWith("tmdb_")) return RUNS_TMDB_KEY;
  if (catalogId.startsWith("tvstats_")) return RUNS_TVSTATS_KEY;
  if (catalogId.startsWith("rt_")) return RUNS_RT_KEY;
  // moctale type=all rows write _m/_s suffixed ids - match both.
  if (catalogId.startsWith("moctale_")) return RUNS_MOCTALE_KEY;
  return RUNS_SCRAPER_KEY;
}

export const OFFICIAL_RUNS_KEY = RUNS_OFFICIAL_KEY;
export const SIMKL_RUNS_KEY = RUNS_SIMKL_KEY;
export const TMDB_RUNS_KEY = RUNS_TMDB_KEY;
export const TVSTATS_RUNS_KEY = RUNS_TVSTATS_KEY;
export const RT_RUNS_KEY = RUNS_RT_KEY;
export const MOCTALE_RUNS_KEY = RUNS_MOCTALE_KEY;

// Single source of truth for the TMDB catalog-id string. The manifest,
// catalog lookup, refresh routing, and status naming all build this same
// shape - keeping it in one place stops them drifting apart.
export function tmdbCatalogId(list) {
  return `tmdb_discover_${list.mediaType}_${list.discoverListId}`;
}

// F17: randomTmdbListId deleted - zero callers (the UI generates ids
// client-side by its own scheme); dead exports rot the surface API.

// Seeded IDs are derived from the listing URL (first 8 hex of sha256),
// so the ID the config shows is the ID the scraper writes under - even
// on a fresh KV that has never seen the seed list before.
export function randomScraperId(seedUrl) {
  const seed = seedUrl || Math.random().toString(36).slice(2);
  const hex = createHash("sha256").update(seed).digest("hex").slice(0, 8);
  let out = "";
  for (let i = 0; i < 8; i++) {
    out += RANDOM_ID_CHARS[parseInt(hex[i], 16) % RANDOM_ID_CHARS.length];
  }
  return "mdb_scrape_" + out;
}

export function emptyConfig() {
  return { tvstats: { lists: [] }, rt: { lists: [] }, moctale: { lists: [] }, scraper: { lists: [] }, official: { lists: [] }, simkl: { lists: [] }, tmdb: { lists: [] } };
}

// F3: configVersion = content hash of the config blob. Every save stamps
// it; dispatch inputs carry it; workflows poll /export-config until the
// version they were dispatched for is visible (or abort), closing the KV
// eventual-consistency race for BOTH new ids AND edited settings on
// existing ids. Self-excluding: the stored version never feeds its own
// hash, so identical content always hashes identically (idempotent).
export function configVersion(cfg) {
  const { configVersion: _ignored, ...rest } = cfg || {};
  return createHash("sha256").update(JSON.stringify(rest)).digest("hex").slice(0, 12);
}

// Global simkl timezone (IANA name, e.g. "Asia/Kolkata") - decides which
// calendar day "arriving today" means. "UTC" is the default and reproduces
// the pre-timezone behaviour exactly. Validation is the platform's own tz
// database: Intl throws RangeError on any name it doesn't know, so a
// corrupted value heals to UTC instead of 500-ing or shifting days.
export function normalizeTz(raw) {
  const tz = typeof raw === "string" ? raw.trim() : "";
  if (!tz) return "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

// The two fixed SIMKL Arriving Today lists. Slugs are permanent - they
// produce the catalog / data file ids simkl_arriving_today_<series|anime>.
// Each list carries its own filter block (genre/country excludes + rating
// tiers) which the operator edits from the configure page. rating_source
// is structural (series = IMDb, anime = MAL - the SIMKL API serves both),
// not operator-editable. min_secondary_rating always tests the Simkl
// rating. Defaults lifted verbatim from the legacy mdblist-simkl worker.
export const SIMKL_LISTS = [
  {
    slug: "series",
    name: "Arriving Today - Episodes & Premieres",
    enabled: true,
    filter: {
      rating_source: "imdb",
      rating_filter_enabled: true,
      exclude_genres: ["Talk Show", "Reality", "Sport", "News", "Soap", "Documentary", "Home and Garden", "Food", "Podcast", "Game Show"],
      include_countries: [],
      exclude_countries: ["cn", "kr", "pt", "jp"],
      rating_tiers: [
        { min_rating: 7.0, min_votes: 500 },
        { min_rating: 6.0, max_rating: 6.9, min_votes: 5000 },
      ],
    },
  },
  {
    slug: "anime",
    name: "Anime Arriving Today - Episodes & Premieres",
    enabled: true,
    filter: {
      rating_source: "mal",
      rating_filter_enabled: true,
      exclude_genres: [],
      include_countries: [],
      exclude_countries: ["cn"],
      rating_tiers: [
        { min_rating: 8.0, min_votes: 0 },
        { min_rating: 7.0, max_rating: 7.9, min_votes: 5000 },
        { min_rating: 7.0, max_rating: 7.9, min_secondary_rating: 8.0 },
      ],
    },
  },
];

export const SIMKL_CATALOGS = SIMKL_LISTS.map((s) => ({
  id: `simkl_arriving_today_${s.slug}`,
  slug: s.slug,
  name: s.name,
  type: "series",
}));

export function simklDefaults() {
  return SIMKL_LISTS.map((s) => ({
    slug: s.slug,
    name: s.name,
    enabled: s.enabled,
    filter: {
      rating_source: s.filter.rating_source,
      rating_filter_enabled: s.filter.rating_filter_enabled,
      exclude_genres: [...s.filter.exclude_genres],
      include_countries: [...s.filter.include_countries],
      exclude_countries: [...s.filter.exclude_countries],
      rating_tiers: s.filter.rating_tiers.map((t) => ({ ...t })),
    },
  }));
}

// Television Stats lists. Kind auto-detects from the chart URL - movie
// charts (/topmovies*, /mg/*) vs show charts (everything else accepted).
// Alt-metric charts (/torrent, /reddit, /twitter, /wiki) are show-kind;
// their value isn't an Attention Score, but lists only need rank order.
// Reject: people (/topactors*), compare (/vs*), timelines, coming-soon,
// /networks, /top-seasons (no title arrays to scrape).
const TVSTATS_MOVIE_RES = [/^\/topmovies(\/year|\/peak)?$/, /^\/mg\/[a-z0-9][a-z0-9-]*(\/year|\/peak)?$/];
const TVSTATS_SHOW_RES = [/^\/top(\/year|\/peak)?$/, /^\/n\/[a-z0-9][a-z0-9+.-]*(\/year|\/peak|\/[a-z-]+)?$/, /^\/g\/[a-z0-9][a-z0-9-]*(\/year|\/peak)?$/, /^\/(torrent|reddit|twitter|wiki)$/];

export function tvstatsKindForUrl(rawUrl) {
  let path = "";
  try {
    const u = new URL(String(rawUrl || ""));
    if (u.hostname !== "televisionstats.com" && u.hostname !== "www.televisionstats.com") return null;
    // Plain http can never succeed - /ts-fetch serves https only - so
    // reject it here instead of saving a permanently red list.
    if (u.protocol !== "https:") return null;
    path = u.pathname.replace(/\/+$/, "") || "/";
  } catch {
    return null;
  }
  if (TVSTATS_MOVIE_RES.some((re) => re.test(path))) return "movie";
  if (TVSTATS_SHOW_RES.some((re) => re.test(path))) return "series";
  return null;
}

// Seeded IDs derive from the chart URL (first 8 of sha256, alnum), so the
// ID the config shows is the ID the scraper writes under - same contract
// as randomScraperId. The UI generates ids client-side by the same scheme.
export function tvstatsIdFor(chartUrl) {
  const seed = chartUrl || Math.random().toString(36).slice(2);
  const hex = createHash("sha256").update(seed).digest("hex").slice(0, 8);
  let out = "";
  for (let i = 0; i < 8; i++) {
    out += RANDOM_ID_CHARS[parseInt(hex[i], 16) % RANDOM_ID_CHARS.length];
  }
  return "tvstats_" + out;
}

// Out-of-the-box pair on fresh installs. Operators add more chart URLs
// and delete freely - same openness as the scraper module.
export function tvstatsDefaults() {
  return [
    { url: "https://televisionstats.com/topmovies", name: "Top 100 Movies", maxItems: 100, enabled: true },
    { url: "https://televisionstats.com/top", name: "Top 100 Shows", maxItems: 100, enabled: true },
  ].map((s) => ({ id: tvstatsIdFor(s.url), name: s.name, url: s.url, kind: tvstatsKindForUrl(s.url), maxItems: s.maxItems, enabled: s.enabled }));
}

// Hard ceiling per config save - each active list costs chart + detail
// fetches per cron run; detail pages are cached by slug downstream.
export const MAX_TVSTATS_LISTS = 30;
const SANE_TVSTATS_ID = /^tvstats_[a-z0-9]{8}$/;

// Unknown-shaped entries are dropped rather than healed - a bad id or a
// non-chart URL can't reach data/ paths. Kind always re-derives from the
// URL so a stale kind can never survive a save.
export function normalizeTvstatsList(raw) {
  if (!raw || typeof raw !== "object") return null;
  const url = String(raw.url || "").slice(0, 2000);
  const kind = tvstatsKindForUrl(url);
  if (!kind) return null;
  return {
    id: typeof raw.id === "string" && SANE_TVSTATS_ID.test(raw.id) ? raw.id : tvstatsIdFor(url),
    name: String(raw.name || "").trim().slice(0, 200) || "Untitled",
    url,
    kind,
    maxItems: Number.isFinite(raw.maxItems) ? Math.min(200, Math.max(1, Math.floor(raw.maxItems))) : 100,
    enabled: raw.enabled !== false,
  };
}

export function migrateTvstats(raw) {
  const rawLists = Array.isArray(raw?.tvstats?.lists) ? raw.tvstats.lists : [];
  return rawLists.map(normalizeTvstatsList).filter(Boolean).slice(0, MAX_TVSTATS_LISTS);
}

// Fields that affect the scraped data file: url, maxItems, enabled, kind.
// Name only affects the manifest (built live from config), so renaming a
// list must not re-scrape - same contract as listContentHash.
export function tvstatsContentHash(list) {
  return createHash("sha256")
    .update([list.url, list.maxItems, list.enabled ? 1 : 0, list.kind].join(" "))
    .digest("hex")
    .slice(0, 16);
}

// Rotten Tomatoes lists. Any /browse/... URL is accepted (charts, sorts,
// genre/certified filters) - type is operator-chosen, never derived.
// Plain http can never succeed, so reject it here instead of saving a
// permanently red list.
export function rtUrlOk(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ""));
    if (u.hostname !== "rottentomatoes.com" && u.hostname !== "www.rottentomatoes.com") return false;
    if (u.protocol !== "https:") return false;
    return u.pathname === "/browse" || u.pathname.startsWith("/browse/");
  } catch {
    return false;
  }
}

// Seeded IDs derive from the chart URL (first 8 of sha256, alnum), so the
// ID the config shows is the ID the scraper writes under - same contract
// as tvstatsIdFor. The UI generates ids client-side by the same scheme.
export function rtIdFor(chartUrl) {
  const seed = chartUrl || Math.random().toString(36).slice(2);
  const hex = createHash("sha256").update(seed).digest("hex").slice(0, 8);
  let out = "";
  for (let i = 0; i < 8; i++) {
    out += RANDOM_ID_CHARS[parseInt(hex[i], 16) % RANDOM_ID_CHARS.length];
  }
  return "rt_" + out;
}

// Out-of-the-box pair on fresh installs. Operators paste more browse URLs
// and delete freely - same openness as the scraper module.
export function rtDefaults() {
  return [
    { url: "https://www.rottentomatoes.com/browse/movies_at_home/sort:popular", name: "RT Movies At Home", type: "movie", maxItems: 100, enabled: true },
    { url: "https://www.rottentomatoes.com/browse/tv_series_browse/sort:popular", name: "RT Popular Series", type: "series", maxItems: 100, enabled: true },
  ].map((s) => ({ id: rtIdFor(s.url), name: s.name, url: s.url, type: s.type, maxItems: s.maxItems, enabled: s.enabled }));
}

// Hard ceiling per config save - each active list costs chart + detail
// fetches per cron run; resolved IDs are cached by slug downstream.
export const MAX_RT_LISTS = 30;
const SANE_RT_ID = /^rt_[a-z0-9]{8}$/;

// Unknown-shaped entries are dropped rather than healed - a bad id, a
// non-browse URL, or a bad type can't reach data/ paths.
export function normalizeRtList(raw) {
  if (!raw || typeof raw !== "object") return null;
  const url = String(raw.url || "").slice(0, 2000);
  if (!rtUrlOk(url)) return null;
  const type = raw.type === "series" ? "series" : raw.type === "movie" ? "movie" : null;
  if (!type) return null;
  return {
    id: typeof raw.id === "string" && SANE_RT_ID.test(raw.id) ? raw.id : rtIdFor(url),
    name: String(raw.name || "").trim().slice(0, 200) || "Untitled",
    url,
    type,
    maxItems: Number.isFinite(raw.maxItems) ? Math.min(200, Math.max(1, Math.floor(raw.maxItems))) : 100,
    enabled: raw.enabled !== false,
  };
}

export function migrateRt(raw) {
  const rawLists = Array.isArray(raw?.rt?.lists) ? raw.rt.lists : [];
  return rawLists.map(normalizeRtList).filter(Boolean).slice(0, MAX_RT_LISTS);
}

// Fields that affect the scraped data file: url, maxItems, enabled, type.
// Name only affects the manifest (built live from config), so renaming a
// list must not re-scrape - same contract as tvstatsContentHash.
export function rtContentHash(list) {
  return createHash("sha256")
    .update([list.url, list.maxItems, list.enabled ? 1 : 0, list.type].join(" "))
    .digest("hex")
    .slice(0, 16);
}

// ── Moctale module ──
// v2 list model: one config row drives one list section.
//   listType: explore | schedule | collection | ranking | franchise | discover
//   type:     movie | series | all   (all => TWO Stremio catalogs, _m/_s)
//   url:      the pasted moctale link (link-driven sections only)
//   filters:  {rail} for explore, {scope,films,shows} for schedule
//   maxItems: 0 = all, else 1..200
// id = moctale_<8 lowercase alnum> derived from the row's identity, permanent.
export const MAX_MOCTALE_LISTS = 30;
const MOCTALE_LIST_TYPES = new Set(["explore", "schedule", "collection", "ranking", "franchise", "discover"]);
const SANE_MOCTALE_ID = /^moctale_[a-z0-9]{8}$/;

// Only these query params are ever forwarded to moctale - keeps a pasted
// link from smuggling arbitrary params into the proxy path.
const MOCTALE_LINK_PARAMS = new Set([
  "type", "content_type", "sort_by", "is_editor_choice", "is_award_winner", "is_family_friendly",
  "show_anime", "genre", "language", "country", "ott", "category", "age_rating", "min_reviews",
  "month", "year", "timeFilter",
]);

// Strict allowlist parser for every link-driven section. Returns
// {kind, code?, params, path?} or null for a foreign host / unknown path.
// `returnTo` and other unknown params are dropped, never forwarded.
export function parseMoctaleListLink(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || "")); } catch { return null; }
  if (u.protocol !== "https:") return null;
  if (u.hostname !== "moctale.in" && u.hostname !== "www.moctale.in") return null;
  const path = u.pathname.replace(/\/+$/, "") || "/";
  const params = {};
  for (const [k, v] of u.searchParams) {
    if (MOCTALE_LINK_PARAMS.has(k)) params[k] = String(v).slice(0, 120);
  }
  const collection = path.match(/^\/explore\/collection\/([A-Za-z0-9]{8})$/);
  if (collection) return { kind: "collection", code: collection[1], params, path };
  if (/^\/top-100\/[a-z0-9-]+$/.test(path) || /^\/monthly-ranking\/[a-z0-9-]+$/.test(path)) {
    return { kind: "ranking", params, path };
  }
  if (path === "/discover") return { kind: "discover", params, path };
  if (path === "/schedule") return { kind: "schedule", params, path };
  return null;
}

export function moctaleIdFor(key) {
  const seed = key || Math.random().toString(36).slice(2);
  const hex = createHash("sha256").update(seed).digest("hex").slice(0, 8);
  let out = "";
  for (let i = 0; i < 8; i++) out += RANDOM_ID_CHARS[parseInt(hex[i], 16) % RANDOM_ID_CHARS.length];
  return "moctale_" + out;
}

// Out-of-the-box default: one editorial rail (public data, no login needed).
export function moctaleDefaults() {
  return [
    { listType: "explore", filters: { rail: "Editor's Pick Of The Week" }, type: "movie",
      name: "Moctale Editor's Picks", maxItems: 25, enabled: true, url: "" },
  ].map((s) => normalizeMoctaleList(s)).filter(Boolean);
}

// Unknown-shaped entries are dropped rather than healed. Link-driven
// sections reject an unparseable link, so a bad paste can never reach the
// scraper; schedule/explore need no link.
export function normalizeMoctaleList(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (!MOCTALE_LIST_TYPES.has(raw.listType)) return null;
  const type = raw.type === "movie" || raw.type === "series" ? raw.type : "all";
  const url = String(raw.url || "").slice(0, 2000);
  const parsed = url ? parseMoctaleListLink(url) : null;
  const linkDriven = raw.listType === "collection" || raw.listType === "ranking" ||
    raw.listType === "franchise" || raw.listType === "discover";
  if (linkDriven && !parsed) return null;
  if (raw.listType === "franchise" && parsed && parsed.kind !== "collection") return null;
  if (raw.listType === "ranking" && parsed && parsed.kind !== "ranking") return null;
  if (raw.listType === "discover" && parsed && parsed.kind !== "discover") return null;
  if (raw.listType === "collection" && parsed && parsed.kind !== "collection") return null;

  const f = raw.filters && typeof raw.filters === "object" ? raw.filters : {};
  let filters;
  if (raw.listType === "explore") {
    const rail = String(f.rail || "").trim().slice(0, 120);
    if (!rail) return null; // an explore row with no rail can never fetch
    filters = { rail };
  } else if (raw.listType === "schedule") {
    filters = {
      scope: ["today", "released", "both"].includes(f.scope) ? f.scope : "released",
      films: ["theatre", "ott", "both"].includes(f.films) ? f.films : "both",
      shows: ["new_show", "new_season", "both"].includes(f.shows) ? f.shows : "both",
    };
  } else {
    filters = {};
  }
  const maxItems = raw.maxItems === 0 ? 0
    : (Number.isFinite(raw.maxItems) ? Math.min(200, Math.max(1, Math.floor(raw.maxItems))) : 100);
  return {
    id: typeof raw.id === "string" && SANE_MOCTALE_ID.test(raw.id)
      ? raw.id : moctaleIdFor(`${raw.listType}:${url}:${type}:${JSON.stringify(filters)}`),
    name: String(raw.name || "").trim().slice(0, 200) || "Untitled",
    listType: raw.listType,
    url,
    filters,
    type,
    maxItems,
    enabled: raw.enabled !== false,
  };
}

export function migrateMoctale(raw) {
  const rawLists = Array.isArray(raw?.moctale?.lists) ? raw.moctale.lists : [];
  return rawLists.map(normalizeMoctaleList).filter(Boolean).slice(0, MAX_MOCTALE_LISTS);
}

// Fields that affect the scraped data: everything except id/name, so a
// rename never re-scrapes. Same contract as rtContentHash.
export function moctaleContentHash(list) {
  return createHash("sha256")
    .update([list.listType, list.url, JSON.stringify(list.filters || {}), list.type, list.maxItems, list.enabled ? 1 : 0].join(" "))
    .digest("hex")
    .slice(0, 16);
}

// Seed defaults for fresh installs. The slug set is OPEN - operators add
// more via the /configure picker (sourced live from MDBList's
// /lists/official catalog) and delete freely. These three stay as the
// out-of-the-box trio.
export const OFFICIAL_LISTS = [
  { slug: "popular", name: "Popular" },
  { slug: "justwatch-streaming-charts", name: "JustWatch Streaming Charts" },
  { slug: "moviemeter", name: "MovieMeter" },
];

// Hard ceiling per config save - cheap protection against runaway adds.
// Each active slug costs 2 API pulls x 2 cron runs/day.
export const MAX_OFFICIAL_LISTS = 30;

const SANE_OFFICIAL_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;

// Catalog pairs derived from the OPERATOR'S config (was a frozen constant
// when officials were fixed to 3). One list -> movie + show catalog ids:
// mdboff_<slug>_<movie|show>.
export function officialCatalogsFor(officialLists) {
  return (officialLists || []).flatMap((o) => [
    { id: `mdboff_${o.slug}_movie`, slug: o.slug, name: `${o.name} - Movies`, type: "movie" },
    { id: `mdboff_${o.slug}_show`, slug: o.slug, name: `${o.name} - Shows`, type: "series" },
  ]);
}

// Source URLs for the three pre-seeded scraper lists - lifted verbatim
// from the old repo's scraper/catalogs.json (filters stay byte-identical;
// only pagination params get overridden at scrape time).
const SEED_LISTS = [
  {
    // Pinned to the ID the data file was first committed under - once a
    // scraper write lands in data/<id>.json that id is forever.
    id: "mdb_scrape_1djyii3b",
    name: "Latest Movie(digital releases)",
    url: "https://mdblist.com/movies/?q_title=&q_sort=releasedigital&q_sortorder=asc&q_current_page=0&actor=&director=&yearf=&yeart=&yearr=365&yearu=0&q_score_input=1&q_score_input_max=100&q_rogerebert_input=0.0&q_rogerebert_input_max=4.0&q_imdbrating_input=4.0&q_imdbrating_input_max=10.0&q_imdbvotes_input=400&q_traktrating_input=0&q_traktrating_input_max=100&q_traktvotes_input=0&q_tmdbrating_input=0&q_tmdbrating_input_max=100&q_tmdbvotes_input=1&q_letterrating_input=0.0&q_letterrating_input_max=5.0&q_lettervotes_input=0&q_metacriticsrating_input=0&q_metacriticsrating_input_max=100&q_metacriticsvotes_input=0&q_tomatoesrating_input=0&q_tomatoesrating_input_max=100&q_tomatoesvotes_input=0&q_audiencerating_input=0&q_audiencerating_input_max=100&q_audiencevotes_input=0&q_anidbrating_input=0.0&q_anidbrating_input_max=10.0&q_anidbvotes_input=0&parental_nudity_min_i=0&parental_nudity_i=5&parental_violence_min_i=0&parental_violence_i=5&parental_language_min_i=0&parental_language_i=5&parental_drinking_min_i=0&parental_drinking_i=5&q_score_average=on&tmdbid_hide=on&q_genre_exclude=documentary&q_genre_exclude=game-show&q_genre_exclude=home-and-garden&q_genre_exclude=news&q_genre_exclude=reality&q_genre_exclude=reality-tv&q_genre_exclude=special-interest&q_genre_exclude=sporting-event&q_genre_exclude=talk-show&q_genre_exclude=tv-movie&q_status=released&q_release=4&release_regions=&release_days_past=&release_days_future=&q_language_x=ml&q_language_x=ta&q_language_x=te&q_country=&q_country_x=mx%2Cpk%2Ckr%2Cru%2Ctr%2Ccn%2Ceg%2Cbd%2Ctw%2Cid&budget=&revenue=&production_country=&production_country_exclude=&q_runtime_min=&q_runtime_max=&q_list=&q_listx=&q_tagx=10979&q_tagx=124256&q_tagx=295269&q_tagx=295272&q_theater=&q_region=US%2CCA%2CIN&q_provider_x=11&q_provider_x=73&q_provider_x=212&q_provider_x=232&q_provider_x=257&q_provider_x=528&q_limit=200&q_watched=&q_trakt_list_name=&q_trakt_list_desc=",
    type: "movie",
    maxPages: 3,
    enabled: true,
  },
  {
    id: "mdb_scrape_cwqwfd58",
    name: "r/movieleaks Movie",
    url: "https://mdblist.com/movies/?q_title=&q_sort=&q_sortorder=asc&q_current_page=0&actor=&director=&yearf=&yeart=&yearr=&yearu=&q_score_input=0&q_score_input_max=100&q_rogerebert_input=0.0&q_rogerebert_input_max=4.0&q_imdbrating_input=0.0&q_imdbrating_input_max=10.0&q_imdbvotes_input=0&q_traktrating_input=0&q_traktrating_input_max=100&q_traktvotes_input=0&q_tmdbrating_input=0&q_tmdbrating_input_max=100&q_tmdbvotes_input=0&q_letterrating_input=0.0&q_letterrating_input_max=5.0&q_lettervotes_input=0&q_metacriticsrating_input=0&q_metacriticsrating_input_max=100&q_metacriticsvotes_input=0&q_tomatoesrating_input=0&q_tomatoesrating_input_max=100&q_audiencerating_input=0&q_audiencerating_input_max=100&q_anidbrating_input=0.0&q_anidbrating_input_max=10.0&q_anidbvotes_input=0&parental_nudity_min_i=0&parental_nudity_i=5&parental_violence_min_i=0&parental_violence_i=5&parental_language_min_i=0&parental_language_i=5&parental_drinking_min_i=0&parental_drinking_i=5&release_regions=&release_days_past=&release_days_future=&q_country=&q_country_x=&budget=&revenue=&production_country=&production_country_exclude=&q_runtime_min=&q_runtime_max=&q_list=79&q_listx=&q_theater=&q_region=US&q_limit=&q_watched=&q_trakt_list_name=&q_trakt_list_desc=",
    type: "movie",
    maxPages: 3,
    enabled: true,
  },
  {
    id: "mdb_scrape_ogu4jkeo",
    name: "Latest Shows",
    url: "https://mdblist.com/shows/?q_title=&q_sort=released&q_sortorder=asc&q_current_page=0&actor=&director=&yearf=&yeart=&yearr=&yearu=0&q_score_input=1&q_score_input_max=100&q_rogerebert_input=0.0&q_rogerebert_input_max=4.0&q_imdbrating_input=4.0&q_imdbrating_input_max=10.0&q_imdbvotes_input=400&q_traktrating_input=0&q_traktrating_input_max=100&q_traktvotes_input=0&q_tmdbrating_input=0&q_tmdbrating_input_max=100&q_tmdbvotes_input=0&q_letterrating_input=0.0&q_letterrating_input_max=5.0&q_lettervotes_input=0&q_metacriticsrating_input=0&q_metacriticsrating_input_max=100&q_metacriticsvotes_input=0&q_tomatoesrating_input=0&q_tomatoesrating_input_max=100&q_audiencerating_input=0&q_audiencerating_input_max=100&q_anidbrating_input=0.0&q_anidbrating_input_max=10.0&q_anidbvotes_input=0&parental_nudity_min_i=0&parental_nudity_i=5&parental_violence_min_i=0&parental_violence_i=5&parental_language_min_i=0&parental_language_i=5&parental_drinking_min_i=0&parental_drinking_i=5&q_score_average=on&q_genre_exclude=anime&q_genre_exclude=children&q_genre_exclude=holiday&q_genre_exclude=home-and-garden&q_genre_exclude=music&q_genre_exclude=musical&q_genre_exclude=news&q_genre_exclude=reality&q_genre_exclude=reality-tv&q_genre_exclude=short&q_genre_exclude=soap&q_genre_exclude=special-interest&q_genre_exclude=sport&q_genre_exclude=sporting-event&q_genre_exclude=talk-show&q_status=returning+series&q_status=ended&q_status=canceled&q_status=pilot&q_status=continuing&last_aired=&q_language_x=ml&q_language_x=te&q_country=&q_country_x=pk%2Csa&production_country=&production_country_exclude=&q_runtime_min=&q_runtime_max=&q_eruntime_min=&q_eruntime_max=&q_list=&q_listx=&q_network_x=YouTube&q_region=US%2CCA%2CIN&q_provider_x=11&q_provider_x=192&q_provider_x=232&q_limit=200&q_watched=&q_trakt_list_name=&q_trakt_list_desc=",
    type: "series",
    maxPages: 3,
    enabled: true,
  },
];

// Assign each seeded list its pinned id (matching the data file already
// committed under that id). On subsequent loads the existing config
// wins, so the ids never change.
export function seedScraperDefaults(cfg) {
  if (cfg.scraper && Array.isArray(cfg.scraper.lists) && cfg.scraper.lists.length > 0) return cfg;
  return { ...cfg, scraper: { lists: SEED_LISTS.map((s) => ({ ...s })) } };
}

export function officialDefaults() {
  return OFFICIAL_LISTS.map((o) => ({ slug: o.slug, name: o.name, enabled: true }));
}

// Persisted official section: open slug set (picker adds, operator deletes).
// Sanitize each entry - sane slug regex (mirrors SANE_SLUG in
// scripts/official.mjs), dedupe by slug, cap at MAX_OFFICIAL_LISTS. Blank
// names fall back to the slug. Unknown junk entries are dropped silently.
export function migrateOfficial(raw) {
  const rawLists = Array.isArray(raw?.official?.lists) ? raw.official.lists : [];
  const seen = new Set();
  const out = [];
  for (const l of rawLists) {
    if (!l || typeof l.slug !== "string" || !SANE_OFFICIAL_SLUG.test(l.slug)) continue;
    if (seen.has(l.slug)) continue;
    seen.add(l.slug);
    out.push({
      slug: l.slug,
      name: String(typeof l.name === "string" ? l.name.trim() : "") || l.slug,
      enabled: l.enabled !== false,
    });
    if (out.length >= MAX_OFFICIAL_LISTS) break;
  }
  return out;
}

// A tier passes only when EVERY field defined on it holds; omitted fields
// are unset. Any ONE tier admitting the title. Numeric strings are coerced
// (the configure page sends numbers, but corrupted KV may not). Blank tiers
// are dropped entirely - an empty tier {} would vacuously pass every title
// and bypass the filter.
export function normalizeTiers(raw) {
  const out = [];
  if (!Array.isArray(raw)) return out;
  for (const t of raw) {
    if (!t || typeof t !== "object") continue;
    const tier = {};
    for (const k of ["min_rating", "max_rating", "min_votes", "min_secondary_rating"]) {
      const n = Number(t[k]);
      if (Number.isFinite(n)) tier[k] = n;
    }
    if (Object.keys(tier).length > 0) out.push(tier);
  }
  return out;
}

export function normalizeSimklList(raw) {
  const def = SIMKL_LISTS.find((s) => s.slug === raw?.slug);
  if (!def) return null;
  const filter = raw?.filter && typeof raw.filter === "object" ? raw.filter : {};
  const toArr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim()) : []);
  return {
    slug: def.slug,
    // Name is operator-editable (configure page) and stays in the manifest
    // only - it must pass through, falling back to the default when blank.
    name: typeof raw?.name === "string" && raw.name.trim() ? raw.name.trim() : def.name,
    enabled: raw?.enabled !== false,
    filter: {
      rating_source: def.filter.rating_source,
      rating_filter_enabled: filter.rating_filter_enabled !== false,
      exclude_genres: toArr(filter.exclude_genres),
      include_countries: toArr(filter.include_countries),
      exclude_countries: toArr(filter.exclude_countries),
      rating_tiers: normalizeTiers(filter.rating_tiers),
    },
  };
}

export function migrateSimkl(raw) {
  const rawLists = Array.isArray(raw?.simkl?.lists) ? raw.simkl.lists : [];
  return rawLists.map(normalizeSimklList).filter(Boolean);
}

export function migrateConfig(raw) {
  const src = (raw && raw.scraper) || {};
  const lists = Array.isArray(src.lists) ? src.lists : [];
  const migrated = lists.map((l) => ({
    // No path separators or traversal - a crafted id like
    // "mdb_scrape_a/../../../x" would otherwise reach scrape.mjs and
    // writeCatalog/deleteCatalog's join() and escape data/. Looseness
    // on the tail keeps legacy ids (healing) intact while blocking / \ ..
    id: typeof l.id === "string" && /^mdb_scrape_[A-Za-z0-9_-]{1,32}$/.test(l.id) ? l.id : randomScraperId(l.url || l.name || "unnamed"),
    name: String(l.name || "").trim().slice(0, 200) || "Untitled",
    url: String(l.url || "").slice(0, 2000),
    type: l.type === "series" ? "series" : "movie",
    maxPages: Number.isFinite(l.maxPages) ? Math.min(50, Math.max(1, Math.floor(l.maxPages))) : 3,
    enabled: l.enabled !== false,
  }));
  return { tvstats: { lists: migrateTvstats(raw) }, rt: { lists: migrateRt(raw) }, moctale: { lists: migrateMoctale(raw) }, scraper: { lists: migrated }, official: { lists: migrateOfficial(raw) }, simkl: { lists: migrateSimkl(raw), timezone: normalizeTz(raw?.simkl?.timezone) }, tmdb: { lists: migrateTmdb(raw) }, schedules: normalizeSchedules(raw && raw.schedules) };
}

// TMDB Discover list entry. Ids are pinned at creation (client + server
// both generate tmdb_discover_<type>_<8 base36>); unknown-shaped entries
// are dropped rather than healed - a bad id can't reach data/ paths.
const TMDB_SORTS = ["release_asc", "release_desc", "popularity_desc", "vote_desc", "title_asc"];
const numArr = (v) => (Array.isArray(v) ? v.filter((n) => Number.isFinite(n)) : []);
// Display names for keyword/company/collection ids, kept index-aligned with
// the id arrays. UI-only - never hashed, never sent to the generator.
const nameArr = (v, len) => {
  const arr = Array.isArray(v) ? v.map((s) => String(s).slice(0, 200)) : [];
  return arr.slice(0, len);
};

export function normalizeTmdbList(raw) {
  if (!raw || typeof raw !== "object") return null;
  const mediaType = raw.mediaType === "series" ? "series" : "movie";
  if (typeof raw.discoverListId !== "string" || !/^[a-z0-9]{8}$/.test(raw.discoverListId)) return null;
  const modesRaw = raw.includeModes && typeof raw.includeModes === "object" ? raw.includeModes : {};
  const mode = (v) => (v === "or" ? "or" : "and");
  const incKw = numArr(raw.includeKeywords);
  const excKw = numArr(raw.excludeKeywords);
  const incCo = numArr(raw.includeCompanies);
  const excCo = numArr(raw.excludeCompanies);
  const incCl = numArr(raw.includeCollections);
  const excCl = numArr(raw.excludeCollections);
  // Per-title exclusions picked from the preview (owner feature): ids +
  // index-aligned display names, same pattern as keyword/company/collection.
  const excIt = numArr(raw.excludeItems);
  // B4: movie-only dimensions cannot survive a series list - /discover/tv
  // has no release-type or belongs-to-collection filter, and stored values
  // would silently poison generation. Coerce server-side so imported or
  // legacy configs are clean too (UI clears them on switch as well).
  const isSeries = mediaType === "series";
  const effIncCl = isSeries ? [] : incCl;
  const effExcCl = isSeries ? [] : excCl;
  // Networks are the INVERSE: series-only. /discover/movie silently accepts
  // and IGNORES with_networks (live-verified 2026-09-14), so a stale value
  // on a movie list would be invisible but lying - strip at the boundary.
  const incNet = isSeries ? numArr(raw.includeNetworks) : [];
  const excNet = isSeries ? numArr(raw.excludeNetworks) : [];
  return {
    discoverListId: raw.discoverListId,
    name: String(raw.name || "").trim().slice(0, 200) || "Untitled",
    mediaType,
    sort: TMDB_SORTS.includes(raw.sort) ? raw.sort : "release_asc",
    enabled: raw.enabled !== false,
    includeModes: {
      genre: mode(modesRaw.genre),
      keyword: mode(modesRaw.keyword),
      company: mode(modesRaw.company),
      collection: mode(modesRaw.collection),
      network: mode(modesRaw.network),
    },
    includeGenres: numArr(raw.includeGenres),
    excludeGenres: numArr(raw.excludeGenres),
    includeKeywords: incKw,
    includeKeywordNames: nameArr(raw.includeKeywordNames, incKw.length),
    excludeKeywords: excKw,
    excludeKeywordNames: nameArr(raw.excludeKeywordNames, excKw.length),
    includeCompanies: incCo,
    includeCompanyNames: nameArr(raw.includeCompanyNames, incCo.length),
    excludeCompanies: excCo,
    excludeCompanyNames: nameArr(raw.excludeCompanyNames, excCo.length),
    includeReleaseTypes: isSeries ? [] : numArr(raw.includeReleaseTypes),
    includeCollections: effIncCl,
    includeCollectionNames: nameArr(raw.includeCollectionNames, effIncCl.length),
    excludeCollections: effExcCl,
    excludeCollectionNames: nameArr(raw.excludeCollectionNames, effExcCl.length),
    excludeItems: excIt,
    excludeItemNames: nameArr(raw.excludeItemNames, excIt.length),
    includeNetworks: incNet,
    includeNetworkNames: nameArr(raw.includeNetworkNames, incNet.length),
    excludeNetworks: excNet,
    excludeNetworkNames: nameArr(raw.excludeNetworkNames, excNet.length),
    // B7: optional TMDB vote-count floor - only meaningful with the rating
    // sort, but stored per-list so it survives sort round-trips.
    minVoteCount: Number.isInteger(raw.minVoteCount) && raw.minVoteCount > 0 ? raw.minVoteCount : null,
  };
}

export function migrateTmdb(raw) {
  const rawLists = Array.isArray(raw?.tmdb?.lists) ? raw.tmdb.lists : [];
  return rawLists.map(normalizeTmdbList).filter(Boolean);
}

// Fields that affect the scraped data file: url, maxPages, enabled, type.
// Name only affects the manifest (built live from config), so it
// deliberately doesn't appear here - renaming a list must not re-scrape.
export function listContentHash(list) {
  return createHash("sha256")
    .update([list.url, list.maxPages, list.enabled ? 1 : 0, list.type].join(" "))
    .digest("hex")
    .slice(0, 16);
}

// Fields that change what the TMDB generator fetches: everything except
// name. Name only affects the manifest - renaming must not regenerate.
// Mirrors computeSourceHash in scripts/tmdb.mjs (same field set).
export function tmdbContentHash(list) {
  const m = list.includeModes || {};
  return createHash("sha256")
    .update(
      JSON.stringify([
        list.mediaType,
        list.sort,
        m.genre === "or" ? "or" : "and",
        m.keyword === "or" ? "or" : "and",
        m.company === "or" ? "or" : "and",
        m.collection === "or" ? "or" : "and",
        m.network === "or" ? "or" : "and",
        [...(list.includeGenres || [])].sort(),
        [...(list.excludeGenres || [])].sort(),
        [...(list.includeKeywords || [])].sort(),
        [...(list.excludeKeywords || [])].sort(),
        [...(list.includeCompanies || [])].sort(),
        [...(list.excludeCompanies || [])].sort(),
        [...(list.includeReleaseTypes || [])].sort(),
        [...(list.includeCollections || [])].sort(),
        [...(list.excludeCollections || [])].sort(),
        [...(list.excludeItems || [])].sort(),
        [...(list.includeNetworks || [])].sort(),
        [...(list.excludeNetworks || [])].sort(),
        list.minVoteCount ?? null,
      ])
    )
    .digest("hex")
    .slice(0, 16);
}

export async function loadConfig(kv) {
  let raw = null;
  try {
    raw = await kv.get(CONFIG_KEY, "json");
  } catch {
    raw = null; // corrupt KV value → fall back to seeds rather than 500
  }
  const migrated = migrateConfig(raw);
  // Seed only when the KV key was genuinely absent - an operator who
  // saved an empty list (deleted every list) must keep it empty, not
  // have the seeds re-appear on the next read.
  const wasSeeded = raw === null;
  // O1: only seed officials when the key is absent from KV - an explicit
  // empty array means the operator intentionally deleted every list.
  const officialKeyAbsent = !(raw && typeof raw === "object" && Array.isArray(raw.official?.lists));
  const cfg = wasSeeded && migrated.scraper.lists.length === 0
    ? seedScraperDefaults(migrated)
    : migrated;

  // Normalize the official section. Entries were already sanitized/deduped/
  // capped by migrateOfficial - only seed defaults when the key is missing
  // entirely (fresh install). Empty list stays legal (operator deleted all).
  if (officialKeyAbsent) {
    cfg.official = { lists: officialDefaults() };
  }

  // Normalize the simkl section to exactly the 2 known slugs with their
  // default filter blocks. Missing simkl key → defaults; known slugs keep
  // their persisted enabled flag + edited filters; unknown slugs dropped.
  if (!Array.isArray(cfg.simkl?.lists) || cfg.simkl.lists.length === 0) {
    cfg.simkl = { lists: simklDefaults() };
  } else {
    const kept = cfg.simkl.lists
      .map(normalizeSimklList)
      .filter(Boolean)
      .map((l) => ({ slug: l.slug, name: l.name, enabled: l.enabled, filter: l.filter }));
    const knownCount = new Set(simklDefaults().map((s) => s.slug)).size;
    // Always exactly 2 - a truncated/extra list must not silently drop or
    // duplicate a fixed catalog, or a half-migrated filter block persist.
    if (kept.length === knownCount && new Set(kept.map((l) => l.slug)).size === knownCount) {
      cfg.simkl.lists = kept;
    } else {
      cfg.simkl.lists = simklDefaults();
    }
  }
  // Timezone rides on the simkl section object; the branches above rebuild
  // cfg.simkl in some paths, so normalize it once after the block.
  cfg.simkl.timezone = normalizeTz(cfg.simkl?.timezone);

  // Normalize the tmdb section: unknown-shaped entries dropped, known
  // fields coerced. Empty is legal (tmdb module unused).
  if (Array.isArray(cfg.tmdb?.lists)) {
    cfg.tmdb.lists = cfg.tmdb.lists.map(normalizeTmdbList).filter(Boolean);
  } else {
    cfg.tmdb = { lists: [] };
  }

  // Normalize the tvstats section. Entries were already sanitized by
  // migrateTvstats (bad ids healed, non-chart URLs dropped). Seed the
  // out-of-the-box pair only when the key is missing entirely (fresh
  // install) - an explicit empty array means the operator deleted all.
  const tvstatsKeyAbsent = !(raw && typeof raw === "object" && Array.isArray(raw.tvstats?.lists));
  if (tvstatsKeyAbsent) {
    cfg.tvstats = { lists: tvstatsDefaults() };
  }

  // Same seed-once contract as tvstats: out-of-the-box RT pair only when
  // the key is missing entirely (fresh install) - an explicit empty
  // array means the operator deleted all.
  const rtKeyAbsent = !(raw && typeof raw === "object" && Array.isArray(raw.rt?.lists));
  if (rtKeyAbsent) {
    cfg.rt = { lists: rtDefaults() };
  }

  // One-shot healing: if any persisted list matches a seed entry by URL
  // but carries a different id (e.g. a random id from before the seed
  // list pinned its ids), rewrite it to the pinned id so it matches the
  // file the scraper wrote to data/. Runs once ever (HEALED_KEY), so a
  // user re-adding a seed URL later keeps their own id and never gets it
  // rewritten mid-save.
  let healed = false;
  const alreadyHealed = !!(await kv.get(HEALED_KEY));
  if (!wasSeeded && !alreadyHealed) {
    const seedByUrl = new Map(SEED_LISTS.map((s) => [s.url, s]));
    cfg.scraper.lists = cfg.scraper.lists.map((l) => {
      const seed = seedByUrl.get(l.url);
      if (!seed) return l;
      if (l.id !== seed.id) { healed = true; return { ...l, id: seed.id }; }
      return l;
    });
  }

  // Persist the seeded defaults on first load so the list IDs are
  // permanent - without this, every read re-seeds new IDs and the
  // catalog data files (committed under the original IDs) never match
  // the config.
  if ((wasSeeded && cfg.scraper.lists.length > 0) || officialKeyAbsent || healed) {
    await kv.put(CONFIG_KEY, JSON.stringify(cfg));
    if (healed) await kv.put(HEALED_KEY, "1");
  }
  // F3: stamp the version on every read. migrateConfig rebuilds the
  // object (dropping any stored key), and a legacy config saved before
  // this feature has none - so loadConfig derives it from content here.
  // Idempotent: same content -> same hash, so a workflow waiting on the
  // version saveConfig stamped matches the one this read reports.
  cfg.configVersion = configVersion(cfg);
  return cfg;
}

export async function saveConfig(kv, cfg) {
  // F3: stamp the version the workflows will wait for. Computed fresh at
  // write time so even a config that arrived without one gets stamped.
  await kv.put(CONFIG_KEY, JSON.stringify({ ...cfg, configVersion: configVersion(cfg) }));
}

// ---- scrape-run history (last 30 per module, most recent first) ----
// Scraper runs live under runs:scraper, official runs under runs:official.
//
// Known limitation (accepted 2026-08-23 - see .planning/codebase/FUNCTIONAL-AUDIT.md M5):
// two truly simultaneous addRun calls could interleave their get+put and lose
// a record. Accepted because every workflow shares the single Actions
// concurrency group (my-list-scrape), so legitimate writers are serialized by
// design; worst case is a missing row in a diagnostics list. Revisit only if
// that group ever loosens - thorough fix = per-post KV keys + merge-on-read.

export async function addRun(kv, run, key = RUNS_SCRAPER_KEY) {
  let runs = [];
  try {
    const stored = await kv.get(key, "json");
    // A corrupted or non-array value must not crash the writer (or take
    // down POST /runs wholesale) - start a fresh list instead, mirroring
    // loadConfig's corrupt-config fallback.
    if (Array.isArray(stored)) runs = stored;
  } catch {
    runs = [];
  }
  runs.unshift(run);
  await kv.put(key, JSON.stringify(capRuns(runs)));
}

// F19: batched variant - one read + one write per history key instead of
// per record. `records` must be pre-sanitized and share the same key.
// Order: exactly matches N sequential addRun calls - each addRun unshifts
// to the head, so the LAST record in the poster's array ends up at index
// 0. Prepending the reversed batch reproduces that end state in one op.
//
// Orphan-aware eviction: when the cap forces a drop, rows whose list was
// removed from config (orphans) go first so real history survives longer.
// `liveIds` (optional) is the set of catalog ids still present in config;
// without it the cap behaves exactly as before (oldest dropped).
export async function addRuns(kv, records, key = RUNS_SCRAPER_KEY, liveIds = null) {
  let runs = [];
  try {
    const stored = await kv.get(key, "json");
    if (Array.isArray(stored)) runs = stored;
  } catch {
    runs = [];
  }
  const merged = [...records.slice().reverse(), ...runs];
  await kv.put(key, JSON.stringify(capRuns(merged, liveIds)));
}

// Apply the 30-run window. With liveIds, prefer evicting the OLDEST ORPHAN
// over the oldest live row; when only orphans remain, they evict oldest-first.
export function capRuns(runs, liveIds = null) {
  if (runs.length <= RUNS_MAX) return runs;
  if (!liveIds) return runs.slice(0, RUNS_MAX);
  const need = runs.length - RUNS_MAX;
  const isOrphan = (r) => !liveIds.has(r.catalog_id);
  // Walk the array TAIL-first (oldest last) and mark the `need` oldest
  // orphans for eviction; live rows and newer orphans are untouched.
  const evict = new Set();
  for (let i = runs.length - 1; i >= 0 && evict.size < need; i--) {
    if (isOrphan(runs[i])) evict.add(i);
  }
  const kept = runs.filter((_, i) => !evict.has(i));
  // Still over cap (few/no orphans) - oldest-first as before.
  return kept.length > RUNS_MAX ? kept.slice(0, RUNS_MAX) : kept;
}

export async function getRuns(kv, key = RUNS_SCRAPER_KEY) {
  try {
    const runs = await kv.get(key, "json");
    return Array.isArray(runs) ? runs : [];
  } catch {
    return []; // corrupt KV value → empty history rather than a thrown 500
  }
}