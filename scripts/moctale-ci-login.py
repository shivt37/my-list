"""CI login probe for moctale via the self-hosted Turnstile solver.
Flow: start solver (Chrome) -> GET /turnstile token -> POST /api/auth/login/username with captchaToken.
Prints only pass/fail + cookie length. Never prints credentials or token.
"""
import os, sys, json, time, subprocess, urllib.request, urllib.parse, socket

BASE = "https://www.moctale.in"
SITEKEY = "0x4AAAAAABs1A7NneihAh2wg"
USER = os.environ.get("MOCTALE_USER", "")
PASS = os.environ.get("MOCTALE_PASS", "")
SOLVER = os.environ.get("SOLVER_URL", "http://127.0.0.1:8000")
HEADLESS = os.environ.get("SOLVER_HEADLESS", "true") == "true"

def log(*a): print(*a, flush=True)

def wait_port(port, secs=90):
    end = time.time() + secs
    while time.time() < end:
        try:
            s = socket.create_connection(("127.0.0.1", port), timeout=1); s.close(); return True
        except OSError: time.sleep(2)
    return False

def get_token():
    url = SOLVER + "/turnstile?" + urllib.parse.urlencode({"url": BASE + "/login", "sitekey": SITEKEY, "action": "login"})
    for i in range(3):
        try:
            with urllib.request.urlopen(url, timeout=90) as r:
                j = json.loads(r.read())
                if j.get("token"): return j["token"], j.get("user_agent", "")
        except Exception as e:
            log("token try", i, "err", str(e)[:80]); time.sleep(3)
    return None, ""

def login(token, ua):
    body = json.dumps({"username": USER, "password": PASS, "captchaToken": token}).encode()
    req = urllib.request.Request(BASE + "/api/auth/login/username", data=body, method="POST",
        headers={"Content-Type": "application/json", "User-Agent": ua or "Mozilla/5.0", "Referer": BASE + "/login", "Origin": BASE, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = r.read().decode(); sc = r.headers.get("Set-Cookie") or ""
        return r.status, data[:200], sc

def main():
    if not USER or not PASS: log("missing creds"); return 1
    log("starting solver:", "headless" if HEADLESS else "headed")
    cmd = [sys.executable, "server.py", "--host", "127.0.0.1", "--port", "8000", "--browsers", "1"]
    if HEADLESS: cmd.append("--headless")
    env = dict(os.environ, CF_BROWSER_PATH=os.environ.get("CF_BROWSER_PATH", ""))
    proc = subprocess.Popen(cmd, cwd=os.environ.get("SOLVER_DIR", "."), env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        if not wait_port(8000, 90): log("solver did not start"); return 1
        log("solver up")
        tok, ua = get_token()
        log("token:", "got len=%d" % len(tok) if tok else "FAILED")
        if not tok: return 1
        st, body, sc = login(tok, ua)
        log("login status:", st, "body:", body[:80])
        has = "auth_token=" in sc
        log("AUTH COOKIE:", "PRESENT" if has else "MISSING")
        if has:
            # save cookie for the worker relay step (CI artifact masked)
            ck = sc.split("auth_token=", 1)[1].split(";", 1)[0]
            open("moctale-cookie.txt", "w").write(ck)
            log("cookie length:", len(ck))
        log("RESULT:", "PASS" if has else "FAIL")
        return 0 if has else 1
    finally:
        proc.terminate()
        try: proc.wait(10)
        except Exception: proc.kill()

sys.exit(main())
