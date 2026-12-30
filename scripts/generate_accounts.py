#!/usr/bin/env python3
"""
Reiya Account Generator
Generates Roblox accounts via browser automation.
Outputs JSON lines to stdout for the Tauri host to parse.

Usage: python generate_accounts.py --count 3 --password MyPass123! [--prefix PREFIX]

JSON output types:
  {"type":"progress","account":N,"of":M,"status":"...","username":"..."}
  {"type":"cookie","account":N,"username":"...","cookie":"_|WARNING|..."}
  {"type":"error","account":N,"username":"...","message":"..."}
  {"type":"done","total":N,"success":M}
"""

import sys
import json
import argparse
import random
import string
import time
import os
import re
import tempfile
import datetime
import requests

import threading
_LOG_LOCK = threading.Lock()


def log(obj):
    with _LOG_LOCK:
        print(json.dumps(obj), flush=True)

# ── Username generator ────────────────────────────────────────────────────────

ADJECTIVES = [
    "swift","bold","dark","bright","cold","wild","fast","brave","epic","cool",
    "iron","storm","silver","golden","black","white","silent","shadow","neon","cyber",
]
NOUNS = [
    "wolf","blade","shadow","knight","storm","raven","hawk","viper","titan","ghost",
    "eagle","bear","fox","lion","dragon","pixel","flame","void","spark","crest",
]

def random_username(prefix: str = "") -> str:
    suffix = "".join(random.choices(string.digits, k=4))
    name = f"{prefix}{random.choice(ADJECTIVES)}{random.choice(NOUNS)}{suffix}"
    return name[:20]

# ── Mail.tm temp email ────────────────────────────────────────────────────────

def create_mailtm_account():
    """Create a disposable email via mail.tm. Returns (email, auth_token)."""
    r = requests.get("https://api.mail.tm/domains", timeout=15)
    r.raise_for_status()
    domain = r.json()["hydra:member"][0]["domain"]

    uname = "".join(random.choices(string.ascii_lowercase + string.digits, k=12))
    email = f"{uname}@{domain}"
    pw = "".join(random.choices(string.ascii_letters + string.digits, k=16))

    requests.post(
        "https://api.mail.tm/accounts",
        json={"address": email, "password": pw},
        timeout=15,
    ).raise_for_status()

    resp = requests.post(
        "https://api.mail.tm/token",
        json={"address": email, "password": pw},
        timeout=15,
    )
    resp.raise_for_status()
    return email, resp.json()["token"]


def wait_for_verify_link(token: str, timeout: int = 120) -> str | None:
    """Poll mail.tm until a Roblox verify-email link appears."""
    headers = {"Authorization": f"Bearer {token}"}
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            msgs = requests.get(
                "https://api.mail.tm/messages", headers=headers, timeout=10
            ).json().get("hydra:member", [])
            for msg in msgs:
                sender = msg.get("from", {}).get("address", "").lower()
                subject = msg.get("subject", "").lower()
                if "roblox" in sender or "roblox" in subject:
                    full = requests.get(
                        f"https://api.mail.tm/messages/{msg['id']}",
                        headers=headers, timeout=10,
                    ).json()
                    text = full.get("text", "") or full.get("html", "")
                    m = re.search(r"https?://[^\s\"'<>]*verify-email[^\s\"'<>]*", text)
                    if m:
                        return m.group(0)
        except Exception:
            pass
        time.sleep(5)
    return None

# ── "Press and hold" human-verification handler ──────────────────────────────

def _hide_chrome_from_taskbar(timeout: float = 8.0) -> int:
    """Remove the taskbar button of our off-screen Chrome window (Windows only).

    Marks any Chrome window parked at x < -20000 as a tool window, which Windows does
    not list in the taskbar. The window stays "visible", so rendering keeps running."""
    if os.name != "nt":
        return 0
    import ctypes
    from ctypes import wintypes
    user32 = ctypes.windll.user32
    GWL_EXSTYLE, WS_EX_TOOLWINDOW, WS_EX_APPWINDOW = -20, 0x80, 0x40000
    SW_HIDE, SW_SHOWNA = 0, 8
    hidden = 0
    deadline = time.time() + timeout
    while time.time() < deadline and not hidden:
        found = []

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def _cb(hwnd, _):
            cls = ctypes.create_unicode_buffer(64)
            user32.GetClassNameW(hwnd, cls, 64)
            if cls.value == "Chrome_WidgetWin_1" and user32.IsWindowVisible(hwnd):
                r = wintypes.RECT()
                user32.GetWindowRect(hwnd, ctypes.byref(r))
                if r.left < -20000:
                    found.append(hwnd)
            return True

        user32.EnumWindows(_cb, 0)
        for hwnd in found:
            style = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
            style = (style | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW
            user32.ShowWindow(hwnd, SW_HIDE)
            user32.SetWindowLongW(hwnd, GWL_EXSTYLE, style)
            user32.ShowWindow(hwnd, SW_SHOWNA)
            hidden += 1
        if not hidden:
            time.sleep(0.4)
    return hidden


def _hold_target_by_image(page):
    """Fallback: find Roblox's dark-blue 'Press and hold' button in a screenshot."""
    try:
        if not page.run_js("return /verify you.re human/i.test(document.body.innerText)"):
            return None
        import io
        from PIL import Image
        png = page.get_screenshot(as_bytes=True)
        img = Image.open(io.BytesIO(png)).convert("RGB")
        w, h = img.size
        px = img.load()
        xs, ys = [], []
        for yy in range(0, h, 2):
            for xx in range(0, w, 2):
                r, g, b = px[xx, yy]
                if abs(r - 37) < 22 and abs(g - 58) < 24 and abs(b - 130) < 30:
                    xs.append(xx)
                    ys.append(yy)
        if len(xs) < 200:
            return None
        xs.sort()
        ys.sort()
        dpr = float(page.run_js("return window.devicePixelRatio") or 1)
        return xs[len(xs) // 2] / dpr, ys[len(ys) // 2] / dpr
    except Exception:
        return None


def _hold_target(page):
    """Viewport box (x, y, w, h) of the Press-and-hold button, or None if no challenge shows.

    Roblox renders it inside HUMAN Security's #px-captcha widget; text search finds
    only hidden placeholders, so aim at the widget's box instead."""
    try:
        r = page.run_js("""
            var e = document.getElementById('px-captcha');
            if (e) {
                var b = e.getBoundingClientRect();
                if (b.width > 0 && b.height > 0) return [b.x + b.width / 2, b.y + b.height / 2, b.width, b.height];
            }
            var els = Array.from(document.querySelectorAll('button,div,p,span')).filter(function (n) {
                return n.children.length <= 1 && /^press and hold$/i.test((n.textContent || '').trim());
            });
            for (var i = 0; i < els.length; i++) {
                var c = els[i].getBoundingClientRect();
                if (c.width > 0 && c.height > 0) return [c.x + c.width / 2, c.y + c.height / 2, c.width, c.height];
            }
            return null;
        """)
        if r:
            return tuple(float(v) for v in r)
    except Exception:
        pass
    c = _hold_target_by_image(page)
    return (c[0], c[1], 300.0, 40.0) if c else None


def _hold_fill_ratio(page, x, y, w, h):
    """Fraction (0..1) of the hold button that has turned bright blue while pressed."""
    try:
        import io
        from PIL import Image
        dpr = float(page.run_js("return window.devicePixelRatio") or 1)
        full = Image.open(io.BytesIO(page.get_screenshot(as_bytes=True))).convert("RGB")
        box = (int((x - w / 2) * dpr), int((y - h / 2) * dpr),
               int((x + w / 2) * dpr), int((y + h / 2) * dpr))
        img = full.crop(box).resize((60, 6))
        raw = img.tobytes()
        px = [(raw[i], raw[i + 1], raw[i + 2]) for i in range(0, len(raw), 3)]
        bright = sum(1 for r, g, b in px if b > 190 and r < 140 and g < 170)
        return bright / len(px)
    except Exception:
        return None


def _try_press_and_hold(page, account_num: int, total: int, username: str) -> bool:
    """If the 'Press and hold' challenge is showing, hold it with real (trusted) mouse
    input over CDP, releasing as soon as the button has filled. Returns True if held."""
    def say(msg):
        log({"type": "progress", "account": account_num, "of": total,
             "status": msg, "username": username})

    target = _hold_target(page)
    if target is None:
        return False
    x, y, w, h = target
    say("Human verification detected — pressing and holding...")

    def mouse(kind, px, py, button, buttons, clicks):
        page.run_cdp('Input.dispatchMouseEvent', type=kind, x=px, y=py,
                     button=button, buttons=buttons, clickCount=clicks)

    filled_at = None
    best = 0.0
    try:
        for dx, dy in ((-80, -30), (-30, -10), (-8, -2), (0, 0)):
            mouse('mouseMoved', x + dx, y + dy, 'none', 0, 0)
            time.sleep(0.05)
        mouse('mousePressed', x, y, 'left', 1, 1)
        t0 = time.time()
        # Hold until the dialog itself goes away. Ratio is a hint, not the stop
        # condition — it can spike mid-animation and release at ~halfway.
        while time.time() - t0 < 30:
            time.sleep(0.3)
            # Smaller jitter so we never drift off the button edge mid-hold.
            mouse('mouseMoved', x + random.uniform(-0.6, 0.6), y + random.uniform(-0.6, 0.6),
                  'left', 1, 0)
            elapsed = time.time() - t0
            if elapsed > 1.0:
                ratio = _hold_fill_ratio(page, x, y, w, h)
                if ratio is not None:
                    best = max(best, ratio)
                    if ratio > 0.96 and filled_at is None:
                        filled_at = elapsed
            # Ground truth: Roblox removes the challenge when the hold is accepted.
            # Only start checking after ~2s so an unmounted-then-remounted DOM
            # during the animation can't false-trigger an early release.
            if elapsed > 2.0 and _hold_target(page) is None:
                # Small tail so the mouseup doesn't race the DOM teardown.
                time.sleep(random.uniform(0.3, 0.6))
                break
    except Exception as e:
        say(f"Hold failed: {e}")
    finally:
        try:
            mouse('mouseReleased', x, y, 'left', 0, 1)
        except Exception:
            pass

    say(f"Hold filled in {filled_at:.1f}s — released." if filled_at
        else f"Hold ended without a fill signal (best {best:.0%}) — released.")
    # Wait (briefly) for the dialog to react instead of sleeping a fixed time.
    for _ in range(12):
        time.sleep(0.5)
        if _hold_target(page) is None:
            break
    return True


# ── Main account creation ─────────────────────────────────────────────────────

def create_account(username: str, password: str, account_num: int, total: int) -> str:
    """
    Open Roblox in Chromium, fill the signup form,
    and return the .ROBLOSECURITY cookie string.
    """
    import tempfile
    from DrissionPage import ChromiumPage, ChromiumOptions

    # Use a persistent profile so Chrome builds up real history/cookies and
    # Roblox doesn't detect it as a fresh bot. Each account gets its own
    # numbered sub-profile to avoid conflicts when running multiple instances.
    import os
    profile_base = os.path.join(os.environ.get("LOCALAPPDATA", tempfile.gettempdir()),
                                "ReiyaGen", "ChromeProfiles")
    profile_dir = os.path.join(profile_base, f"Account{account_num}")
    os.makedirs(profile_dir, exist_ok=True)

    co = ChromiumOptions()
    # Do NOT set --no-sandbox — real Chrome runs with sandbox and removing it
    # is a bot signal Roblox detects. Keep GPU off for performance only.
    co.set_argument("--disable-gpu")
    co.set_argument("--disable-blink-features=AutomationControlled")
    # Block passkey / WebAuthn so Windows Security dialog never appears
    co.set_argument("--disable-features=WebAuthentication,WebAuthnCableSecondFactor,WebAuthnConditionalUI,PasswordManagerOnboarding")
    co.set_argument("--no-first-run")
    co.set_argument("--disable-sync")
    co.set_argument(
        "--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
    )
    co.set_user_data_path(profile_dir)
    # Find a free port so we never conflict with a stale Chrome instance
    import socket
    with socket.socket() as _s:
        _s.bind(("127.0.0.1", 0))
        _free_port = _s.getsockname()[1]
    co.set_local_port(_free_port)
    co.headless(False)
    # Real (non-headless) Chrome so Roblox doesn't flag it, but parked off-screen so it
    # never appears on the desktop. Set REIYA_SHOW_BROWSER=1 to watch it for debugging.
    if os.environ.get("REIYA_SHOW_BROWSER") != "1":
        co.set_argument("--window-position=-32000,-32000")
        co.set_argument("--window-size=1000,900")
    co.set_argument("--disable-backgrounding-occluded-windows")
    co.set_argument("--disable-renderer-backgrounding")
    co.set_argument("--disable-background-timer-throttling")

    page = ChromiumPage(co)
    if os.environ.get("REIYA_SHOW_BROWSER") != "1":
        try:
            _hide_chrome_from_taskbar()
        except Exception:
            pass
    try:
        # Inject credentials override BEFORE the page loads so the Windows
        # "Save your passkey" dialog is never triggered by navigator.credentials.create()
        try:
            page.run_cdp('Page.addScriptToEvaluateOnNewDocument', source="""
                (function() {
                    var noop = function() { return Promise.reject(new DOMException('Not allowed', 'NotAllowedError')); };
                    var blocked = {
                        create: noop, get: noop, store: noop,
                        preventSilentAccess: function() { return Promise.resolve(); }
                    };
                    try {
                        Object.defineProperty(navigator, 'credentials', {
                            configurable: false, enumerable: true,
                            get: function() { return blocked; }
                        });
                    } catch(e) {}
                    try { window.PublicKeyCredential = undefined; } catch(e) {}
                })();
            """)
        except Exception:
            pass  # CDP may not be available; flag fallback still helps

        # The persistent profile keeps cookies from earlier runs — wipe them so an
        # old .ROBLOSECURITY can never be mistaken for this signup.
        try:
            page.run_cdp('Network.clearBrowserCookies')
        except Exception:
            pass

        log({"type": "progress", "account": account_num, "of": total,
             "status": "Opening Roblox signup page...", "username": username})

        page.get("https://www.roblox.com/CreateAccount")

        bday_year = datetime.date.today().year - 20

        def step(msg):
            log({"type": "progress", "account": account_num, "of": total,
                 "status": msg, "username": username})

        def shot(name):
            try:
                page.get_screenshot(path=os.path.join(tempfile.gettempdir(), name))
            except Exception:
                pass

        def fill(selector, value):
            """Set a React-controlled input, then verify it; fall back to real typing."""
            page.run_js(f"""(function() {{
                var el = document.querySelector({json.dumps(selector)});
                if (!el) return;
                el.focus();
                var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
                setter.call(el, {json.dumps(value)});
                el.dispatchEvent(new InputEvent('input', {{bubbles:true, data:{json.dumps(value)}, inputType:'insertText'}}));
                el.dispatchEvent(new Event('change', {{bubbles:true}}));
            }})()""")
            time.sleep(0.4)
            got = page.run_js(
                f"var e=document.querySelector({json.dumps(selector)}); return e ? e.value : null")
            if got != value:
                try:
                    el = page.ele(selector, timeout=3)
                    el.click()
                    el.input(value, clear=True)
                    time.sleep(0.4)
                except Exception:
                    pass

        def click_button(texts, timeout=15):
            """Wait for a button with one of these labels to be enabled, then click it."""
            end = time.time() + timeout
            while time.time() < end:
                for t in texts:
                    try:
                        b = page.ele(f"tag:button@@text()={t}", timeout=0.4)
                    except Exception:
                        b = None
                    if not b:
                        continue
                    try:
                        if not b.states.is_enabled:
                            continue
                        b.scroll.to_see()
                        time.sleep(0.3)
                        b.click()
                        return True
                    except Exception:
                        pass
                time.sleep(0.5)
            return False

        def do_birthday():
            step(f"Filling birthday (Jan 01 {bday_year})...")
            page.run_js(f"""(function() {{
                var sels = document.querySelectorAll('select');
                if (sels.length >= 3) {{
                    sels[0].selectedIndex = 1;
                    sels[0].dispatchEvent(new Event('change', {{bubbles:true}}));
                    sels[1].selectedIndex = 1;
                    sels[1].dispatchEvent(new Event('change', {{bubbles:true}}));
                    for (var i = 0; i < sels[2].options.length; i++) {{
                        if (sels[2].options[i].value == '{bday_year}' || sels[2].options[i].text == '{bday_year}') {{
                            sels[2].selectedIndex = i;
                            sels[2].dispatchEvent(new Event('change', {{bubbles:true}}));
                            break;
                        }}
                    }}
                }}
            }})()""")
            time.sleep(0.6)

        def do_username():
            step(f"Filling username: {username}")
            fill('input[type="text"]', username)
            time.sleep(0.3)

        def do_gender():
            step("Selecting gender (Male)...")
            page.run_js("""(function() {
                var btns = Array.from(document.querySelectorAll('button'));
                var btn = btns.find(function(b) { return (b.textContent || '').trim().toLowerCase() === 'male'; });
                if (!btn) btn = document.querySelector('[aria-label*="male" i]:not([aria-label*="female" i]), [aria-label*="boy" i]');
                if (!btn) {
                    var label = Array.from(document.querySelectorAll('label, div, span, p')).find(function(e) {
                        return e.children.length === 0 && /^gender/i.test((e.textContent || '').trim());
                    });
                    var scope = label;
                    for (var i = 0; scope && i < 4; i++) {
                        var bs = scope.querySelectorAll('button');
                        if (bs.length >= 2) { btn = bs[bs.length - 1]; break; }
                        scope = scope.parentElement;
                    }
                }
                if (btn) { btn.scrollIntoView({block: 'center'}); btn.click(); }
            })()""")
            time.sleep(0.3)

        def do_password():
            step("Filling password...")
            fill('input[type="password"]', password)
            time.sleep(0.3)

        # ── Detect which of Roblox's two signup formats we got ────────────────
        # Single-page: Birthday + Username + Password + Gender + "Sign Up"
        # Multi-step:   Birthday + Username + Gender + "Continue", then Password + "Add password"
        # The form renders late, and Roblox's React SPA preloads a HIDDEN
        # password input for the next step — so trusting any `input[type=password]`
        # in the DOM wrongly flags the multi-step form as single-page, and the
        # code then tries to click a "Sign Up" button that doesn't exist.
        # Ground truth: the submit button that is actually visible on screen.
        _VISIBLE_SUBMIT_JS = r"""
            return (function () {
                var btns = Array.from(document.querySelectorAll('button'));
                function visible(el) {
                    if (!el || el.disabled) return false;
                    if (el.offsetParent === null) return false;
                    var r = el.getBoundingClientRect();
                    if (r.width < 4 || r.height < 4) return false;
                    var s = getComputedStyle(el);
                    if (s.visibility === 'hidden' || s.display === 'none') return false;
                    return true;
                }
                function visibleInput(sel) {
                    var el = document.querySelector(sel);
                    return el && visible(el);
                }
                var labels = btns.filter(visible).map(function (b) {
                    return (b.textContent || '').trim();
                });
                return {
                    labels: labels,
                    hasSignUp: labels.some(function (t) { return /^(sign up|create account)$/i.test(t); }),
                    hasContinue: labels.some(function (t) { return /^continue$/i.test(t); }),
                    hasVisiblePassword: !!visibleInput('input[type="password"]')
                };
            })();
        """
        single_page = False
        started = time.time()
        while time.time() - started < 15:
            try:
                info = page.run_js(_VISIBLE_SUBMIT_JS) or {}
                has_signup = bool(info.get("hasSignUp"))
                has_continue = bool(info.get("hasContinue"))
                has_password = bool(info.get("hasVisiblePassword"))
                if has_signup or has_password:
                    single_page = True
                    break
                if has_continue:
                    break
            except Exception:
                pass
            time.sleep(0.3)
        step(f"Signup format: {'single-page' if single_page else 'multi-step (Continue → password)'}")

        if single_page:
            do_birthday()
            do_username()
            do_password()
            do_gender()
            shot("reiya_before_submit.png")
            step("Clicking Sign Up...")
            if not click_button(["Sign Up", "Create Account"]):
                raise RuntimeError("Sign Up button never became clickable (form incomplete?)")
        else:
            do_birthday()
            do_username()
            do_gender()
            shot("reiya_before_submit.png")
            step("Clicking Continue...")
            if not click_button(["Continue"]):
                raise RuntimeError("Continue button never became clickable (username rejected?)")
            step("Waiting for password step...")
            end = time.time() + 60
            while time.time() < end:
                try:
                    if page.run_js("return !!document.querySelector('input[type=\"password\"]')"):
                        break
                except Exception:
                    pass
                if _try_press_and_hold(page, account_num, total, username):
                    # After a cleared challenge Roblox wants Continue pressed again.
                    click_button(["Continue"], timeout=3)
                time.sleep(0.3)
            do_password()
            step("Clicking Add password...")
            if not click_button(["Add password", "Add Password"]):
                raise RuntimeError("'Add password' button never became clickable")

        step("Submitted — waiting for human verification / redirect...")
        time.sleep(1)

        # Screenshot after submit to see any errors / captcha
        try:
            page.get_screenshot(path=os.path.join(tempfile.gettempdir(), "reiya_after_submit.png"))
        except Exception:
            pass

        def _get_cookie():
            try:
                for c in (page.cookies() or []):
                    name = c.get("name", "") if isinstance(c, dict) else getattr(c, "name", "")
                    value = c.get("value", "") if isinstance(c, dict) else getattr(c, "value", "")
                    if name == ".ROBLOSECURITY" and value:
                        return value
            except Exception:
                pass
            return None

        # Success = a real .ROBLOSECURITY cookie AND no hold dialog still showing.
        def _signup_succeeded(url: str) -> bool:
            if _get_cookie() is None:
                return False
            return _hold_target(page) is None

        resubmits = 0
        hold_rounds = 0
        last_url_logged = ""
        deadline = time.time() + 300
        while time.time() < deadline:
            cur = page.url or ""
            if _signup_succeeded(cur):
                break

            # Log current URL so progress panel shows where we're stuck
            if cur != last_url_logged:
                log({"type": "progress", "account": account_num, "of": total,
                     "status": f"Waiting... current page: {cur}", "username": username})
                last_url_logged = cur

            if "error" in cur.lower() and "roblox.com" not in cur:
                raise RuntimeError(f"Ended up on error page: {cur}")

            # Handle "Press and hold" human-verification popup
            held = _try_press_and_hold(page, account_num, total, username)
            if held:
                hold_rounds += 1
                # Roblox keeps rejecting the hold: this IP/browser is being rate-limited.
                # Stop instead of hammering it (which only makes the check harder).
                if hold_rounds >= 5:
                    raise RuntimeError(
                        "Human verification failed repeatedly. Roblox is limiting sign-ups from this "
                        "connection right now; try again later.")

            # Once the challenge is cleared, Roblox shows "unknown error" and expects the
            # submit button to be pressed again — keep re-submitting until the cookie arrives.
            if _get_cookie() is None and _hold_target(page) is None and resubmits < 8:
                try:
                    has_err = page.run_js(
                        "return /unknown error|try again|something went wrong/i.test(document.body.innerText)")
                except Exception:
                    has_err = False
                if held or has_err:
                    for label in ("Add password", "Sign Up", "Continue"):
                        try:
                            rb = page.ele(f"tag:button@@text()={label}", timeout=0.5)
                            if rb and rb.states.is_enabled:
                                resubmits += 1
                                log({"type": "progress", "account": account_num, "of": total,
                                     "status": f"Re-submitting '{label}' ({resubmits}/8)...",
                                     "username": username})
                                rb.click()
                                time.sleep(3)
                                break
                        except Exception:
                            pass

            time.sleep(0.8)

        if not _signup_succeeded(page.url):
            raise RuntimeError(f"Signup did not complete (stuck at {page.url})")

        log({"type": "progress", "account": account_num, "of": total,
             "status": "Extracting cookie...", "username": username})

        time.sleep(0.5)

        cookie = None
        # Method 1: page.cookies() — handles both dict and object cookies
        try:
            for c in (page.cookies() or []):
                name = c.get("name", "") if isinstance(c, dict) else getattr(c, "name", "")
                value = c.get("value", "") if isinstance(c, dict) else getattr(c, "value", "")
                if name == ".ROBLOSECURITY" and value:
                    cookie = value
                    break
        except Exception:
            pass

        # Method 2: JavaScript document.cookie fallback
        if not cookie:
            try:
                raw = page.run_js(
                    "return document.cookie.split(';')"
                    ".map(s=>s.trim()).find(s=>s.startsWith('.ROBLOSECURITY=')) || ''"
                )
                if raw and "=" in raw:
                    cookie = raw.split("=", 1)[1].strip()
            except Exception:
                pass

        if not cookie:
            raise RuntimeError("Could not find .ROBLOSECURITY cookie after signup")

        return cookie

    finally:
        try:
            page.quit()
        except Exception:
            pass


# ── Entry point ───────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(description="Roblox account generator")
    parser.add_argument("--count", type=int, default=1, help="Number of accounts to generate")
    parser.add_argument("--password", required=True, help="Password to use for all accounts")
    parser.add_argument("--prefix", default="", help="Optional username prefix")
    args = parser.parse_args()

    from concurrent.futures import ThreadPoolExecutor

    def run_one(i: int) -> int:
        username = random_username(args.prefix)
        log({"type": "progress", "account": i, "of": args.count,
             "status": "Starting...", "username": username})
        try:
            cookie = create_account(username, args.password, i, args.count)
            log({"type": "cookie", "account": i, "username": username, "cookie": cookie})
            return 1
        except Exception as e:
            log({"type": "error", "account": i, "username": username, "message": str(e)})
            return 0

    # Each account runs in its own hidden Chrome (own profile + debug port), so a few
    # can run side by side. Capped at 3 to stay friendly to Roblox's rate limits.
    workers = max(1, min(args.count, 3))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        success = sum(pool.map(run_one, range(1, args.count + 1)))

    log({"type": "done", "total": args.count, "success": success})


if __name__ == "__main__":
    main()
