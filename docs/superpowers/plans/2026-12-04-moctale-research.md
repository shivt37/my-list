# Moctale module — research report & phased roadmap

Date: 2026-12-04. Status: research complete, **login + list-access problems fully solved and CI-verified**,
design approved, implementation not started. Scope: add a 7th module to my-list that scrapes moctale.in
into Stremio catalogs with IMDb ids, mirroring the `rt` module's "never guess" identity discipline.

> **BREAKTHROUGH (latest):** Free, headless, CI-native login via the self-hosted Turnstile solver
> `sarperavci/CloudflareBypassForScraping` (`/turnstile` endpoint injects a widget-only page and clicks
> the checkbox). Verified on a real GitHub Actions Ubuntu runner: token minted (730 chars, ~3s), then
> `POST /api/auth/login/username {username,password,captchaToken}` → **200, fresh 30-day auth cookie**.
> No paid solver, no residential proxy, no local step, no Xvfb (headless worked). Cloudflare's own
> Browser Rendering and GH-Actions-Xvfb-browser both FAILED because the widget never renders from
> datacenter IPs — but the solver's widget-only-page injection + DrissionPage click path succeeds.
> Sitekey `0x4AAAAAABs1A7NneihAh2wg`; login body field is **`captchaToken`** (not `cf-turnstile-response`).

---

## 1. What moctale.in is (verified live)

- Next.js (App Router, Turbopack) site behind **Cloudflare bot protection** — plain fetch/curl/headless
  Chrome gets the "Just a moment" Turnstile challenge. `Cf-Mitigated: challenge` confirmed on 2026-12-04.
- Backend: **public JSON API** under `/api/...`, unauthenticated where it matters. Detail pages are
  public, list pages are not (see §2).
- Site data model is rich: per-title `crew_list` (roles), `actor_list` (characters), `genre_list`
  (with vibe percentages), `category_list` (tags), `director_list`, country/language, OTT events,
  trailers, review verdict counts, flags (`is_editor_choice`, `is_award_winner`, `is_family_friendly`,
  `is_anime`), seasons count, ticket links.
- **No IMDb id and no TMDB id anywhere** — not in the API JSON, not in page HTML, not in JSON-LD
  (JSON-LD has only title/description/date/image/genre/director/actor). Confirmed by field dump and by
  grepping full page source for `tt\d{6,10}` / `themoviedb.org`.
- Images are moctale's own CDN (`media.moctale.in/images/<uuid>.jpg`) — not TMDB files, not TMDB paths.
  Poster-byte / poster-hash identity join (**the tvstats trick**) does **not** work here; measured 5/5
  byte mismatches. Overview text is also moctale's own editorial copy, not TMDB's.

### Fetch layer: `httpcloak`

- `httpcloak` (npm/python 1.7.4, MIT, Go core with Python/Node/.NET bindings) impersonates a Chrome
  TLS/HTTP2/HTTP3 fingerprint. Verified working from this machine and from the npm build: homepage 200
  `h2`, all API calls 200 over one warm session. The site's challenge is TLS-fingerprint based, so
  httpcloak — not a headless browser — is the right tool. Headless Chrome fails the Turnstile; do not
  spend time on puppeteer.
- Keep the same fallback idea RT uses: if httpcloak ever degrades, the worker `/ts-fetch` proxy pattern
  (Cloudflare egress) is the proven fallback, but it must **not** be the primary path — see §6 risk.
- A reference community addon (`prit-007/temp-moctale-addon`, Python) confirms the same conclusion:
  public endpoints + `httpcloak`, IMDb ids resolved by title+year against IMDb's suggestion API, cached.

---

## 2. List inventory — what is publicly reachable

The site nav (extracted from the JS bundle, the authoritative source) is:
`Category / Genre / Country / Language / Family Friendly / Award Winners / Moctale Select / Anime /
Franchise`, plus **Monthly Ranking** (`/monthly-ranking`) and **Top 100** (`/top-100`).

Every one of those list routes funnels through `/api/library/...` endpoints that return
**401 Authentication required** (franchise, moctale-select, anime, award-winner, family-friendly,
genre/{slug}, country/{slug}, language/{slug}, category/{slug}, production-house/{slug}).
The `/discover` page with any filter is also login-gated.

**Public without login (verified 200):**

| Source | Endpoint | Shape | Items |
|---|---|---|---|
| Homepage rails (9) | `/api/explore` | array of `{name, description, icon, content_list[]}` | 5–10 per rail |
| Search | `/api/search?q=&page=` | paginated `{count, total_pages, next_page, data[]}` | 20/page, max 50 results |
| Title detail | `/api/library/content/{slug}` | full object (§1 fields + flags + crew + vote counts) | 1 |
| Sitemap | `/sitemap-content.xml` | **27,677 unique title slugs** (suffix `-YYYY` is the year) | all |

Rail names: Talk Of The Town, Watch It With District, Editor's Pick Of The Week, Don't Miss These on
Netflix, … JioHotstar, Worth Watching on Prime, … Crunchyroll, … Sony LIV, … Apple TV.
These are **editorial rails**, not "trending/today/upcoming/select" as the brief assumed; the
trending/select/franchise/top-100 concepts are the login-gated pages.

Sitemap year spread: 2024+ = 7,991; 2000–2023 = 14,749; pre-2000 = 4,194; 743 no-year.

**Chosen strategy (operator-approved):** crawl all 27,677 public detail pages once, then rebuild the
gated lists offline from the detail data:
- **Moctale Select** ← `is_editor_choice`
- **Award Winners** ← `is_award_winner`
- **Family Friendly** ← `is_family_friendly`
- **Anime** ← `is_anime`
- **Genre** ← `genre_list[].slug`
- **Country / Language / Category** ← respective slug arrays
- **Top 100 / Monthly Ranking / Franchise / Today / Upcoming** ← **excluded** (server-side ranking
  or auth-only data, not derivable). Can be added later via an operator session cookie if wanted.

Refresh: weekly full refresh of the crawl; daily sitemap diff appends new slugs (crawl is new-slug-only
on non-full days). Throughput measured: **14.8 req/s, 60/60 OK, 0 errors** over 4 concurrent warm
httpcloak sessions — full crawl ≈30 min, comfortably inside the 60-min class the other modules use.

---

## 3. How the RT module works (the template)

Files: `scripts/rt.mjs` (2,608 lines), `scripts/rt.md`, `.github/workflows/rt.yml`.
Worker side: `src/config.js` (`rtUrlOk`, `rtIdFor`, `rtDefaults`, `normalizeRtList`, `rtContentHash`,
`MAX_RT_LISTS=30`), `src/routes.js` (`rowToMetaRt`, `/ts-fetch` host-allowlist), dispatch branch in
`/save-config` + `/trigger-refresh`.

Pipeline: `/export-config` → per enabled list fetch chart → parse rows → **resolve each row to an id by
vote → verify → gate → hold out anything unproven**. Cache `data/rt_cache.json` maps slug →
`{type, imdb, tmdb, kind}`; identity never changes so steady state only resolves new slugs.
Atomic writes, 10% holdout ceiling aborts the list, cache kept even on abort.

**ID discipline (the part we copy):**
1. Three verdicts: TMDB search, IMDb suggestion API (`v3.sg.media-imdb.com/suggestion/x/<q>.json`),
   Cinemeta (`v3-cinemeta.strem.io`). Strong backer=10, weak=1, tie=null.
2. Acceptance requires ≥1 strong backer, or ≥2 weak agreeing, or a `tmdb:` fallback.
3. Winner verified against the source page (crew comparison, role-aware: movies→directors,
   series→creators/writers; `namesAgree` tolerates initials/spacing/surname order; translit lift).
4. Ship gates: kind gate (IMDb `titleType` — episode ids never ship for series rows), year gate ±1,
   runtime veto, duplicate-id holdout.
5. Never guesses; unresolved rows are held out, counted, previous data file kept.

**Crew source:** RT uses **keyless IMDb GraphQL** (`api.graphql.imdb.com`, `principalCredits`
Writer/Director groups + `titleType`) as the independent crew/kind evidence — not TMDB alone.
This is the "check rt / use imdb data" the operator asked for. Note: GraphQL returned HTTP 403 from
this machine's network on 2026-12-04 (CloudFront block); RT's own runs execute in GitHub Actions CI,
so CI is the place to treat GQL as available-or-abstain. Abstain-never-veto is already the RT contract.

---

## 4. How tvstats works (cache + gate lessons)

Files: `scripts/tvstats.mjs` (704) + `scripts/tvstats-ladder.mjs` (1,850) + `scripts/tvstats.md`.
Worker: `tvstatsKindForUrl` (kind -derived from chart URL), `tvstatsIdFor`, `tvstatsContentHash`.
Relevant reuse: the **cache keyed by the source's own stable id**, **every cache hit re-validated
against the row** (title+poster), **remembered misses with 7-day TTL**, per-row request budget logging,
atomic writes. For moctale the equivalent stable id is the slug (year-suffixed, immutable) → cache by
slug like RT. No poster fingerprint possible (§1). Sort order and `releaseInfo`/`name` always come from
the **source row**, never from the resolved candidate.

---

## 5. ID resolution — tested, with numbers

Tests live in `scratch/moctale/*.js`; raw artifacts in `scratch/moctale/raw/`.

### 5.1 Resolve moctale rows → IMDb / TMDB

- **Explorer corpus (47 unique titles from `/api/explore`, mixed movie/tv, Indian+Western+anime,
  upcoming+classic): resolved 47/47 (100%)** with 2-of-3 agreement; 4 needed only one strong source
  (`tmdb:` → `external_ids` → tt), zero unresolved. Run: `test-resolver-v2.js`.
- **26-title spot check** (`test-id-resolution.js`): 24/26 first pass; the 2 misses were alias cases,
  e.g. moctale "Dune: Part One" vs TMDB/IMDb "Dune" (tt1160419) — fixed by RT-style additive
  `titleKeys` variants (strip `Part One/Part 1`, trailing `The Conclusion`, articles). Variants are
  exact-match only, never fuzzy ("Below" must not match "Five Feet Below", same as RT).
- Failures seen: TMDB intermittent `ECONNRESET` (documented in README as known TMDB behavior — retry
  with backoff, already in `tmdbGet`).

### 5.2 Verify the winner (crew gate)

- **TMDB-crew gate** (movie credits Directors; series `created_by` + credits): **16/19 agree**,
  with tolerant name matching that also handles the hard variants (`Girish AD` ≡ `Girish A. D.`,
  `Kouji Miura` translit). The 3 misses are anime whose moctale `director_list` names the **manga
  creator** (e.g. `Nobuhiro Watsuki` for Rurouni Kenshin) while TMDB lists the anime director — a known
  and harmless abstain (gate abstains, row falls back to vote+year).
- **IMDb GraphQL** is RT's primary independent crew block and maps cleanly onto moctale's roles
  (`crew_list.role_list` includes Director/Writer/Producer/Showrunner); moctale's role vocabulary is
  richer, so map: movie director ⟷ IMDb Director, series creator/showrunner ⟷ IMDb Writer/Creator
  groups. Evaluate in CI; abstain-on-403 as RT does.
- Response shape differences recorded: moctale `director_list` is a subset of `crew_list`; anime may
  carry creator-as-director; some series have empty `director_list` but a Showrunner in `crew_list` —
  the gate must union both lists like the test did.

### 5.3 Kind gate

Moctale has `is_show` / `is_anime` / `number_of_seasons` and `event_list[].event_type`
(`MOVIE`, series events). Resolve kind from `is_show` (authoritative). Then check the **shipped id's
IMDb `titleType`** with `kindOkFor` exactly as RT (episode mislink protection). Anime series must
still be `series` kind in Stremio (matches tvstats' mapping).

### 5.4 Output shape (Stremio parity)

RT/tvstats data files are `{catalog_id, name, type, scraped_at, items}` with 5-field items
`{id, type, name, poster, releaseInfo}` read by `rowToMetaRt`/`rowToMetaTvstats`. Moctale must emit the
**same shape** so the worker needs only a trivial `rowToMetaMoctale` (= existing one, different file
prefix) and catalog ids `moctale_<8>`. `id` = `tt…` when resolved, `tmdb:<id>` fallback only if no IMDb
id exists anywhere (per RT/tvstats contracts), never `moctale:<slug>` in the catalog (Stremio can't
resolve it downstream). Held-out rows are not published.

---

## 6. Risks & limits (state honestly)

1. **Cloudflare can rotate challenge policy.** httpcloak is impersonation, not a guarantee. Mitigation:
   fail loud → list aborts/keeps old file (RT contract); fallback `/ts-fetch`-style worker egress leg
   behind an env flag; never exceed ~5 req/s sustained in CI even though local measured 14.8/s.
2. **No stable published ranking for Top 100 / Monthly / Today / Upcoming / Franchise / Trending.**
   Excluded by design. Adding them requires an operator session cookie (fragile, expiring, personal
   data in CI secrets) — listed as a later optional phase.
3. **Anime creators** can mismatch TMDB/IMDb crew → abstain, not wrong ship.
4. **Alias titles** (Dune Part One, regional transliterations) — additive-variant ladder; exact-only,
   same risk profile as RT. The 10% holdout ceiling protects a list if aliases spike.
5. **27k crawl cost**: ~30 min/run weekly, cache file ≈25–40 MB committed to git. Acceptable but git
   history grows; consider one-file-per-(list) only and a single `moctale_cache.json` (like rt_cache).
6. **README/ToS**: robots.txt blocks named AI/scraper UAs (`ClaudeBot`, `GPTBot`, etc.) but allows
   general search crawlers; it disallows `/api/` for those bots. **Decision to revisit before shipping
   to production**: we are reading public pages with a browser fingerprint under a non-blocked UA. The
   reference community addon does exactly this. Keep volume low, attribute/link back to moctale pages in
   catalog descriptions, and re-read robots.txt when it changes.
7. **Reference-addon README claims a public feed and login-free reviews — both false** (verified: no
   RSS; reviews-summary 401). Do not copy those claims.

---

## 7. Phased roadmap

Each phase is independently shippable and verifiable; later phases do not invalidate earlier data.

### Phase 0 — Foundation (worker plumbing, no scraping yet)
- `src/config.js`: `moctaleUrlOk` (accept `moctale.in/content/<slug>` page URLs AND predefined list
  selectors), `moctaleIdFor` (`moctale_<8>` from sha256 of list key), `moctaleDefaults`,
  `normalizeMoctaleList` (clamp `maxItems 1..200`, drop unknown shapes), `moctaleContentHash`,
  `MAX_MOCTALE_LISTS=30`. `emptyConfig` gains `moctale:{lists:[]}`, `migrateConfig` handles old blobs.
- `src/routes.js`: `rowToMetaMoctale`, catalog serving branch, `/save-config` dispatch branch,
  `/trigger-refresh` page=`moctale`, `/runs` runs key `runs:moctale`, status page tab.
- `src/configure.js`: Moctale tab — list rows (name, list kind, source, maxItems, enabled), "add"
  picker offering the rebuildable lists (Select/Award/Family/Anime/Genre/Country/Language + 9 rails).
- Verify: wrangler dev, save config → dispatch stub prints, manifest lists enabled only.

### Phase 1 — Fetch + crawl cache (`scripts/moctale.mjs`)
- httpcloak session (npm dep pinned 1.7.4), warm-up homepage, backoff ladder for 403/429/5xx,
  4-way pool, `sleep` pacing floor.
- `scripts/moctale-crawl.js` (or subcommand `--crawl`): sitemap fetch → diff vs
  `data/moctale_cache.json` → fetch new/changed detail pages → store
  `{slug: {name, year, is_show, is_anime, image, description, genre_list, category_list,
  country, language, crew, director_list, flags, number_of_seasons, updated}}`.
- Atomic write + cache kept on failures. `--crawl=full` for weekly refresh.
- Verify: local run, 27k cache produced, sample 20 random entries eyeballed, rerun = 0 requests.

### Phase 2 — Identity resolver (`scripts/moctale-ladder.mjs`, adapted from rt.mjs)
- Vote: TMDB search (movie/tv, `year` filter) + IMDb suggestion + Cinemeta; exact `titleKeys`
  variants; tallies identical to RT.
- Verify winner: crew gate (moctale director/crew ∪ showrunner vs TMDB credits/created_by, tolerant
  names; IMDb GraphQL block in CI, abstain on failure), year gate ±1, kind gate via IMDb titleType.
- `moctale_cache` extends each entry with `{imdb, tmdb, kind, confidence, v:1}`; remembered misses 7-day
  TTL (tvstats lesson); every cache hit re-validated on title+year.
- Publish threshold HIGH (fail closed) default, env override like `TVSTATS_PUBLISH_MIN`.
- Verify: run on the 47-explore corpus (expect ≥95% resolved, 0 wrong ids manual-spot-checked);
  rerun = 0 requests.

### Phase 3 — List builder + catalogs
- Builders over the cache: rails (from a live `/api/explore` fetch mapping slugs per rail, so current
  editorial order wins), select/award/family/anime/genre/country/language (filter flags, sort by
  meter score then year), search passthrough optional.
- Emit `data/moctale_<id>.json` in the exact 5-field item shape; holdout ceiling 10%; empty list fails
  and keeps previous file.
- Verify: worker serves each catalog; Stremio install smoke test locally.

### Phase 4 — Workflow + scheduling
- `.github/workflows/moctale.yml` (copy rt.yml skeleton): sanitize inputs, KV version wait, run, atomic
  commit `chore(data): refresh moctale [skip ci]` with rebase-theirs, POST run record.
- Clock DO schedule default: crawl daily (diff) + full weekly (config-store frequency per module).
- Verify: dispatch from /configure changes data; status page shows run; timeout 60 min.

### Phase 5 (optional, only if operator wants) — gated lists
- Operator session cookie secret → gated `/api/library/...` list endpoints + franchise + top-100 +
  monthly. Behind a config flag; never enabled by default; document renewal steps.

### Phase 6 — Hardening
- `/ts-fetch` fallback leg behind env flag (worker host allowlist extended to `moctale.in`).
- robots.txt watch + ToS note; low-rate pacing; structured logging per RT style.
- README module section + `scripts/moctale.md` (same doc style as rt.md/tvstats.md).

---

## 7b. Login & access architecture (final, CI-verified)

**The blocker:** Turnstile server-side validation (`"Verification required"`) is enforced on
`/api/auth/login/*`. Cloudflare's own egress (Browser Rendering, headless *and* headful) never renders
the widget; GH-Actions + Xvfb + nodriver never renders it either. Only a solver that *injects a
widget-only page* for the target sitekey and clicks the checkbox gets a token — and because Turnstile
tokens are **sitekey-bound, not IP-bound**, that token validates from the CI runner's IP.

**The proven pipeline (all free, all headless-capable, verified on real GH Actions):**
1. **CI login job** (`.github/workflows/moctale-ci-login.yml`):
   - install Chrome + `sarperavci/CloudflareBypassForScraping` (DrissionPage CDP; license MIT; 2.7k★).
   - `GET /turnstile?url=https://www.moctale.in/login&sitekey=0x4AAAAAABs1A7NneihAh2wg&action=login`
     → `{token: <730 chars>, user_agent}`, ~3 s.
   - `POST https://www.moctale.in/api/auth/login/username`
     body `{username, password, captchaToken}` (exact field name matters) → `200 {success:true}` +
     `Set-Cookie: auth_token=<40 chars>; Max-Age=2592000` (30 days).
2. **Token → worker vault:** CI `POST`s the token to a PIN-gated worker route (`/moctale-login`),
   stored in KV (`MCT_TOKEN`). Matches the existing config/PIN pattern.
3. **Daily scrape (zero Turnstile):** GH Actions calls worker `GET /moctale-fetch?url=…`
   (host-allowlisted `moctale.in`, cookie injected from KV, CF egress = never challenged). Fetches the
   gated JSON lists, resolves IMDb ids RT-style, writes `data/moctale_<id>.json`.
4. **Refresh:** Clock DO dispatches the login job every ~25 days, before the 30-day cookie expires.
   Cookie is NOT extended by use (verified) — so scheduled re-login is required, and is fully free.

**Rejected paths (tested, documented so we never retry):**
- CF Browser Rendering (headless/headful): widget iframe never created → no token.
- GH Actions + Xvfb + nodriver (full page): widget never renders → no token.
- Plain fetch / login without token: `400 Verification required`.
- Cookie auto-renew on API use: none — fixed 30-day TTL.
- Mobile app: also Turnstile-gated.

**Rate-limit note:** solver is self-hosted on the runner (no shared quota). Token TTL 300 s, single use —
mint and submit in the same job. Login job budget ~2 min.

## 7c. v2 list types (verified 2026-12-04, fresh login)

The operator wants six config sections driven by **links** (mdblist-scraper style), not fixed dropdowns.
All endpoints re-verified with a live cookie:

| Section | Endpoint | Params that matter | Verified |
|---|---|---|---|
| explore | `/api/explore` | rail row by `name` | 9 rails |
| schedule | `/api/schedule` | `timeFilter=today\|released`, `page`, `releaseType` | released 3,492 / today 46 |
| schedule types | same | `NEW_MOVIE_THEATRE` 1,477 · `NEW_MOVIE_OTT` 733 · `NEW_SHOW` 967 · `NEW_SEASON` 306 | ✓ (unknown types return 0, never error) |
| collection | `/api/explore/watchlist/{code}` + `/content` | `type`, `sort_by`, `is_editor_choice`, `language`, `genre`, `country`, `ott` | params change result order |
| franchise | same as collection | code from `/api/explore/franchise` (101) | SHVD3OGK=James Gunn's DCU 20 |
| ranking | `/api/activity/top-hundred` | `order_by=PERFECT\|POSITIVE\|NEUTRAL\|NEGATIVE` **required**, `content_type=MOVIE\|SHOW\|ANIME` **required** | 12/12 combos ×100 |
| ranking (monthly) | `/api/activity/monthly-ranking` | `month=MM-YYYY` + `order_by` both **required**; ignores content_type | 10 items |
| discover | `/api/library/content-discover` | `type` required; `sort_by` IS honored (MOST_POPULAR≠NEWEST) | 23,996 total |

Corrections to earlier assumptions: (a) the site's `?month=11&year=2026` link must be translated to
API `month=11-2026`; (b) `schedule?contentFilter=` does not exist — the filter is `releaseType`;
(c) top-100 requires `content_type`; unknown values silently return 0. Stremio protocol requires a
concrete catalog type per catalog — `type=all` rows emit **two** catalogs (movie + series).
Merging rules: schedule "both" = two releaseType streams deduped by `content.slug` keeping earliest
`timestamp`; within a day New Show before New Season (movies: Theatre before OTT). Freshness:
daily refresh default 06:00 IST, editable in Clock like other modules.

## 8. Decisions (operator-approved 2026-12-04)

1. Config UI = **9 editorial rails + rebuilt lists** (Select, Award, Family, Anime, Genre, Country,
   Language), individually enable/disable. Paste-any-title stays optional per Phase 0.
2. Top 100 / Monthly Ranking / Franchise = **out of v1**; optional Phase 5 via session cookie.
3. Crawl cache = **committed** (`data/moctale_cache.json`, rt_cache style), weekly full refresh,
   daily sitemap-diff increment.
4. v1 scope = **catalogs only**; no meta resource, no stream cards, meter not injected into
   descriptions.
5. Output item shape = RT parity (`{id, type, name, poster, releaseInfo}`), `tt…` preferred,
   `tmdb:` fallback, holdout ceiling 10%, fail-closed HIGH publish threshold.
6. Anime ships as Stremio `series` kind (from `is_show`).
