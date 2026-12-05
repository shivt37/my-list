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

**It never guesses.** An unresolved row is held out; the list aborts only when **more than 10% AND at least
5 rows** are held out (a 6-row list with one genuinely ambiguous title keeps publishing).

## The six list types

One config row drives one list. (No list is seeded into an existing config — add
one from the picker.) A row with `type: "all"` writes **two** Stremio catalogs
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

Each agreeing source adds 10 to an id — but only on an **exact full-title** match;
a de-articled alias or a title drift is a weak 1 and can never win alone. **One vote per (source, id)** — a source returning the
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
| `MOCTALE_PROXY_KEY` | scrape | shared secret; sent as `x-proxy-key` on every `/moctale-fetch` call. See "The proxy key" below. |
| `TMDB_READ_ACCESS_TOKEN` | scrape | TMDB bearer for the id resolver |
| `MOCTALE_USER` / `MOCTALE_PASS` | login | moctale credentials (GitHub secrets, auto-masked in logs) |
| `ADMIN_PIN` | login | the worker PIN that gates `POST /moctale-login` |
| `MOCTALE_SITEKEY` | login (optional) | defaults to `0x4AAAAAABs1A7NneihAh2wg` |

### The proxy key (`MOCTALE_PROXY_KEY`) — what it is

It is **not issued by anyone**. It is a **random shared secret you invent**, used so that a
publicly reachable worker endpoint (`/moctale-fetch`, which reads moctale *with your session
cookie*) cannot be called by strangers to burn or abuse your moctale account. Two copies must be
**byte-identical**:

1. **Worker side** — a Cloudflare Worker secret named `MOCTALE_PROXY_KEY`
   (`wrangler versions secret put MOCTALE_PROXY_KEY --name my-list`), read as `env.MOCTALE_PROXY_KEY`.
2. **CI side** — a GitHub Actions secret named `MOCTALE_PROXY_KEY`, sent by `moctale.mjs` as the
   `x-proxy-key` request header.

The endpoint **fails closed**: if the worker secret is unset, every request is `403 Forbidden`,
whatever the caller sends.

**Generate one** (any 32+ byte random hex string works):

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
```

**Set both sides to the same value:**

```bash
# CI side
printf '%s' "<the-same-key>" | gh secret set MOCTALE_PROXY_KEY
# worker side (creates a new version carrying the secret)
printf '%s' "<the-same-key>" | npx wrangler versions secret put MOCTALE_PROXY_KEY --name my-list
npx wrangler versions deploy <version-id> --name my-list --yes
```

> Gotcha that cost real time: `wrangler deploy` **replaces** the live version and drops a secret
> that was only supplied via `deploy --var`. The key must be a *stored secret* on the deployed
> version (use `versions secret put` + `versions deploy`), not a one-off `--var`. Also a key set
> from Windows Git Bash can carry a trailing newline/Carriage-return that makes the header differ;
> generate with `node` and pipe with `printf '%s'` so neither side has a newline.

### The worker edge challenge (why httpcloak)

`moctale.mjs` calls the worker through **httpcloak**, not plain `fetch`. Reason: the worker's own
`*.workers.dev` edge runs a Cloudflare managed challenge that blocks a datacenter (GitHub runner)
IP on `fetch`, returning `403 "Just a moment…"` even when the key is correct and the worker code is
fine. httpcloak impersonates a real Chrome TLS/HTTP2 fingerprint, so the challenge does not fire
(verified: bare `fetch` → challenge; httpcloak → the real JSON). The worker then does its own
browser-like fetch to moctale. If httpcloak ever fails to load, `proxyJson` falls back to plain
`fetch` (which then has the challenge risk).

## Reading the log

Clean rows are silent (same contract as rt): the default prints a handful of lines per
list, and every row that needs attention.

```
[list] Moctale Select 100 (discover)
[list] 100 rows (100 cached, 0 to resolve)
[moctale_nijnholl] success - 100 items (100 movie), 0 held out
```

When a row is contested or gets held, the ladder explains itself:

| tag | meaning |
|---|---|
| `[vote] <slug>: imdb:tt… (score N) via tmdb+imdb` | each candidate's vote total (printed only when >1 candidate, i.e. a real contest) |
| `[crew-ok] <slug>: imdb:tt… crew matches (Name, Name)` | moctale crew agrees with TMDB credits (decisive +6) |
| `[crew-veto] <slug>: imdb:tt… directors disjoint (… | …)` | crew contradicts — candidate rejected |
| `[crew-skip] <slug>: imdb:tt… no TMDB crew (abstain)` | one side missing — never blocks |
| `[cast] <slug>: imdb:tt… N shared cast (cap 3)` | cast overlap, corroboration only |
| `[cached] <slug>: tt… (0 requests)` | cache hit (only with `MOCTALE_LOG=full`) |
| `[cache-stale] <slug>: … - re-resolving` | cached id no longer matches the row |
| `[resolve] <slug>: imdb:tt… (score N, HIGH, tmdb+imdb)` | the winner and its confidence |
| `[tmdb-fallback] <slug>: tmdb:N (no IMDb id anywhere)` | shipped a TMDB id because no IMDb id exists |
| `[held-out] <slug>: <name> (<year>) - no proven id` | one row could not be proven |
| `[held-out-summary] 3/100 (3.0%): a; b; c` | the list-level tally (all when ≤10, else first 10) |
| `[retry] 429/403 for <path> - waiting Nms` | backoff on a worker/upstream blip |
| `[list] … returned no rows` / `>10% AND >=5 unresolvable` | list aborted, previous file kept |

**Verbose mode.** Set the repo variable `MOCTALE_LOG=full` (or run locally with
`MOCTALE_LOG=full node moctale.mjs`) to print one `[cached]` line per resolved-from-cache row
as well. Default is quiet so a 100-row list is ~3 lines instead of ~100.

## The two workflows

| workflow | trigger | what it does |
|---|---|---|
| `moctale.yml` | Clock DO (daily) / manual | `scripts/moctale.mjs` — read lists through the worker, resolve ids, write `data/moctale_*.json`, POST run records. No browser, no Turnstile. |
| `moctale-login.yml` | GitHub cron `17 3 */25 * *` / manual | `scripts/moctale-login.mjs` — starts the vendored solver **headed under xvfb** (headless cannot pass Turnstile), logs in inside a real browser, pushes the fresh `auth_token` to the worker KV. |

The scrape job never logs in and the login job never scrapes. They share only the token in KV.

## The vendored solver (`scripts/moctale-solver/`)

It is `sarperavci/CloudflareBypassForScraping` (MIT) copied into this repo with one local addition:
a `POST /login` route (`cf_bypasser/core/login.py` + `login()/_job_login()` in `bypasser.py` +
`LoginRequest/LoginResponse` in `models.py/routes.py`). Everything else is upstream. Vendoring
means CI needs no clone, no fork, no second repo. `NOTICE.md` there records the upstream commit
and the change; re-apply it if the copy is ever refreshed. Dependencies are **pinned** in
`server_requirements.txt` because the newest FastAPI's telemetry module raises a `TypeError` with
this uvicorn on Python 3.12.

### Why login is inside a browser

A Turnstile token cannot simply be POSTed: moctale's WAF rejects the login call from any
non-browser client. The solver first mints a token from a widget-only page for moctale's origin
(proven to pass on CI — `token len 730`), then runs the login `fetch` **from that same real page**
via CDP `Runtime.evaluate`, so the request carries the browser's cookies, UA and TLS. Result on CI:
`in-page login status: 200 | success: True` → a 40-char `auth_token` → pushed to KV.

## End-to-end, verified 2026-12-04/05 on real GitHub Actions

1. `moctale-login.yml` → solver token → in-page login `200` → KV has a fresh token.
2. `moctale.yml` → httpcloak → `/moctale-fetch` (worker injects cookie, fetches moctale) →
   `[moctale_lplcemng] success - 5 items` → `data/moctale_lplcemng.json` committed.
3. Worker `/catalog/movie/moctale_lplcemng.json` → Stremio `metas` with real `tt` ids.

## Troubleshooting

| symptom | cause | fix |
|---|---|---|
| `proxy 403 … "Just a moment"` | worker edge CF challenge on a datacenter IP | ensure httpcloak is installed (`scripts/package.json`) — a plain `fetch` path will hit it |
| `proxy 403 {"reason":"key"}` | `MOCTALE_PROXY_KEY` differs between worker and CI | set both sides to the same value (see proxy key) |
| `proxy 409` | no token in KV | run `moctale-login.yml` |
| login `500 … no auth cookie` | WAF rejected the login, or Turnstile not solved | check the solver is **headed under xvfb**; check pinned deps |
| `login attempt 1 error: fetch failed` | solver still booting | harmless (attempt 2 retries); readiness now waits for a JSON answer |
| `rail not found` | a rail name changed on moctale | update the dropdown list in `configure.js` + `MOCTALE_RAILS` |
| `>10% rows unresolvable` | systemic id-resolution gap | list aborts, previous file kept; inspect `[held-out]` |

## File map

| file | role |
|---|---|
| `scripts/moctale.mjs` | fetch + schedule merge + id wiring + writer + CLI |
| `scripts/moctale-ladder.mjs` | the id resolver (votes, gates, name matching) |
| `scripts/moctale-login.mjs` | CI login: solver → in-page login → push token to worker |
| `scripts/moctale-solver/` | vendored Turnstile solver + `/login` |
| `scripts/moctale.md` | this document |
| `src/config.js` | `moctale` config block, `parseMoctaleListLink`, id scheme |
| `src/routes.js` | `handleMoctaleLogin`, `handleMoctaleFetch` (proxy), catalog serving, dispatch |
| `src/status.js` / `src/configure.js` | status tab + the 6-section add-list dialog |
| `.github/workflows/moctale.yml` | daily scrape |
| `.github/workflows/moctale-login.yml` | ~25-day login refresh |
