import test from "node:test";
import assert from "node:assert";
import {
  moctaleIdFor, normalizeMoctaleList, migrateMoctale, moctaleContentHash,
  parseMoctaleListLink, MAX_MOCTALE_LISTS, emptyConfig, moctaleDefaults,
  runsKeyFor, MOCTALE_RUNS_KEY,
} from "./config.js";

test("moctaleIdFor is stable and correctly shaped", () => {
  const id = moctaleIdFor("explore:editor-pick");
  assert.match(id, /^moctale_[a-z0-9]{8}$/);
  assert.equal(id, moctaleIdFor("explore:editor-pick"));
  assert.notEqual(id, moctaleIdFor("explore:other"));
});

test("parser: collection with filters, foreign host rejected, returnTo dropped", () => {
  const c = parseMoctaleListLink("https://www.moctale.in/explore/collection/Q6VCHL0I?returnTo=%2Fcollections%2Fdiscover&type=MOVIE&sort_by=MOST_POPULAR");
  assert.equal(c.kind, "collection");
  assert.equal(c.code, "Q6VCHL0I");
  assert.equal(c.params.type, "MOVIE");
  assert.equal(c.params.sort_by, "MOST_POPULAR");
  assert.equal(c.params.returnTo, undefined);
  assert.equal(parseMoctaleListLink("https://evil.com/explore/collection/Q6VCHL0I"), null);
  assert.equal(parseMoctaleListLink("http://www.moctale.in/discover"), null);
  assert.equal(parseMoctaleListLink("not a url"), null);
});

test("parser: ranking, monthly, discover, schedule paths", () => {
  const t = parseMoctaleListLink("https://www.moctale.in/top-100/goforit?content_type=SHOW");
  assert.equal(t.kind, "ranking");
  assert.equal(t.params.content_type, "SHOW");
  const ranked = parseMoctaleListLink("https://www.moctale.in/top-100/perfection?content_type=ANIME");
  assert.equal(ranked.params.content_type, "ANIME");
  const m = parseMoctaleListLink("https://www.moctale.in/monthly-ranking/perfection?month=11&year=2026");
  assert.equal(m.kind, "ranking");
  assert.equal(m.params.month, "11");
  assert.equal(m.params.year, "2026");
  const d = parseMoctaleListLink("https://www.moctale.in/discover?show_anime=ONLY&is_award_winner=true&sort_by=NEWEST");
  assert.equal(d.kind, "discover");
  assert.deepEqual(d.params, { show_anime: "ONLY", is_award_winner: "true", sort_by: "NEWEST" });
  assert.equal(parseMoctaleListLink("https://www.moctale.in/schedule?timeFilter=released").kind, "schedule");
});

test("normalizeMoctaleList accepts v2 rows, clamps maxItems, rejects bad", () => {
  const l = normalizeMoctaleList({
    id: "moctale_abc12345", name: "Select", listType: "discover",
    url: "https://www.moctale.in/discover?is_editor_choice=true", type: "all", maxItems: 99999,
  });
  assert.equal(l.maxItems, 200);
  assert.equal(l.type, "all");
  assert.equal(l.filters && Object.keys(l.filters).length, 0);

  // explore needs a rail, not a url
  const e = normalizeMoctaleList({ listType: "explore", filters: { rail: "Talk Of The Town" }, type: "movie", maxItems: 25 });
  assert.equal(e.filters.rail, "Talk Of The Town");
  assert.equal(e.type, "movie");

  // schedule defaults
  const s = normalizeMoctaleList({ listType: "schedule", filters: {}, type: "all" });
  assert.deepEqual(s.filters, { scope: "released", films: "both", shows: "both" });
  assert.equal(s.maxItems, 100);

  // explore with no rail can never fetch -> dropped
  assert.equal(normalizeMoctaleList({ listType: "explore" }), null);
  assert.equal(normalizeMoctaleList({ listType: "explore", filters: { rail: "   " } }), null);

  // link-driven without a valid link is dropped
  assert.equal(normalizeMoctaleList({ listType: "collection", url: "https://evil.com/x" }), null);
  assert.equal(normalizeMoctaleList({ listType: "ranking", url: "" }), null);
  assert.equal(normalizeMoctaleList({ listType: "explore", url: "", filters: { rail: "x" } }) !== null, true);
  assert.equal(normalizeMoctaleList({ listType: "nope" }), null);
  assert.equal(normalizeMoctaleList(null), null);

  // maxItems 0 = all
  const zero = normalizeMoctaleList({ listType: "explore", filters: { rail: "x" }, maxItems: 0 });
  assert.equal(zero.maxItems, 0);
});

test("normalizeMoctaleList rejects mismatched link kind", () => {
  // a discover link pasted into a franchise section must not save
  assert.equal(normalizeMoctaleList({ listType: "franchise", url: "https://www.moctale.in/discover?genre=action" }), null);
  assert.equal(normalizeMoctaleList({ listType: "discover", url: "https://www.moctale.in/explore/collection/Q6VCHL0I" }), null);
  assert.equal(normalizeMoctaleList({ listType: "ranking", url: "https://www.moctale.in/discover" }), null);
  // matching kinds pass
  assert.notEqual(normalizeMoctaleList({ listType: "franchise", url: "https://www.moctale.in/explore/collection/SHVD3OGK" }), null);
  assert.notEqual(normalizeMoctaleList({ listType: "ranking", url: "https://www.moctale.in/top-100/perfection" }), null);
});

test("id is stable across renormalization (derived, not random)", () => {
  const raw = { listType: "discover", url: "https://www.moctale.in/discover?genre=action", type: "all", maxItems: 50 };
  const a = normalizeMoctaleList(raw);
  const b = normalizeMoctaleList({ ...raw, name: "renamed" });
  assert.equal(a.id, b.id);
});

test("migrateMoctale caps list count and emptyConfig has moctale", () => {
  const many = Array.from({ length: 40 }, (_, i) => ({
    listType: "discover", url: `https://www.moctale.in/discover?genre=g${i}`, type: "movie",
  }));
  assert.equal(migrateMoctale({ moctale: { lists: many } }).length, MAX_MOCTALE_LISTS);
  assert.deepEqual(emptyConfig().moctale, { lists: [] });
  assert.deepEqual(migrateMoctale({}), []);
  assert.deepEqual(migrateMoctale(null), []);
});

test("content hash ignores name but tracks link/filters/type/maxItems", () => {
  const base = { listType: "discover", url: "https://www.moctale.in/discover?genre=action", type: "all", maxItems: 100, enabled: true, name: "A", filters: {} };
  assert.equal(moctaleContentHash(base), moctaleContentHash({ ...base, name: "B" }));
  assert.notEqual(moctaleContentHash(base), moctaleContentHash({ ...base, maxItems: 50 }));
  assert.notEqual(moctaleContentHash(base), moctaleContentHash({ ...base, type: "movie" }));
  assert.notEqual(moctaleContentHash(base), moctaleContentHash({ ...base, url: "https://www.moctale.in/discover?genre=drama" }));
  assert.notEqual(moctaleContentHash(base), moctaleContentHash({ ...base, enabled: false }));
});

test("moctaleDefaults returns one valid explore rail", () => {
  const d = moctaleDefaults();
  assert.equal(d.length, 1);
  assert.equal(d[0].listType, "explore");
  assert.equal(d[0].filters.rail, "Editor's Pick Of The Week");
  assert.equal(d[0].type, "movie");
});

test("runsKeyFor maps moctale ids (including _m/_s) to the moctale bucket", () => {
  assert.equal(runsKeyFor("moctale_abcd1234"), MOCTALE_RUNS_KEY);
  assert.equal(runsKeyFor("moctale_abcd1234_m"), MOCTALE_RUNS_KEY);
  assert.equal(runsKeyFor("moctale_abcd1234_s"), MOCTALE_RUNS_KEY);
});
