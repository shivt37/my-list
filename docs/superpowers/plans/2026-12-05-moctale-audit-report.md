# Moctale module — audit, fixes, and 100-item validation

Date: 2026-12-05. Two independent agents audited the module; findings were then
validated by a third agent (REAL / NOT-A-BUG), fixed, and re-tested on live CI.

## Confirmed bugs and fixes

| # | sev | bug | fix |
|---|---|---|---|
| 1 | BLOCKER | `src/clock.js` `MODULE_DEFS` had no `moctale`, so the scheduled dispatch threw and the daily refresh silently never ran. | Added the `moctale` def (mirrors rt) + `MOCTALE_WORKFLOW`/`MOCTALE_RUNS_KEY` imports; updated `testing/clock.test.mjs` fixtures for the 7th module (12/12 now pass). |
| 2 | BLOCKER/security | `/moctale-login` had no PIN check: with AUTH off it was open (any caller could overwrite the KV token — this actually happened during testing and was restored by re-running the login job), and with AUTH on the CI job (no cookie) could not authenticate. | Gate now accepts **either** a valid session cookie **or** `x-admin-pin` == `env.ADMIN_PIN` (constant-time via exported `pinMatches`), fails closed when `ADMIN_PIN` is unset. |
| 3 | HIGH | Franchise section could never add a list — `/explore/collection/X` parses to `kind:"collection"` and the dialog rejected it. | Accept `collection` kind when the section is `franchise`. |
| 4 | HIGH | Add-list dialog vanished (and lost typed values) when switching Explore↔Schedule. | `moctCreateOpen` flag + `selectMoctSection` preserves name/type/items; `renderMoctale` respects the open state. |
| 5 | HIGH | Per-card "Refresh" on the Moctale tab read `state.scraper.lists[i]` (wrong id) and the spinner selector `#card-` missed `#moctcard-`. | Added the `moctale` arm + `#moctcard-` selector in `askSingleRefresh`/`performSingleRefresh`. |
| 6 | HIGH | Status page Moctale tab showed nothing — `switchTab` hide-list omitted `moctale`. | Added `'moctale'`. |
| 7 | HIGH | Collection/franchise links silently dropped their query filters (docs promised they were honoured). | Forward `new URL(list.url).search`; the worker proxy re-whitelists. |
| 8 | MEDIUM | Monthly ranking with no `month` built `month=null-YYYY`. | Default to the current UTC month. |
| 9 | — | KV-consistency wait uses bare curl. | NOT-A-BUG: byte-identical to rt.yml; the manual runs pass. |
| 10a | LOW | `normalizeRow` releaseInfo fallback only read `c.year`, so ranking rows (year via slug) shipped no releaseInfo. | Use the computed `year`. |
| 10b | LOW | 403 body leaked `secretSet`/`gotLen`. | Dropped both; keep `reason`. |

All fixes: `src/clock.js`, `src/auth.js`, `src/index.js`, `src/routes.js`, `src/configure.js`,
`src/status.js`, `scripts/moctale.mjs`. Committed `cacd2b7`, deployed.

## 100-item validation — `discover?is_editor_choice=true`, maxItems 100

Run 1 (before resolver tweaks): `success - 97 items`, 3 held out:
`stolen-2025`, `death-to-2020-2020`, `when-they-see-us-2019`.

Diagnosis (all three were resolvable — gate bugs, not missing data):
- **Death to 2020** → IMDb `tt13567480` is `tvSpecial`; the movie-kind gate rejected it.
- **When They See Us** → `tt7137906` is `tvMiniSeries`; the discover `type=MOVIE` feed included a
  series row. (Kind rejection correct, but the `tvSpecial` class was wrong for the first.)
- **Stolen (2025)** → moctale title "Stolen" vs TMDB "Stolen Girl" (id 1280450, exact year).

Fixes: `kindOkFor(movie, …)` now accepts `tvSpecial`/`tvShort`/`short` (a TV special is a movie row);
TMDB search passes an exact-year title-drift hit as a **weak (1) vote** so it can never win alone
but a second source lifts it.

Run 2: **`success - 100 items`, 0 held out.**

## UI audit — remaining/lower-priority notes

Fixed above: status-tab routing (6), refresh card (5), dialog persistence (4), franchise link (3).
Noted for a later pass (cosmetic, not blocking): the empty-state "No Moctale lists yet" block and
the create-form vertical spacing are generous; mobile layout of the 6 section chips wraps but works.
The status page now correctly serves the Moctale tab when `/status?page=moctale` is requested and
the tab click reveals it.

## UI audit (browser, desktop + mobile) — second pass

A browser agent tested the deployed `/configure` at 1440x900 and 390x844. Fixes applied:

| sev | bug | fix |
|---|---|---|
| HIGH | `.moct-create .field` inherited `flex: 1 1 200px`; in the column layout that became a **200px-tall field**, making the add form 779px tall with big dead bands. | scoped `.moct-create .field { flex: 0 0 auto; }`. |
| HIGH | Configure's **Status button opened `?page=scraper`** — `openStatus()` had no moctale branch. | added the moctale arm. |
| HIGH | Dialog closed on section switch / tab round-trip because my `moctCreateOpen` fix had landed in **renderScraper** instead of **renderMoctale**. | moved the flag into `renderMoctale`; reverted renderScraper. |
| MEDIUM | Stale `moctCreateOpen` could auto-open the scraper form. | fixed by the revert above. |
| LOW | `hideCreateMoct` no-op when the trigger button is absent (empty state). | hide the form unconditionally, guard each element. |

Verified in the deployed HTML: `moctCreateOpen || !lists.length`, `.moct-create .field`, and the
moctale status arm are all present.

Still-open, cosmetic-only (not blocking, noted for a future polish pass): card checkboxes/number
inputs lack id/name (a11y); mobile refresh/delete tap targets are 27px (below the 44px HIG
suggestion); the empty-state spacing is generous though not broken.

## Final test state

- Unit: 39 moctale tests pass (config 10, fetch 6, ladder 15, schedule 5, configure 3), schedule
  harness 19/19, clock 12/12, selftest 3/3.
- Live: `Moctale Select 100` (discover `is_editor_choice=true`, maxItems 100) → **100 items, 0 held out**.
- Security: token in KV only, no secrets in git; `/moctale-login` now PIN-gated; proxy key required;
  403 no longer leaks internals.
