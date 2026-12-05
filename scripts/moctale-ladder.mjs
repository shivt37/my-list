// Moctale id resolver - the rt.mjs ladder, ported.
//
// A moctale row is { name, year, is_show, slug } with NO id anywhere on the
// site. We resolve it to an IMDb id (or a tmdb: fallback) by VOTE across
// three independent sources, then VERIFY the winner. Never guesses: an
// unproven row comes back null and the caller holds it out.
//
// Pure functions + injectable fetchers so the whole ladder is unit-testable
// offline (no network in tests).

// ── normalization (identical rules to rt.mjs) ──
export function normTitle(s) {
  let x = String(s || "").toLowerCase().trim();
  x = x.normalize("NFKD").replace(/[̀-ͯ]/g, "");
  x = x.replace(/&/g, " and ");
  // Roman numerals II-IV fold to digits (sources disagree). V/VI not folded:
  // "V" is also a letter (V/H/S) and folding manufactures collisions.
  x = x.replace(/\bii\b/g, "2").replace(/\biii\b/g, "3").replace(/\biv\b/g, "4");
  x = x.replace(/[‐‑‒–—―−-]/g, " ").replace(/[^a-z0-9 ]/g, "");
  return x.replace(/\s+/g, " ").trim();
}

// Title variants for recall - ADDITIVE, exact always tried first. Moctale
// sells some films under a different title than TMDB/IMDb:
//   "Dune: Part One" (moctale) vs "Dune" (TMDB/IMDb)
//   "X: The Conclusion" vs "X"
// Each variant is only ever an EXACT-match key - never fuzzy - so "Below"
// can never match "Five Feet Below".
export function titleKeys(t) {
  const full = normTitle(t);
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
    // Order-swap: same token MULTISET and the first tokens differ, i.e. the
    // tokens are a permutation ("Lee Chang-dong" / "Chang-dong Lee",
    // "Nolan Christopher" / "Christopher Nolan"). A multiset match where the
    // first tokens are EQUAL is just the earlier branch's case and must not
    // be re-accepted here; and a match where surnames differ but a token
    // was substituted ("John Smith"/"Jane Smith") is not a permutation at
    // all - the multisets differ, so the sort comparison already fails.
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

// Decide one row. ctx supplies the network:
//   ctx.tmdbSearch(type, titleKeys, year) -> [{id, name, year, kind}]
//   ctx.tmdbExternal(kind, tmdbId)        -> {imdb}
//   ctx.imdbSuggest(titleKeys, year)      -> [{id, title, year, kind}]
//   ctx.cinemeta(type, keys, year)        -> [{id, name, year}]
//   (all may throw/return [] -> that vote abstains)
//
// Returns {imdb, tmdb, kind, confidence} or null.
//   confidence HIGH   = winner has 2+ agreeing sources (or tmdb: fallback)
//   confidence MEDIUM = single strong source, year+kind gates green
export async function resolveRow(row, ctx, log = () => {}) {
  const tag = row.slug || row.name;
  const keys = titleKeys(row.name);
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
    if (meta) { if (meta.numericId) e.numericId = meta.numericId; if (meta.mediaType) e.mediaType = meta.mediaType; }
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
  if (tally.size === 0) {
    // No agreeing IMDb id anywhere: ship the TMDB record as a fallback
    // (TMDB's own record type is the kind - no episode ambiguity).
    if (tmdbFallback && tmdbFallback.tmdbId) {
      log(`  [tmdb-fallback] ${tag}: tmdb:${tmdbFallback.tmdbId} (no IMDb id anywhere)`);
      return { imdb: null, tmdb: tmdbFallback.tmdbId, kind: tmdbFallback.kind, confidence: "HIGH" };
    }
    return null;
  }

  // ── crew gate + cast corroboration (ported from RT) ──
  // moctale ships crew_list (roles) and actor_list (characters), which RT's
  // source does not - so we can PROVE a candidate instead of voting for it.
  //   * movies   -> moctale directors/crew  vs TMDB credits Directors
  //   * series   -> creators/showrunners    vs TMDB created_by + crew
  // Disjoint crew = veto (both sides present). A match scores +6. Cast
  // overlap scores +1 each, capped at 3; both can only RAISE a row.
  // Missing data on either side abstains - it never blocks.
  if (ctx.tmdbCrew && ((row.crewNames && row.crewNames.length) || (row.castNames && row.castNames.length))) {
    for (const [id, e] of tally) {
      if (!e.numericId || !e.mediaType) continue;
      let crew = null;
      try { crew = await ctx.tmdbCrew(e.mediaType, e.numericId); } catch { crew = null; }
      if (!crew) { log(`  [crew-skip] ${tag}: imdb:${id} no TMDB crew (abstain)`); continue; }
      const isSeries = e.mediaType === "tv";
      // [] is truthy: fall back to crewNames only when the role list is EMPTY.
      const pick = (primary, fallback) => (primary && primary.length ? primary : (fallback || []));
      const moNames = isSeries ? pick(row.creatorNames, row.crewNames) : pick(row.directorNames, row.crewNames);
      const tmNames = isSeries ? crew.creators.concat(crew.directors) : crew.directors;
      if (moNames.length && tmNames.length) {
        if (!crewAgree(moNames, tmNames)) {
          e.vetoed = true;
          log(`  [crew-veto] ${tag}: imdb:${id} ${isSeries ? "creators" : "directors"} disjoint (moctale: ${moNames.slice(0, 2).join(", ")} | tmdb: ${tmNames.slice(0, 2).join(", ")})`);
          continue;
        }
        e.score += 6;                            // decisive corroboration
        log(`  [crew-ok] ${tag}: imdb:${id} crew matches (${moNames.slice(0, 2).join(", ")})`);
      }
      // cast overlap: capped, corroboration only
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
  const [topId, top] = ranked[0];
  // A tie at the top is ambiguous -> hold out (never decided by popularity).
  if (ranked.length > 1 && ranked[1][1].score === top.score) {
    log(`  [holdout] ${tag}: tie at ${top.score} - ${ranked.slice(0, 3).map(([id, e]) => id + "(" + e.score + ")").join(" vs ")} - never decided by popularity`);
    return null;
  }
  // Single source, single vote: allowed (MEDIUM), the year gate already ran.
  const confidence = top.srcs.size >= 2 ? "HIGH" : "MEDIUM";
  log(`  [resolve] ${tag}: imdb:${topId} (score ${top.score}, ${confidence}, ${[...top.srcs].join("+")})`);
  return { imdb: topId, tmdb: tmdbFallback ? tmdbFallback.tmdbId : null, kind: top.kind || type, confidence };
}
