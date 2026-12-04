#!/usr/bin/env node
/**
 * Moctale login job (runs on GitHub Actions, ~every 25 days).
 *
 * Turnstile gates moctale's login form. Cloudflare's own egress and plain
 * headless browsers never render the widget; the self-hosted solver injects
 * a widget-only page and clicks it, producing a token that is sitekey-bound
 * (not IP-bound), so it validates from the runner. This script:
 *   1. GETs a token from the local solver (/turnstile),
 *   2. POSTs {username, password, captchaToken} to moctale,
 *   3. POSTs the returned auth_token to the worker's /moctale-login (PIN).
 *
 * It NEVER logs the token, the cookie or the auth response body. Credentials
 * arrive as env (GitHub secrets, auto-masked).
 *
 * Env: MOCTALE_USER, MOCTALE_PASS, WORKER_ORIGIN, ADMIN_PIN
 *      SOLVER_URL (default http://127.0.0.1:8000)
 *      MOCTALE_SITEKEY (default the public sitekey read at build time)
 */

const BASE = "https://www.moctale.in";
const SITEKEY = process.env.MOCTALE_SITEKEY || "0x4AAAAAABs1A7NneihAh2wg";
const SOLVER = process.env.SOLVER_URL || "http://127.0.0.1:8000";
const USER = process.env.MOCTALE_USER || "";
const PASS = process.env.MOCTALE_PASS || "";
const WORKER = process.env.WORKER_ORIGIN || "";
const PIN = process.env.ADMIN_PIN || "";

const say = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getToken() {
  const url = `${SOLVER}/turnstile?url=${encodeURIComponent(BASE + "/login")}&sitekey=${encodeURIComponent(SITEKEY)}&action=login`;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(90000) });
      if (res.ok) {
        const j = await res.json();
        if (j && typeof j.token === "string" && j.token) return { token: j.token, ua: j.user_agent || "" };
      }
    } catch (e) { say("token attempt", i + 1, "failed:", String(e.message).slice(0, 80)); }
    await sleep(3000);
  }
  return null;
}

async function login(token) {
  // POST the login THROUGH the worker: the runner's own IP is WAF-blocked on
  // the login route, but Cloudflare's egress (the worker) is not. The worker
  // forwards only /api/auth/login/username and returns Set-Cookie verbatim.
  const target = "https://www.moctale.in/api/auth/login/username";
  const res = await fetch(`${WORKER}/moctale-fetch?url=${encodeURIComponent(target)}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-proxy-key": process.env.MOCTALE_PROXY_KEY || "",
    },
    body: JSON.stringify({ username: USER, password: PASS, captchaToken: token }),
    signal: AbortSignal.timeout(60000),
  });
  let body = null;
  try { body = await res.json(); } catch {}
  // Safe diagnostics: status + message ONLY (never the token/cookie).
  say("  login http:", res.status, "| message:", (body && (body.message || body.error)) ? String(body.message || body.error).slice(0, 80) : "(none)", "| set-cookie:", res.headers.get("set-cookie") ? "yes" : "no");
  const setCookie = res.headers.get("set-cookie") || "";
  // The token is in body.message when success - never print `body`.
  const cookie = setCookie.includes("auth_token=")
    ? setCookie.split("auth_token=")[1].split(";")[0]
    : (body && body.success && typeof body.message === "string" ? body.message : "");
  return { status: res.status, ok: res.status === 200 && !!body && body.success === true && !!cookie, cookie };
}

async function pushToWorker(cookie) {
  const res = await fetch(`${WORKER}/moctale-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-admin-pin": PIN },
    body: JSON.stringify({ token: cookie }),
    signal: AbortSignal.timeout(20000),
  });
  return res.status;
}

async function main() {
  if (!USER || !PASS) { say("MISSING credentials"); return 1; }
  if (!WORKER) { say("MISSING WORKER_ORIGIN"); return 1; }
  say("creds present (user len " + USER.length + ", pass len " + PASS.length + ")");

  const t = await getToken();
  say("turnstile:", t ? "token len " + t.token.length : "FAILED");
  if (!t) return 1;

  const l = await login(t.token);
  say("login status:", l.status, "| auth:", l.ok ? "yes" : "no");
  if (!l.ok) return 1;

  const push = await pushToWorker(l.cookie);
  say("worker push:", push === 200 ? "ok" : "status " + push);
  say("RESULT:", push === 200 ? "PASS" : "FAIL");
  return push === 200 ? 0 : 1;
}

main().then((c) => process.exit(c)).catch((e) => { console.error("FATAL:", String(e.message).slice(0, 200)); process.exit(1); });
