# moctale — Moctale lists → IMDb/TMDB ids

`scripts/moctale.mjs` (fetch + write) + `scripts/moctale-ladder.mjs` (the resolver) +
`scripts/moctale-login.mjs` (session refresher).
Runs on GitHub Actions, writes `data/moctale_<id>.json`, served via GitHub Pages.

## What it does

1. Reads the operator's enabled Moctale lists from the worker (`/export-config`).
2. Fetches each list **through the worker proxy** (`/moctale-fetch`), which holds the
   moctale session cookie in KV. This script never sees the cookie and never talks to
   moctale directly.
3. Resolves every row to an IMDb id (RT-style 2-of-3 vote + gates), or a `tmdb:` fallback.
4. Writes `data/moctale_<id>.json` and POSTs a run record to the worker.

**It never guesses.** An unresolved row is held out; >10% held out aborts the list and the
previous data file is kept.

## The six list types

One config row drives one list. A row with `type: "all"` writes **two** Stremio catalogs
(`<id>_m` movie, `<id>_s` series) because the Stremio protocol has no "all" type.

| listType | UI | Endpoint(s) | Notes |
|---|---|---|---|
| `explore` | rail dropdown | `GET /api/explore` | 9 editorial rails; rail picked by name |
| `schedule` | scope/films/shows pickers | `GET /api/schedule?timeFilter=today\|released&releaseType=…` | see sorting below |
| `collection` | pasted link | `/api/explore/watchlist/<code>` (+`/content`) | link filters (`type`,`sort_by`,`is_editor_choice`…) forwarded |
| `ranking` | pasted link | `/api/activity/top-hundred` or `/api/activity/monthly-ranking` | verdict slug → `order_by`; `content_type` required |
| `franchise` | pasted link | same as collection | franchise URLs share `/explore/collection/<code>` |
| `discover` | pasted link | `/api/library/content-discover` | every filter param forwarded |

`maxItems: 0` means "all items" (every page). On `schedule` and `discover` that can be a lot
of requests — the default 100 is recommended.

## Schedule sorting

The API returns `today` and `released` as separate streams, each already day-DESC. The
module merges them (`scheduleMerge`):

1. **today block first** (items releasing today),
2. then **day DESC** (`timestamp`),
3. within one day, **NEW_SHOW before NEW_SEASON** (movies: **THEATRE before OTT**).

Dedupe is by `content.slug`, keeping the **earliest** `timestamp`; a row seen in both
streams keeps its today flag. Movie "both" = two `releaseType` fetches merged; same for shows.

## Login & Cloudflare verification (the hard part)

Moctale sits behind Cloudflare. Two separate problems, two separate answers:

**Reading data (needs the session cookie, does not need Turnstile).** Cloudflare's own egress
is trusted for reads, so the worker fetches moctale on the workflow's behalf. The cookie is
stored in KV (`moctale:token`) and injected by `/moctale-fetch` (host + path + param
allowlisted, `x-proxy-key` required). The workflow never holds the cookie.

**Logging in (needs a Turnstile token).** Tested and rejected: Cloudflare Browser Rendering
(headless and headful — the widget iframe is never created for its datacenter IP), GitHub
Actions + Xvfb + nodriver (widget never renders), plain fetch (server rejects). What works,
verified on a real GitHub Actions Ubuntu runner: the self-hosted solver
[`sarperavci/CloudflareBypassForScraping`](https://github.com/sarperavci/CloudflareBypassForScraping)
injects a **widget-only page** for moctale's sitekey and clicks it. The token is sitekey-bound,
not IP-bound, so it validates from the runner. `scripts/moctale-login.mjs` POSTs
`{username, password, captchaToken}` and gets back a 30-day `auth_token`, which it pushes to
the worker's PIN-gated `/moctale-login`. The login job runs every ~25 days (before expiry —
the cookie is NOT extended by use).

Sitekey: `0x4AAAAAABs1A7NneihAh2wg`. Login body field: **`captchaToken`** (not
`cf-turnstile-response`). Solver commit is pinned in the workflow.

## How the id is selected

Moctale publishes no IMDb or TMDB id anywhere, and its images are its own CDN (so the
tvstats poster-fingerprint trick does not apply). An id is derived by vote, then verified —
identical discipline to `rt.mjs`.

### 1. Three votes

| vote | source |
|---|---|
| TMDB search | `/search/{movie,tv}?year=` then `/external_ids` for the tt |
| IMDb suggestion | `v3.sg.media-imdb.com/suggestion/x/<q>.json` |
| Cinemeta | `v3-cinemeta.strem.io/catalog/<type>/top/search=<q>.json` |

Each agreeing source adds 10 to an id. **One vote per (source, id)** — a source returning the
same id three times cannot outvote two independent sources. A tie at the top → `null`.

### 2. Title matching is exact, with additive aliases

`normTitle` is identical to RT's (`&`→and, roman II-IV→digits, punctuation→space).
`titleKeys` adds alias variants, each used only as an **exact** key:
de-article, `Part One`/`Part 1`, `Chapter One`/`1`, trailing `The Conclusion`.
So moctale's "Dune: Part One" resolves to TMDB/IMDb's "Dune"; "Below" never matches
"Five Feet Below".

### 3. Gates

- **year** ±1 (a slug year `-YYYY` is used when the API row has no year field).
- **kind** on the IMDb suggestion (episode ids never ship for a series row).
- **crew** cross-check when a director/showrunner is available (`crewAgree`, which normalizes
  dots/spacing so "Girish AD" agrees with "Girish A. D." and rejects different people who
  merely share a surname).

### 4. Confidence

`HIGH` = 2+ sources agree, or a `tmdb:` fallback. `MEDIUM` = a single source passing every
gate. Both are publishable; the module does not fail closed below HIGH by default.

## Cache

`data/moctale_cache.json` maps slug → `{imdb, tmdb, kind, title, year, v:1}`.
**Resolved ids only** — a miss is retried next run (a transient TMDB blip or a title that
gains an IMDb id later must not be remembered as unresolvable). Every cache hit is
re-validated against the row's title + year; a mismatch falls through to a live resolve.

## Scheduling

Registered as the `moctale` module in the Clock DO. Default once daily at 00:00 UTC; change it
in the `/configure` schedule editor like any other module. The separate **login** workflow runs
on its own GitHub cron (`17 3 */25 * *`).

## Env / secrets

| name | used by | meaning |
|---|---|---|
| `WORKER_ORIGIN` | all | worker base URL (proxy + config + runs) |
| `MOCTALE_PROXY_KEY` | scrape | sent as `x-proxy-key`; the worker checks it against its own secret |
| `TMDB_READ_ACCESS_TOKEN` | scrape | TMDB bearer for the resolver |
| `MOCTALE_USER` / `MOCTALE_PASS` | login | moctale credentials (secrets, auto-masked) |
| `ADMIN_PIN` | login | the worker PIN for `/moctale-login` |

## Reading the log

```
[list] Editor's Picks (explore)
[list] 5 rows, resolving IDs...
  [progress] 5/5 rows
[moctale_abcd1234] success - 5 items
```
`[held-out]` names rows that could not be proven; `[retry]` shows 429/5xx backoff.
`[list] … returned no rows` / `>10% unresolvable` aborts and keeps the old file.
