# Moctale Module v2 — List Types Design Spec

Date: 2026-12-04. Status: design approved by operator (v2 list types), implementation plan update pending.
Supersedes the list-type section of `2026-12-04-moctale-research.md`; login/vault/proxy architecture unchanged.

## 1. Config model (one config row → one or two Stremio catalogs)

A moctale list is a config row:

```
{ id: "moctale_xxxxxxxx", name, listType, url?, filters{...}, type: "movie"|"series"|"all", maxItems, enabled }
```

`type=all` produces **two catalogs** (`<name> — Movies`, `<name> — Shows`) from one row — Stremio's
manifest requires a concrete type per catalog (`movie`, `series`; there is no "all"). Enabling/disabling
the row toggles both. `MAX_MOCTALE_LISTS = 30` counts rows.

Six `listType` values, each with its own UI section in the add-list dialog:

### 1.1 `explore` — the 9 editorial rails
- UI: dropdown of the 9 rail names, type (all default / movie / series), maxItems.
- Source: `GET /api/explore` → pick row by `name` → `content_list[]`.
- Note: rail content is mixed; `type` filters locally. Fewer items than maxItems is normal.
- ⚠ Rail names change. A row whose name is not found fails the list (keeps previous file) and logs
  `[holdout] rail not found`.

### 1.2 `schedule` — Released / Today (free-form filters)
- UI fields:
  - `scope`: `today` | `released` | `both` (both = today block first, then released newest→oldest)
  - `type`: `all` | `movie` | `series`
  - movies: `films`: `theatre` | `ott` | `both`  (maps to `releaseType=NEW_MOVIE_THEATRE|NEW_MOVIE_OTT`)
  - shows: `shows`: `new_show` | `new_season` | `both` (maps to `NEW_SHOW`|`NEW_SEASON`)
- Source: `GET /api/schedule?timeFilter=today|released&page=N[&releaseType=X]`
- "both" = two API streams merged (one per releaseType); dedupe by `content.slug`, keep earliest
  `timestamp`; tag `releaseInfo` with the release type label.
- Module sort (deterministic): today block (`day_of_week` today, `time` order) → then day
  `timestamp` DESC → within a day `NEW_SHOW` before `NEW_SEASON` (movies: `NEW_MOVIE_THEATRE` before
  `NEW_MOVIE_OTT`). Item time comes from `time` field ("10:00 AM to 11:59 PM"); missing time sorts last.
- Verified counts: released 3,492 / today 46; NEW_MOVIE_THEATRE 1,477 / NEW_MOVIE_OTT 733 /
  NEW_SHOW 967 / NEW_SEASON 306.
- Refresh: **daily** by default at a configurable time (default 06:00 IST), editable like other modules.

### 1.3 `collection` — link-driven user collections
- UI: paste link `https://www.moctale.in/explore/collection/<CODE>?...`; type all/movie/series
  (default all); maxItems with **0 = all items**.
- Parser keeps the code and any supported query params from the pasted link (`type`, `is_editor_choice`,
  `sort_by`, `language`, `genre`, `country`, `ott`) and forwards them.
- Source: `GET /api/explore/watchlist/<CODE>` (meta: name, item_count) +
  `/api/explore/watchlist/<CODE>/content?page=N&<params>`.
- Verified: KTI99J96 "Movies & Shows That Feel ILLEGAL To Watch" (20), Q6VCHL0I "Movies & Shows Like
  GTA 6" (26); `type`/`sort_by`/`is_editor_choice` change the result (MOST_POPULAR put Breaking Bad
  first).
- A collection is served by any user (cookie required; items are auth-gated).

### 1.4 `ranking` — link-driven rankings
- UI: paste link (examples: `/top-100/perfection`,
  `/top-100/goforit?content_type=SHOW`, `/top-100/perfection?content_type=ANIME`,
  `/top-100/timepass?content_type=SHOW`, `/monthly-ranking/perfection?month=11&year=2026`);
  type all/movie/series (default all); maxItems (0 = all).
- Parser maps verdict slug → order: perfection→PERFECT, goforit→POSITIVE, timepass→NEUTRAL,
  skip→NEGATIVE. `content_type` MOVIE|SHOW|ANIME. **`content_type` is REQUIRED by the API** (400
  without it) → default `MOVIE` when the link omits it **and** the row type is movie/series (all →
  two requests, MOVIE + SHOW; ANIME only when the link asks).
- Monthly: the site link is `?month=11&year=2026`; the API only accepts `month=11-2026` →
  translate. `order_by` is required too (default PERFECT). Monthly ignores `content_type` (returns
  mixed 10) → document in UI ("mixed").
- Source: `/api/activity/top-hundred?order_by=<V>&content_type=<T>` (100 items) and
  `/api/activity/monthly-ranking?month=MM-YYYY&order_by=<V>` (10 items).
- Verified: all 12 top-100 combos return 100 items.

### 1.5 `franchise` — link-driven franchises
- UI: paste `https://www.moctale.in/explore/collection/<CODE>` (franchise uses the same `explore/
  collection/` URL shape as collections — verified SHVD3OGK = James Gunn's DCU, 20 items); type
  all/movie/series (default all); maxItems **0 = all**.
- Source: identical to `collection` (watchlist meta + content). Difference: franchise URLs commonly
  point at `/explore/collection/<code>` and are listed in `/api/explore/franchise` (101 entries with
  `is_franchise:true`). We do not require validation against that list — any code works.

### 1.6 `discover` — every filter, by link
- UI: paste `/discover?...` link; type all/movie/series (default all); maxItems (0 = all).
- Parser forwards the whitelisted query params, plus forces `type=MOVIE|SHOW` (derived from the row
  type; `all` = two requests). Verified params: `is_editor_choice`, `is_award_winner`,
  `is_family_friendly`, `show_anime=ONLY|NO`, `genre`, `language`, `country`, `ott`, `category`,
  `age_rating`, `min_reviews`, `sort_by`.
- **`sort_by` IS honored server-side** (verified: MOST_POPULAR ≠ NEWEST ordering).
- Source: `/api/library/content-discover?page=N&<params>&type=MOVIE|SHOW` (20/page, 1,200 pages at
  23,996). `maxItems=0` fetches every page (~10 min, logged `[slow]`).

## 2. URL parser (shared)

`parseMoctaleListLink(rawUrl)` → `{ kind, code?, params{} }` with a strict allowlist; rejects other
hosts. Handles trailing `?returnTo=…`. The UI passes `listType` separately (the user picks a section
first), but the parser must infer kind from the path when possible (`/explore/collection/<code>` →
collection-ish, `/discover` → discover, `/top-100/<verdict>` → ranking, `/monthly-ranking/<verdict>` →
ranking, `/schedule` → schedule). Unknown path → validation error in the dialog.

## 3. Catalog data + id scheme

Every generated catalog keeps the RT parity shape:
`data/moctale_<id>.json` = `{catalog_id, name, type, scraped_at, items:[{id,type,name,poster,releaseInfo}]}`.
A `type=all` row writes two files (`<id>_m` and `<id>_s`) or one file with both types plus the worker
splitting on `type` — **decision: one file per generated catalog**, ids `moctale_<id>m` / `moctale_<id>s`
(manifest lists both). `releaseInfo`: schedule → date + release label ("In Theatres", "On OTT",
"New Show", "New Season", "Today"); ranking → "#12"; collection/franchise → original year.

## 4. Refresh + scheduling

- `moctale` module registered in `SCHEDULE_MODULES`; default **daily 06:00 IST**, editable in the
  Clock UI like rt/tvstats.
- One run refreshes every enabled list; per-list `maxItems` governs request volume.
- Schedule lists are fetched first (time-sensitive); `[slow]`/`[holdout]` logging identical to rt.

## 5. Auth / exposure (unchanged)

Cookie stays in Cloudflare KV; `/moctale-fetch` is keyed + endpoint-allowlisted; `/moctale-login` is
PIN-gated; CI login logs status/length only. Repo stays public. Nothing about the v2 list types
changes the exposure surface.

## 6. Out of scope

- Upcoming schedule (`timeFilter=upcoming`).
- The `schedule?contentFilter=` param (does not exist; release types are `releaseType`).
- Free-text search catalogs.
- Collection browsing (`/collections/discover`) — only direct collection/franchise codes.

## 7. Acceptance checks

1. Each listType config row produces the expected manifest catalog(s) (all → 2).
2. Schedule "both/all/both/both" row produces today→released, day-DESC, NEW_SHOW before NEW_SEASON.
3. A pasted filtered collection link forwards its params (verified by first item changing with
   `sort_by=MOST_POPULAR`).
4. Top-100 ANIME link resolves (verified 100).
5. maxItems 0 on collection/franchise = full count; on discover = all pages.
6. Unknown rail name / bad link → list fails, previous data file kept, status shows the reason.
