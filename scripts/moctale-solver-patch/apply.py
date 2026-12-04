#!/usr/bin/env python3
"""Add the real-browser /login route to a checked-out CloudflareBypassForScraping.

We clone the pinned upstream commit in CI, then run this to overlay three
small edits (keeping the rest of the solver untouched). This avoids forking
a second repository: the patch lives in our repo and is applied at job time.

Run from the solver checkout root: python apply.py <repo_root> [<patch_dir>]
Idempotent: re-running is a no-op.
"""
import sys
from pathlib import Path


def patch(repo: Path, patch_dir: Path) -> None:
    core = repo / "cf_bypasser" / "core"
    srv = repo / "cf_bypasser" / "server"

    # 1) drop in the login module (full file - the only genuinely new code)
    (core / "login.py").write_text((patch_dir / "login.py").read_text(encoding="utf-8"), encoding="utf-8")

    # 2) bypasser.py: import the module, add login() + _job_login()
    bp = core / "bypasser.py"
    s = bp.read_text(encoding="utf-8")
    if "login as login_mod" not in s:
        # extend whichever line already imports turnstile from cf_bypasser.core
        import re
        s2, n = re.subn(
            r"from cf_bypasser\.core import ([^\n]*\bturnstile\b[^\n]*)",
            r"from cf_bypasser.core import \1, login as login_mod",
            s, count=1,
        )
        if n == 0:
            s2 = s.replace("from cf_bypasser.core import ", "from cf_bypasser.core import login as login_mod, ", 1)
        s = s2
    if "async def login(" not in s:
        method = '''    async def login(
        self, url, username, password,
        user_selector='input[name="username"]', pass_selector='input[name="password"]',
        submit_selector='button[type="submit"]', username_tab_text="username",
        auth_cookie="auth_token", proxy=None,
    ):
        proxy_server = None
        relayed = False
        try:
            proxy_server, relayed = await self._resolve_proxy(proxy)
            async with self.pool.lease() as slot:
                try:
                    data = await asyncio.wait_for(
                        self.pool.run(
                            self._job_login, slot.browser, url, username, password,
                            user_selector, pass_selector, submit_selector,
                            username_tab_text, auth_cookie, proxy_server,
                        ),
                        timeout=JOB_TIMEOUT_SECONDS + 30,
                    )
                except BaseException:
                    slot.poisoned = True
                    raise
            return data
        except Exception as e:
            self.log_message(f"Login error for {url}: {e}")
            return None
        finally:
            if relayed:
                await self.relays.release(proxy)

    def _job_login(self, browser, url, username, password, user_selector, pass_selector, submit_selector, username_tab_text, auth_cookie, proxy_server):
        with BrowserContextSession(browser, proxy_server) as session:
            return login_mod.login_and_get_cookie(
                session.tab, url, username, password,
                user_selector=user_selector, pass_selector=pass_selector,
                submit_selector=submit_selector, username_tab_text=username_tab_text,
                auth_cookie=auth_cookie, log=self.log_message,
                get_cookies=session.get_cookies,
            )

'''
        s = s.replace("    async def cleanup(self) -> None:", method + "    async def cleanup(self) -> None:", 1)
    bp.write_text(s, encoding="utf-8")

    # 3) models.py: LoginRequest / LoginResponse
    md = srv / "models.py"
    m = md.read_text(encoding="utf-8")
    if "class LoginRequest" not in m:
        m += '''


class LoginRequest(BaseModel):
    url: str
    username: str
    password: str
    user_selector: str = 'input[name="username"]'
    pass_selector: str = 'input[name="password"]'
    submit_selector: str = 'button[type="submit"]'
    username_tab_text: Optional[str] = "username"
    auth_cookie: str = "auth_token"
    proxy: Optional[str] = None


class LoginResponse(BaseModel):
    cookie: str
    user_agent: str = ""
'''
        md.write_text(m, encoding="utf-8")

    # 4) routes.py: import the models + add the POST /login route
    rt = srv / "routes.py"
    r = rt.read_text(encoding="utf-8")
    if "LoginRequest" not in r.split("@app.post(\"/login\"")[0]:
        r = r.replace("from cf_bypasser.server.models import (",
                      "from cf_bypasser.server.models import (\n    LoginRequest, LoginResponse,", 1)
    if '@app.post("/login"' not in r:
        marker = '    @app.get("/turnstile", response_model=TurnstileResponse'
        route = '''    @app.post("/login", response_model=LoginResponse, responses={400: {"model": ErrorResponse}, 500: {"model": ErrorResponse}})
    async def do_login(request: Request, login_req: LoginRequest, bypasser: CFBypasser = Depends(get_bypasser)):
        """Log in inside a real browser session; return the auth cookie."""
        if not is_safe_url(login_req.url):
            raise HTTPException(status_code=400, detail="Invalid or unsafe URL - localhost and private IPs are not allowed")
        try:
            data = await bypasser.login(
                url=login_req.url, username=login_req.username, password=login_req.password,
                user_selector=login_req.user_selector, pass_selector=login_req.pass_selector,
                submit_selector=login_req.submit_selector, username_tab_text=login_req.username_tab_text,
                auth_cookie=login_req.auth_cookie, proxy=login_req.proxy,
            )
            if not data or not data.get("cookie"):
                raise HTTPException(status_code=500, detail="Login failed (no auth cookie)")
            return LoginResponse(cookie=data["cookie"], user_agent=data.get("user_agent", ""))
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Error logging in to {login_req.url}: {e}")
            raise HTTPException(status_code=500, detail="Internal server error")

'''
        r = r.replace(marker, route + marker, 1)
    rt.write_text(r, encoding="utf-8")


if __name__ == "__main__":
    repo = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    patch_dir = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).parent
    patch(repo, patch_dir)
    print("solver /login patch applied")
