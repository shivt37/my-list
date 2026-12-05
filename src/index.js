// my-list worker - phase 1: MDBList scraper module only.
// Thin router: config lives in KV, catalog data in repo data/ (GitHub
// Pages), scraping happens in GitHub Actions. The clock is the Clock
// Durable Object (src/clock.js) - a single hourly Cron Trigger only acts
// as its watchdog via /ensure.

import { loadConfig } from "./config.js";
import { handleClockWatchdog } from "./cron.js";

// Durable Object class must be exported from the entry module for the
// CLOCK binding (wrangler.toml). Re-export keeps the class in clock.js,
// which has zero worker-only imports so it loads under plain node tests.
export { Clock } from "./clock.js";
import { buildManifest, MANIFEST_MODULES, handleCatalog, handleStatus, handleSaveConfig, handleExportConfig, handleTriggerRefresh, handleRunsPost, handleClockNext, handleTsFetch, handleTmdbSearch, handleTmdbPreviewDiscover, handleTmdbNetworkSearch, handleTmdbNetworkDetail, handleTmdbDetail, handleMdblistOfficialCatalog, configureResponse, CATALOG_RE, handleMoctaleLogin, handleMoctaleFetch } from "./routes.js";
import { statusPageResponse } from "./status.js";
import { checkSession, isPublic, isAdminPath, isAuthEnabled, handleLogin, handleLogout, loginPageHtml, pinMatches, rateLimitLogin } from "./auth.js";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
};

function json(body, status = 200, extraHeaders = {}) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body, null, 2), {
    status,
    headers: { "content-type": "application/json", "x-content-type-options": "nosniff", ...corsHeaders, ...extraHeaders },
  });
}

export default {
  // Watchdog tick for the Clock DO - the clock itself owns all schedule
  // times (config.schedules); this trigger only verifies its alarm chain.
  // Never throws after partial success - a throw would make the runtime
  // redeliver (see src/clock.js).
  async scheduled(controller, env) {
    await handleClockWatchdog(env);
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { ...corsHeaders, "Access-Control-Allow-Methods": "GET, POST, OPTIONS" } });
    }

    // ── AUTH ROUTES (always reachable, no session required) ──
    if (pathname === "/configure/login" && request.method === "POST") {
      return handleLogin(env, request);
    }
    if (pathname === "/configure/logout" && (request.method === "POST" || request.method === "GET")) {
      return handleLogout();
    }

    // ── GATE EVERYTHING ELSE (admin page + admin control APIs) ──
    // AUTH_ENABLED="false" skips the session check entirely (login page,
    // rate limiter, cookies all stay intact but bypassed - re-enable is
    // instant and requires no session migration).
    if (isAuthEnabled(env) && isAdminPath(pathname) && !isPublic(pathname)) {
      const sess = await checkSession(env, request);
      if (!sess.ok) {
        const accept = request.headers.get("Accept") || "";
        if (accept.includes("text/html") && pathname === "/configure") {
          return new Response(loginPageHtml({ error: null, blocked: false }), {
            headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
          });
        }
        return json({ error: "Unauthorized - log in at /configure first." }, 401);
      }
    }

    if (pathname === "/" || pathname === "") {
      return new Response(
        "my-list - Stremio addon\nConfigure: /configure\nManifest: /manifest.json\nStatus: /status",
        { headers: { "Content-Type": "text/plain" } }
      );
    }

    if (pathname === "/configure") {
      const cfg = await loadConfig(env.STORE);
      return configureResponse(env, url.origin, cfg);
    }

    if (pathname === "/manifest.json") {
      return json(await buildManifest(env));
    }

    // Per-module filtered manifest: /m/<module>/manifest.json (ts = tvstats).
    // Distinct addon id per module so Stremio/Nuvio install it separately.
    const moduleManifest = pathname.match(/^\/m\/([a-z]+)\/manifest\.json$/);
    if (moduleManifest) {
      const mod = moduleManifest[1] === "ts" ? "tvstats" : moduleManifest[1];
      if (!MANIFEST_MODULES.includes(mod)) return json({ error: "Unknown module" }, 404);
      return json(await buildManifest(env, mod));
    }

    const catalogMatch = pathname.match(CATALOG_RE);
    if (catalogMatch) {
      const [, type, catalogId, extra] = catalogMatch;
      const skipMatch = (extra || "").match(/skip=(\d+)/);
      const skip = skipMatch ? parseInt(skipMatch[1], 10) : 0;
      return handleCatalog(env, type, catalogId, skip);
    }

    if (pathname === "/status") {
      // HTML UI by default; ?format=json keeps the raw feed (tests + tooling).
      if (new URL(request.url).searchParams.get("format") === "json") {
        return handleStatus(env, request);
      }
      return statusPageResponse(env, request);
    }

    if (pathname === "/save-config" && request.method === "POST") {
      return handleSaveConfig(env, request);
    }

    if (pathname === "/export-config") {
      return handleExportConfig(env, request);
    }

    if (pathname === "/clock-next") {
      return handleClockNext(env, request);
    }

    if (pathname === "/trigger-refresh" && request.method === "POST") {
      return handleTriggerRefresh(env, request);
    }

    if (pathname === "/runs" && request.method === "POST") {
      return handleRunsPost(env, request);
    }

    // Television Stats fetch proxy (host-allowlisted in the handler).
    if (pathname === "/ts-fetch") {
      return handleTsFetch(env, request);
    }

    // Moctale: keyed fetch proxy (machine endpoint) + PIN-gated token vault.
    if (pathname === "/moctale-fetch") {
      return handleMoctaleFetch(env, request);
    }
    if (pathname === "/moctale-login" && request.method === "POST") {
      // Machine callers (the CI login job) send x-admin-pin; the configure
      // UI may send the session cookie. Fail closed when ADMIN_PIN is unset.
      if (isAuthEnabled(env) && !isPublic(pathname)) {
        const session = await checkSession(env, request);
        if (!session.ok) {
          // PIN attempts are throttled exactly like /configure/login - an
          // unthrottled PIN endpoint is a brute-force oracle for ADMIN_PIN.
          const rl = await rateLimitLogin(env.STORE, request);
          if (rl.blocked) return json({ error: "Too many attempts. Try again later." }, 429);
          const pin = String(request.headers.get("x-admin-pin") || "");
          if (!env.ADMIN_PIN || !(await pinMatches(env, pin))) {
            return json({ error: "PIN required." }, 401);
          }
        }
      }
      return handleMoctaleLogin(env, request);
    }

    // TMDB live helpers (Discover form search boxes + preview).
    const tmdbSearchMatch = pathname.match(/^\/tmdb\/search-(keyword|company|collection|title)$/);
    if (tmdbSearchMatch) {
      const query = url.searchParams.get("query") || "";
      return handleTmdbSearch(env, tmdbSearchMatch[1], query, url.searchParams.get("type"));
    }

    if (pathname === "/tmdb/preview-discover" && request.method === "POST") {
      return handleTmdbPreviewDiscover(env, request);
    }

    // Network picker helpers: site-route search proxy + id resolver.
    if (pathname === "/tmdb/search-network") {
      return handleTmdbNetworkSearch(env, url);
    }
    const tmdbNetworkMatch = pathname.match(/^\/tmdb\/network\/(\d{1,8})$/);
    if (tmdbNetworkMatch) {
      return handleTmdbNetworkDetail(env, Number(tmdbNetworkMatch[1]));
    }
    // Pasted-link id resolver for keyword/company/collection pickers.
    const tmdbDetailMatch = pathname.match(/^\/tmdb\/detail\/(company|collection|keyword)\/(\d{1,8})$/);
    if (tmdbDetailMatch) {
      return handleTmdbDetail(env, tmdbDetailMatch[1], Number(tmdbDetailMatch[2]));
    }

    // Official picker: live MDBList catalog minus already-configured slugs.
    if (pathname === "/mdblist/official-catalog") {
      return handleMdblistOfficialCatalog(env);
    }

    return json({ error: "Not found" }, 404);
  },
};
