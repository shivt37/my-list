#!/usr/bin/env node
/**
 * Moctale login job (GitHub Actions, ~every 25 days).
 *
 * Logs in INSIDE a real browser session via the self-hosted solver's
 * /login route (navigate the real login page -> click Turnstile -> fill the
 * form -> submit -> read the auth cookie). A phantom-token approach does
 * not work: moctale's WAF rejects the login POST from any non-browser
 * client, so the whole flow must run in one real visitor session.
 *
 * Then POSTs the auth_token to the worker's PIN-gated /moctale-login so the
 * scrape job can read through the proxy. Never logs the token or password.
 *
 * Env: MOCTALE_USER, MOCTALE_PASS, WORKER_ORIGIN, ADMIN_PIN
 *      SOLVER_URL (default http://127.0.0.1:8000)
 */

const LOGIN_PAGE = "https://www.moctale.in/login";
const SOLVER = process.env.SOLVER_URL || "http://127.0.0.1:8000";
const USER = process.env.MOCTALE_USER || "";
const PASS = process.env.MOCTALE_PASS || "";
const WORKER = process.env.WORKER_ORIGIN || "";
const PIN = process.env.ADMIN_PIN || "";

const say = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function solverLogin() {
  const body = JSON.stringify({
    url: LOGIN_PAGE,
    username: USER,
    password: PASS,
    user_selector: 'input[name="username"]',
    pass_selector: 'input[name="password"]',
    submit_selector: 'button[type="submit"]',
    username_tab_text: "username",
    auth_cookie: "auth_token",
  });
  for (let i = 0; i < 2; i++) {
    try {
      const res = await fetch(`${SOLVER}/login`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body, signal: AbortSignal.timeout(200000),
      });
      const j = await res.json().catch(() => null);
      if (res.ok && j && j.cookie) return j.cookie;
      say("login attempt", i + 1, "status", res.status, "| detail:", (j && (j.detail || j.error)) ? String(j.detail || j.error).slice(0, 120) : "?", "| cookie:", j && j.cookie ? "yes" : "no");
    } catch (e) {
      say("login attempt", i + 1, "error:", String(e.message).slice(0, 80));
    }
    await sleep(5000);
  }
  return null;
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

  const cookie = await solverLogin();
  say("auth cookie:", cookie ? "obtained len " + cookie.length : "FAILED");
  if (!cookie) return 1;

  const push = await pushToWorker(cookie);
  say("worker push:", push === 200 ? "ok" : "status " + push);
  say("RESULT:", push === 200 ? "PASS" : "FAIL");
  return push === 200 ? 0 : 1;
}

main().then((c) => process.exit(c)).catch((e) => { console.error("FATAL:", String(e.message).slice(0, 200)); process.exit(1); });
