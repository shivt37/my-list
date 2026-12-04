# Moctale Module Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a 7th my-list module that turns logged-in moctale.in lists into Stremio catalogs with IMDb ids, using a free headless CI login (self-hosted Turnstile solver) and a worker-proxied cookie fetch — all verified end-to-end in scratch.

**Architecture:** Cloudflare Worker holds the moctale `auth_token` in KV (refreshed by a scheduled CI login job) and proxies moctale API reads via `/moctale-fetch` (CF egress is never challenged). A daily GH Actions job fetches the gated lists through that proxy, resolves each title to an IMDb id RT-style (2-of-3 vote + crew/kind gates), and writes `data/moctale_<id>.json`. The worker serves those catalogs like the rt/tvstats modules.

**Tech Stack:** Node builtins-only `.mjs` scripts (no deps, like rt.mjs), Cloudflare Worker (ES modules), GitHub Actions Ubuntu + Chrome + `sarperavci/CloudflareBypassForScraping` (Python, MIT), TMDB API + IMDb suggestion + Cinemeta for id resolution.

## Global Constraints

- Scripts import **node builtins only** (no npm deps) — mirrors `scripts/rt.mjs`.
- Catalog ids are permanent: `moctale_<8 lowercase-alnum chars>` derived from sha256 of the list key (same scheme as `rtIdFor`/`tvstatsIdFor`).
- Data files: `data/moctale_<8>.json`, shape `{catalog_id, name, type, scraped_at, items}`; items are 5-field `{id, type, name, poster, releaseInfo}` read by the worker's row→meta mapper.
- **Never guess ids**: unresolved rows are held out; >10% holdout aborts the list and keeps the previous file; atomic writes (temp + rename).
- Login body field is exactly **`captchaToken`**; sitekey is **`0x4AAAAAABs1A7NneihAh2wg`**; token from `GET /turnstile?url=…/login&sitekey=…&action=login`.
- `auth_token` cookie TTL is 30 days and is **not** extended by use → re-login job must run before expiry (~25 days).
- `MAX_MOCTALE_LISTS = 30`; `maxItems` clamped 1..200; `enabled` default true.
- Worker `/moctale-fetch` host-allowlist: only `moctale.in` / `www.moctale.in`, https only (never an open proxy).
- Windows dev shell is old PowerShell for repo commands; CI uses bash. Commit only when a task's tests pass.

---

### Task 1: Worker config — moctale block, ids, normalize, migrate

**Files:**
- Modify: `src/config.js` (add after the RT section, near line 323)
- Test: `src/config.test.mjs` (new; run with `node --test`)

**Interfaces:**
- Produces: `moctaleIdFor(key) -> "moctale_xxxxxxxx"`, `moctaleDefaults() -> list[]`, `MAX_MOCTALE_LISTS`, `normalizeMoctaleList(raw) -> list|null`, `migrateMoctale(raw) -> list[]`, `moctaleContentHash(list) -> string`. `emptyConfig()` and `migrateConfig()` include `moctale:{lists:[]}`.
- Consumes: existing `RANDOM_ID_CHARS`, `createHash` import.

- [ ] **Step 1: Write the failing test**

```js
// src/config.test.mjs
import test from "node:test";
import assert from "node:assert";
import { moctaleIdFor, normalizeMoctaleList, migrateMoctale, moctaleContentHash, MAX_MOCTALE_LISTS, emptyConfig } from "./config.js";

test("moctaleIdFor is stable and correctly shaped", () => {
  const id = moctaleIdFor("rails:editor-pick");
  assert.match(id, /^moctale_[a-z0-9]{8}$/);
  assert.equal(id, moctaleIdFor("rails:editor-pick"));
});

test("normalizeMoctaleList clamps and rejects bad shapes", () => {
  const l = normalizeMoctaleList({ id: "moctale_abc12345", name: "Select", kind: "discover", source: "is_editor_choice", type: "movie", maxItems: 9999 });
  assert.equal(l.maxItems, 200);
  assert.equal(l.enabled, true);
  assert.equal(normalizeMoctaleList({ kind: "nope" }), null);
});

test("migrateMoctale caps list count and emptyConfig has moctale", () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ id: `moctale_${"aaaaaaaa".slice(0, 7)}${i % 10}`, name: "x" + i, kind: "top100", type: "movie" }));
  assert.equal(migrateMoctale({ moctale: { lists: many } }).length, MAX_MOCTALE_LISTS);
  assert.deepEqual(emptyConfig().moctale, { lists: [] });
});

test("content hash ignores name", () => {
  const a = { kind: "top100", type: "movie", source: "", maxItems: 100, enabled: true, name: "A" };
  const b = { ...a, name: "B" };
  assert.equal(moctaleContentHash(a), moctaleContentHash(b));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test src/config.test.mjs`
Expected: FAIL — `moctaleIdFor is not a function` (or import error).

- [ ] **Step 3: Implement**

Add to `src/config.js` (mirror the RT block):

```js
// Moctale lists. Kinds: rails | top100 | monthly | franchise | discover.
// `source` is the moctale-side selector (rail name, franchise code, or the
// discover filter string like "is_editor_choice=true"). `type` is movie|series.
export function moctaleIdFor(key) {
  const seed = key || Math.random().toString(36).slice(2);
  const hex = createHash("sha256").update(seed).digest("hex").slice(0, 8);
  let out = "";
  for (let i = 0; i < 8; i++) out += RANDOM_ID_CHARS[parseInt(hex[i], 16) % RANDOM_ID_CHARS.length];
  return "moctale_" + out;
}
export const MAX_MOCTALE_LISTS = 30;
const MOCTALE_KINDS = new Set(["rails", "top100", "monthly", "franchise", "discover"]);
const SANE_MOCTALE_ID = /^moctale_[a-z0-9]{8}$/;

export function normalizeMoctaleList(raw) {
  if (!raw || typeof raw !== "object") return null;
  const kind = MOCTALE_KINDS.has(raw.kind) ? raw.kind : null;
  if (!kind) return null;
  const type = raw.type === "series" ? "series" : raw.type === "movie" ? "movie" : null;
  if (!type) return null;
  const source = String(raw.source || "").slice(0, 500);
  return {
    id: typeof raw.id === "string" && SANE_MOCTALE_ID.test(raw.id) ? raw.id : moctaleIdFor(`${kind}:${source}:${type}`),
    name: String(raw.name || "").trim().slice(0, 200) || "Untitled",
    kind,
    source,
    type,
    maxItems: Number.isFinite(raw.maxItems) ? Math.min(200, Math.max(1, Math.floor(raw.maxItems))) : 100,
    enabled: raw.enabled !== false,
  };
}
export function migrateMoctale(raw) {
  const rawLists = Array.isArray(raw?.moctale?.lists) ? raw.moctale.lists : [];
  return rawLists.map(normalizeMoctaleList).filter(Boolean).slice(0, MAX_MOCTALE_LISTS);
}
export function moctaleContentHash(list) {
  return createHash("sha256")
    .update([list.kind, list.source, list.type, list.maxItems, list.enabled ? 1 : 0].join(" "))
    .digest("hex").slice(0, 16);
}
export function moctaleDefaults() { return []; }
```

In `emptyConfig()` add `moctale: { lists: [] }`. In `migrateConfig` add a `moctale` field via `migrateMoctale`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test src/config.test.mjs`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/config.js src/config.test.mjs
git commit -m "feat(moctale): config block, id scheme, normalize/migrate"
```

---

### Task 2: Worker KV token vault — PIN-gated `/moctale-login` + `/moctale-fetch` proxy

**Files:**
- Modify: `src/routes.js` (add handlers near `handleTsFetch`, line ~729)
- Modify: `src/index.js` (route them; import them in line 14)
- Modify: `src/auth.js` (`isPublic` allowlist: add `/moctale-fetch` as machine endpoint; `/moctale-login` stays PIN-gated)
- Test: `src/moctale.test.mjs` (new)

**Interfaces:**
- Produces: `handleMoctaleLogin(env, request)` (POST, PIN) stores `{token, setAt}` in KV key `"moctale:token"`; `handleMoctaleFetch(env, request)` (GET, public, host-allowlisted) forwards with `Cookie: auth_token=<kv token>`.
- Consumes: `checkSession`/PIN gate from `auth.js`, `env.STORE`.

- [ ] **Step 1: Write the failing test**

```js
// src/moctale.test.mjs — pure-logic test of the allowlist + body parse
import test from "node:test";
import assert from "node:assert";
import { moctaleHostAllowed, parseMoctaleLoginBody } from "./routes.js";

test("only moctale.in hosts allowed", () => {
  assert.equal(moctaleHostAllowed("https://www.moctale.in/api/explore"), true);
  assert.equal(moctaleHostAllowed("https://moctale.in/"), true);
  assert.equal(moctaleHostAllowed("https://evil.com/"), false);
  assert.equal(moctaleHostAllowed("http://www.moctale.in/"), false);
});

test("login body must carry token", () => {
  assert.equal(parseMoctaleLoginBody('{"token":"abc"}').token, "abc");
  assert.throws(() => parseMoctaleLoginBody('{"nope":1}'));
  assert.throws(() => parseMoctaleLoginBody("not json"));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test src/moctale.test.mjs`
Expected: FAIL — `moctaleHostAllowed is not a function`.

- [ ] **Step 3: Implement**

In `src/routes.js`:

```js
export function moctaleHostAllowed(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ""));
    return u.protocol === "https:" && (u.hostname === "moctale.in" || u.hostname === "www.moctale.in");
  } catch { return false; }
}
export function parseMoctaleLoginBody(text) {
  const b = JSON.parse(text);
  if (!b || typeof b.token !== "string" || !b.token) throw new Error("token required");
  return { token: b.token.slice(0, 256) };
}
export async function handleMoctaleLogin(env, request) {
  let parsed;
  try { parsed = parseMoctaleLoginBody(await request.text()); }
  catch { return json({ error: "Invalid body." }, 400); }
  await env.STORE.put("moctale:token", JSON.stringify({ token: parsed.token, setAt: Date.now() }));
  return json({ ok: true });
}
export async function handleMoctaleFetch(env, request) {
  const raw = new URL(request.url).searchParams.get("url");
  if (!moctaleHostAllowed(raw)) return json({ error: "Only https://moctale.in URLs accepted." }, 400);
  const stored = await env.STORE.get("moctale:token", "json");
  const headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    Accept: "application/json, text/html, */*", "Accept-Language": "en-US,en;q=0.9",
    Referer: "https://www.moctale.in/", Origin: "https://www.moctale.in",
  };
  if (stored?.token) headers.Cookie = `auth_token=${stored.token}`;
  const r = await fetch(raw, { headers, signal: AbortSignal.timeout(60000) });
  return new Response(await r.text(), { status: r.status, headers: { "content-type": r.headers.get("content-type") || "application/json" } });
}
```

In `src/index.js` add:
```js
if (pathname === "/moctale-fetch") return handleMoctaleFetch(env, request);
if (pathname === "/moctale-login" && request.method === "POST") {
  if (isAuthEnabled(env) && !(await checkSession(env, request))) return json({ error: "PIN required." }, 401);
  return handleMoctaleLogin(env, request);
}
```
Add `/moctale-fetch` to `isPublic` in `src/auth.js`. `/moctale-login` stays auth-gated (respects `AUTH_ENABLED`).

- [ ] **Step 4: Run test + smoke**

Run: `node --test src/moctale.test.mjs`
Expected: PASS (2 tests).
Run: `npx wrangler dev src/index.js` then `curl "http://127.0.0.1:8787/moctale-fetch?url=https://evil.com"` → `400`. Ctrl-C.

- [ ] **Step 5: Commit**

```bash
git add src/routes.js src/index.js src/auth.js src/moctale.test.mjs
git commit -m "feat(moctale): KV token vault + host-allowlisted fetch proxy"
```

---

### Task 3: Worker — manifest, catalog serving, dispatch, status tab

**Files:**
- Modify: `src/routes.js` (`buildManifest` + `rowToMetaMoctale` + catalog branch + dispatch branches near line 523)
- Modify: `src/config.js` (`moctaleCatalogId` helper if needed)
- Modify: `src/schedule.js` (`SCHEDULE_MODULES` += `"moctale"`)
- Modify: `src/configure.js` (Moctale tab — list rows + add picker)

**Interfaces:**
- Consumes: `cfg.moctale.lists`, `moctaleContentHash`.
- Produces: manifest `catalogs` entries for enabled moctale lists; `/catalog/<type>/<moctale_id>.json` serves `data/moctale_*.json` sliced 100; dispatch to `moctale.yml` on save/refresh; status page module name `moctale`.

- [ ] **Step 1: Add manifest + serving**

In `buildManifest`, after `rtCatalogs`:
```js
const moctaleCatalogs = cfg.moctale.lists
  .filter((l) => l.enabled)
  .map((l) => ({ name: l.name, id: l.id, type: l.type, extra: [{ name: "skip", isRequired: false }] }));
```
Add `...moctaleCatalogs` to the `catalogs` array.

In `handleCatalog`, mirror the rt branch: find `cfg.moctale.lists.find((l) => l.id === catalogId)`; if found, fetch `data/moctale_<id>.json` from the Pages origin and map rows with `rowToMetaMoctale(row)` (identical 5-field mapper to `rowToMetaRt` — `id/name/poster/releaseInfo`, `type` added per catalog type).

- [ ] **Step 2: Add dispatch + schedule + status**

Add `export const MOCTALE_WORKFLOW = "moctale.yml";` to `routes.js`. In `/save-config`, after the tvstats branch, compute `moctaleAddedOrChanged` / `moctaleRemoved` using `moctaleContentHash`, dispatch generate/delete to `MOCTALE_WORKFLOW`. In `/trigger-refresh` accept `page === "moctale"`. Add `"moctale"` to `SCHEDULE_MODULES` in `schedule.js`. Add `runsKeyFor` mapping `moctale_` → `"runs:moctale"` (config.js) and a status-page tab.

- [ ] **Step 3: Configure UI tab**

In `src/configure.js` add a Moctale tab mirroring the RT tab: rows of `{name, kind, source, type, maxItems, enabled}` with an add-picker offering: 9 rails, Top 100 (movie/series), Monthly Ranking, and a franchise code input, and a discover-filter builder (`is_editor_choice` / `show_anime=ONLY` / `is_award_winner` / `is_family_friendly` / `genre=` / `language=` / `country=`). Remember: it is a template literal — no backticks/`${` inside, use `[0-9]` not `\d`.

- [ ] **Step 4: Smoke test**

Run: `npx wrangler dev src/index.js` (with `AUTH_ENABLED=false`), save a config with one moctale list via `/save-config`, confirm `GET /manifest.json` shows it and `GET /catalog/movie/<id>.json` returns `{metas:[]}` before data exists. Ctrl-C.

- [ ] **Step 5: Commit**

```bash
git add src/routes.js src/config.js src/schedule.js src/configure.js
git commit -m "feat(moctale): manifest, catalog serving, dispatch, status, config UI"
```

---

### Task 4: Resolver — `scripts/moctale-ladder.mjs` (RT port, builtins only)

**Files:**
- Create: `scripts/moctale-ladder.mjs`
- Test: `scripts/moctale-ladder.test.mjs`

**Interfaces:**
- Produces: `resolveRow(row, ctx) -> {imdb, tmdb, kind, confidence}` or `null`; helpers `normTitle(s)`, `titleKeys(t)`, `namesAgree(a,b)`, `kindOkFor(type, kind)`.
- Consumes: `ctx.tmdbGet(path, params)`, `ctx.imdbSuggest(q)`, `ctx.cinemeta(type, q)` (all injectable for offline tests).

- [ ] **Step 1: Write the failing test (offline, injected fetchers)**

```js
// scripts/moctale-ladder.test.mjs
import test from "node:test";
import assert from "node:assert";
import { normTitle, titleKeys, namesAgree, kindOkFor, resolveRow } from "./moctale-ladder.mjs";

test("normalization is exact, additive variants", () => {
  assert.equal(normTitle("Dune: Part One"), "dune part one");
  assert(titleKeys("Dune: Part One").includes("dune"));
  assert(!titleKeys("Below").some((k) => k === "five feet below"));
});

test("namesAgree tolerates initials/spacing", () => {
  assert(namesAgree("Girish AD", "Girish A. D."));
  assert(!namesAgree("Akira Kurosawa", "Takashi Yamazaki"));
});

test("kindOkFor blocks episode-vs-series", () => {
  assert(kindOkFor("series", "tvSeries"));
  assert(!kindOkFor("series", "movie"));
  assert(kindOkFor("series", "")); // abstain
});

test("resolveRow needs agreement; lone tmdb -> fallback", async () => {
  const ctx = {
    imdbSuggest: async () => [{ id: "tt1", title: "Dune: Part One", year: 2021, kind: "movie" }],
    cinemeta: async () => [{ id: "tt1", name: "Dune", year: 2021 }],
    tmdbGet: async () => ({ results: [{ id: 438631, title: "Dune", release_date: "2021-09-15" }] }),
  };
  const r = await resolveRow({ name: "Dune: Part One", year: 2021, is_show: false }, ctx);
  assert.equal(r.imdb || r.tmdb, "tt1");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/moctale-ladder.test.mjs`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Port from `scripts/rt.mjs`: `normRtTitle`→`normTitle` (identical rules), `titleKeys` (add `part one/part 1/the conclusion` strip variants), `namesAgree`/`namesAgreeTranslit`, `kindOkFor`. `resolveRow`:
1. TMDB search movie/tv with `year` → convert via `/external_ids` for imdb.
2. IMDb suggestion exact title+year (+kind).
3. Cinemeta exact title+year.
4. Weighted vote (strong=10/weak=1, tie=null); accept ≥1 strong or ≥2 weak or lone `tmdb:`.
5. Gates: year ±1, kind via `kindOkFor` on shipped id's IMDb `titleType` (optional GraphQL, abstain on failure). Return `{imdb, tmdb, kind, confidence}`; HIGH only when fingerprint/vote strong + gates pass.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/moctale-ladder.test.mjs`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/moctale-ladder.mjs scripts/moctale-ladder.test.mjs
git commit -m "feat(moctale): RT-style id resolver with exact-variant matching"
```

---

### Task 5: List fetcher + cache — `scripts/moctale.mjs`

**Files:**
- Create: `scripts/moctale.mjs`
- Create: `scripts/moctale.md` (doc, mirror rt.md structure)
- Test: covered by dry-run against live proxy + a `--selftest` offline parse of fixture JSON in `scratch/moctale/raw/`.

**Interfaces:**
- Consumes: `WORKER_ORIGIN` (proxy + config + runs), `TMDB_READ_ACCESS_TOKEN`, `ctx` for the ladder.
- Produces: `fetchList(list, ctx) -> rows[]` for each kind:
  - `rails`: `GET /api/explore` → flatten `content_list`, filter by `type`, slice maxItems.
  - `top100`: `GET /api/activity/top-hundred?order_by=PERFECT&content_type=MOVIE|SHOW`.
  - `monthly`: `GET /api/activity/monthly-ranking?month=MM-YYYY&order_by=PERFECT`.
  - `franchise`: `GET /api/explore/watchlist/<code>/content?page=N`.
  - `discover`: `GET /api/library/content-discover?page=N&<source>&type=MOVIE|SHOW`.
  All via `${WORKER_ORIGIN}/moctale-fetch?url=<encoded>`.
  Cache: `data/moctale_cache.json` maps slug → `{imdb,tmdb,kind,title,year,v:1}`; every hit re-validated on title+year; misses remembered 7 days.

- [ ] **Step 1: Write the fetch + cache skeleton with `--selftest`**

```js
// scripts/moctale.mjs (skeleton; full port of rt.mjs wiring)
export async function proxyJson(pathAndQuery, origin) {
  const url = `${origin}/moctale-fetch?url=${encodeURIComponent("https://www.moctale.in" + pathAndQuery)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`proxy ${res.status} for ${pathAndQuery}`);
  return res.json();
}
export async function fetchRows(list, origin) {
  if (list.kind === "rails") { const rows = await proxyJson("/api/explore", origin); return rows.flatMap((r) => r.content_list || []); }
  if (list.kind === "top100") { const ct = list.type === "series" ? "SHOW" : "MOVIE"; return proxyJson(`/api/activity/top-hundred?order_by=PERFECT&content_type=${ct}`, origin); }
  if (list.kind === "monthly") { return proxyJson(`/api/activity/monthly-ranking?month=${list.source}&order_by=PERFECT`, origin); }
  if (list.kind === "franchise") { const out = []; for (let p = 1; ; p++) { const j = await proxyJson(`/api/explore/watchlist/${list.source}/content?page=${p}`, origin); const arr = Array.isArray(j) ? j : j.data || []; out.push(...arr); if (arr.length < 20) break; } return out; }
  if (list.kind === "discover") { const out = []; for (let p = 1; p <= (list.maxPages || 5); p++) { const j = await proxyJson(`/api/library/content-discover?page=${p}&${list.source}&type=${list.type === "series" ? "SHOW" : "MOVIE"}`, origin); const arr = j.data || []; out.push(...arr); if (!j.next_page) break; } return out; }
  return [];
}
```

`--selftest` parses fixture `scratch/moctale/raw/list-*.json` and asserts non-empty rows of the right shape.

- [ ] **Step 2: Run selftest (offline)**

Run: `node scripts/moctale.mjs --selftest`
Expected: prints `selftest ok: rails=.. top100=.. monthly=.. franchise=.. discover=..` and exits 0.

- [ ] **Step 3: Live dry-run against the deployed worker proxy (after Task 2 is deployed)**

Run: `WORKER_ORIGIN=https://my-list.st87.workers.dev node scripts/moctale.mjs --ids=moctale_xxxxxxxx --dry`
Expected: prints the row count per list; writes nothing.

- [ ] **Step 4: Add the ladder + writer** (port rt.mjs `main`): resolve each row, apply 10%-holdout abort, atomic-write `data/moctale_<id>.json`, POST run record to `/runs`.

- [ ] **Step 5: Commit**

```bash
git add scripts/moctale.mjs scripts/moctale.md
git commit -m "feat(moctale): list fetcher, cache, resolver wiring, catalog writer"
```

---

### Task 6: CI login job — solver workflow + worker POST

**Files:**
- Modify: `.github/workflows/moctale-ci-login.yml` (already exists — add the KV POST step + schedule)
- Modify: `scripts/moctale-ci-login.py` (already exists — POST cookie to worker instead of artifact)
- Create: `.github/workflows/moctale.yml` (scrape workflow)

**Interfaces:**
- Consumes: secrets `MOCTALE_USER`, `MOCTALE_PASS`, `WORKER_ORIGIN`, `ADMIN_PIN` (or an API token), `TMDB_READ_ACCESS_TOKEN`.
- Produces: fresh `moctale:token` in KV; `data/moctale_*.json` committed.

- [ ] **Step 1: Wire cookie → worker in the login script**

At the end of `scripts/moctale-ci-login.py` replace the file write with:

```python
import urllib.request
def push_token(cookie, worker, pin):
    body = json.dumps({"token": cookie}).encode()
    req = urllib.request.Request(worker.rstrip("/") + "/moctale-login", data=body, method="POST",
        headers={"Content-Type": "application/json", "x-admin-pin": pin})
    with urllib.request.urlopen(req, timeout=20) as r:
        return r.status
```
Call `push_token(ck, os.environ["WORKER_ORIGIN"], os.environ["ADMIN_PIN"])` and log `PUSHED: <status>`.

- [ ] **Step 2: Add schedule + secrets to the login workflow**

Change `.github/workflows/moctale-ci-login.yml` `on:` to include `schedule: [{ cron: "17 3 */25 * *" }]` (every 25 days, off-minute) and add `WORKER_ORIGIN: ${{ secrets.WORKER_ORIGIN }}`, `ADMIN_PIN: ${{ secrets.ADMIN_PIN }}` to the probe step env.

- [ ] **Step 3: Create the scrape workflow** (copy `rt.yml` skeleton)

```yaml
name: Refresh Moctale
on:
  workflow_dispatch:
    inputs: { ids: { default: "" }, action: { default: "generate" }, config_version: { default: "" } }
permissions: { contents: write }
jobs:
  moctale:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    concurrency: { group: my-list-scrape, cancel-in-progress: false, queue: max }
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with: { node-version: 22 }
      # no browser, no deps: moctale.mjs is builtins-only and reads via the worker proxy
      - name: Wait for KV consistency
        if: ${{ inputs.config_version != '' }}
        env: { WORKER_ORIGIN: "${{ secrets.WORKER_ORIGIN }}", INPUT_VERSION: "${{ inputs.config_version }}" }
        run: |
          for a in 1 2 3 4 5; do
            V=$(curl -sf "${WORKER_ORIGIN}/export-config" | grep -o '"configVersion": *"[^"]*"' | grep -o '[a-f0-9]\{12\}' || echo "")
            [ "$V" = "$INPUT_VERSION" ] && exit 0; sleep 20
          done; exit 1
      - name: Run
        working-directory: scripts
        env: { WORKER_ORIGIN: "${{ secrets.WORKER_ORIGIN }}", TMDB_READ_ACCESS_TOKEN: "${{ secrets.TMDB_READ_ACCESS_TOKEN }}", INPUT_IDS: "${{ inputs.ids }}" }
        run: node moctale.mjs ${INPUT_IDS:+--ids=$INPUT_IDS}
      - name: Commit
        if: always()
        run: |
          git config user.name "my-list-bot"; git config user.email "my-list-bot@users.noreply.github.com"
          git add -f 'data/*.json'
          git diff --cached --quiet || { git commit -m "chore(data): refresh moctale [skip ci]"; git pull --rebase -X theirs; git push; }
```

- [ ] **Step 4: Verify the login job end-to-end on Actions**

Push, `gh workflow run moctale-ci-login.yml`, then check the worker KV has the token:
`curl "https://my-list.st87.workers.dev/moctale-fetch?url=https://www.moctale.in/api/identity/user/profile"` → `200 {"success":true,...}`.
Expected: PASS + a valid profile response.

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/moctale-ci-login.yml .github/workflows/moctale.yml scripts/moctale-ci-login.py
git commit -m "feat(moctale): scheduled CI login -> KV + daily scrape workflow"
```

---

### Task 7: End-to-end — one real catalog + Stremio smoke test

**Files:**
- Modify: `data/` (generated), `src/config.js` (seed one default: Editor's Pick rail)
- Test: manual Stremio install + catalog load.

- [ ] **Step 1: Seed a default list**

In `moctaleDefaults()` return one rail:
```js
[{ kind: "rails", source: "Editor's Pick Of The Week", type: "movie", name: "Moctale Editor's Picks", maxItems: 25, enabled: true }]
```

- [ ] **Step 2: Trigger a real run**

`gh workflow run moctale.yml` → wait → confirm `data/moctale_<id>.json` committed with resolved `tt` ids (0 held out, or note why).

- [ ] **Step 3: Install in Stremio**

Open `https://my-list.st87.workers.dev/manifest.json`, install, open the "Moctale Editor's Picks" catalog, confirm posters + open a title to verify the `tt` id resolves via Cinemeta.

- [ ] **Step 4: Commit**

```bash
git add src/config.js data/moctale_*.json
git commit -m "feat(moctale): seed default rail + first generated catalog"
```

---

## Self-Review

- **Spec coverage:** login pipeline (Task 6) ✓; KV vault + proxy (Task 2) ✓; all lists — rails/top100/monthly/franchise/discover (Task 5 kinds) ✓; RT-style ids (Task 4) ✓; worker plumbing + UI (Tasks 1,3) ✓; e2e (Task 7) ✓; docs (Task 5). FIFO scheduling re-login 25d (Task 6) ✓.
- **Placeholders:** none — each step has code or an exact command.
- **Type consistency:** `moctaleIdFor`, `normalizeMoctaleList`, `migrateMoctale`, `moctaleContentHash`, `resolveRow`, `fetchRows`, `proxyJson`, `handleMoctaleLogin`, `handleMoctaleFetch`, `moctaleHostAllowed`, `parseMoctaleLoginBody` used consistently across tasks.

**Open risk:** the solver repo can change/break after an upstream push — pin its commit (`git clone && git checkout <sha>`) in the login workflow; a SeleniumBase CDP fallback is the backup if it regresses.
