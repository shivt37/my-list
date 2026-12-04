# Vendored: CloudflareBypassForScraping

Upstream: https://github.com/sarperavci/CloudflareBypassForScraping
Base commit: dab3ffbc2198673ef331f6dba388cf6b75edd0a8
License: MIT (see LICENSE)

Local change: a `POST /login` route (cf_bypasser/core/login.py, plus the
`login()` / `_job_login` methods in bypasser.py, the LoginRequest/LoginResponse
models, and the route in server/routes.py). It drives the real login form inside
one browser session, because a phantom Turnstile token is rejected by moctale's
WAF. Everything else is upstream, unmodified. Re-apply this change if the
vendored copy is ever refreshed from upstream.
