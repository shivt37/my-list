// Stremio-facing routes: manifest + catalog serving. Catalog data files
// live in the repo's data/ dir (GitHub Pages); the worker is a thin
// fetcher, never touching mdblist itself.

import { loadConfig, migrateConfig, configVersion, listContentHash, tmdbContentHash, tvstatsContentHash, rtContentHash, moctaleContentHash, normalizeTmdbList, addRuns, getRuns, saveConfig, runsKeyFor, tmdbCatalogId, officialCatalogsFor, OFFICIAL_RUNS_KEY, SIMKL_CATALOGS, SIMKL_RUNS_KEY, TMDB_RUNS_KEY, TVSTATS_RUNS_KEY, RT_RUNS_KEY, MOCTALE_RUNS_KEY } from "./config.js";
import { dispatchScraperWorkflow } from "./dispatch.js";
import { normalizeSchedules, nextSlotAfter, upcomingFires, SCHEDULE_MODULES } from "./schedule.js";
import { isAuthEnabled } from "./auth.js";
import { buildConfigurePage } from "./configure.js";

export const ADDON_ID = "com.mylist";
export const ADDON_NAME = "my-list";
export const ADDON_VERSION = "0.1.0";
export const ADDON_DESCRIPTION = "Community-built catalogs: MDBList scraper lists + MDBList official lists.";

// Official module's workflow file - separate cron from the scraper's.
export const OFFICIAL_WORKFLOW = "official.yml";
export const SIMKL_WORKFLOW = "simkl.yml";
export const TMDB_WORKFLOW = "tmdb.yml";
export const TVSTATS_WORKFLOW = "tvstats.yml";
export const RT_WORKFLOW = "rt.yml";
export const MOCTALE_WORKFLOW = "moctale.yml";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
};

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "content-type": "application/json", "x-content-type-options": "nosniff", ...corsHeaders, ...extraHeaders },
  });
}

export function html(body, extraHeaders = {}) {
  return new Response(body, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
      ...corsHeaders,
      ...extraHeaders,
    },
  });
}

// Stremio pagination arrives as /catalog/<type>/<id>/skip=N.json - the
// trailing segment is part of the id token, so handle it like the old
// worker did.
export const CATALOG_RE = /^\/catalog\/([^/]+)\/([^/]+?)(?:\/(.*))?\.json$/;

export function githubPagesCatalogUrl(env, catalogId) {
  return `${env.GITHUB_PAGES_BASE}/data/${catalogId}.json`;
}

// Configure page returns a full Response (html helper lives here too).
export function configureResponse(env, origin, config) {
  return html(buildConfigurePage(origin, config, { authEnabled: isAuthEnabled(env) }));
}

export function toIST(ms) {
  if (!ms) return null;
  const d = new Date(ms + 5.5 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  let h24 = d.getUTCHours();
  const ampm = h24 >= 12 ? "PM" : "AM";
  let h12 = h24 % 12;
  if (h12 === 0) h12 = 12;
  return `${pad(d.getUTCDate())}-${pad(d.getUTCMonth() + 1)}-${d.getUTCFullYear()} ${pad(h12)}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} ${ampm}`;
}

export const MANIFEST_MODULES = ["tvstats", "rt", "moctale", "scraper", "official", "simkl", "tmdb"];

export async function buildManifest(env, moduleFilter = null) {
  const cfg = await loadConfig(env.STORE);
  const enabled = cfg.scraper.lists.filter((l) => l.enabled);
  // Scraper lists first, then official lists (only their enabled slugs),
  // then simkl lists. Simkl catalogs declare no skip extra - they're
  // single-shot arrival listings, not paginated.
  // Official/simkl catalog NAMES are the operator's saved name (renamed in
  // /configure), falling back to the derived default. The config is the
  // source of id/type/slug and the data-file name on the next regen.
  const officialBySlug = new Map(cfg.official.lists.map((l) => [l.slug, l.name]));
  const enabledOfficial = new Set(cfg.official.lists.filter((l) => l.enabled).map((l) => l.slug));
  const officialCatalogs = officialCatalogsFor(cfg.official.lists)
    .filter((c) => enabledOfficial.has(c.slug))
    .map((c) => ({ name: officialBySlug.get(c.slug) || c.name, id: c.id, type: c.type, extra: [{ name: "skip", isRequired: false }] }));
  const simklBySlug = new Map(cfg.simkl.lists.map((l) => [l.slug, l.name]));
  const enabledSimkl = new Set(cfg.simkl.lists.filter((l) => l.enabled).map((l) => l.slug));
  const simklCatalogs = SIMKL_CATALOGS
    .filter((c) => enabledSimkl.has(c.slug))
    .map((c) => ({ name: simklBySlug.get(c.slug) || c.name, id: c.id, type: c.type, extra: [] }));
  // TMDB discover lists: one list = one catalog (mediaType baked into the id).
  const tmdbCatalogs = cfg.tmdb.lists
    .filter((l) => l.enabled)
    .map((l) => ({
      name: l.name,
      id: tmdbCatalogId(l),
      type: l.mediaType,
      extra: [{ name: "skip", isRequired: false }],
    }));
  // TVStats chart lists: one list = one catalog (kind baked into the id
  // at creation, same shape as scraper lists). Single-shot arrival
  // listings, but the skip extra is advertised like the other big
  // catalogs - handleCatalog slices (skip, skip+100) generically, so
  // scrolled clients paginate instead of re-fetching row zero.
  const tvstatsCatalogs = cfg.tvstats.lists
    .filter((l) => l.enabled)
    .map((l) => ({ name: l.name, id: l.id, type: l.kind, extra: [{ name: "skip", isRequired: false }] }));
  // RT chart lists: one list = one catalog, type is the operator-chosen
  // list type (movie or series) - same shape as scraper lists.
  const rtCatalogs = cfg.rt.lists
    .filter((l) => l.enabled)
    .map((l) => ({ name: l.name, id: l.id, type: l.type, extra: [{ name: "skip", isRequired: false }] }));
  // Moctale: a type=all row yields TWO Stremio catalogs (movie + series) -
  // the protocol has no "all" type. Disabling the row hides both.
  const moctaleCatalogs = cfg.moctale.lists
    .filter((l) => l.enabled)
    .flatMap((l) => l.type === "all"
      ? [{ name: `${l.name} - Movies`, id: `${l.id}_m`, type: "movie", extra: [{ name: "skip", isRequired: false }] },
         { name: `${l.name} - Shows`, id: `${l.id}_s`, type: "series", extra: [{ name: "skip", isRequired: false }] }]
      : [{ name: l.name, id: l.id, type: l.type, extra: [{ name: "skip", isRequired: false }] }]);
  const catalogs = [
    ...tvstatsCatalogs.map((c) => ({ ...c, module: "tvstats" })),
    ...rtCatalogs.map((c) => ({ ...c, module: "rt" })),
    ...moctaleCatalogs.map((c) => ({ ...c, module: "moctale" })),
    ...enabled.map((l) => ({
      name: l.name,
      id: l.id,
      type: l.type,
      extra: [{ name: "skip", isRequired: false }],
      module: "scraper",
    })),
    ...officialCatalogs.map((c) => ({ ...c, module: "official" })),
    ...simklCatalogs.map((c) => ({ ...c, module: "simkl" })),
    ...tmdbCatalogs.map((c) => ({ ...c, module: "tmdb" })),
  ];
  // Per-module filtered manifest: expose only that module's catalogs under a
  // distinct addon id/name so Stremio/Nuvio/AioMetadata treat it as a separate
  // installable addon (catalog ids stay shared - uniqueness is per-addon, and
  // the same /catalog endpoint serves both). Full manifest is unchanged.
  const picked = moduleFilter ? catalogs.filter((c) => c.module === moduleFilter) : catalogs;
  const out = picked.map(({ module, ...c }) => c); // strip the internal tag
  return {
    id: moduleFilter ? `${ADDON_ID}.${moduleFilter}` : ADDON_ID,
    version: ADDON_VERSION,
    name: moduleFilter ? `${ADDON_NAME} (${moduleFilter})` : ADDON_NAME,
    description: ADDON_DESCRIPTION,
    resources: ["catalog"],
    types: ["movie", "series"],
    // F41: advertise the /configure admin SPA - Stremio shows a Configure
    // button next to Install pointing at /configure. configurationRequired
    // stays absent (false): the addon works unconfigured. Filtered manifests
    // share the same global config, so they do not advertise it.
    behaviorHints: moduleFilter ? {} : { configurable: true },
    catalogs: out,
  };
}

// Scraper data files carry raw mdblist rows (imdb_id/title/year/score/
// poster/description + a type-specific date field that extraction has
// never successfully filled - see scraper report S1). The catalog type
// comes from the operator's declared list, never inferred from rows.
// Owner request 2026-08-26: releaseInfo shows the full release date
// (digital/first-air, populated since the S1 selector repair) with the bare
// year as fallback for pre-repair data files; mdblist's internal score is
// NOT an IMDb rating - the misleading imdbRating field is dropped entirely.
function rowToMeta(row, catalogType = row.type) {
  const releaseDate = row.digital_release_date || row.first_air_date || null;
  return {
    id: row.imdb_id,
    type: catalogType === "series" ? "series" : "movie",
    name: row.title,
    poster: row.poster_path
      ? row.poster_path.startsWith("http")
        ? row.poster_path
        : `https://image.tmdb.org/t/p/w500/${row.poster_path}`
      : undefined,
    releaseInfo: releaseDate || (row.year ? String(row.year) : undefined),
  };
}

function rowToMetaOfficial(row) {
  const releaseDate = row.release_date || null;
  return {
    id: row.imdb_id,
    type: row.type,
    name: row.title,
    poster: row.poster ? row.poster.replace("/w200/", "/w500/") : undefined,
    releaseInfo: releaseDate || (row.year ? String(row.year) : undefined),
  };
}

// Simkl data files (simkl_arriving_today_*.json) carry { id, name } per
// item, not the scraper's imdb_id/title shape - id/name pass through.
function rowToMetaSimkl(row) {
  return {
    id: row.id || row.imdb_id,
    type: row.type === "movie" ? "movie" : "series",
    name: row.name || row.title,
    poster: row.poster || undefined,
    description: row.description || undefined,
  };
}

// TVStats data files (data/tvstats_*.json) carry 5-field mdblist-parity
// metas { id, type, name, poster, releaseInfo } - id/name pass through,
// type passes through with a series fallback for typeless rows.
function rowToMetaTvstats(row) {
  return {
    id: row.id || row.imdb_id,
    type: row.type === "movie" ? "movie" : "series",
    name: row.name || row.title,
    poster: row.poster || undefined,
    releaseInfo: row.releaseInfo || undefined,
  };
}

// Moctale data files (data/moctale_*.json) carry the same 5-field metas.
// A type=all row writes _m/_s files, each already single-typed; the
// catalog type is still authoritative (stomped like RT).
function rowToMetaMoctale(row, type) {
  return {
    id: row.id || row.imdb_id,
    type: type === "series" ? "series" : "movie",
    name: row.name || row.title,
    poster: row.poster || undefined,
    releaseInfo: row.releaseInfo || undefined,
  };
}

// RT data files (data/rt_*.json) carry the same 5-field metas - id/name
// pass through, type is the operator-chosen list type (stomped from the
// catalog type like scraper rows, since a list never mixes kinds).
function rowToMetaRt(row, type) {
  return {
    id: row.id || row.imdb_id,
    type: type === "series" ? "series" : "movie",
    name: row.name || row.title,
    poster: row.poster || undefined,
    releaseInfo: row.releaseInfo || undefined,
  };
}

// TMDB discover data files store raw TMDB result objects (parts shape from
// the old tmdb worker, plus series title/release_date aliases). Stremio
// metas use tmdb:<id> ids.
function rowToMetaTmdb(row, type) {
  return {
    id: `tmdb:${row.id}`,
    type: type === "series" ? "series" : "movie",
    name: row.title || row.name,
    poster: row.poster_path ? `https://image.tmdb.org/t/p/w500${row.poster_path}` : undefined,
    releaseInfo: row.release_date ? String(row.release_date).slice(0, 4) : undefined,
  };
}

export async function handleCatalog(env, catalogType, catalogId, skip) {
  const cfg = await loadConfig(env.STORE);
  const official = officialCatalogsFor(cfg.official.lists).find((c) => c.id === catalogId);
  const simkl = SIMKL_CATALOGS.find((c) => c.id === catalogId);
  const list = cfg.scraper.lists.find((l) => l.id === catalogId);
  const tmdbList = cfg.tmdb.lists.find((l) => tmdbCatalogId(l) === catalogId);
  const tvstatsList = cfg.tvstats.lists.find((l) => l.id === catalogId);
  const rtList = cfg.rt.lists.find((l) => l.id === catalogId);
  // A moctale type=all row has two catalog ids (`<id>_m` / `<id>_s`); a
  // single-typed row uses its plain id. Strip the suffix to find the row.
  const moctaleSuffix = /_([ms])$/.exec(catalogId);
  const moctaleBaseId = moctaleSuffix ? catalogId.slice(0, -2) : catalogId;
  const moctaleList = cfg.moctale.lists.find((l) => l.id === moctaleBaseId);
  const metaOf = official ? rowToMetaOfficial : simkl ? rowToMetaSimkl : tmdbList ? rowToMetaTmdb : tvstatsList ? rowToMetaTvstats : rtList ? rowToMetaRt : moctaleList ? rowToMetaMoctale : rowToMeta;

  // B11 (actual contract): unknown ids return empty; ids of DISABLED
  // modules keep serving their data on purpose - the manifest gates what
  // clients can discover, while direct catalog URLs stay valid across a
  // disable/enable cycle.
  if (!official && !simkl && !list && !tmdbList && !tvstatsList && !rtList && !moctaleList) return json({ metas: [] });

  let data;
  try {
    const res = await fetch(githubPagesCatalogUrl(env, catalogId));
    if (!res.ok) return json({ metas: [] });
    data = await res.json();
  } catch {
    return json({ metas: [] });
  }

  const rows = Array.isArray(data) ? data : Array.isArray(data.items) ? data.items : [];
  const slice = rows.slice(skip, skip + 100);
  // Forward catalogType positionally too: rowToMetaTmdb(row, type) reads its
  // second argument - row.type alone never reached it (B1 fix).
  // Simkl rows are the exception: they carry their own per-item type
  // (anime films are "movie") and stomping them with the catalog type
  // breaks movie detail/stream resolution downstream - so they pass
  // through untouched. rowToMetaSimkl falls back to "series" only when
  // the row itself has no type. TVStats rows are the same: the script
  // stamps each row's type from the chart kind (movies vs shows), so a
  // mixed-kind URL can never leak the wrong type into a catalog.
  const withType = simkl || tvstatsList ? (r) => r : (r) => ({ ...r, type: catalogType });
  return json({ metas: slice.map((r) => metaOf(withType(r), catalogType)) }, 200);
}

export async function handleStatus(env, request, cfg = null) {
  const page = request && new URL(request.url).searchParams.get("page");
  const official = page === "official";
  const simkl = page === "simkl";
  const tmdb = page === "tmdb";
  const tvstats = page === "tvstats";
  const rt = page === "rt";
  const moctale = page === "moctale";
  // F28: statusPageResponse loads the config once and passes it in - four
  // module renders then cost one config read instead of four (plus the
  // seed/heal write-window collapses from up to 4x to 1x). Direct callers
  // (the /status?format=json route, tests) omit cfg and keep the old path.
  if (!cfg) cfg = await loadConfig(env.STORE);
  const runs = official
    ? await getRuns(env.STORE, OFFICIAL_RUNS_KEY)
    : simkl
      ? await getRuns(env.STORE, SIMKL_RUNS_KEY)
      : tmdb
        ? await getRuns(env.STORE, TMDB_RUNS_KEY)
        : tvstats
          ? await getRuns(env.STORE, TVSTATS_RUNS_KEY)
          : rt
            ? await getRuns(env.STORE, RT_RUNS_KEY)
            : moctale
              ? await getRuns(env.STORE, MOCTALE_RUNS_KEY)
              : await getRuns(env.STORE, "runs:scraper");
  const listById = new Map(cfg.scraper.lists.map((l) => [l.id, l.name]));
  // Official/simkl runs are keyed by catalog id (mdboff_<slug>_<movie|show>),
  // but the operator-renamed name lives on the config list - resolve the
  // run's catalog id back through the slug so a rename in /configure shows
  // here too, instead of the derived default.
  const cfgoffNames = new Map(cfg.official.lists.map((l) => [l.slug, l.name]));
  const cfgSimNames = new Map(cfg.simkl.lists.map((l) => [l.slug, l.name]));
  const officialByName = new Map(officialCatalogsFor(cfg.official.lists).map((c) => [c.id, cfgoffNames.get(c.slug) || c.name]));
  const simklByName = new Map(SIMKL_CATALOGS.map((c) => [c.id, cfgSimNames.get(c.slug) || c.name]));
  const tmdbByName = new Map(cfg.tmdb.lists.map((l) => [tmdbCatalogId(l), l.name]));
  const tvstatsByName = new Map(cfg.tvstats.lists.map((l) => [l.id, l.name]));
  const rtByName = new Map(cfg.rt.lists.map((l) => [l.id, l.name]));
  // type=all rows write runs under _m/_s - map those back to the row name.
  const moctaleByName = new Map(cfg.moctale.lists.flatMap((l) => [[l.id, l.name], [`${l.id}_m`, l.name], [`${l.id}_s`, l.name]]));
  const nameFor = (r) => listById.get(r.catalog_id) ?? officialByName.get(r.catalog_id) ?? simklByName.get(r.catalog_id) ?? tmdbByName.get(r.catalog_id) ?? tvstatsByName.get(r.catalog_id) ?? rtByName.get(r.catalog_id) ?? moctaleByName.get(r.catalog_id) ?? r.catalog_id;
  const out = runs.slice(0, 30).map((r) => ({
    catalog_name: nameFor(r),
    catalog_id: r.catalog_id,
    // TVStats/RT runs are single-chart fetches - a "pages" count would
    // always read 1 and mislead, so the field is omitted and the status
    // page renders a dash. The item count rides in movies_found as usual.
    ...(official || simkl || tmdb ? { api_pages: r.pages_scraped } : tvstats || rt || moctale ? {} : { pages_scraped: r.pages_scraped }),
    triggered_by: r.triggered_by === "scheduled" ? "scheduled" : "manual",
    movies_found: r.movies_found,
    status: r.status,
    error_message: r.error_message ?? null,
    started_at_ist: toIST(r.started_at),
    finished_at_ist: toIST(r.finished_at),
    duration_seconds: r.started_at && r.finished_at ? Math.round((r.finished_at - r.started_at) / 1000) : null,
  }));
  return json(out);
}

export async function handleSaveConfig(env, request) {
  try {
    const body = await request.json();
    if (!body || !body.scraper || !Array.isArray(body.scraper.lists) ||
        !body.official || !Array.isArray(body.official.lists) ||
        !body.simkl || !Array.isArray(body.simkl.lists) ||
        !body.tmdb || !Array.isArray(body.tmdb.lists) ||
        !body.tvstats || !Array.isArray(body.tvstats.lists) ||
        !body.rt || !Array.isArray(body.rt.lists) ||
        !body.moctale || !Array.isArray(body.moctale.lists)) {
      return json({ error: "Invalid config body - expected { scraper, official, simkl, tmdb, tvstats, rt, moctale: { lists: [] } }" }, 400);
    }
    // Note: read-modify-write has no lock - concurrent saves can clobber
    // each other. Accepted for a single-operator admin page.
    const current = await loadConfig(env.STORE);
    const incoming = migrateConfig(body);
    // Schedules (DO clock timetable) survive saves from clients that don't
    // send them yet (current /configure builds no schedules key): a body
    // without schedules keeps the stored ones instead of silently resetting
    // to defaults. A body WITH schedules normalizes them via migrateConfig.
    if (body.schedules === undefined) incoming.schedules = normalizeSchedules(current.schedules);

    const prevById = new Map(current.scraper.lists.map((l) => [l.id, l]));
    const nextById = new Map(incoming.scraper.lists.map((l) => [l.id, l]));

    const changed = [];
    const added = [];
    const removed = [];

    for (const l of incoming.scraper.lists) {
      const prev = prevById.get(l.id);
      if (!prev) {
        added.push(l);
      } else if (listContentHash(l) !== listContentHash(prev)) {
        changed.push(l);
      }
    }
    for (const l of current.scraper.lists) {
      if (!nextById.has(l.id)) removed.push(l);
    }

    // Detect official + simkl changes BEFORE any persist or dispatch -
    // both gate on the original current, not on `incoming`.
    const prevOffById = new Map(current.official.lists.map((l) => [l.slug, l]));
    const officialChanged = incoming.official.lists
      .filter((l) => prevOffById.has(l.slug) && prevOffById.get(l.slug).enabled !== l.enabled)
      .map((l) => l.name);
    // Owner request 2026-08-24: enabling an official list regenerates its
    // data immediately instead of waiting for cron/manual refresh. Strict
    // OFF->ON compare - disables and net-unchanged stays dispatch-free.
    const officialEnabledSlugs = incoming.official.lists
      .filter((l) => { const prev = prevOffById.get(l.slug); return prev && !prev.enabled && l.enabled; })
      .map((l) => l.slug);
    // Dynamic officials: brand-new slugs (picker adds) regenerate right away
    // when enabled; removals dispatch a data-file cleanup run.
    const officialAddedSlugs = incoming.official.lists
      .filter((l) => !prevOffById.has(l.slug) && l.enabled)
      .map((l) => l.slug);
    const officialRegenSlugs = [...new Set([...officialEnabledSlugs, ...officialAddedSlugs])];
    const nextOffSlugs = new Set(incoming.official.lists.map((l) => l.slug));
    const officialRemovedIds = current.official.lists
      .filter((l) => !nextOffSlugs.has(l.slug))
      .flatMap((l) => [`mdboff_${l.slug}_movie`, `mdboff_${l.slug}_show`]);
    const prevSimById = new Map(current.simkl.lists.map((l) => [l.slug, l]));
    let simklChanged = incoming.simkl.lists.filter((l) => {
      const prev = prevSimById.get(l.slug);
      if (!prev) return true;
      return prev.enabled !== l.enabled || JSON.stringify(prev.filter) !== JSON.stringify(l.filter);
    });
    // Timezone is global to the simkl module - a change redefines which
    // calendar day "today" is for BOTH lists, so every enabled kind
    // regenerates even when its own filters are untouched. Reuses the
    // filter-change dispatch path (before-persist, rollback on failure).
    const simklTzChanged = (current.simkl.timezone || "UTC") !== (incoming.simkl.timezone || "UTC");
    if (simklTzChanged) {
      for (const l of incoming.simkl.lists) {
        if (l.enabled && !simklChanged.some((c) => c.slug === l.slug)) simklChanged.push(l);
      }
    }
    const simklDispatchKinds = simklChanged.filter((l) => l.enabled).map((l) => l.slug);
    // TMDB diff: content-hash compare (name-only edits don't regenerate).
    // Added/changed enabled lists dispatch generate with their catalog ids;
    // removed lists dispatch delete.
    const prevTmdbById = new Map(current.tmdb.lists.map((l) => [l.discoverListId, l]));
    // F40: a media-type switch orphans per-title exclusions - TMDB movie
    // 12345 is NOT tv 12345, so stale ids would silently veto unrelated
    // titles. The UI clears them on switch, but a direct-API save bypasses
    // the UI - same belt-and-braces as the B4 collections/networks coercion
    // (normalizeTmdbList can't do it: it's stateless, only this diff sees
    // the transition). Cleared BEFORE the content-hash diff below so the
    // regen still fires; the cleared object is what gets persisted.
    for (const l of incoming.tmdb.lists) {
      const prev = prevTmdbById.get(l.discoverListId);
      if (prev && prev.mediaType !== l.mediaType && ((l.excludeItems || []).length > 0 || (l.excludeItemNames || []).length > 0)) {
        l.excludeItems = [];
        l.excludeItemNames = [];
      }
    }
    const tmdbAddedOrChanged = incoming.tmdb.lists.filter((l) => {
      const prev = prevTmdbById.get(l.discoverListId);
      if (!prev) return true;
      return tmdbContentHash(l) !== tmdbContentHash(prev);
    });
    const nextTmdbIds = new Set(incoming.tmdb.lists.map((l) => l.discoverListId));
    const tmdbRemoved = current.tmdb.lists.filter((l) => !nextTmdbIds.has(l.discoverListId));
    const tmdbGenerateIds = tmdbAddedOrChanged.filter((l) => l.enabled)
      .map((l) => tmdbCatalogId(l));
    // Owner request 2026-08-24: toggling a TMDB list ON must regenerate even
    // when content is unchanged (tmdbContentHash deliberately excludes
    // `enabled`, and must keep excluding it - scripts/tmdb.mjs mirrors this
    // hash onto data files). Toggle-on also rescues lists that were added
    // while disabled and never generated. Set-dedupe against hash-path ids.
    const tmdbToggledOnIds = incoming.tmdb.lists
      .filter((l) => { const prev = prevTmdbById.get(l.discoverListId); return prev && !prev.enabled && l.enabled; })
      .map((l) => tmdbCatalogId(l));
    const tmdbGenerateSet = new Set([...tmdbGenerateIds, ...tmdbToggledOnIds]);
    const tmdbDeleteIds = tmdbRemoved.map((l) => tmdbCatalogId(l));
    // B4: a media-type switch mints a new catalog id (type is baked into the
    // id), which would orphan the old type's data file forever. Queue the
    // old id for deletion alongside removals.
    const tmdbTypeSwitchOldIds = incoming.tmdb.lists
      .filter((l) => { const p = prevTmdbById.get(l.discoverListId); return p && p.mediaType !== l.mediaType; })
      .map((l) => tmdbCatalogId(prevTmdbById.get(l.discoverListId)));
    for (const oldId of tmdbTypeSwitchOldIds) if (!tmdbDeleteIds.includes(oldId)) tmdbDeleteIds.push(oldId);
    const dispatch = [];
    for (const l of [...changed, ...added]) if (l.enabled) dispatch.push(l);
    const deleteIds = removed.map((l) => l.id);
    // TVStats diff: content-hash compare (name-only edits don't regenerate).
    // Added/changed/enabled-flip lists dispatch generate with their ids
    // (the hash covers enabled, so OFF->ON regenerates); removed lists
    // dispatch delete. Mirrors the scraper branch above.
    const prevTvstatsById = new Map(current.tvstats.lists.map((l) => [l.id, l]));
    const tvstatsAddedOrChanged = incoming.tvstats.lists.filter((l) => {
      const prev = prevTvstatsById.get(l.id);
      if (!prev) return true;
      return tvstatsContentHash(l) !== tvstatsContentHash(prev);
    });
    const nextTvstatsIds = new Set(incoming.tvstats.lists.map((l) => l.id));
    const tvstatsRemoved = current.tvstats.lists.filter((l) => !nextTvstatsIds.has(l.id));
    const tvstatsGenerateIds = tvstatsAddedOrChanged.filter((l) => l.enabled).map((l) => l.id);
    const tvstatsDeleteIds = tvstatsRemoved.map((l) => l.id);
    // RT diff: same content-hash compare (name-only edits don't regenerate).
    // Added/changed/enabled-flip lists dispatch generate with their ids
    // (the hash covers enabled, so OFF->ON regenerates); removed lists
    // dispatch delete. Mirrors the tvstats branch above.
    const prevRtById = new Map(current.rt.lists.map((l) => [l.id, l]));
    const rtAddedOrChanged = incoming.rt.lists.filter((l) => {
      const prev = prevRtById.get(l.id);
      if (!prev) return true;
      return rtContentHash(l) !== rtContentHash(prev);
    });
    const nextRtIds = new Set(incoming.rt.lists.map((l) => l.id));
    const rtRemoved = current.rt.lists.filter((l) => !nextRtIds.has(l.id));
    const rtGenerateIds = rtAddedOrChanged.filter((l) => l.enabled).map((l) => l.id);
    const rtDeleteIds = rtRemoved.map((l) => l.id);
    // Moctale diff: same content-hash compare. A type=all row writes TWO
    // data files (_m/_s), so a delete must remove both - the delete list
    // carries the raw id and the scraper expands it.
    const prevMoctaleById = new Map(current.moctale.lists.map((l) => [l.id, l]));
    const moctaleAddedOrChanged = incoming.moctale.lists.filter((l) => {
      const prev = prevMoctaleById.get(l.id);
      if (!prev) return true;
      return moctaleContentHash(l) !== moctaleContentHash(prev);
    });
    const nextMoctaleIds = new Set(incoming.moctale.lists.map((l) => l.id));
    const moctaleRemoved = current.moctale.lists.filter((l) => !nextMoctaleIds.has(l.id));
    const moctaleGenerateIds = moctaleAddedOrChanged.filter((l) => l.enabled).map((l) => l.id);
    const moctaleDeleteIds = moctaleRemoved.map((l) => l.id);

    // Both dispatches fire before the persist: save is the last step, so
    // no config write happens on any dispatch failure and no workflow
    // has read a config it shouldn't trust yet.
    // F2 dispatch order: ALL regenerations first (simkl, official, tmdb,
    // scraper), then ALL destructive cleanups at the tail, immediately
    // before the persist. Any failure during a regeneration = clean
    // rollback with nothing destructive fired - a rejected save can never
    // delete data files for lists the rolled-back config still
    // advertises. (tmdb deletes MUST be their own action=delete dispatch:
    // tmdb.yml only forwards --delete_ids when action=delete, so a
    // combined generate+delete dispatch silently dropped the deletes -
    // F3A-1, the root cause of orphaned tmdb_discover_* files.)
    // F3: every dispatch carries the configVersion it was saved for - the
    // workflows poll /export-config until this version is visible (or
    // abort), so a dispatched run never applies stale settings.
    const expectedVersion = configVersion(incoming);
    let dispatchResult = { dispatched: false, reason: "no dispatch needed" };
    // ── Phase 1: regenerations (non-destructive) ──
    if (simklDispatchKinds.length > 0) {
      dispatchResult = await dispatchScraperWorkflow(env, {
        workflow: env.GH_SIMKL_WORKFLOW || SIMKL_WORKFLOW,
        inputs: { kinds: simklDispatchKinds.join(","), config_version: expectedVersion },
      });
      if (!dispatchResult.dispatched) {
        return json({ ok: false, error: "Save rejected - GitHub simkl dispatch failed: " + dispatchResult.reason }, 502);
      }
    }
    const officialRegenNeeded = officialRegenSlugs.length > 0;
    if (officialRegenNeeded) {
      dispatchResult = await dispatchScraperWorkflow(env, {
        workflow: env.GH_OFFICIAL_WORKFLOW || OFFICIAL_WORKFLOW,
        inputs: { slugs: officialRegenSlugs.join(","), config_version: expectedVersion },
      });
      if (!dispatchResult.dispatched) {
        return json({ ok: false, error: "Save rejected - GitHub official dispatch failed: " + dispatchResult.reason }, 502);
      }
    }
    if (tmdbGenerateSet.size > 0) {
      dispatchResult = await dispatchScraperWorkflow(env, {
        workflow: env.GH_TMDB_WORKFLOW || TMDB_WORKFLOW,
        inputs: { ids: [...tmdbGenerateSet].join(","), config_version: expectedVersion },
      });
      if (!dispatchResult.dispatched) {
        return json({ ok: false, error: "Save rejected - GitHub tmdb dispatch failed: " + dispatchResult.reason }, 502);
      }
    }
    if (tvstatsGenerateIds.length > 0) {
      dispatchResult = await dispatchScraperWorkflow(env, {
        workflow: env.GH_TVSTATS_WORKFLOW || TVSTATS_WORKFLOW,
        inputs: { ids: tvstatsGenerateIds.join(","), config_version: expectedVersion },
      });
      if (!dispatchResult.dispatched) {
        return json({ ok: false, error: "Save rejected - GitHub tvstats dispatch failed: " + dispatchResult.reason }, 502);
      }
    }
    if (rtGenerateIds.length > 0) {
      dispatchResult = await dispatchScraperWorkflow(env, {
        workflow: env.GH_RT_WORKFLOW || RT_WORKFLOW,
        inputs: { ids: rtGenerateIds.join(","), config_version: expectedVersion },
      });
      if (!dispatchResult.dispatched) {
        return json({ ok: false, error: "Save rejected - GitHub rt dispatch failed: " + dispatchResult.reason }, 502);
      }
    }
    if (moctaleGenerateIds.length > 0) {
      dispatchResult = await dispatchScraperWorkflow(env, {
        workflow: env.GH_MOCTALE_WORKFLOW || MOCTALE_WORKFLOW,
        inputs: { ids: moctaleGenerateIds.join(","), config_version: expectedVersion },
      });
      if (!dispatchResult.dispatched) {
        return json({ ok: false, error: "Save rejected - GitHub moctale dispatch failed: " + dispatchResult.reason }, 502);
      }
    }
    if (dispatch.length > 0) {
      dispatchResult = await dispatchScraperWorkflow(env, {
        lists: dispatch.map((l) => l.id),
        action: "scrape",
        inputs: { lists: dispatch.map((l) => l.id).join(","), action: "scrape", config_version: expectedVersion },
      });
      if (!dispatchResult.dispatched) {
        return json({ ok: false, error: "Save rejected - GitHub dispatch failed: " + dispatchResult.reason }, 502);
      }
    }

    // ── Phase 2: destructive cleanups, tail-adjacent to the persist ──
    // Official cleanup: data-file cleanup for deleted officials. F10:
    // best-effort — its own comment declares failure harmless (orphan JSON
    // files that nothing serve), so a dispatch failure must not veto the
    // save. The response carries officialCleanupPending so the UI can say
    // so; orphans get removed by any later successful save or cron.
    let officialCleanupPending = false;
    if (officialRemovedIds.length > 0) {
      dispatchResult = await dispatchScraperWorkflow(env, {
        workflow: env.GH_OFFICIAL_WORKFLOW || OFFICIAL_WORKFLOW,
        inputs: { action: "delete", delete_ids: officialRemovedIds.join(","), config_version: expectedVersion },
      });
      if (!dispatchResult.dispatched) {
        officialCleanupPending = true;
        console.warn("Official cleanup dispatch failed (non-critical):", dispatchResult.reason);
      }
    }
    // TMDB deletes carry action=delete explicitly - tmdb.yml only forwards
    // --delete_ids in that mode (F3A-1: combined dispatches dropped them).
    if (tmdbDeleteIds.length > 0) {
      dispatchResult = await dispatchScraperWorkflow(env, {
        workflow: env.GH_TMDB_WORKFLOW || TMDB_WORKFLOW,
        inputs: { action: "delete", delete_ids: tmdbDeleteIds.join(","), config_version: expectedVersion },
      });
      if (!dispatchResult.dispatched) {
        return json({ ok: false, error: "Save rejected - GitHub tmdb cleanup dispatch failed: " + dispatchResult.reason }, 502);
      }
    }
    // Scraper delete: pure delete run (no --lists) - the regen phase above
    // already refreshed every surviving list, so this only removes the
    // deleted ids' data files.
    if (deleteIds.length > 0) {
      dispatchResult = await dispatchScraperWorkflow(env, {
        action: "scrape_delete",
        deleteIds,
        inputs: { lists: deleteIds.join(","), action: "scrape_delete", delete_ids: deleteIds.join(","), config_version: expectedVersion },
      });
      if (!dispatchResult.dispatched) {
        return json({ ok: false, error: "Save rejected - GitHub dispatch failed: " + dispatchResult.reason }, 502);
      }
    }
    // TVStats deletes carry action=delete explicitly - tvstats.yml only
    // forwards --delete_ids in that mode, same contract as tmdb.yml
    // (a combined generate+delete dispatch would silently drop them).
    if (tvstatsDeleteIds.length > 0) {
      dispatchResult = await dispatchScraperWorkflow(env, {
        workflow: env.GH_TVSTATS_WORKFLOW || TVSTATS_WORKFLOW,
        inputs: { action: "delete", delete_ids: tvstatsDeleteIds.join(","), config_version: expectedVersion },
      });
      if (!dispatchResult.dispatched) {
        return json({ ok: false, error: "Save rejected - GitHub tvstats cleanup dispatch failed: " + dispatchResult.reason }, 502);
      }
    }
    // RT deletes carry action=delete explicitly - rt.yml only forwards
    // --delete_ids in that mode, same contract as tvstats.yml/tmdb.yml
    // (a combined generate+delete dispatch would silently drop them).
    if (rtDeleteIds.length > 0) {
      dispatchResult = await dispatchScraperWorkflow(env, {
        workflow: env.GH_RT_WORKFLOW || RT_WORKFLOW,
        inputs: { action: "delete", delete_ids: rtDeleteIds.join(","), config_version: expectedVersion },
      });
      if (!dispatchResult.dispatched) {
        return json({ ok: false, error: "Save rejected - GitHub rt cleanup dispatch failed: " + dispatchResult.reason }, 502);
      }
    }
    if (moctaleDeleteIds.length > 0) {
      dispatchResult = await dispatchScraperWorkflow(env, {
        workflow: env.GH_MOCTALE_WORKFLOW || MOCTALE_WORKFLOW,
        inputs: { action: "delete", delete_ids: moctaleDeleteIds.join(","), config_version: expectedVersion },
      });
      if (!dispatchResult.dispatched) {
        return json({ ok: false, error: "Save rejected - GitHub moctale cleanup dispatch failed: " + dispatchResult.reason }, 502);
      }
    }

    // Both dispatches accepted - now persist. (Worker fires 204 on GH's
    // accept; the workflow may still fail 5min later, but by then the
    // operator's intent is on disk; this avoids the config/data drift
    // above.)
    await saveConfig(env.STORE, incoming);

    // Timetable edits take effect immediately: nudge the Clock to recompute
    // its alarm instead of waiting for the hourly watchdog. Best-effort and
    // gated on schedule-aware callers - never fails the save (local dev has
    // no CLOCK binding at all).
    if (body.schedules !== undefined && env.CLOCK && typeof env.CLOCK.getByName === "function") {
      try {
        await env.CLOCK.getByName("clock").fetch("https://clock/rearm");
      } catch {
        // Watchdog repairs within the hour; the save itself succeeded.
      }
    }

    return json({
      ok: true,
      changed: changed.map((l) => l.name),
      added: added.map((l) => l.name),
      removed: removed.map((l) => l.name),
      dispatch: dispatch.map((l) => ({ id: l.id, name: l.name })),
      officialChanged,
      // Names whose workflows actually fired this save - the UI reports
      // from these, never from the changed arrays (a disable is a change
      // but must not claim a regeneration).
      officialDispatched: incoming.official.lists
        .filter((l) => officialRegenSlugs.includes(l.slug))
        .map((l) => l.name),
      officialAdded: incoming.official.lists
        .filter((l) => !prevOffById.has(l.slug))
        .map((l) => l.name),
      officialRemoved: current.official.lists
        .filter((l) => !nextOffSlugs.has(l.slug))
        .map((l) => l.name),
      // F10: true when the best-effort official cleanup dispatch failed —
      // the save persisted anyway; the orphaned files clear on a later
      // save or cron refresh.
      officialCleanupPending,
      simklChanged: simklChanged.map((l) => l.name),
      simklDispatched: simklChanged.filter((l) => l.enabled).map((l) => l.name),
      // Display names for everything this save will regenerate - hash-path
      // changes AND enable-toggles, deduped via the same set.
      tmdbChanged: incoming.tmdb.lists
        .filter((l) => l.enabled && tmdbGenerateSet.has(tmdbCatalogId(l)))
        .map((l) => l.name),
      tmdbRemoved: tmdbRemoved.map((l) => l.name),
      tvstatsChanged: tvstatsAddedOrChanged.map((l) => l.name),
      tvstatsDispatched: incoming.tvstats.lists
        .filter((l) => l.enabled && tvstatsGenerateIds.includes(l.id))
        .map((l) => l.name),
      tvstatsRemoved: tvstatsRemoved.map((l) => l.name),
      rtChanged: rtAddedOrChanged.map((l) => l.name),
      rtDispatched: incoming.rt.lists
        .filter((l) => l.enabled && rtGenerateIds.includes(l.id))
        .map((l) => l.name),
      rtRemoved: rtRemoved.map((l) => l.name),
      moctaleChanged: moctaleAddedOrChanged.map((l) => l.name),
      moctaleDispatched: incoming.moctale.lists
        .filter((l) => l.enabled && moctaleGenerateIds.includes(l.id))
        .map((l) => l.name),
      moctaleRemoved: moctaleRemoved.map((l) => l.name),
      github: dispatchResult,
    });
  } catch (e) {
    // F20: body-parse failures (malformed JSON from a proxy hiccup or a
    // truncated request) are the CLIENT's fault - classify as 400 with an
    // actionable message, mirroring the preview endpoint's existing
    // pattern. Real internal faults keep the 500.
    if (e instanceof SyntaxError) return json({ error: "Invalid request body: " + e.message }, 400);
    return json({ error: "Save failed." }, 500);
  }
}

export async function handleExportConfig(env, request) {
  const cfg = await loadConfig(env.STORE);
  return json(cfg);
}

// GET /ts-fetch?url= - server-side fetch proxy for the Television Stats
// and Rotten Tomatoes workflows. Rationale: these sites challenge
// datacenter IPs (CI runners) while serving Cloudflare's own egress
// clean (verified live for both hosts), so the worker fetches on the
// workflow's behalf. Host-allowlisted to televisionstats.com and
// rottentomatoes.com ONLY - anything else is a 400, so this can never
// become an open proxy.
// Machine endpoint (like /runs): listed in isPublic, no session.
export async function handleTsFetch(env, request) {
  const raw = request ? new URL(request.url).searchParams.get("url") : null;
  let u;
  try {
    u = new URL(String(raw || ""));
  } catch {
    return json({ error: "Missing or invalid url." }, 400);
  }
  const ALLOWED = new Set(["televisionstats.com", "www.televisionstats.com", "rottentomatoes.com", "www.rottentomatoes.com"]);
  if (!ALLOWED.has(u.hostname) || u.protocol !== "https:") {
    return json({ error: "Only https://televisionstats.com and https://www.rottentomatoes.com URLs accepted." }, 400);
  }
  try {
    const res = await fetch(u.toString(), {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(60000),
    });
    // Pass the upstream status through verbatim (not flattened to 502):
    // the workflow's retry logic keys on it (429/5xx retry, 4xx fail
    // fast), and the log names the real cause instead of masking it.
    if (!res.ok) return json({ error: `Upstream ${res.status} for ${u.pathname}.` }, res.status);
    return new Response(await res.text(), { headers: { "content-type": "text/html; charset=utf-8" } });
  } catch (e) {
    return json({ error: "Upstream fetch failed: " + String((e && e.message) || e).slice(0, 200) }, 502);
  }
}

// ── Moctale module ──
// The moctale session cookie lives ONLY in KV (`moctale:token`) and is
// refreshed by the scheduled CI login workflow. Two endpoints touch it:
//   POST /moctale-login  - PIN-gated; body {token} -> KV.
//   GET  /moctale-fetch  - machine endpoint (like /ts-fetch). Requires the
//     X-Proxy-Key secret (env.MOCTALE_PROXY_KEY) so a public worker URL
//     cannot be used to burn/abuse this session; forwards ONLY to
//     whitelisted moctale API paths, injecting the cookie server-side.
export const MOCTALE_TOKEN_KEY = "moctale:token";

export function parseMoctaleLoginBody(text) {
  let b;
  try { b = JSON.parse(text); } catch { throw new Error("invalid json"); }
  if (!b || typeof b.token !== "string" || !b.token.trim()) throw new Error("token required");
  const token = b.token.trim();
  // moctale's auth_token is a 40-char hex string; anything else is a
  // mistake (or a different secret) and must not be stored.
  if (!/^[a-f0-9]{40}$/i.test(token)) throw new Error("bad token shape");
  return { token };
}

// Only moctale's API surface is forwarded - the endpoints the module reads.
const MOCTALE_PATH_RES = [
  /^\/api\/explore$/,
  /^\/api\/explore\/franchise$/,
  /^\/api\/explore\/watchlist\/[A-Za-z0-9]{8}$/,
  /^\/api\/explore\/watchlist\/[A-Za-z0-9]{8}\/content$/,
  /^\/api\/library\/content-discover$/,
  /^\/api\/library\/content-filters$/,
  /^\/api\/library\/production-house\/[a-z0-9-]+\/content$/,
  /^\/api\/activity\/top-hundred$/,
  /^\/api\/activity\/monthly-ranking$/,
  /^\/api\/schedule$/,
  /^\/api\/identity\/check\/session$/,
  /^\/api\/library\/content\/[a-z0-9-]+$/,
  // login passthrough (POST only) - CF egress is not WAF-blocked
  /^\/api\/auth\/login\/username$/,
];
// Params the proxy lets through; anything else is dropped.
const MOCTALE_ALLOWED_PARAMS = new Set([
  "page", "timeFilter", "releaseType", "order_by", "content_type", "month", "type", "sort_by",
  "is_editor_choice", "is_award_winner", "is_family_friendly", "show_anime", "genre", "language",
  "country", "ott", "category", "age_rating", "min_reviews", "q",
]);

export function moctaleUrlAllowed(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || "")); } catch { return null; }
  if (u.protocol !== "https:") return null;
  if (u.hostname !== "moctale.in" && u.hostname !== "www.moctale.in") return null;
  if (!MOCTALE_PATH_RES.some((re) => re.test(u.pathname))) return null;
  // Rebuild the URL from scratch: fixed origin + whitelisted path/params.
  const out = new URL("https://www.moctale.in" + u.pathname);
  for (const [k, v] of u.searchParams) if (MOCTALE_ALLOWED_PARAMS.has(k)) out.searchParams.set(k, v);
  return out;
}

function moctaleKeyOk(env, request) {
  const expected = String(env.MOCTALE_PROXY_KEY || "");
  if (!expected) return false; // unset secret => endpoint refuses (fail closed)
  const got = String((request && request.headers.get("x-proxy-key")) || "");
  if (got.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export async function handleMoctaleLogin(env, request) {
  let parsed;
  try { parsed = parseMoctaleLoginBody(await request.text()); }
  catch (e) { return json({ error: String((e && e.message) || e) }, 400); }
  await env.STORE.put(MOCTALE_TOKEN_KEY, JSON.stringify({ token: parsed.token, setAt: Date.now() }));
  return json({ ok: true });
}

export async function handleMoctaleFetch(env, request) {
  if (!moctaleKeyOk(env, request)) return json({ error: "Forbidden.", reason: "key" }, 403);
  const raw = new URL(request.url).searchParams.get("url");
  const target = moctaleUrlAllowed(raw);
  if (!target) return json({ error: "URL not allowed." }, 400);

  // POST = login passthrough. The CF runner's WAF would 403 the login POST,
  // but CF's own egress is not blocked; forward the body verbatim and return
  // the auth response + set-cookie. ONLY the login endpoint may POST.
  if (request.method === "POST") {
    if (!/^\/api\/auth\/login\/username$/.test(target.pathname)) {
      return json({ error: "POST only allowed for login." }, 400);
    }
    let body = "";
    try { body = (await request.text()).slice(0, 4000); } catch {}
    try {
      const res = await fetch(target.toString(), {
        method: "POST",
        // The login route is WAF-protected: a bare fetch gets a Cloudflare
        // "Just a moment" 403. Browser-like fetch metadata clears it (proven:
        // same IP, only the headers change -> reaches the app).
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          "Content-Type": "application/json", Accept: "application/json, text/plain, */*",
          "Accept-Language": "en-US,en;q=0.9",
          Referer: "https://www.moctale.in/login", Origin: "https://www.moctale.in",
          "X-Requested-With": "XMLHttpRequest",
          "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty",
        },
        body,
        signal: AbortSignal.timeout(60000),
      });
      const out = new Response(await res.text(), {
        status: res.status,
        headers: { "content-type": res.headers.get("content-type") || "application/json" },
      });
      const sc = res.headers.get("set-cookie");
      if (sc) out.headers.set("set-cookie", sc);
      return out;
    } catch (e) {
      return json({ error: "Upstream fetch failed: " + String((e && e.message) || e).slice(0, 200) }, 502);
    }
  }
  // A malformed KV value must read as "no session", never a 500.
  let stored = null;
  try { stored = await env.STORE.get(MOCTALE_TOKEN_KEY, "json"); } catch { stored = null; }
  if (!stored || !stored.token) return json({ error: "No moctale session (login job has not run)." }, 409);
  const headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    // Browser fetch-metadata: moctale's edge can otherwise answer a bare
    // worker fetch with a "Just a moment" challenge (CF) instead of the JSON.
    Referer: "https://www.moctale.in/",
    Origin: "https://www.moctale.in",
    "X-Requested-With": "XMLHttpRequest",
    "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty",
    Cookie: `auth_token=${stored.token}`,
  };
  try {
    const res = await fetch(target.toString(), { headers, signal: AbortSignal.timeout(60000) });
    // Pass the upstream status through - the workflow retry logic keys on
    // it, and a 401 names the real cause (needs re-login) not a 502.
    return new Response(await res.text(), {
      status: res.status,
      headers: { "content-type": res.headers.get("content-type") || "application/json" },
    });
  } catch (e) {
    return json({ error: "Upstream fetch failed: " + String((e && e.message) || e).slice(0, 200) }, 502);
  }
}

// GET /clock-next[?module=] - next scheduled fire per module (or one
// module), computed from the live KV timetable with the same code the
// Clock uses. Powers the schedule editor's "next fire" line - must come
// from the server so client and clock can never disagree.
export async function handleClockNext(env, request) {
  const cfg = await loadConfig(env.STORE);
  const schedules = normalizeSchedules(cfg && cfg.schedules);
  const now = Date.now();
  const only = new URL(request.url).searchParams.get("module");
  if (only !== null) {
    if (!SCHEDULE_MODULES.includes(only)) return json({ error: "Unknown module." }, 400);
    const single = {};
    for (const m of SCHEDULE_MODULES) single[m] = m === only ? schedules[m] : { enabled: false, times: [], rules: [] };
    return json({ now, module: only, next: nextSlotAfter(single, now), upcoming: upcomingFires(single, now, 3) });
  }
  const next = {};
  for (const m of SCHEDULE_MODULES) {
    const single = {};
    for (const mm of SCHEDULE_MODULES) single[mm] = mm === m ? schedules[m] : { enabled: false, times: [], rules: [] };
    next[m] = nextSlotAfter(single, now);
  }
  return json({ now, next });
}

export async function handleTriggerRefresh(env, request) {
  const cfg = await loadConfig(env.STORE);

  // Optional { id } body → refresh a single list instead of all enabled.
  // Optional { page } body → scope the refresh to one module.
  let singleId = null;
  let page = null;
  if (request && request.method === "POST") {
    try {
      const text = await request.text();
      if (text) {
        const parsed = JSON.parse(text);
        singleId = parsed.id ?? null;
        page = parsed.page === "official" || parsed.page === "simkl" || parsed.page === "tmdb" || parsed.page === "tvstats" || parsed.page === "rt" || parsed.page === "moctale" || parsed.page === "scraper" ? parsed.page : null;
        // F27: a present-but-unrecognized page must fail closed, not fall
        // through to a full scraper refresh (a typo would scrape everything).
        // Absent/empty page keeps the scraper-default behaviour for {id}-only
        // bodies and legacy callers.
        if (page === null && parsed.page != null && String(parsed.page).trim() !== "") {
          return json({ error: "Unknown page." }, 400);
        }
      }
    } catch {
      singleId = null;
      page = null;
    }
  }

  // Official page-scoped refresh: one slug refresh → one official list
  // (movies + shows); no id → all enabled official lists.
    // Consistent contract across all four modules: unknown id → 404,
    // known-but-disabled id → 400 with an actionable message.
    if (page === "official") {
      const enabledQ = cfg.official.lists.filter((l) => l.enabled);
      // S5 (mirrored from the scraper branch): don't dispatch a GitHub run
      // just to print "nothing to do" when nothing is enabled.
      if (!singleId && enabledQ.length === 0) return json({ ok: true, lists: [] });
      if (singleId) {
        const list = cfg.official.lists.find((l) => l.slug === singleId);
        if (!list) return json({ error: "Unknown official list." }, 404);
        if (!list.enabled) return json({ error: `"${list.name}" is disabled - enable it first.` }, 400);
      }
    const slugs = singleId ? [singleId] : enabledQ.map((l) => l.slug);
    const result = await dispatchScraperWorkflow(env, {
      workflow: env.GH_OFFICIAL_WORKFLOW || OFFICIAL_WORKFLOW,
      // official.yml declares a `slugs` input, not lists/action - GitHub
      // rejects inputs that the target workflow doesn't define (422).
      inputs: { slugs: slugs.join(",") },
    });
    if (!result.dispatched) {
      return json({ error: "GitHub Actions dispatch failed: " + result.reason }, 501);
    }
    return json({ ok: true, lists: slugs, workflow: OFFICIAL_WORKFLOW });
  }

  // Simkl page-scoped refresh: one kind refresh → one simkl list; no id →
  // all enabled simkl lists.
  if (page === "simkl") {
    const enabledQ = cfg.simkl.lists.filter((l) => l.enabled);
    // S5 (mirrored from the scraper branch): don't dispatch a GitHub run
    // just to print "nothing to do" when nothing is enabled.
    if (!singleId && enabledQ.length === 0) return json({ ok: true, lists: [] });
    if (singleId) {
      const list = cfg.simkl.lists.find((l) => l.slug === singleId);
      if (!list) return json({ error: "Unknown simkl list." }, 404);
      if (!list.enabled) return json({ error: `"${list.name}" is disabled - enable it first.` }, 400);
    }
    const kinds = singleId ? [singleId] : enabledQ.map((l) => l.slug);
    const result = await dispatchScraperWorkflow(env, {
      workflow: env.GH_SIMKL_WORKFLOW || SIMKL_WORKFLOW,
      // simkl.yml declares a `kinds` input, not lists/action.
      inputs: { kinds: kinds.join(",") },
    });
    if (!result.dispatched) {
      return json({ error: "GitHub Actions dispatch failed: " + result.reason }, 501);
    }
    return json({ ok: true, lists: kinds, workflow: SIMKL_WORKFLOW });
  }

  // TMDB page-scoped refresh: one id refresh → one discover list; no id →
  // all enabled tmdb lists.
  if (page === "tmdb") {
    const enabledQ = cfg.tmdb.lists.filter((l) => l.enabled);
    // S5 (mirrored from the scraper branch): don't dispatch a GitHub run
    // just to print "nothing to do" when nothing is enabled.
    if (!singleId && enabledQ.length === 0) return json({ ok: true, lists: [] });
    let ids;
    if (singleId) {
      const list = cfg.tmdb.lists.find((l) => tmdbCatalogId(l) === singleId);
      if (!list) return json({ error: "Unknown TMDB list." }, 404);
      if (!list.enabled) return json({ error: `"${list.name}" is disabled - enable it first.` }, 400);
      ids = [singleId];
    } else {
      ids = enabledQ.map((l) => tmdbCatalogId(l));
    }
    const result = await dispatchScraperWorkflow(env, {
      workflow: env.GH_TMDB_WORKFLOW || TMDB_WORKFLOW,
      inputs: { ids: ids.join(",") },
    });
    if (!result.dispatched) {
      return json({ error: "GitHub Actions dispatch failed: " + result.reason }, 501);
    }
    return json({ ok: true, lists: ids, workflow: TMDB_WORKFLOW });
  }

  // TVStats page-scoped refresh: one id refresh → one chart list; no id →
  // all enabled tvstats lists.
  if (page === "tvstats") {
    const enabledQ = cfg.tvstats.lists.filter((l) => l.enabled);
    // S5 (mirrored from the other branches): don't dispatch a GitHub run
    // just to print "nothing to do" when nothing is enabled.
    if (!singleId && enabledQ.length === 0) return json({ ok: true, lists: [] });
    let ids;
    if (singleId) {
      const list = cfg.tvstats.lists.find((l) => l.id === singleId);
      if (!list) return json({ error: "Unknown TVStats list." }, 404);
      if (!list.enabled) return json({ error: `"${list.name}" is disabled - enable it first.` }, 400);
      ids = [singleId];
    } else {
      ids = enabledQ.map((l) => l.id);
    }
    const result = await dispatchScraperWorkflow(env, {
      workflow: env.GH_TVSTATS_WORKFLOW || TVSTATS_WORKFLOW,
      inputs: { ids: ids.join(",") },
    });
    if (!result.dispatched) {
      return json({ error: "GitHub Actions dispatch failed: " + result.reason }, 501);
    }
    return json({ ok: true, lists: ids, workflow: TVSTATS_WORKFLOW });
  }

  // RT page-scoped refresh: one id refresh → one chart list; no id →
  // all enabled rt lists.
  if (page === "rt") {
    const enabledQ = cfg.rt.lists.filter((l) => l.enabled);
    // S5 (mirrored from the other branches): don't dispatch a GitHub run
    // just to print "nothing to do" when nothing is enabled.
    if (!singleId && enabledQ.length === 0) return json({ ok: true, lists: [] });
    let ids;
    if (singleId) {
      const list = cfg.rt.lists.find((l) => l.id === singleId);
      if (!list) return json({ error: "Unknown RT list." }, 404);
      if (!list.enabled) return json({ error: `"${list.name}" is disabled - enable it first.` }, 400);
      ids = [singleId];
    } else {
      ids = enabledQ.map((l) => l.id);
    }
    const result = await dispatchScraperWorkflow(env, {
      workflow: env.GH_RT_WORKFLOW || RT_WORKFLOW,
      inputs: { ids: ids.join(",") },
    });
    if (!result.dispatched) {
      return json({ error: "GitHub Actions dispatch failed: " + result.reason }, 501);
    }
    return json({ ok: true, lists: ids, workflow: RT_WORKFLOW });
  }

  if (page === "moctale") {
    const enabledQ = cfg.moctale.lists.filter((l) => l.enabled);
    if (!singleId && enabledQ.length === 0) return json({ ok: true, lists: [] });
    let ids;
    if (singleId) {
      // Strip a _m/_s suffix: the UI may refresh a two-catalog row by its
      // per-catalog id, but the dispatch takes the row id.
      const base = singleId.replace(/_[ms]$/, "");
      const list = cfg.moctale.lists.find((l) => l.id === base);
      if (!list) return json({ error: "Unknown Moctale list." }, 404);
      if (!list.enabled) return json({ error: `"${list.name}" is disabled - enable it first.` }, 400);
      ids = [list.id];
    } else {
      ids = enabledQ.map((l) => l.id);
    }
    const result = await dispatchScraperWorkflow(env, {
      workflow: env.GH_MOCTALE_WORKFLOW || MOCTALE_WORKFLOW,
      inputs: { ids: ids.join(",") },
    });
    if (!result.dispatched) {
      return json({ error: "GitHub Actions dispatch failed: " + result.reason }, 501);
    }
    return json({ ok: true, lists: ids, workflow: MOCTALE_WORKFLOW });
  }

  // Scraper page default (no body / no page): all enabled scraper lists.
  let targets;
  if (singleId) {
    const list = cfg.scraper.lists.find((l) => l.id === singleId);
    if (!list) return json({ error: "Unknown scraper list." }, 404);
    if (!list.enabled) return json({ error: `"${list.name}" is disabled - enable it first.` }, 400);
    targets = [list];
  } else {
    targets = cfg.scraper.lists.filter((l) => l.enabled);
  }
  // S5: don't dispatch a GitHub Actions run just to print "nothing to do".
  if (targets.length === 0) return json({ ok: true, lists: [] });

  const result = await dispatchScraperWorkflow(env, {
    lists: targets.map((l) => l.id),
    action: "scrape",
  });
  if (!result.dispatched) {
    return json({ error: "GitHub Actions dispatch failed: " + result.reason }, 501);
  }
  return json({ ok: true, lists: targets.map((l) => l.id) });
}

// POST /runs - called by scripts/scrape.mjs (and scripts/official.mjs)
// after each list scrape to record the run in worker KV (status page
// reads from here). Runs are keyed by catalog-id prefix: mdboff_* →
// runs:official, everything else → runs:scraper.
export async function handleRunsPost(env, request) {
  try {
    const body = await request.json();
    if (!body || !Array.isArray(body.runs)) {
      return json({ error: "Expected { runs: [...] }" }, 400);
    }
    if (body.runs.length > 50) {
      return json({ error: "Too many run records in one request (max 50)." }, 400);
    }
    const now = Date.now();
    // F19: sanitize ALL records first (per-record isolation: a malformed
    // record is skipped, never poisons its siblings), then group by history
    // key and write each key ONCE - a 50-record batch for one key goes
    // from ~100 store operations to exactly 2.
    const byKey = new Map();
    for (const r of body.runs) {
      try {
        // Junk entries (non-objects: strings, numbers, arrays) are skipped,
        // never manufactured into ghost rows with empty catalog ids. The
        // scripts always send plain objects, so nothing legitimate is lost.
        if (!r || typeof r !== "object" || Array.isArray(r)) continue;
        const run = {
          id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : now + Math.floor(Math.random() * 1000),
          catalog_id: String(r.catalog_id ?? "").slice(0, 64),
          started_at: Number.isFinite(r.started_at) ? r.started_at : now,
          finished_at: Number.isFinite(r.finished_at) ? r.finished_at : now,
          pages_scraped: Number.isInteger(r.pages_scraped) && r.pages_scraped >= 0 ? r.pages_scraped : 0,
          movies_found: Number.isInteger(r.movies_found) && r.movies_found >= 0 ? r.movies_found : 0,
          status: r.status === "success" ? "success" : "failed",
          error_message: typeof r.error_message === "string" ? r.error_message.slice(0, 500) : null,
          triggered_by: r.triggered_by === "scheduled" ? "scheduled" : "manual",
        };
        const key = runsKeyFor(run.catalog_id);
        if (!byKey.has(key)) byKey.set(key, []);
        byKey.get(key).push(run);
      } catch {
        // Skip the bad record; keep ingesting the rest of the batch.
      }
    }
    for (const [key, records] of byKey) {
      try {
        // Orphan-aware eviction: which catalog ids still exist in config
        // for this module's history key? (orphans drop first at the cap)
        const liveIds = await liveCatalogIdsFor(env.STORE, key);
        await addRuns(env.STORE, records, key, liveIds);
      } catch {
        // One key's write failing must not drop the other keys' records.
      }
    }
    return json({ ok: true });
  } catch (e) {
    // F20 pattern (mirrored from handleSaveConfig): malformed JSON is the
    // CLIENT's fault - 400 with an actionable message; real faults keep 500.
    if (e instanceof SyntaxError) return json({ error: "Invalid request body: " + e.message }, 400);
    return json({ error: "Failed to record runs." }, 500);
  }
}

// The set of catalog ids that could legitimately appear in a given runs key:
// the ids whose runs would be keyed there by runsKeyFor(). Used to spot
// orphaned history (list deleted from config) at ingest time.
async function liveCatalogIdsFor(store, runsKey) {
  const cfg = await loadConfig(store);
  const ids = new Set();
  const addIf = (id) => { if (runsKeyFor(id) === runsKey) ids.add(id); };
  for (const l of cfg.scraper.lists) addIf(l.id);
  for (const l of officialCatalogsFor(cfg.official.lists)) addIf(l.id);
  for (const l of cfg.simkl.lists) addIf(`simkl_arriving_today_${l.slug}`);
  for (const l of cfg.tmdb.lists) addIf(tmdbCatalogId(l));
  for (const l of cfg.tvstats.lists) addIf(l.id);
  for (const l of cfg.rt.lists) addIf(l.id);
  // moctale type=all rows write _m/_s catalogs - include all three ids.
  for (const l of cfg.moctale.lists) { addIf(l.id); addIf(l.id + "_m"); addIf(l.id + "_s"); }
  return ids;
}

// ── TMDB live helpers (Discover form) ────────────────────────────────────
// Thin proxies to api.themoviedb.org for the configure page's search
// boxes + preview. Always hit TMDB directly regardless of any list's
// saved state. Fail fast with a clear message when the token isn't set.

function tmdbTokenOrError(env) {
  if (!env.TMDB_READ_ACCESS_TOKEN) {
    return json({ error: "TMDB_READ_ACCESS_TOKEN not configured - set it as a Cloudflare worker secret." }, 500);
  }
  return null;
}

async function tmdbApi(env, pathAndQuery) {
  // ponytail: single retry on connection-level failures - the operator's
  // local network drops ~40% of outbound connections (fast-fail, not
  // timeouts), and preview fires dozens of sequential calls where one loss
  // would 502 the whole request. Remove when local networking is stable.
  // F35: never throw on final failure - every caller already routes
  // { error } to a clean 502, while a throw escapes the worker as a
  // platform 500. Same message shape the detail resolver already produced.
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`https://api.themoviedb.org/3${pathAndQuery}`, {
        headers: { Authorization: `Bearer ${env.TMDB_READ_ACCESS_TOKEN}`, Accept: "application/json" },
        // Bound a hung TMDB connection - the preview endpoint can issue dozens
        // of sequential rounds, and an unbounded stall would hold the request
        // open until the platform kills it.
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        // Return the error as plain data (not a Response wrapper) so every
        // caller's data.error check works: search, discover rounds, and the
        // collection branches all surface TMDB failures to the operator.
        return { error: `TMDB ${res.status}: ${body.slice(0, 200)}` };
      }
      return res.json();
    } catch (e) {
      lastErr = e;
    }
  }
  return { error: `TMDB request failed: ${String((lastErr && lastErr.message) || lastErr).slice(0, 160)}` };
}

const TMDB_SEARCH_MAX = 12;

export async function handleTmdbSearch(env, kind, query, type) {
  const guard = tmdbTokenOrError(env);
  if (guard) return guard;
  const q = String(query || "").trim();
  if (!q) return json({ results: [] });
  const paths = {
    keyword: `/search/keyword?query=${encodeURIComponent(q)}`,
    company: `/search/company?query=${encodeURIComponent(q)}`,
    collection: `/search/collection?query=${encodeURIComponent(q)}`,
    // Title search must stay type-scoped: /search/multi mixes movie+tv+person
    // ids and a person id could collide with a movie id, so an excluded
    // "title" could silently veto an unrelated catalog item.
    title: `/search/${type === "series" ? "tv" : "movie"}?query=${encodeURIComponent(q)}&include_adult=false`,
  };
  const path = paths[kind];
  if (!path) return json({ error: "Unknown search kind." }, 400);
  const data = await tmdbApi(env, path);
  if (data.error) return json(data, 502);
  const results = (data.results || []).slice(0, TMDB_SEARCH_MAX).map((r) => ({
    id: r.id,
    name: r.name || r.title,
    year: String(r.release_date || r.first_air_date || "").slice(0, 4) || null,
    poster: r.poster_path ? `https://image.tmdb.org/t/p/w92${r.poster_path}` : null,
  }));
  return json({ results });
}

// ── Network picker helpers (TMDB has no /search/network API endpoint) ──
// Search: proxies TMDB's own website typeahead route (the one powering
// themoviedb.org's discover-page Networks box; live-verified 2026-09-14,
// returns {id,name,logo_path,origin_country}). Undocumented web route =>
// 10-min KV cache + UI fallback seed + /tmdb/network/{id} escape hatch.
const NETWORK_SEARCH_CACHE_MS = 10 * 60 * 1000;

export async function handleTmdbNetworkSearch(env, url) {
  const q = String(url.searchParams.get("query") || "").trim();
  if (!q) return json({ results: [] });
  const cacheKey = "cache:network-search:" + q.toLowerCase();
  try {
    const cached = await env.STORE.get(cacheKey, "json");
    if (cached && Array.isArray(cached.results) && Date.now() - cached.fetched_at < NETWORK_SEARCH_CACHE_MS) {
      return json({ results: cached.results });
    }
  } catch { /* cache miss falls through to live */ }
  let data = null;
  try {
    const res = await fetch(`https://www.themoviedb.org/search/remote/tv_network?query=${encodeURIComponent(q)}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (my-list configure page picker)",
        Accept: "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) data = await res.json();
  } catch { /* fall through to error - UI uses its seed list */ }
  if (!data || !Array.isArray(data.results)) {
    return json({ error: "TMDB network search route unavailable - pick from the built-in list or enter a network id." }, 502);
  }
  const results = data.results.slice(0, TMDB_SEARCH_MAX).map((r) => ({
    id: r.id,
    name: r.name,
    poster: r.logo_path ? `https://image.tmdb.org/t/p/w185${r.logo_path}` : null,
  }));
  // Best-effort cache - a KV hiccup must not fail the request. 1h TTL
  // (comfortably above the 10-min trust window above): per-query keys for
  // one-off searches auto-delete instead of lingering in KV forever.
  try { await env.STORE.put(cacheKey, JSON.stringify({ fetched_at: Date.now(), results }), { expirationTtl: 3600 }); } catch { }
  return json({ results });
}

export async function handleTmdbNetworkDetail(env, networkId) {
  const guard = tmdbTokenOrError(env);
  if (guard) return guard;
  const data = await tmdbApi(env, `/network/${networkId}`);
  if (data.error) return json({ error: data.error }, 502);
  if (!data.id) return json({ error: "Network not found on TMDB." }, 404);
  return json({ id: data.id, name: data.name, logo: data.logo_path ? `https://image.tmdb.org/t/p/w185${data.logo_path}` : null });
}

// ── Pasted-link id resolver for keyword/company/collection pickers ──
// Mirrors /tmdb/network/{id}: the picker search boxes only do fuzzy text
// search, so a pasted themoviedb.org/<kind>/<id> link (or a bare id) resolves
// here to an exact {id, name, image} row. Company exposes logo_path,
// collection exposes poster_path, keyword exposes no image at all - the UI
// renders a text-only row for it.
const TMDB_DETAIL_SPECS = {
  company: { api: (id) => `/company/${id}`, image: (d) => (d.logo_path ? { url: `https://image.tmdb.org/t/p/w185${d.logo_path}`, wide: true } : null) },
  collection: { api: (id) => `/collection/${id}`, image: (d) => (d.poster_path ? { url: `https://image.tmdb.org/t/p/w92${d.poster_path}`, wide: false } : null) },
  keyword: { api: (id) => `/keyword/${id}`, image: () => null },
};

export async function handleTmdbDetail(env, kind, detailId) {
  const spec = TMDB_DETAIL_SPECS[kind];
  if (!spec) return json({ error: "Unknown detail kind." }, 400);
  const guard = tmdbTokenOrError(env);
  if (guard) return guard;
  let data;
  try {
    data = await tmdbApi(env, spec.api(detailId));
  } catch (e) {
    return json({ error: "TMDB request failed: " + String((e && e.message) || e).slice(0, 160) }, 502);
  }
  if (data.error) return json({ error: data.error }, 502);
  if (!data.id) return json({ error: "Not found on TMDB." }, 404);
  const img = spec.image(data) || { url: null, wide: false };
  return json({ id: data.id, name: data.name, image: img.url, wide: img.wide });
}

// Port of the old tmdb worker's buildDiscoverSources/fetch logic, live
// variant: same AND/OR fragment plan, collection post-filter, capped at
// 25 pages × 20 = up to 500 items (old worker's MAX_PREVIEW_PAGES). Body is
// a discover list entry (normalizeTmdbList shape).
const PREVIEW_PAGES = 25;
const PREVIEW_PAGE_SIZE = 20;

// Client-side sort of the unioned multi-source result set - mirrors the old
// worker's sortParts so preview order matches what the generated catalog
// serves. title_asc on series falls back to popularity (TMDB /discover/tv
// has no name sort). Owner request 2026-08-25: movies without a release
// date are dropped (matching scripts/tmdb.mjs); series keep sinking last.
function sortPreviewItems(items, sortKey, mediaType) {
  const dateField = mediaType === "series" ? "first_air_date" : "release_date";
  const hasDate = (i) => Boolean(i[dateField]);
  // Owner request 2026-09-14: the preview NEVER drops undated titles for
  // either type - they sink to the end, always visible with no year. The
  // final file drops them (see sortItems in scripts/tmdb.mjs), so preview
  // is deliberately a superset of the saved catalog.
  const cmp = {
    release_asc: (a, b) => String(a[dateField] || "9999").localeCompare(String(b[dateField] || "9999")),
    release_desc: (a, b) => String(b[dateField] || "0000").localeCompare(String(a[dateField] || "0000")),
    popularity_desc: (a, b) => (b.popularity || 0) - (a.popularity || 0),
    vote_desc: (a, b) => (b.vote_average || 0) - (a.vote_average || 0),
    title_asc: (a, b) => String(a.title || a.name || "").localeCompare(String(b.title || b.name || "")),
  }[sortKey] || ((a, b) => (b.popularity || 0) - (a.popularity || 0));
  return items.sort((a, b) => {
    if (hasDate(a) !== hasDate(b)) return hasDate(a) ? -1 : 1;
    return cmp(a, b);
  });
}

export async function handleTmdbPreviewDiscover(env, request) {
  const guard = tmdbTokenOrError(env);
  if (guard) return guard;
  try {
    const body = await request.json();
    const entry = normalizeTmdbList(body || {});
    if (!entry) return json({ error: "Invalid discover list body" }, 400);
    const mediaType = entry.mediaType;
    const endpoint = mediaType === "series" ? "/discover/tv" : "/discover/movie";
    const sortMap = mediaType === "series"
      ? { release_desc: "first_air_date.desc", release_asc: "first_air_date.asc", popularity_desc: "popularity.desc", vote_desc: "vote_average.desc", title_asc: "popularity.desc" }
      : { release_desc: "primary_release_date.desc", release_asc: "primary_release_date.asc", popularity_desc: "popularity.desc", vote_desc: "vote_average.desc", title_asc: "original_title.asc" };
    const sortBy = sortMap[entry.sort] || sortMap.release_asc;

    let excludeQs = "";
    if (entry.excludeGenres.length > 0) excludeQs += `&without_genres=${encodeURIComponent(entry.excludeGenres.join("|"))}`;
    if (entry.excludeKeywords.length > 0) excludeQs += `&without_keywords=${encodeURIComponent(entry.excludeKeywords.join("|"))}`;
    if (entry.excludeCompanies.length > 0) excludeQs += `&without_companies=${encodeURIComponent(entry.excludeCompanies.join("|"))}`;
    // B7: optional vote-count floor, mirroring scripts/tmdb.mjs.
    const voteFloorQs = entry.minVoteCount > 0 ? `&vote_count.gte=${entry.minVoteCount}` : "";

    // Same source plan as scripts/tmdb.mjs buildDiscoverSources.
    const m = entry.includeModes;
    const isAnd = (d) => m[d] !== "or";
    const releaseTypeQs =
      mediaType !== "series" && entry.includeReleaseTypes.length > 0
        ? `&with_release_type=${encodeURIComponent([...new Set(entry.includeReleaseTypes)].join("|"))}&region=US`
        : "";
    let andQs = "";
    if (isAnd("genre") && entry.includeGenres.length > 0) andQs += `&with_genres=${encodeURIComponent(entry.includeGenres.join("|"))}`;
    if (isAnd("keyword") && entry.includeKeywords.length > 0) andQs += `&with_keywords=${encodeURIComponent(entry.includeKeywords.join("|"))}`;
    if (isAnd("company") && entry.includeCompanies.length > 0) andQs += `&with_companies=${encodeURIComponent(entry.includeCompanies.join("|"))}`;
    if (isAnd("network") && entry.includeNetworks.length > 0) andQs += `&with_networks=${encodeURIComponent(entry.includeNetworks.join("|"))}`;
    andQs += releaseTypeQs;

    const sources = [];
    if (!isAnd("genre") && entry.includeGenres.length > 0) sources.push(`&with_genres=${encodeURIComponent(entry.includeGenres.join("|"))}${andQs}`);
    if (!isAnd("keyword") && entry.includeKeywords.length > 0) sources.push(`&with_keywords=${encodeURIComponent(entry.includeKeywords.join("|"))}${andQs}`);
    if (!isAnd("company") && entry.includeCompanies.length > 0) sources.push(`&with_companies=${encodeURIComponent(entry.includeCompanies.join("|"))}${andQs}`);
    if (!isAnd("network") && entry.includeNetworks.length > 0) sources.push(`&with_networks=${encodeURIComponent(entry.includeNetworks.join("|"))}${andQs}`);
    const collectionSource = mediaType !== "series" && !isAnd("collection") && entry.includeCollections.length > 0;
    const hasDiscover = sources.length > 0;
    if (andQs && collectionSource && !hasDiscover) sources.push(andQs);

    const dedup = new Map();
    const collectionIdSet = new Set();
    // Collection membership is fetched in BOTH modes: OR mode inserts the
    // members directly (full part objects, B3), AND mode uses the set to
    // post-filter discover results below (B2 - previously dead code because
    // the set was only ever built on the OR path).
    const hasCollections = mediaType !== "series" && entry.includeCollections.length > 0;
    const collectionOnly = hasCollections && sources.length === 0 && !andQs;
    if (hasCollections) {
      const parts = [];
      const failedLookups = [];
      const results = await Promise.allSettled(
        [...new Set(entry.includeCollections)].map((id) => tmdbApi(env, `/collection/${id}`))
      );
      for (const r of results) {
        // B6: a failed lookup must be loud, not a silent filter bypass.
        // tmdbApi returns parsed JSON on success or { error } on TMDB
        // failure - the .error check below catches both shapes.
        if (r.status !== "fulfilled") {
          failedLookups.push(String(r.reason?.message || r.reason).slice(0, 120));
          continue;
        }
        if (r.value && typeof r.value.json === "function") {
          const body = await r.value.json().catch(() => ({}));
          failedLookups.push(String(body.error || "unknown TMDB error").slice(0, 120));
          continue;
        }
        if (r.value && r.value.error) {
          failedLookups.push(String(r.value.error).slice(0, 120));
          continue;
        }
        for (const p of r.value.parts || []) {
          collectionIdSet.add(p.id);
          parts.push(p);
        }
      }
      if (failedLookups.length > 0) return json({ error: `Collection lookup failed: ${failedLookups.join("; ")}` }, 502);
      // OR mode: members enter directly. AND + collection-only: discover is
      // skipped entirely (below), so the members ARE the result and must be
      // seeded too - the post-filter then keeps them by identity.
      if (!isAnd("collection") || collectionOnly)
        for (const p of parts) if (!dedup.has(p.id)) dedup.set(p.id, p);
    }
    // Collection-only list (no genre/keyword/company/release-type dim at all):
    // skip the discover round-trips. Otherwise a release-sorted 25-page
    // window almost never intersects an older collection and the preview
    // reads as empty.
    // F32: mirror the generator's scan economics (scripts/tmdb.mjs
    // effectiveCap + includeTarget early-stop). A flat 25-page preview
    // misses members the 100-page file scan finds; typical lists still stop
    // after a handful of pages via the early-stop, so only pathological
    // windows ever approach the cap.
    const collectionPostFilter = mediaType !== "series" && isAnd("collection") && entry.includeCollections.length > 0;
    const previewCap = collectionPostFilter ? Math.max(PREVIEW_PAGES, 100) : PREVIEW_PAGES;
    const excludedIds = new Set(entry.excludeItems || []);
    const includeTarget = collectionPostFilter
      ? [...collectionIdSet].filter((id) => !excludedIds.has(id)).length
      : 0;
    const admittedCount = () => {
      let n = 0;
      for (const id of collectionIdSet) if (dedup.has(id) && !excludedIds.has(id)) n++;
      return n;
    };
    let page = 1;
    let totalPages = 1;
    // F39: rounds actually fetched, so veto queries below scan no further -
    // same sort+filters means a veto-hit at base position N sits at veto
    // position <= N. Always >= 1 here (series never takes collectionOnly).
    let basePages = 0;
    if (!collectionOnly) {
      do {
        const queries = sources.length > 0 ? sources : [andQs];
        const round = await Promise.all(
          queries.map((qs) =>
            tmdbApi(env, `${endpoint}?${qs.replace(/^&/, "")}&sort_by=${encodeURIComponent(sortBy)}&page=${page}${excludeQs}${voteFloorQs}`)
          )
        );
        let maxTotal = page;
        for (const data of round) {
          if (data.error) return json(data, 502);
          maxTotal = Math.max(maxTotal, Number.isFinite(data.total_pages) ? data.total_pages : page);
          for (const item of data.results || []) if (!dedup.has(item.id)) dedup.set(item.id, item);
        }
        totalPages = maxTotal;
        page++;
        basePages++;
      } while (page <= totalPages && page <= previewCap && !(collectionPostFilter && includeTarget > 0 && admittedCount() >= includeTarget));
    }

    let items = [...dedup.values()];
    if (entry.excludeCollections.length > 0) {
      const exResults = await Promise.allSettled(
        [...new Set(entry.excludeCollections)].map((id) => tmdbApi(env, `/collection/${id}`))
      );
      const exSet = new Set();
      for (const r of exResults) {
        if (r.status !== "fulfilled" || r.value.error) continue;
        for (const p of r.value.parts || []) exSet.add(p.id);
      }
      if (exSet.size > 0) items = items.filter((p) => !exSet.has(p.id));
    }
    if (mediaType !== "series" && isAnd("collection") && entry.includeCollections.length > 0 && collectionIdSet.size > 0) {
      items = items.filter((p) => collectionIdSet.has(p.id));
    }
    // F31: genre excludes must also screen seeded collection parts. Discover
    // rows arrive genre-clean from TMDB (without_genres rides the query),
    // but OR/collection-only seeding bypasses that - without this, the
    // preview shows members the generator's passesFilters drops from the
    // file. Same predicate as scripts/tmdb.mjs; no-op for everything else.
    if (entry.excludeGenres.length > 0) {
      const exGenres = new Set(entry.excludeGenres);
      items = items.filter((p) => !(p.genre_ids || []).some((g) => exGenres.has(g)));
    }
    // Owner feature: per-title exclusions picked from the preview - same
    // gate as the generator so preview always mirrors the saved catalog.
    if (entry.excludeItems && entry.excludeItems.length > 0) {
      const exItems = new Set(entry.excludeItems);
      items = items.filter((p) => !exItems.has(p.id));
    }
    // Exclude networks (series-only): no without_networks param exists, so
    // the same base query is re-run with the excluded ids piped in - the
    // hits ARE the veto set (mirror of scripts/tmdb.mjs P1c). When the base
    // query already pins include-networks, a second with_networks param is
    // a 400 - those veto as include x exclude comma-AND pair scans instead.
    if (mediaType === "series" && entry.excludeNetworks && entry.excludeNetworks.length > 0) {
      const inclNets = [...new Set(entry.includeNetworks || [])];
      const exclNets = [...new Set(entry.excludeNetworks)];
      const veto = new Set();
      if (inclNets.length * exclNets.length > 100) {
        return json({ error: `too many network include x exclude combinations (${inclNets.length * exclNets.length}, cap 100)` }, 400);
      }
      const stripNetworks = (qs) =>
        "&" + qs.replace(/^&/, "").split("&").filter((p) => !p.startsWith("with_networks=")).join("&");
      const baseQsList = sources.length > 0 ? sources : [andQs];
      const vetoQueries = [];
      for (const qs of baseQsList) {
        if (inclNets.length > 0 && qs.indexOf("with_networks=") !== -1) {
          const stripped = stripNetworks(qs);
          for (const inc of inclNets) for (const exc of exclNets) {
            vetoQueries.push(stripped + `&with_networks=${inc},${exc}`);
          }
        } else {
          vetoQueries.push(qs + `&with_networks=${encodeURIComponent(exclNets.join("|"))}`);
        }
      }
      for (const vq of vetoQueries) {
        let np = 1;
        let nTotal = 1;
        do {
          const data = await tmdbApi(env, `${endpoint}?${vq.replace(/^&/, "")}&sort_by=${encodeURIComponent(sortBy)}&page=${np}${excludeQs}${voteFloorQs}`);
          if (data.error) return json(data, 502);
          for (const item of data.results || []) veto.add(item.id);
          nTotal = Number.isFinite(data.total_pages) ? data.total_pages : np;
          np++;
        // F39: veto scans no further than the base scan fetched (same
        // sort+filters => every admittable veto-hit sits within those
        // pages). Pure savings - coverage identical.
        } while (np <= nTotal && np <= PREVIEW_PAGES && np <= basePages);
      }
      items = items.filter((p) => !veto.has(p.id));
    }

    // sortPreviewItems sinks undated titles last without dropping them
    // (preview is a superset of the file) - capture the result, don't
    // rely on in-place sorting.
    items = sortPreviewItems(items, entry.sort, mediaType);
    const truncated = totalPages > previewCap;
    const metas = items.slice(0, PREVIEW_PAGES * PREVIEW_PAGE_SIZE).map((item) => ({
      id: item.id,
      type: mediaType === "series" ? "series" : "movie",
      name: item.title || item.name,
      year: (item.release_date || item.first_air_date || "").slice(0, 4),
      poster: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : undefined,
    }));
    return json({ items: metas, truncated });
  } catch (e) {
    // Body-parse failures (malformed JSON) stay a 400; anything downstream
    // (TMDB fetch/timeout/parse) is a gateway problem, not the client's (B15).
    if (e instanceof SyntaxError) return json({ error: "Invalid request body: " + e.message }, 400);
    return json({ error: "Preview failed: " + e.message }, 502);
  }
}

// ── MDBList official catalog proxy (configure picker) ───────────────────
// GET /mdblist/official-catalog → the live /lists/official catalog minus
// slugs already configured. Cached ~10 min in KV: the catalog changes at
// MDBList's pace (weeks), not the operator's, and the endpoint is
// undocumented with unknown rate limits - never hammer it.
const OFFICIAL_CATALOG_CACHE_KEY = "cache:mdblist-official";
const OFFICIAL_CATALOG_TTL_MS = 10 * 60 * 1000;

export async function handleMdblistOfficialCatalog(env) {
  if (!env.MDBLIST_API_KEY) {
    return json({ error: "MDBLIST_API_KEY not configured - set it as a Cloudflare worker secret." }, 500);
  }
  const cfg = await loadConfig(env.STORE);
  const existing = new Set(cfg.official.lists.map((l) => l.slug));

  let all = null;
  try {
    const cached = await env.STORE.get(OFFICIAL_CATALOG_CACHE_KEY, "json");
    if (cached && Array.isArray(cached.lists) && Date.now() - cached.fetched_at < OFFICIAL_CATALOG_TTL_MS) {
      all = cached.lists;
    }
  } catch { /* cache miss/hit failure falls through to live fetch */ }

  if (!all) {
    try {
      const res = await fetch(`https://api.mdblist.com/lists/official?apikey=${encodeURIComponent(env.MDBLIST_API_KEY)}`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) {
        return json({ error: `MDBList ${res.status}: ${(await res.text()).slice(0, 200)}` }, 502);
      }
      all = await res.json();
      if (!Array.isArray(all)) return json({ error: "Unexpected MDBList catalog shape." }, 502);
      // Best-effort cache write - a KV hiccup must not fail the request.
      // 1h TTL like the network-search cache: orphaned catalog snapshots
      // auto-delete instead of lingering in KV forever.
      try { await env.STORE.put(OFFICIAL_CATALOG_CACHE_KEY, JSON.stringify({ fetched_at: Date.now(), lists: all }), { expirationTtl: 3600 }); } catch { }
    } catch (e) {
      return json({ error: "Failed to reach MDBList: " + e.message }, 502);
    }
  }

  const lists = all
    .filter((l) => l && typeof l.slug === "string" && !existing.has(l.slug))
    .map((l) => ({
      slug: l.slug,
      name: l.name || l.slug,
      description: l.description || "",
      items: Number.isInteger(l.items) ? l.items : null,
      movies: Number.isInteger(l.movies) ? l.movies : null,
      shows: Number.isInteger(l.shows) ? l.shows : null,
      updated: l.updated || null,
    }));
  return json({ lists });
}