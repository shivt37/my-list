"""CI probe: prove moctale login works on GitHub Actions Ubuntu + Xvfb.
Prints ONLY pass/fail milestones and counts. NEVER prints credentials or tokens.
"""
import asyncio, os, sys, json, traceback, logging
logging.basicConfig(level=logging.INFO, format="%(name)s %(levelname)s %(message)s")

BASE = "https://www.moctale.in"
USER = os.environ.get("MOCTALE_USER", "")
PASS = os.environ.get("MOCTALE_PASS", "")

def log(*a): print(*a, flush=True)

async def main():
    import nodriver as uc
    if not USER or not PASS:
        log("MISSING secrets"); return 1
    log("creds present (user chars:", len(USER), "pass chars:", len(PASS), ")")

    import shutil as _sh
    chrome = _sh.which("google-chrome") or _sh.which("google-chrome-stable") or "/usr/bin/google-chrome"
    log("chrome path:", chrome)
    browser = await uc.start(headless=False, no_sandbox=True, browser_executable_path=chrome, browser_args=[
        "--disable-dev-shm-usage", "--disable-gpu",
        "--window-position=0,0", "--window-size=1280,1024", "--lang=en-US"], lang="en-US")
    try:
        page = await browser.get(BASE + "/login", new_tab=False) if False else await browser.get(BASE + "/login")
        await page.sleep(8)
        log("title:", await page.evaluate("document.title"))

        # Username tab
        await page.evaluate("""(function(){const b=[...document.querySelectorAll('button[type=button]')].find(x=>/^username$/i.test(x.textContent.trim()));if(b)b.click();})()""")
        await page.sleep(1)

        # Turnstile: wait for auto-solve, then pyautogui OS-click fallback (non-residential IP need)
        async def tok_len():
            return await page.evaluate('(document.querySelector(\'input[name="cf-turnstile-response"]\')||{}).value?.length || 0') or 0
        tok = 0
        for i in range(30):
            tok = await tok_len()
            if tok: break
            await page.sleep(2)
        if not tok:
            log("auto-solve timeout; pyautogui click fallback")
            try:
                import pyautogui
                pyautogui.FAILSAFE = False
                raw = await page.evaluate("""JSON.stringify((function(){
                    const out=[]; document.querySelectorAll('iframe').forEach(function(f){const b=f.getBoundingClientRect(); if(b.width>50) out.push({x:b.x,y:b.y,w:b.width,h:b.height,src:(f.src||'').slice(0,60)});});
                    return {title:document.title, iframes:out, turnstileResp: !!document.querySelector('input[name="cf-turnstile-response"]')};})())""")
                info = json.loads(raw) if isinstance(raw, str) else {}
                log("state:", json.dumps(info)[:300])
                for fr in (info.get("iframes") or []):
                    if "challenges.cloudflare" in fr.get("src", "") or fr.get("w", 0) > 250:
                        pyautogui.moveTo(fr["x"] + 30, fr["y"] + fr["h"] / 2, duration=0.5)
                        await page.sleep(0.3); pyautogui.click(); await page.sleep(5)
                        tok = await tok_len()
                        if tok: break
            except Exception as e:
                log("pyautogui err:", str(e)[:80])
            if not tok:
                for i in range(10):
                    tok = await tok_len()
                    if tok: break
                    await page.sleep(2)
        log("TURNSTILE:", "solved len=%d" % tok if tok else "FAILED")
        if not tok:
            await page.save_screenshot("moctale-notoken.png"); return 1

        # Fill + submit
        await page.evaluate("""(function(u,p){
            const set=(el,v)=>{const d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');
                d.set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
            set(document.querySelector('input[name="username"]'),u);
            set(document.querySelector('input[name="password"]'),p);
            document.querySelector('button[type="submit"]').click();
        })(%s,%s)""" % (json.dumps(USER), json.dumps(PASS)))
        await page.sleep(8000)

        sess = await page.evaluate('fetch("/api/identity/check/session",{credentials:"include"}).then(r=>r.text())', await_promise=True)
        log("SESSION:", str(sess)[:60])
        authed = "valid" in str(sess).lower()

        # Gated checks: Top 100 + discover + franchise items
        top = await page.evaluate('fetch("/api/activity/top-hundred?order_by=PERFECT&content_type=MOVIE",{credentials:"include"}).then(r=>r.ok?r.json().then(j=>j.length):-r.status)', await_promise=True)
        disc = await page.evaluate('fetch("/api/library/content-discover?page=1&is_editor_choice=true",{credentials:"include"}).then(r=>r.ok?r.json().then(j=>j.count):-r.status)', await_promise=True)
        fr = await page.evaluate('fetch("/api/explore/watchlist/7PXRKF14/content?page=1",{credentials:"include"}).then(r=>r.ok?r.json().then(j=>j.length):-r.status)', await_promise=True)
        log("TOP100 count:", top)
        log("DISCOVER(select) total:", disc)
        log("FRANCHISE(MCU) items:", fr)

        ok = authed and isinstance(top, int) and top >= 100 and isinstance(disc, int) and disc > 0 and isinstance(fr, int) and fr > 0
        log("RESULT:", "PASS" if ok else "FAIL")
        return 0 if ok else 1
    except Exception:
        log("EXC:", traceback.format_exc()[:800]); return 2
    finally:
        try: browser.stop()
        except: pass

sys.exit(asyncio.run(main()))
