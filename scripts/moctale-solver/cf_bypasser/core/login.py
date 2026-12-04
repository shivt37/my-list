"""Log in to a site inside the solver's REAL browser session.

The /turnstile path mints a token from a phantom widget-only page, and many
sites (moctale among them) then reject the login POST from any non-browser
client because the WAF never saw that session. This module instead drives
the actual login form: navigate, click the Turnstile checkbox, fill the
credential inputs, submit, and read the auth cookie out of the resulting
browser session. Everything happens in one real browser context, so the
cookies and the WAF challenge belong to the same visitor.

The caller supplies the field selectors and the success signal (an auth
cookie name), so this stays site-agnostic.
"""

from __future__ import annotations

import time
from typing import Any, Callable, Dict, Optional

DEFAULT_TIMEOUT = 90


def login_and_get_cookie(
    tab: Any,
    url: str,
    username: str,
    password: str,
    *,
    user_selector: str = 'input[name="username"]',
    pass_selector: str = 'input[name="password"]',
    username_tab_text: Optional[str] = "username",
    submit_selector: str = 'button[type="submit"]',
    auth_cookie: str = "auth_token",
    timeout: float = DEFAULT_TIMEOUT,
    log: Callable[[str], None] = print,
    get_cookies: Optional[Callable[[], Dict[str, str]]] = None,
) -> Optional[Dict[str, Any]]:
    """Return {cookie, user_agent} on success, else None. Never logs secrets."""
    start = time.monotonic()
    deadline = start + timeout

    log(f"Opening login page: {url}")
    tab.get(url, retry=0, timeout=30)

    # Some sites default to a phone-tab; switch to the username tab if present.
    if username_tab_text:
        try:
            tab.run_js(
                """(function(txt){
                    var b=[].slice.call(document.querySelectorAll('button[type=button]'))
                        .find(function(x){return new RegExp('^'+txt+'$','i').test((x.textContent||'').trim());});
                    if(b) b.click();
                })(arguments[0])""",
                username_tab_text,
            )
        except Exception as e:
            log(f"username-tab switch skipped: {e}")

    # Wait for the Turnstile response input to fill (auto-solve or after a click).
    log("Waiting for Turnstile token...")
    token_ready = False
    clicked = False
    while time.monotonic() < deadline:
        try:
            token_len = tab.run_js(
                """return (function(){var e=document.querySelector('input[name="cf-turnstile-response"]');return e?e.value.length:0;})()"""
            )
        except Exception:
            token_len = 0
        if token_len and int(token_len) > 0:
            token_ready = True
            break
        if not clicked:
            # click the widget once, then keep polling for the auto-pass
            try:
                box = tab.run_js(
                    """return (function(){var f=document.querySelector('iframe[src*="challenges.cloudflare"]');if(!f)return null;var b=f.getBoundingClientRect();return b.width?{x:b.x,y:b.y,w:b.width,h:b.height}:null;})()"""
                )
                if box and isinstance(box, dict) and box.get("w"):
                    tab.run_cdp(
                        "Input.dispatchMouseEvent",
                        type="mousePressed", x=box["x"] + box["w"] / 2, y=box["y"] + box["h"] / 2,
                        button="left", clickCount=1,
                    )
                    tab.run_cdp(
                        "Input.dispatchMouseEvent",
                        type="mouseReleased", x=box["x"] + box["w"] / 2, y=box["y"] + box["h"] / 2,
                        button="left", clickCount=1,
                    )
                    clicked = True
            except Exception as e:
                log(f"widget click skipped: {e}")
        time.sleep(2)

    if not token_ready:
        log("Turnstile token not obtained within timeout")
        return None
    log("Turnstile token present; filling credentials")

    # Fill via the native value setter so React sees the change.
    try:
        tab.run_js(
            """(function(u,p,us,ps){
                function set(el,v){var d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');
                    d.set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}
                var U=document.querySelector(us),P=document.querySelector(ps);
                if(!U||!P)return 'missing';
                set(U,u);set(P,p);return 'ok';
            })(arguments[0],arguments[1],arguments[2],arguments[3])""",
            username, password, user_selector, pass_selector,
        )
        time.sleep(1)
        tab.run_js(
            """(function(sel){var b=document.querySelector(sel);if(b)b.click();return b?'clicked':'no-btn';})(arguments[0])""",
            submit_selector,
        )
    except Exception as e:
        log(f"form submit failed: {e}")
        return None

    # Poll the cookie jar for the auth cookie (navigation may or may not happen).
    log("Waiting for auth cookie...")
    while time.monotonic() < deadline:
        jar = {}
        try:
            if get_cookies is not None:
                jar = get_cookies() or {}
            elif hasattr(tab, "cookies"):
                for c in tab.cookies(all_domains=True) or []:
                    jar[c.name if hasattr(c, "name") else c["name"]] = c.value if hasattr(c, "value") else c["value"]
        except Exception as e:
            log(f"cookie read error: {e}")
            jar = {}
        if jar.get(auth_cookie):
            ua = ""
            try:
                ua = tab.run_js("return navigator.userAgent")
            except Exception:
                pass
            log(f"Auth cookie obtained after {int(time.monotonic() - start)}s")
            return {"cookie": jar[auth_cookie], "user_agent": ua}
        time.sleep(2)

    log("Auth cookie not found within timeout")
    return None


def login_with_token(
    tab: Any,
    url: str,
    token: str,
    username: str,
    password: str,
    *,
    auth_cookie: str = "auth_token",
    log: Callable[[str], None] = print,
    get_cookies: Optional[Callable[[], Dict[str, str]]] = None,
) -> Optional[Dict[str, Any]]:
    """Log in from inside the page with a pre-solved Turnstile token.

    The Turnstile token is minted by inject_and_solve_turnstile (a
    widget-only page for the target origin). Rather than POST it from a
    separate HTTP client - which moctale's WAF rejects - run the login
    fetch FROM the page, so the request carries the browser's own
    cf_clearance cookie, UA, and TLS. That is a real browser request.
    """
    import json as _json
    payload = _json.dumps({"username": username, "password": password, "captchaToken": token})
    # Runtime.evaluate with awaitPromise resolves the fetch promise to a JSON
    # string, which is far more reliable than the run_async_js callback path.
    expr = (
        "(async function(){try{var r=await fetch(" + _json.dumps(url) + ",{method:'POST',credentials:'include',"
        "headers:{'Content-Type':'application/json','Accept':'application/json, text/plain, */*'},"
        "body:" + _json.dumps(payload) + "});var t=await r.text();"
        "return JSON.stringify({status:r.status,body:t});}catch(e){return JSON.stringify({status:-1,body:String(e)});}})()"
    )
    try:
        raw = tab.run_cdp("Runtime.evaluate", expression=expr, awaitPromise=True, returnByValue=True)
        val = raw.get("result", {}).get("value") if isinstance(raw, dict) else None
        res = _json.loads(val) if val else {}
    except Exception as e:
        log(f"in-page fetch failed: {e}")
        return None
    status = res.get("status") if isinstance(res, dict) else None
    body = (res.get("body") if isinstance(res, dict) else "") or ""
    ok = status == 200 and '"success":true' in body.replace(" ", "")
    log(f"in-page login status: {status} | success: {ok}")
    if not ok:
        log(f"in-page login body: {body[:120]}")
        return None
    jar = {}
    try:
        if get_cookies is not None:
            jar = get_cookies() or {}
    except Exception:
        jar = {}
    cookie = jar.get(auth_cookie)
    if not cookie:
        # fall back to the token echoed in the body message
        try:
            cookie = _json.loads(body).get("message")
        except Exception:
            cookie = None
    if not cookie:
        log("auth cookie not in jar or body")
        return None
    log(f"auth cookie obtained len {len(cookie)}")
    ua = ""
    try:
        ua = tab.run_js("return navigator.userAgent")
    except Exception:
        pass
    return {"cookie": cookie, "user_agent": ua}
