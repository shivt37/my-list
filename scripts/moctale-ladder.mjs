// Moctale id resolver - RT's decision shape, adapted to moctale's data.
//
// A moctale row is { name, year, is_show, slug } with NO id on the site. We
// resolve to an IMDb id (or a tmdb: fallback) by VOTE across three sources,
// then PROVE the winner against moctale's own detail page (crew with role
// labels) and TMDB credits. Never guesses: an unproven row returns null and
// the caller holds it out.
//
// Decision order (see scripts/moctale.md):
//   S1 vote (exact-title strong=10, weak=1, per-source dedupe)
//   S2 crew gate (tmdbCrew only - legacy path, still used when detail is off)
//   S3 evidence (detail vs TMDB: year / decisive crew / writer / producer /
//      cast), kind + anime vetoes, demote an unverifiable vote winner
//   S4 tiers (crew+year, 2-sources, single-strong, cast+year, writer+year,
//      tmdb-bound, off-year-bound), evidence rescore, vote tie-break
//   S5 emit IMDb, else tmdb: only when TMDB truly has no IMDb id
//
// Pure functions + injectable fetchers so the whole ladder is unit-testable
// offline (no network in tests).

// ── normalization (identical rules to rt.mjs) ──
export function normTitle(s) {
  let x = String(s || "").toLowerCase().trim();
  x = x.normalize("NFKD").replace(/[̀-ͯ]/g, "");
  x = x.replace(/&/g, " and ");
  // "Hunter × Hunter" (moctale) vs "Hunter x Hunter" (TMDB) - the
  // multiplication sign is the letter-like separator, not punctuation to drop.
  x = x.replace(/[×✕✖]/g, " x ");
  // Roman numerals II-IV fold to digits (sources disagree). V/VI not folded:
  // "V" is also a letter (V/H/S) and folding manufactures collisions.
  x = x.replace(/\bii\b/g, "2").replace(/\biii\b/g, "3").replace(/\biv\b/g, "4");
  x = x.replace(/[‐‑‒–—―−-]/g, " ").replace(/[^a-z0-9 ]/g, "");
  return x.replace(/\s+/g, " ").trim();
}

// Typographic fold BEFORE key generation: moctale uses curly apostrophes and
// non-ASCII dashes ("JoJo’s" vs IMDb "JoJo's"), which would break exact keys.
const fold = (s) => String(s || "").replace(/[’‘`´]/g, "'").replace(/[‐‑‒–—―]/g, "-");

// Title variants for recall - ADDITIVE, exact always tried first. Moctale
// sells some films under a different title than TMDB/IMDb:
//   "Dune: Part One" (moctale) vs "Dune" (TMDB/IMDb)
//   "X: The Conclusion" vs "X"
// Each variant is only ever an EXACT-match key - never fuzzy - so "Below"
// can never match "Five Feet Below".
export function titleKeys(t) {
  const full = normTitle(fold(t));
  const keys = [full];
  const add = (k) => { if (k && !keys.includes(k)) keys.push(k); };
  add(full.replace(/^(the|a|an) /g, ""));
  add(full.replace(/^\w+s /, ""));
  add(full.split(" ").filter((w) => !["the", "a", "an"].includes(w)).join(" "));
  // "… Part One/Part 1/Part I"
  add(full.replace(/\s*(?::\s*)?part\s+(one|1|i)$/, "").trim());
  // "… Chapter One/1"
  add(full.replace(/\s*(?::\s*)?chapter\s+(one|1|i)$/, "").trim());
  // trailing subtitles moctale adds but TMDB/IMDb drop
  add(full.replace(/\s*(?::\s*)?the conclusion$/, "").trim());
  return [...new Set(keys.filter(Boolean))];
}

// Key forms titleKeys does not generate, needed for real moctale wording:
//  * trailing parenthetical: IMDb "Attack on Titan: The Last Attack" vs
//    moctale "... The Last Attack (Compilation Version)".
//  * token permutation: IMDb "Steel Ball Run: JoJo's Bizarre Adventure" vs
//    moctale "JoJo's Bizarre Adventure: Steel Ball Run" (same token multiset,
//    only for titles of >=4 words).
// Both stay exact key-set membership - no edit distance, no fuzzy match.
export function extraKeys(t) {
  const raw = fold(t);
  const base = titleKeys(raw);
  const out = new Set(base);
  // Strip the parenthetical from the RAW title (normTitle would otherwise
  // leave its words in place, e.g. "… the last attack compilation version").
  const noParenRaw = raw.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
  for (const k of titleKeys(noParenRaw)) out.add(k);
  for (const k of out) {
    const toks = k.split(" ").filter(Boolean);
    if (toks.length >= 4) out.add([...toks].sort().join(" "));
  }
  return [...out];
}

// STRICT exact match - used for every vote. A containment pair
// ("the dark knight" inside "the dark knight rises") can never earn a vote.
export const isExact = (keys, title) => extraKeys(title).some((k) => keys.includes(k));

const words = (k) => k.split(" ").filter(Boolean);
const containsKey = (a, b) => {
  const A = words(a), B = words(b);
  if (Math.min(A.length, B.length) < 3) return false;
  const [short, long] = A.length <= B.length ? [A, B] : [B, A];
  return ` ${long.join(" ")} `.includes(` ${short.join(" ")} `);
};

// Relaxed match - ONLY after TMDB has bound the candidate to this exact
// imdb id (authoritative link), as a sanity check on the name.
export const titlesCompatible = (keys, title) => {
  const tks = extraKeys(title);
  if (tks.some((k) => keys.includes(k))) return true;
  for (const tk of tks) for (const k of keys) if (containsKey(tk, k)) return true;
  return false;
};

// Both sides are normalized first (dots/punctuation -> space, collapse
// runs), so "Girish AD" agrees with "Girish A. D." and "Mc Carthy" with
// "McCarthy". RT compares raw strings because its callers pre-clean; here
// the cleaning lives in the function so no caller can forget it.
const credKey = (n) => String(n || "").toLowerCase().normalize("NFKD")
  .replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
export function namesAgree(a, b) {
  if (!a || !b) return false;
  const A = credKey(a), B = credKey(b);
  if (!A || !B) return false;
  if (A === B) return true;
  const pa = A.split(" ").filter(Boolean);
  const pb = B.split(" ").filter(Boolean);
  if (pa.length < 2 || pb.length < 2) return false;
  // Surname + FIRST TOKEN must agree. An initial match alone ("John Smith"
  // vs "Jane Smith") is not identity - two actors can share a surname and
  // an initial. The Girish AD case passes here because the first token IS
  // identical ("girish") - dots are stripped by credKey.
  if (pa[pa.length - 1] === pb[pb.length - 1] && pa[0] === pb[0]) return true;
  if (pa.length === pb.length && pa.length <= 4) {
    const sa = [...pa].sort().join(" ");
    const sb = [...pb].sort().join(" ");
    if (sa === sb) return true;
  }
  if (A.replace(/ /g, "") === B.replace(/ /g, "")) return true;
  if (pa[0] === pb[0]) {
    const [sh, lo] = pa.length <= pb.length ? [pa, pb] : [pb, pa];
    if (lo.length - sh.length <= 2) {
      let j = 0;
      for (const t of lo) if (t === sh[j]) j++;
      if (j === sh.length) return true;
    }
  }
  return false;
}

// Kind gate: an episode id never ships for a series row, a series id never
// for a movie row. Unknown kind abstains (true) - never blocks on missing.
export function kindOkFor(type, kind) {
  const k = String(kind || "").toLowerCase().replace(/[^a-z]/g, "");
  if (!k) return true;
  if (type === "series") return k === "tvseries" || k === "tvminiseries";
  return k === "movie" || k === "tvmovie" || k === "video" || k === "documentary" || k === "tvspecial" || k === "tvshort" || k === "short";
}

export const crewAgree = (moNames, otherNames) => {
  for (const m of moNames || []) for (const o of otherNames || []) if (namesAgree(m, o)) return true;
  return false;
};

const overlap = (A, B) => (A || []).filter((a) => (B || []).some((b) => namesAgree(a, b)));

// ── evidence ──────────────────────────────────────────────────────────────
// moctale's detail page carries explicit role labels, which is stronger than
// RT's crew card. Weights (RT's, adapted):
//   year exact 4 / ±1 2 / conflict -4 (a PENALTY, not a veto: moctale lists
//   festival or regional premiere years - Ramayana 1993 vs TMDB 1997)
//   decisive Director (movie) or Director/Showrunner/Creator (series) = 6
//   Writer = 3, producer = 1 (producer credits recur across a whole
//   franchise - James Gunn + Peter Safran produce every DCU title, so
//   producer overlap must NEVER identify a work), cast overlap cap 3.
export function scoreEvidence(det, ev, type, rowYear) {
  if (!ev) return { total: 0, parts: {}, note: "no-evidence" };
  const y = Number(String(ev.date || "").slice(0, 4)) || null;
  let yearPts = 0;
  if (rowYear && y) {
    const d = Math.abs(y - rowYear);
    yearPts = d === 0 ? 4 : d === 1 ? 2 : -4;
  }
  const moDecisive = type === "series"
    ? [...(det.directors || []), ...(det.crew || []).filter((c) => (c.roles || []).some((r) => /showrunner|creator/.test(r))).map((c) => c.n)]
    : [...(det.directors || [])];
  const tmDecisive = type === "series"
    ? [...(ev.creators || []), ...(ev.directors || [])]
    : (ev.directors || []);
  const decisive = overlap(moDecisive, tmDecisive);
  const moWriters = (det.crew || []).filter((c) => (c.roles || []).some((r) => /writer|screenplay|story/.test(r))).map((c) => c.n);
  const tmWriters = [...(ev.writers || []), ...(type === "series" ? (ev.creators || []) : [])];
  const writers = overlap(moWriters, tmWriters);
  const producers = overlap((det.crew || []).filter((c) => (c.roles || []).includes("producer")).map((c) => c.n), ev.producers || []);
  const cast = overlap(det.cast, ev.cast);
  const parts = {
    year: yearPts,
    decisive: decisive.length ? 6 : 0,
    writer: writers.length ? 3 : 0,
    producer: producers.length ? 1 : 0,
    cast: Math.min(3, cast.length),
  };
  return {
    total: parts.year + parts.decisive + parts.writer + parts.producer + parts.cast,
    parts, decisive, writers, producers, cast,
    tmdbTitle: ev.title, tmdbDate: ev.date, imdb: ev.imdb || null, kind: ev.kind || null,
  };
}

// Anime gate: moctale marks anime rows, and their detail pages say
// "Animated". A live-action work must never be chosen for an anime row -
// Steins;Gate's live-action remake outvotes the 2011 anime on the SAME
// title and year. Genres alone are not proof of live action (TMDB files
// TV shorts under Action/Fantasy), so veto only on unambiguous markers.
export function animeCompatible(wantAnime, ev, det) {
  if (!wantAnime) return true;
  const tmAnimated = ((ev && ev.genres) || []).some((g) => /animation/i.test(g));
  const moAnimated = ((det && det.categories) || []).some((c) => /animat/i.test(c));
  if (tmAnimated || moAnimated) return true;
  const g = ((ev && ev.genres) || []).map((x) => String(x).toLowerCase());
  const liveActionOnly = g.length > 0 && !g.includes("animation") &&
    g.some((x) => /documentary|reality|talk|news|soap|crime/.test(x));
  return !liveActionOnly;
}

// Decide one row. ctx supplies the network:
//   ctx.tmdbSearch(type, keys, year) -> [{id, imdb, name, year, kind, weak,
//                                          numericId, mediaType}]
//   ctx.imdbSuggest(keys, year)      -> [{id, title, year, kind}]
//   ctx.cinemeta(type, keys, year)   -> [{id, name, year}]
//   ctx.tmdbCrew(mediaType, id)      -> {directors, creators, cast} (legacy)
//   ctx.detail(slug)                 -> {year, is_show, categories,
//                                          crew:[{n,roles}], directors, cast}
//   ctx.tmdbEvidence(mediaType, id)  -> {imdb, date, kind, creators,
//                                          directors, writers, producers,
//                                          cast, genres, title}
//   ctx.tmdbFind(tt)                 -> {mediaType, numericId} | null
//   (all optional; a missing adapter abstains, it never throws)
//
// Returns {imdb, tmdb, kind, confidence, tier} or null.
export async function resolveRow(row, ctx, log = () => {}) {
  const tag = row.slug || row.name;
  const keys = [...new Set([...titleKeys(row.name), ...extraKeys(row.name)])];
  const year = Number(row.year) || null;
  const type = row.is_show ? "series" : "movie";

  const tally = new Map(); // id -> {score, kind, srcs:Set}
  // One vote per (source, id): a source returning the SAME id three times
  // must not outvote two independent sources that agree on another id.
  const bump = (id, score, kind, src, meta = null) => {
    if (!id) return;
    const e = tally.get(id) || { score: 0, kind, srcs: new Set() };
    if (!e.srcs.has(src)) e.score += score;
    if (kind && !e.kind) e.kind = kind;
    if (meta) {
      if (meta.numericId) e.numericId = meta.numericId;
      if (meta.mediaType) e.mediaType = meta.mediaType;
      if (meta.offYear) e.offYear = true;
    }
    e.srcs.add(src);
    tally.set(id, e);
  };

  // Vote 1: TMDB search -> external_ids. Strong (10) when exact key+year.
  let tmdbFallback = null; // {tmdbId, kind, imdb|"", score}
  try {
    const hits = await ctx.tmdbSearch(type, keys, year);
    for (const h of hits || []) {
      if (h.year && year && Math.abs(h.year - year) > 1) continue;
      // A weak (title-drifted, year-exact) TMDB hit counts 1, not 10 - it
      // can never win alone, but a second agreeing source can lift it.
      bump(h.imdb, h.weak ? 1 : 10, h.kind || type, "tmdb", { numericId: h.numericId || h.tmdbId || h.id, mediaType: h.mediaType || (type === "series" ? "tv" : "movie") });
      if (!tmdbFallback) tmdbFallback = { tmdbId: h.tmdbId || h.id, kind: h.kind || type, imdb: h.imdb || null };
    }
  } catch { /* abstain */ }

  // Vote 2: IMDb suggestion. Strong (10) when exact key+year+kind.
  try {
    const hits = await ctx.imdbSuggest(keys, year);
    for (const h of hits || []) {
      if (h.year && year && Math.abs(h.year - year) > 1) continue;
      if (!kindOkFor(type, h.kind)) continue;
      bump(h.id, 10, h.kind, "imdb");
    }
  } catch { /* abstain */ }

  // Vote 3: Cinemeta. Strong (10).
  try {
    const hits = await ctx.cinemeta(type, keys, year);
    for (const h of hits || []) {
      if (h.year && year && Math.abs(h.year - year) > 1) continue;
      bump(h.id, 10, null, "cinemeta");
    }
  } catch { /* abstain */ }

  for (const [id, e] of tally) {
    const srcs = [...e.srcs].join("+");
    log(`  [vote] ${tag}: imdb:${id} (score ${e.score}) via ${srcs}`);
  }
  // ── S2 rescue: no title-vote candidate at all ──
  // The ordinary search is kind- and year-strict; a title the sources file
  // under the OTHER kind or a different year finds nothing. Search the row's
  // other name forms (the slug is the Latin transliteration the English IMDb/
  // TMDB record may use), both kinds, with and without year. Rescue hits are
  // candidates only - evidence below still has to prove them.
  let rescued = [];
  if (tally.size === 0 && typeof ctx.tmdbSearchAny === "function") {
    try {
      const slugBase = String(row.slug || "").replace(/-((?:19|20)\d{2})$/, "").replace(/-/g, " ");
      const noParen = String(row.name || "").replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
      const queries = [...new Set([row.name, noParen, slugBase, ...keys].filter(Boolean))];
      rescued = await ctx.tmdbSearchAny(queries, year, type);
      for (const c of rescued) log(`  [rescue] ${tag}: candidate imdb:${c.id} "${c.name}" (${c.year || "?"})`);
    } catch { rescued = []; }
  }
  if (tally.size === 0 && !rescued.length) {
    // No agreeing IMDb id anywhere and no rescue candidate: ship the TMDB
    // record as a fallback (TMDB's own record type is the kind - no episode
    // ambiguity). When a rescue candidate exists we fall through so the
    // evidence stage below can prove it.
    if (tmdbFallback && tmdbFallback.tmdbId) {
      log(`  [tmdb-fallback] ${tag}: tmdb:${tmdbFallback.tmdbId} (no IMDb id anywhere)`);
      return { imdb: null, tmdb: tmdbFallback.tmdbId, kind: tmdbFallback.kind, confidence: "HIGH", tier: "fallback" };
    }
    return null;
  }

  // ── crew gate (legacy path: tmdbCrew only) ──
  // Kept for callers that have TMDB credits but no moctale detail. The full
  // evidence stage below supersedes it whenever detail is available.
  if (ctx.tmdbCrew && ((row.crewNames && row.crewNames.length) || (row.castNames && row.castNames.length))) {
    for (const [id, e] of tally) {
      if (!e.numericId || !e.mediaType) continue;
      let crew = null;
      try { crew = await ctx.tmdbCrew(e.mediaType, e.numericId); } catch { crew = null; }
      if (!crew) { log(`  [crew-skip] ${tag}: imdb:${id} no TMDB crew (abstain)`); continue; }
      const isSeries = e.mediaType === "tv";
      const pick = (primary, fallback) => (primary && primary.length ? primary : (fallback || []));
      const moNames = isSeries ? pick(row.creatorNames, row.crewNames) : pick(row.directorNames, row.crewNames);
      const tmNames = isSeries ? crew.creators.concat(crew.directors) : crew.directors;
      if (moNames.length && tmNames.length) {
        if (!crewAgree(moNames, tmNames)) {
          e.vetoed = true;
          log(`  [crew-veto] ${tag}: imdb:${id} ${isSeries ? "creators" : "directors"} disjoint (moctale: ${moNames.slice(0, 2).join(", ")} | tmdb: ${tmNames.slice(0, 2).join(", ")})`);
          continue;
        }
        e.score += 6;
        log(`  [crew-ok] ${tag}: imdb:${id} crew matches (${moNames.slice(0, 2).join(", ")})`);
      }
      if (row.castNames && row.castNames.length && crew.cast && crew.cast.length) {
        const seen = new Set();
        let hits = 0;
        for (const m of row.castNames) {
          for (const t of crew.cast) {
            if (!seen.has(t) && namesAgree(m, t)) { seen.add(t); hits++; break; }
          }
        }
        if (hits) {
          e.score += Math.min(3, hits);
          log(`  [cast] ${tag}: imdb:${id} ${hits} shared cast (cap 3)`);
        }
      }
    }
    for (const [id, e] of [...tally]) if (e.vetoed) tally.delete(id);
    if (tally.size === 0) {
      log(`  [holdout] ${tag}: every candidate vetoed by crew`);
      return null;
    }
  }

  const ranked = [...tally.entries()].sort((a, b) => b[1].score - a[1].score);

  // ── legacy accept (no detail/evidence adapters wired) ──
  if (typeof ctx.detail !== "function" || typeof ctx.tmdbEvidence !== "function") {
    if (!ranked.length) return null;
    const [topId, top] = ranked[0];
    if (ranked.length > 1 && ranked[1][1].score === top.score) {
      log(`  [holdout] ${tag}: tie at ${top.score} - ${ranked.slice(0, 3).map(([id, e]) => id + "(" + e.score + ")").join(" vs ")} - never decided by popularity`);
      return null;
    }
    const confidence = top.srcs.size >= 2 ? "HIGH" : "MEDIUM";
    log(`  [resolve] ${tag}: imdb:${topId} (score ${top.score}, ${confidence}, ${[...top.srcs].join("+")})`);
    return { imdb: topId, tmdb: tmdbFallback ? tmdbFallback.tmdbId : null, kind: top.kind || type, confidence, tier: confidence === "HIGH" ? "2-sources" : "single-strong" };
  }

  // ── S3 evidence ──
  let det = null;
  try { det = await ctx.detail(row.slug); } catch { det = null; }
  const wantAnime = !!row.is_anime;
  const emptyDet = { directors: [], crew: [], cast: [], categories: [] };

  // Score one candidate: fetch its TMDB record (or reverse-find it), apply the
  // kind and anime vetoes, and return the evidence object. Used by both the
  // vote path and the rescue path so neither duplicates the veto logic.
  const evidenceFor = async (id, numericId, mediaType) => {
    let ev = null;
    try { ev = await ctx.tmdbEvidence(mediaType || (type === "series" ? "tv" : "movie"), numericId); } catch { ev = null; }
    if (!ev && ctx.tmdbFind) {
      try {
        const f = await ctx.tmdbFind(id);
        if (f) ev = await ctx.tmdbEvidence(f.mediaType, f.numericId);
      } catch { /* abstain */ }
    }
    if (ev && ev.kind && ev.kind !== (type === "series" ? "tv" : "movie")) {
      const rowIsShort = /\b(short|special|fan letter|compilation)\b/i.test(`${row.name} ${row.slug}`);
      if (!(type === "movie" && ev.kind === "tv" && rowIsShort)) {
        log(`  [kind-veto] ${tag}: imdb:${id} is ${ev.kind}`);
        return null;
      }
    }
    if (!animeCompatible(wantAnime, ev, det)) {
      log(`  [anime-veto] ${tag}: imdb:${id} live-action genres (${(ev.genres || []).join("/")})`);
      return null;
    }
    return { ev, sc: scoreEvidence(det || emptyDet, ev, type, year) };
  };

  const scored = [];
  for (const [id, e] of ranked.slice(0, 3)) {
    const r = await evidenceFor(id, e.numericId, e.mediaType);
    if (!r) continue;
    scored.push({ id, votes: e.score, srcs: [...e.srcs], tmdb: !e.numericId, ...r.sc });
  }

  // Rescue proof (RT's rule): a rescue hit that did not vote must still be
  // PROVEN. Proven = decisive crew/creator match (crew ignored when moctale
  // has no crew for the row), OR an exact-year match plus 2 cast / a writer,
  // OR - the binding case - TMDB's record carries this exact IMDb id with a
  // compatible title and a non-conflicting year. A bare title hit never
  // counts. Winner among proven hits is the same ranking evidence uses.
  if (!scored.length && rescued.length) {
    const proven = [];
    for (const c of rescued.slice(0, 4)) {
      const r = await evidenceFor(c.id, c.numericId, c.mediaType);
      if (!r) continue;
      const { ev, sc } = r;
      const d = det || emptyDet; // detail fetch may have failed (null)
      const hasCrew = (d.crew || []).length || (d.directors || []).length;
      const decisive = hasCrew ? sc.parts.decisive : 0; // no crew to prove -> don't claim crew match
      const y = sc.parts.year;
      const tmYear = Number(String(ev && ev.date || "").slice(0, 4)) || null;
      // A series row may carry a sibling work's year (the film released the
      // same season), so a bound tv record is accepted at a small off-year.
      // A movie row gets no such latitude.
      const offYearSeriesBound = type === "series" && ev && ev.imdb === c.id &&
        titlesCompatible(keys, c.name) && (!year || !tmYear || Math.abs(tmYear - year) <= 3);
      const boundExact = ev && ev.imdb === c.id && titlesCompatible(keys, c.name) &&
        (!year || y >= 2 || sc.parts.year !== -4);
      const ok = (decisive && y > 0) || (y >= 2 && (sc.parts.cast >= 2 || sc.parts.writer)) ||
        (ev && ev.imdb === c.id && y >= 2) || boundExact || offYearSeriesBound;
      log(`  [rescue-proof] ${tag}: imdb:${c.id} ${JSON.stringify(sc.parts)} decisive=${decisive ? 1 : 0} bound=${!!(ev && ev.imdb === c.id)} ok=${ok}`);
      if (!ok) continue;
      proven.push({ id: c.id, votes: 1, srcs: ["rescue"], tmdb: false,
        rescueTier: decisive ? "rescue-crew" : (offYearSeriesBound && y < 2 ? "rescue-off-year-bound" : "rescue-bound"), ...sc });
    }
    if (proven.length) {
      proven.sort((a, b) => b.total - a.total);
      const p = proven[0];
      const confidence = p.parts.decisive && p.parts.year > 0 ? "HIGH" : "MEDIUM";
      log(`  [resolve] ${tag}: ${p.id} (${p.rescueTier}, evidence ${p.total}, ${confidence})`);
      return { imdb: p.id, tmdb: null, kind: type, confidence, tier: p.rescueTier };
    }
  }
  if (!scored.length) {
    log(`  [holdout] ${tag}: every candidate vetoed or unproven${rescued.length ? " (rescue unproven)" : " (kind/anime)"}`);
    return null;
  }
  for (const s of scored) log(`  [evidence] ${tag}: imdb:${s.id} total ${s.total} ${JSON.stringify(s.parts)}`);

  // ── S4 decide ──
  // A vote TIE at the top means the vote did NOT decide. Never fall to the
  // sort's insertion order (that is popularity by accident). A unique
  // evidence max breaks it; if evidence ties too, hold out.
  const topScore = ranked[0][1].score;
  const voteTie = ranked.length > 1 && ranked[1][1].score === topScore;
  let pick;
  if (voteTie) {
    const ties = scored.filter((s) => ranked.slice(0, 3).some(([id, e]) => id === s.id && e.score === topScore));
    const byEv = [...ties].sort((a, b) => b.total - a.total);
    if (byEv.length > 1 && byEv[0].total === byEv[1].total) {
      // Same votes, same evidence: two real records of one franchise - the
      // main run and a split/special (Horimiya vs "Horimiya Piece"; Prison
      // School S1 vs its later 9-ep split). Not popularity: the ORIGINAL
      // broadcast premieres earliest, and both bind at the row's exact year.
      // Prefer the earliest TMDB date among candidates at the row year; only
      // when that too is unique is it a real holdout.
      const sameEv = byEv.filter((s) => s.total === byEv[0].total);
      const dateOf = (s) => Number(String(s.tmdbDate || "").replace(/\D/g, "").slice(0, 8)) || Infinity;
      const dated = sameEv.map((s) => ({ s, d: dateOf(s) }));
      const minD = Math.min(...dated.map((x) => x.d));
      const earliest = dated.filter((x) => x.d === minD);
      if (minD !== Infinity && earliest.length === 1) {
        log(`  [tie-break] ${tag}: earliest-premiere ${earliest[0].s.id} (${earliest[0].s.tmdbDate}) over ${sameEv.map((x) => x.id + "@" + (x.tmdbDate || "?")).join(" vs ")}`);
        pick = earliest[0].s;
      } else {
        log(`  [holdout] ${tag}: vote tie at ${topScore}, evidence tie at ${byEv[0].total} - ${byEv.map((s) => s.id).join(" vs ")} - never decided by popularity`);
        return null;
      }
    } else if (byEv.length && byEv[0].total > 0) pick = byEv[0];
    else {
      log(`  [holdout] ${tag}: vote tie at ${topScore}, no evidence to break it`);
      return null;
    }
  } else {
    // The VOTE decides the winner. Evidence vetoes or rescues - it never
    // re-ranks on its own, because a co-production short can outscore its own
    // parent film on shared crew/cast.
    pick = scored.find((s) => s.id === ranked[0][0]) || scored[0];
  }
  // Demote an unverifiable vote winner: no year, no crew, no cast (TMDB
  // record unreadable) must never beat a rival we CAN verify. This is what
  // stops Steins;Gate's live-action remake from shipping for the anime.
  if (pick.total === 0 && !pick.parts.year) {
    const better = scored.filter((s) => s !== pick && s.total > 0).sort((a, b) => b.total - a.total)[0];
    if (better) {
      log(`  [demote] ${tag}: ${pick.id} (unverifiable) -> ${better.id} (evidence ${better.total})`);
      pick = better;
    }
  }
  const hasYear = pick.parts.year > 0;
  let tier = null;
  if (pick.parts.decisive && hasYear) tier = "crew+year";
  else if (pick.srcs.length >= 2 && pick.votes >= 10) tier = "2-sources";
  else if (pick.votes >= 10 && hasYear) tier = "single-strong";
  else if (pick.parts.cast >= 2 && hasYear) tier = "cast+year";
  else if (pick.parts.writer && pick.parts.year === 4) tier = "writer+exact-year";
  // TMDB binding: the TMDB record's own external_ids.imdb_id IS this id, and
  // that record came back for the row's own query (score >= 1). Credits are
  // usually empty for anime, so this 3-way agreement (moctale name -> TMDB
  // search -> IMDb binding) is the ceiling of available evidence and is
  // authoritative, not popularity. The title need not be string-equal: TMDB
  // files "Grand Blue" as "Grand Blue Dreaming", "Hunter × Hunter" as
  // "Hunter x Hunter". The binding itself is the identity proof.
  else if (pick.imdb && pick.imdb === pick.id && pick.votes >= 1) {
    tier = "tmdb-bound";
  }
  // Off-year series binding (Your Lie in April: moctale carries the live-
  // action film's year for the anime row). Safe only when the row is a
  // series, the candidate is the sole one, TMDB binds it, and the year gap
  // is small - so a same-title work decades away can never be picked.
  else if (type === "series" && pick.imdb === pick.id && ranked.length === 1) {
    const tmYear = Number(String(pick.tmdbDate || "").slice(0, 4)) || null;
    if (!year || !tmYear || Math.abs(tmYear - year) <= 3) tier = "off-year-bound";
  }

  // Evidence rescore: only when the vote winner failed every tier.
  if (!tier) {
    const byEv = [...scored].sort((a, b) => b.total - a.total);
    const evTop = byEv[0];
    const evTie = byEv.length > 1 && byEv[1].total === evTop.total;
    if (!evTie && evTop.total > 0 && evTop.parts.year > 0 && (evTop.parts.decisive || evTop.parts.cast >= 2)) {
      log(`  [rescore] ${tag}: ${evTop.id} wins evidence (${evTop.total})`);
      pick = evTop;
      tier = evTop.parts.decisive ? "rescore-crew" : "rescore-cast";
    }
  }

  // Vote tie-break: the LAST resort, and only when evidence ties AND both
  // carry decisive identity + year AND one side's exact-title vote dominates
  // 10:1. Same-universe shorts (Wes Anderson's Dahl quartet) always tie on
  // crew/cast; the exact-title vote is what separates them.
  if (!tier && scored.length > 1) {
    const byEv = [...scored].sort((a, b) => b.total - a.total);
    const byVote = [...scored].sort((a, b) => b.votes - a.votes);
    if (byEv[0].total === byEv[1].total && byEv[0].parts.decisive && byEv[0].parts.year > 0 &&
        byVote[0].votes >= 10 * byVote[1].votes) {
      pick = byVote[0];
      tier = "tie-vote-margin";
      log(`  [tie-break] ${tag}: ${pick.id} by vote margin ${byVote.map((s) => s.id + ":" + s.votes).join(" vs ")}`);
    }
  }

  if (!tier) {
    const tied = scored.filter((s) => s.total === pick.total && s !== pick).length > 0;
    log(`  [holdout] ${tag}: ${tied ? "tie at " + pick.total : "no tier"} (vote ${pick.id}, parts ${JSON.stringify(pick.parts)})`);
    // A tie among unproven candidates is never decided by popularity.
    return tmdbFallback && !pick.id.startsWith("tt") && !pick.parts.year
      ? { imdb: null, tmdb: tmdbFallback.tmdbId, kind: tmdbFallback.kind, confidence: "HIGH", tier: "fallback" }
      : null;
  }

  // ── S5 emit ──
  // Prefer an IMDb id. A tmdb: id is emitted only when no IMDb equivalent
  // exists anywhere in the tally (TMDB genuinely has none for that work) -
  // never as a silent downgrade while an IMDb candidate was available.
  let emit = pick.id.startsWith("tmdb:") ? pick.imdb || null : pick.id;
  if (!emit) {
    const imdbRival = scored.find((s) => /^tt\d+$/.test(s.id) && s.total > 0);
    if (imdbRival && imdbRival.total >= pick.total - 1) {
      log(`  [emit] ${tag}: imdb-rival ${imdbRival.id} over ${pick.id}`);
      emit = imdbRival.id;
    } else {
      emit = pick.id;
    }
  }
  const confidence = pick.srcs.length >= 2 ? "HIGH" : "MEDIUM";
  log(`  [resolve] ${tag}: ${emit} (${tier}, score ${pick.total}, ${confidence}, ${pick.srcs.join("+")})`);
  return {
    imdb: /^tt\d+$/.test(emit) ? emit : null,
    tmdb: /^tt\d+$/.test(emit) ? (tmdbFallback ? tmdbFallback.tmdbId : null) : Number(String(emit).replace("tmdb:", "")),
    kind: pick.kind || type,
    confidence, tier,
  };
}
