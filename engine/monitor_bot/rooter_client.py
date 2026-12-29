import os
import re
import json
import time
import uuid
import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional, Callable, Awaitable, Any
from urllib.parse import urlparse, unquote

from playwright.async_api import async_playwright, Browser, BrowserContext, Playwright

logger = logging.getLogger(__name__)

ALLOWED_HOST = "shop.rooter.gg"
WINDOW_WIDTH = 1366
WINDOW_HEIGHT = 768
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/130.0.0.0 Safari/537.36"
)
VIEWPORT = {"width": WINDOW_WIDTH, "height": WINDOW_HEIGHT}
# How long the post-payment receipt gets to produce a code, a success line
# or a failure, before the order is handed to a human as MANUAL_REVIEW.
CONFIRM_WINDOW_MS = 45000

# Rooter's own order page, which outlives our receipt window and states the
# outcome in plain text. Reachable directly by order id -- no navigation
# through the profile menu -- so a held order can be settled from the
# merchant's own record instead of a human's.
ORDER_DETAIL_URL = "https://" + ALLOWED_HOST + "/order/{order_id}"

# "1/1 items delivered successfully" on a delivered order; the failed page says
# "Order Failed, Payment Failed" and promises an auto-refund.
_DELIVERED_RE = re.compile(r"(\d+)\s*/\s*(\d+)\s+items?\s+delivered successfully", re.I)
_ORDER_FAILED_RE = re.compile(r"Order Failed|Payment Failed", re.I)
# "Coupon Codes\n\nCode #01\n\n8HEVMJF0NYD51LBW"
_COUPON_CODE_RE = re.compile(r"Code\s*#\s*0*\d+\s*\n+\s*([A-Z0-9][A-Z0-9-]{7,31})\b")
# Rooter's order page prints the pin on the line under its own label, the
# same shape the receipt scraper already reads.
_COUPON_PIN_RE = re.compile(r"(?:^|\n)\s*Pin\s*\n+\s*([A-Z0-9]{4,12})\b", re.I)


def parse_order_outcome(page_text: str, expected_order_id: str) -> dict:
    """
    Reads a Rooter order page for a terminal verdict on `expected_order_id`.

    Returns `status` of DELIVERED (with `code`), FAILED, or UNKNOWN. UNKNOWN is
    the safe answer and keeps the order with a human: it is returned whenever
    the page is not demonstrably about this order, when delivery is partial, or
    when Rooter says delivered but shows no code to hand over.

    Requiring the id to appear on the page is what makes settling from this
    safe. A session that has been logged out, or an id Rooter does not know,
    renders some other screen -- without this check its text could be read as a
    verdict on the wrong order and release a voucher that was never bought.
    """
    if not expected_order_id or expected_order_id not in page_text:
        return {"status": "UNKNOWN", "code": None, "pin": None, "reason": "order id is not on the page"}

    delivered = _DELIVERED_RE.search(page_text)
    if delivered:
        got, want = int(delivered.group(1)), int(delivered.group(2))
        if got >= 1 and got == want:
            coupon = _COUPON_CODE_RE.search(page_text)
            if coupon:
                pin = _COUPON_PIN_RE.search(page_text)
                return {
                    "status": "DELIVERED",
                    "code": coupon.group(1),
                    "pin": pin.group(1) if pin else None,
                    "reason": delivered.group(0),
                }
            return {"status": "UNKNOWN", "code": None, "pin": None, "reason": "delivered but no code is shown"}
        return {"status": "UNKNOWN", "code": None, "pin": None, "reason": f"partial delivery {got}/{want}"}

    if _ORDER_FAILED_RE.search(page_text):
        return {"status": "FAILED", "code": None, "pin": None, "reason": "Rooter reports the order failed"}

    return {"status": "UNKNOWN", "code": None, "pin": None, "reason": "no terminal wording on the page"}


async def fetch_order_outcome(context, provider_order_id: str) -> dict:
    """
    Asks Rooter what became of `provider_order_id`, in its own order page.

    Opens a second tab on the live context so the checkout tab -- and the
    screenshot taken from it -- survive untouched. Any failure answers UNKNOWN,
    because losing the lookup must never be worse than not having one.
    """
    page = await context.new_page()
    try:
        await page.goto(
            ORDER_DETAIL_URL.format(order_id=provider_order_id),
            wait_until="networkidle",
            timeout=_ms(45000),
        )
        await _pause(page, 2500)
        try:
            show_pin = page.locator("text=Show Pin").first
            if await _wait_visible(show_pin, timeout=700):
                await show_pin.click(force=True)
                await _pause(page, 1400)
        except Exception:
            pass
        text = await page.inner_text("body")
    except Exception as e:
        return {"status": "UNKNOWN", "code": None, "pin": None, "reason": f"lookup failed: {str(e)[:120]}"}
    finally:
        try:
            await page.close()
        except Exception:
            pass
    return parse_order_outcome(text, provider_order_id)


def _headless_enabled() -> bool:
    """
    Headless everywhere by default; set HEADLESS=false locally to watch the real
    browser and see exactly where Rooter interrupts a checkout.
    """
    raw = os.getenv("HEADLESS", "").strip().lower()
    if raw in ("false", "0", "no", "off"):
        return False
    return True


def _no_charge_proven(wallet_before, after_auth: dict, before_source: str = "header") -> bool:
    """
    True only when the wallet demonstrably did not move, i.e. Rooter never took the
    money. Used to turn a silently-reset checkout into a clean failure instead of a
    MANUAL_REVIEW a human has to chase.

    The protection is that both readings come from the **same** place, not that the
    place is the header. Insisting on the header made this unsatisfiable on the one
    screen it is asked about: a reset checkout lands back on the product page, which
    carries no header balance pill at all and states the wallet only as
    "₹9.95 (Wallet Balance: ₹456.14)" in the body. So every reset checkout read as
    unprovable and went to MANUAL_REVIEW with the customer's money held, which is
    exactly what this function exists to prevent.

    A body reading is safe to compare because `_extract_wallet_and_auth_state` only
    accepts one behind an explicit "wallet/available/closing balance" label — it
    cannot match the bare price or the order amount, which is what the old
    header-only rule was really guarding against. Comparing a header reading against
    a body one is still refused, since those two can legitimately differ.

    A missing reading, or a source that changed between the two, proves nothing.
    """
    if wallet_before is None:
        return False
    after_source = after_auth.get("balance_source")
    if after_source not in ("header", "labeled"):
        return False
    if after_source != before_source:
        return False
    after = after_auth.get("wallet_balance")
    if after is None:
        return False
    return abs(float(wallet_before) - float(after)) < 0.05

SHOT_DIR = Path(os.getenv("SCREENSHOT_DIR", "/tmp/rooter_shots"))
SHOT_DIR.mkdir(parents=True, exist_ok=True)


def cleanup_old_screenshots(ttl_hours: int = 72) -> int:
    """Prevents VPS disk exhaustion by deleting debug screenshots older than TTL."""
    cutoff = time.time() - (max(1, ttl_hours) * 3600)
    removed = 0
    try:
        for f in SHOT_DIR.glob("*.png"):
            try:
                if f.stat().st_mtime < cutoff:
                    f.unlink()
                    removed += 1
            except Exception:
                pass
    except Exception:
        pass
    return removed


def _build_proxy_config() -> Optional[dict]:
    raw = os.getenv("ROOTER_PROXY_URL", "").strip()
    if not raw:
        return None
    parsed = urlparse(raw)
    if not parsed.scheme or not parsed.hostname:
        return {"server": raw}
    server = f"{parsed.scheme}://{parsed.hostname}"
    if parsed.port:
        server += f":{parsed.port}"
    cfg: dict[str, Any] = {"server": server}
    if parsed.username:
        cfg["username"] = unquote(parsed.username)
    if parsed.password:
        cfg["password"] = unquote(parsed.password)
    return cfg


def _get_indian_region_cookies() -> list[dict]:
    exp = 1893456000
    return [
        {"name": "COUNTRY", "value": "IN", "domain": "shop.rooter.gg", "path": "/", "expires": exp, "httpOnly": False, "secure": False, "sameSite": "Lax"},
        {"name": "COUNTRY", "value": "IN", "domain": ".rooter.gg", "path": "/", "expires": exp, "httpOnly": False, "secure": True, "sameSite": "Lax"},
        {"name": "COUNTRY_LOCALE", "value": "en-IN", "domain": "shop.rooter.gg", "path": "/", "expires": exp, "httpOnly": True, "secure": False, "sameSite": "Lax"},
        {"name": "COUNTRY_LOCALE", "value": "en-IN", "domain": ".rooter.gg", "path": "/", "expires": exp, "httpOnly": False, "secure": True, "sameSite": "Lax"},
        {"name": "LANGUAGE", "value": "en", "domain": "shop.rooter.gg", "path": "/", "expires": exp, "httpOnly": False, "secure": False, "sameSite": "Lax"},
        {"name": "darkMode", "value": "true", "domain": ".rooter.gg", "path": "/", "expires": exp, "httpOnly": False, "secure": True, "sameSite": "Lax"},
    ]


# Marketing chrome Rooter injects over its own storefront. CleverTap's popup is
# the one that has actually cost us orders: `<ct-web-popup-imageonly>` inside
# `#wzrkImageOnlyDiv` lands on top of the pack chips and swallows every click,
# so Playwright retries until it times out and the order fails pre-pay with an
# AUTOMATION_EXCEPTION — with nothing wrong with the checkout itself.
#
# These selectors are vendor promo containers and are never part of a checkout,
# so they are safe to close on sight. Anything else is touched only when it is
# provably sitting on top of the element we are trying to click.
#
# One list, two users: `new_context` hides them before they can paint, and
# `dismiss_blocking_overlays` closes whatever still got through.
_VENDOR_OVERLAY_SELECTORS = (
    "#wzrkImageOnlyDiv",
    "#wzrkPopupDiv",
    "div[id^='wzrk']",
    "ct-web-popup-imageonly",
    "ct-web-popup",
    "ct-web-interstitial",
)

# CleverTap's own hosts. Aborting these stops the popup at the source: the SDK
# never loads, so there is nothing to render and nothing to race. It is
# analytics and marketing only -- shop.rooter.gg's catalogue, cart and checkout
# are server-rendered and do not read from it, and a blocked request is what
# any ad blocker already does to this vendor.
_MARKETING_URL_PATTERNS = (
    "**/*clevertap*",
    "**/*wzrkt.com/**",
    "**/*.wzrk.*",
)

# Belt to the route handler's braces. A popup served from a host we have not
# listed still cannot cover a button it is not allowed to paint. Hiding the
# custom-element *host* works through a closed shadow root, which is why
# `ct-web-popup-imageonly` is suppressed here rather than hunted inside it.
_SUPPRESS_OVERLAY_CSS = ",\n".join(_VENDOR_OVERLAY_SELECTORS) + """ {
    display: none !important;
    visibility: hidden !important;
    pointer-events: none !important;
}"""

# Playwright's Python `add_init_script` takes no argument, so the rule is baked
# into the script rather than passed to it. It runs before the page's own
# scripts, and again on DOMContentLoaded because `document.head` does not
# always exist yet on the first pass.
_SUPPRESS_OVERLAY_JS = """
(() => {
    const css = %s;
    const inject = () => {
        if (document.getElementById('bot-overlay-suppress')) return;
        if (!document.head && !document.documentElement) return;
        const style = document.createElement('style');
        style.id = 'bot-overlay-suppress';
        style.textContent = css;
        (document.head || document.documentElement).appendChild(style);
    };
    inject();
    document.addEventListener('DOMContentLoaded', inject);
})();
""" % json.dumps(_SUPPRESS_OVERLAY_CSS)


async def _abort_marketing_request(route):
    """Drops a CleverTap request. Never raises: a route that cannot be aborted
    is a popup we fall back to hiding, not a failed order."""
    try:
        await route.abort()
    except Exception:
        try:
            await route.continue_()
        except Exception:
            pass


class BrowserManager:
    """
    Production shared Chromium manager with Idle RAM Reaper:
    - Launches Chromium on demand with full India stealth + Delhi geolocation.
    - Tracks active BrowserContexts via leak-proof close hooks and automatically
      closes Chromium after BROWSER_IDLE_TIMEOUT_SECONDS of inactivity so idle
      VPS RAM drops from ~900MB down to ~80-120MB.
    """

    def __init__(self, idle_timeout_seconds: int = 120):
        self._playwright: Optional[Playwright] = None
        self._browser: Optional[Browser] = None
        self._lock = asyncio.Lock()
        self._active_contexts: int = 0
        self._last_used_mono: float = time.monotonic()
        self._idle_timeout_seconds: int = max(30, idle_timeout_seconds)
        self._reaper_task: Optional[asyncio.Task] = None

    def configure_idle_timeout(self, seconds: int):
        self._idle_timeout_seconds = max(30, int(seconds))

    def _ensure_reaper_running(self):
        if self._reaper_task is None or self._reaper_task.done():
            try:
                self._reaper_task = asyncio.create_task(
                    self._idle_reaper_loop(), name="browser_ram_reaper"
                )
            except RuntimeError:
                pass

    async def _idle_reaper_loop(self):
        while True:
            await asyncio.sleep(20)
            async with self._lock:
                if (
                    self._browser is not None
                    and self._active_contexts <= 0
                    and (time.monotonic() - self._last_used_mono) >= self._idle_timeout_seconds
                ):
                    logger.info(
                        "Browser idle for %ds — closing Chromium to reclaim VPS RAM",
                        self._idle_timeout_seconds,
                    )
                    await self._cleanup_unlocked()
                    cleanup_old_screenshots(int(os.getenv("SCREENSHOT_TTL_HOURS", "72")))

    async def get_browser(self) -> Browser:
        async with self._lock:
            self._last_used_mono = time.monotonic()
            if self._browser is not None and self._browser.is_connected():
                return self._browser

            await self._cleanup_unlocked()
            self._playwright = await async_playwright().start()
            launch_kwargs: dict[str, Any] = {
                "headless": _headless_enabled(),
                "args": [
                    "--no-sandbox",
                    "--disable-setuid-sandbox",
                    "--disable-dev-shm-usage",
                    "--disable-accelerated-2d-canvas",
                    "--disable-gpu",
                    "--disable-infobars",
                    "--window-position=0,0",
                    "--ignore-certificate-errors",
                    "--ignore-certificate-errors-spki-list",
                    "--disable-blink-features=AutomationControlled",
                    f"--window-size={WINDOW_WIDTH},{WINDOW_HEIGHT}",
                    "--force-device-scale-factor=1",
                    "--disable-features=Translate,OptimizationHints,MediaRouter,DialMediaRouteProvider",
                    "--disable-extensions",
                    "--disable-background-networking",
                    "--disable-sync",
                    "--disable-default-apps",
                    "--metrics-recording-only",
                    "--mute-audio",
                    "--no-first-run",
                    "--lang=en-IN,en",
                ],
            }
            proxy_cfg = _build_proxy_config()
            if proxy_cfg:
                launch_kwargs["proxy"] = proxy_cfg
            self._browser = await self._playwright.chromium.launch(**launch_kwargs)
            self._ensure_reaper_running()
            logger.info("Shared Playwright Chromium started (proxy=%s)", bool(proxy_cfg))
            return self._browser

    async def new_context(self, storage_path: Optional[str] = None) -> BrowserContext:
        browser = await self.get_browser()
        context_args: dict[str, Any] = {
            "viewport": VIEWPORT,
            "screen": VIEWPORT,
            "user_agent": USER_AGENT,
            "is_mobile": False,
            "has_touch": False,
            "locale": "en-IN",
            "timezone_id": "Asia/Kolkata",
            "geolocation": {"latitude": 28.6139, "longitude": 77.2090},
            "permissions": ["geolocation"],
        }
        if storage_path and Path(storage_path).is_file():
            context_args["storage_state"] = str(storage_path)

        context = await browser.new_context(**context_args)
        async with self._lock:
            self._active_contexts += 1
            self._last_used_mono = time.monotonic()

        released = {"done": False}

        def _mark_closed(*_args):
            if not released["done"]:
                released["done"] = True
                self._active_contexts = max(0, self._active_contexts - 1)
                self._last_used_mono = time.monotonic()

        try:
            context.on("close", _mark_closed)
        except Exception:
            pass
        setattr(context, "_bot_mark_closed", _mark_closed)

        try:
            await context.add_cookies(_get_indian_region_cookies())
        except Exception:
            pass

        # Stop the promo popup before it exists rather than after it has already
        # swallowed a click. Every overlay the bot fought reactively cost the
        # order two failed click budgets -- at BROWSER_PACE_MULTIPLIER 2.5 that
        # is 20-40 seconds per button, and the dismissal lost the race anyway.
        for pattern in _MARKETING_URL_PATTERNS:
            try:
                await context.route(pattern, _abort_marketing_request)
            except Exception:
                # A context that will not take a route still gets the CSS below
                # and the reactive dismissal behind it. Never fail an order
                # over an advertisement.
                logger.debug("Could not block marketing pattern %s", pattern)

        await context.add_init_script(_SUPPRESS_OVERLAY_JS)

        await context.add_init_script("""
            Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
            Object.defineProperty(navigator, 'languages', { get: () => ['en-IN', 'en', 'hi'] });
            Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
            window.chrome = { runtime: {} };
            const originalQuery = window.navigator.permissions.query;
            window.navigator.permissions.query = (parameters) => (
                parameters.name === 'notifications' ?
                    Promise.resolve({ state: Notification.permission }) :
                    originalQuery(parameters)
            );
            try {
                localStorage.setItem('COUNTRY', 'IN');
                localStorage.setItem('COUNTRY_LOCALE', 'en-IN');
                localStorage.setItem('LANGUAGE', 'en');
            } catch (e) {}
            const clickStayOnSite = () => {
                try {
                    const allEls = document.querySelectorAll('button, p, span, div, a');
                    for (const el of allEls) {
                        const directText = (el.innerText || el.textContent || '').trim().toLowerCase();
                        if (directText === 'no, stay on this site' || directText === 'stay on this site') {
                            const rect = el.getBoundingClientRect();
                            if (rect.width > 0 && rect.height > 0) {
                                ['mousedown', 'mouseup', 'click'].forEach(evtType => {
                                    el.dispatchEvent(new MouseEvent(evtType, {
                                        view: window, bubbles: true, cancelable: true, buttons: 1
                                    }));
                                });
                                if (typeof el.click === 'function') el.click();
                            }
                        }
                    }
                } catch (e) {}
            };
            setInterval(clickStayOnSite, 400);
        """)
        return context

    async def release_context(self, context: Optional[BrowserContext]):
        if context is not None:
            try:
                await context.close()
            except Exception:
                pass
            marker = getattr(context, "_bot_mark_closed", None)
            if callable(marker):
                marker()

    @asynccontextmanager
    async def managed_context(self, storage_path: Optional[str] = None):
        ctx = await self.new_context(storage_path)
        try:
            yield ctx
        finally:
            await self.release_context(ctx)

    async def shutdown(self):
        if self._reaper_task and not self._reaper_task.done():
            self._reaper_task.cancel()
            try:
                await self._reaper_task
            except asyncio.CancelledError:
                pass
        async with self._lock:
            await self._cleanup_unlocked()

    async def _cleanup_unlocked(self):
        if self._browser is not None:
            try:
                await self._browser.close()
            except Exception:
                pass
            self._browser = None
        if self._playwright is not None:
            try:
                await self._playwright.stop()
            except Exception:
                pass
            self._playwright = None


browser_manager = BrowserManager(
    idle_timeout_seconds=int(os.getenv("BROWSER_IDLE_TIMEOUT_SECONDS", "120"))
)


async def shutdown_browser():
    await browser_manager.shutdown()


_pace_multiplier: float = 1.0


def configure_pace(multiplier: float):
    """
    Stretch every wait this bot makes by `multiplier`.

    Each timeout below was tuned on a fast developer laptop. A small cloud box
    renders shop.rooter.gg slower than that, so the receipt is often still
    blank when the post-payment poll gives up — the order then lands in
    MANUAL_REVIEW even though the purchase went through. One factor scales the
    whole run instead of thirty separately tuned numbers.
    """
    _set_pace(multiplier)


def _set_pace(multiplier: float):
    global _pace_multiplier
    _pace_multiplier = min(5.0, max(1.0, float(multiplier)))


def _ms(milliseconds: int) -> int:
    """A tuned timeout, stretched to this deployment's pace."""
    return int(milliseconds * _pace_multiplier)


async def _pause(page, milliseconds: int):
    """Settle pause, stretched to this deployment's pace."""
    await page.wait_for_timeout(_ms(milliseconds))


async def _wait_visible(locator, timeout: int = 3000) -> bool:
    """
    Reliable visibility wait (Playwright ignores timeout on locator.is_visible()).

    Takes the laptop-tuned timeout and stretches it here, so call sites pass the
    plain number — never `_ms(...)`, which would stretch it twice.
    """
    try:
        await locator.wait_for(state="visible", timeout=_ms(timeout))
        return True
    except Exception:
        return False


def _shot_path(prefix: str, run_id: Optional[str] = None) -> str:
    SHOT_DIR.mkdir(parents=True, exist_ok=True)
    tag = re.sub(r"[^a-zA-Z0-9_-]", "", str(run_id or uuid.uuid4().hex[:10]))[:24]
    return str(SHOT_DIR / f"{tag}_{prefix}.png")


def validate_product_url(product_url: str) -> str:
    parsed = urlparse(product_url)
    if (
        parsed.scheme != "https"
        or parsed.hostname != ALLOWED_HOST
        or parsed.username
        or parsed.password
        or not parsed.path.startswith("/product/")
    ):
        raise ValueError("Only HTTPS shop.rooter.gg/product/ URLs are allowed.")
    return f"https://{ALLOWED_HOST}{parsed.path}"


def normalize_text(value: Optional[str]) -> str:
    return re.sub(r"\s+", " ", value or "").strip()


def strip_unit_prices(text: Optional[str]) -> str:
    """Removes per-unit rate annotations like '(₹1.25/UC)' and cashback lines before price parsing."""
    cleaned = re.sub(
        r"you\s+will\s+get\s+(?:₹|Rs\.?\s*)?\s*[0-9,]+(?:\.[0-9]+)?\s*credits?",
        " ",
        text or "",
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(
        r"\(?\s*(?:₹|Rs\.?\s*)\s*[0-9,]+(?:\.[0-9]+)?\s*/\s*[a-zA-Z0-9]+\s*\)?",
        " ",
        cleaned,
        flags=re.IGNORECASE,
    )
    return cleaned


def parse_price(text: Optional[str]) -> list[str]:
    cleaned = strip_unit_prices(text)
    matches = re.findall(
        r"(?:₹|Rs\.?\s*)\s*([0-9,]+(?:\.[0-9]+)?)",
        cleaned,
        flags=re.IGNORECASE,
    )
    return [value.replace(",", "") for value in matches]


def _to_float(val: Any) -> Optional[float]:
    try:
        return round(float(str(val).replace(",", "").strip()), 2)
    except (TypeError, ValueError):
        return None


def _clean_denomination_text(label: str) -> str:
    cleaned = strip_unit_prices(label)
    cleaned = re.sub(
        r"\b(?:out\s*of\s*stock|sold\s*out|currently\s*unavailable|temporarily\s*unavailable|unavailable|fast\s*selling|best\s*seller|popular|hot)\b",
        "",
        cleaned,
        flags=re.IGNORECASE,
    )
    return normalize_text(cleaned) or normalize_text(label)


def classify_stock(body_text: str, controls: list[dict]) -> tuple[str, str]:
    text = (body_text or "").lower()
    control_text = " ".join(
        f"{item.get('text', '')} {item.get('aria', '')}" for item in controls
    ).lower()
    combined = f"{text}\n{control_text}"

    out_patterns = [
        r"\bout of stock\b",
        r"\bsold out\b",
        r"\bcurrently unavailable\b",
        r"\btemporarily unavailable\b",
    ]
    in_patterns = [
        r"\bin stock\b",
        r"\bavailable now\b",
        r"\bavailable for purchase\b",
    ]
    if any(re.search(pattern, combined) for pattern in out_patterns):
        return "OUT OF STOCK", "Explicit unavailable wording found"
    if any(re.search(pattern, combined) for pattern in in_patterns):
        return "IN STOCK", "Explicit availability wording found"
    return "UNKNOWN", "No reliable stock indicator found"


def is_product_option(label: str) -> bool:
    text = normalize_text(label)
    lower = text.lower()
    excluded = (
        "rooter credits",
        "sign up",
        "create wallet",
        "apply offer",
        "view all",
        "detailed bill",
        "cashback",
        "joining credits",
        "switch to local site",
        "stay on this site",
        "voucher 10% off",
        "voucher 9.5% off",
        "unlock reward",
    )
    if any(word in lower for word in excluded):
        return False
    if re.search(
        r"\b\d[\d,]*(?:\.\d+)?\s*(?:uc|diamonds?|pokecoins?|coins?|robux|months?|days?|weeks?|years?)\b",
        lower,
    ):
        return True
    if re.search(
        r"\b(gift card|gift voucher|membership|subscription|game pass|premium|super|annual|plan|wallet code)\b",
        lower,
    ):
        return True
    if re.search(r"(?:₹|Rs\.?\s*)\s*[\d,]+", strip_unit_prices(text), re.IGNORECASE):
        return True
    return False


def make_option(label: str, tag: str = "label", disabled: bool = False) -> dict:
    label = normalize_text(label)
    prices = parse_price(label)
    denomination_match = re.search(
        r"\b\d[\d,]*(?:\.\d+)?\s*(?:uc|diamonds?|pokecoins?|coins?|robux|days?|weeks?|months?|years?)\b",
        label,
        re.IGNORECASE,
    )
    denomination = (
        denomination_match.group(0)
        if denomination_match
        else _clean_denomination_text(label)
    )
    lower = label.lower()

    if re.search(r"\bout of stock\b|\bsold out\b|\bunavailable\b", lower):
        stock_status = "OUT OF STOCK"
    elif disabled:
        stock_status = "OUT OF STOCK"
    elif prices:
        stock_status = "IN STOCK"
    else:
        stock_status = "OUT OF STOCK"

    float_prices = [p for p in (_to_float(x) for x in prices) if p is not None and p > 0]
    p_float = min(float_prices) if float_prices else None
    o_float = max(float_prices) if float_prices else None

    payable_candidate = str(p_float) if p_float is not None else None
    original_candidate = str(o_float) if o_float is not None else None

    discount_percent = 0.0
    if p_float is not None and o_float is not None and o_float > p_float and o_float > 0:
        discount_percent = round(((o_float - p_float) / o_float) * 100.0, 2)

    return {
        "label": label,
        "denomination": denomination,
        "prices_found": prices,
        "payable_price_candidate": payable_candidate,
        "original_price_candidate": original_candidate,
        "discount_percent": discount_percent,
        "tag": tag,
        "disabled": disabled,
        "stock_status": stock_status,
    }


def _sanitize_payload_preview(raw_post: str, limit: int = 950) -> str:
    """Masks any sensitive token/auth field values while preserving checkout payload fields."""
    if not raw_post:
        return ""
    masked = re.sub(
        r'("(?:[^"]*(?:token|auth|secret|password)[^"]*)"\s*:\s*")[^"]*(")',
        r'\1***\2',
        raw_post,
        flags=re.IGNORECASE,
    )
    return masked[:limit]


def _deep_extract_voucher_fields(obj: Any) -> dict:
    """API-First self-healing extractor: pulls orderId, voucher code, and pin from Rooter JSON regardless of DOM redesign."""
    found: dict[str, Optional[str]] = {"order_id": None, "code": None, "pin": None}

    def _walk(node: Any):
        if isinstance(node, dict):
            for k, v in node.items():
                kl = str(k).lower()
                if isinstance(v, (str, int)) and str(v).strip():
                    sv = str(v).strip()
                    if not found["order_id"] and kl in ("uniqueorderid", "orderid", "order_id") and len(sv) >= 6:
                        found["order_id"] = sv
                    elif (
                        not found["code"]
                        and kl in ("vouchercode", "voucher_code", "cardnumber", "card_number", "redeemcode", "redeem_code", "code")
                        and 8 <= len(sv) <= 32
                        and not sv.startswith("MO_")
                    ):
                        if re.match(r"^[A-Za-z0-9-]+$", sv) and any(c.isdigit() for c in sv):
                            found["code"] = sv
                    elif (
                        not found["pin"]
                        and kl in ("voucherpin", "voucher_pin", "cardpin", "card_pin", "pin")
                        and 4 <= len(sv) <= 16
                    ):
                        if re.match(r"^[A-Za-z0-9-]+$", sv):
                            found["pin"] = sv
                else:
                    _walk(v)
        elif isinstance(node, list):
            for item in node:
                _walk(item)

    _walk(obj)
    return found


async def _extract_wallet_and_auth_state(page) -> dict:
    """Accurately inspects header & wallet indicators without mistaking product prices or error pages for an active session."""
    data = await page.evaluate(r"""
        () => {
            const bodyText = document.body ? (document.body.innerText || '') : '';
            const header = document.querySelector('header') || document.querySelector('nav');
            const hasHeader = Boolean(header);
            const headerText = header ? (header.innerText || '') : '';
            const headerBtns = header
                ? Array.from(header.querySelectorAll('button, a')).map(el => (el.innerText || '').trim().toLowerCase())
                : [];
            const hasLoginPrompt = headerBtns.some(t => t === 'login' || t === 'sign in' || t === 'log in');
            const isErrorPage =
                /\b(500|502|503|404)\b[\s\S]{0,60}(?:internal server error|bad gateway|service unavailable|not found)|application error:\s*a (?:client|server)-side exception/i.test(bodyText);

            let headerBalance = null;
            if (header) {
                const headerMatches = headerText.match(/(?:₹|Rs\.?\s*)\s*([0-9,]+(?:\.[0-9]+)?)/i);
                if (headerMatches) headerBalance = headerMatches[1].replace(/,/g, '');
            }

            let labeledBalance = null;
            const labeledMatch = bodyText.match(
                /(?:wallet\s+balance|closing\s+(?:wallet\s+)?balance|available\s+(?:wallet\s+)?balance|my\s+balance)\s*[:\-]?\s*(?:₹|Rs\.?\s*)\s*([0-9,]+(?:\.[0-9]+)?)/i
            );
            if (labeledMatch) labeledBalance = labeledMatch[1].replace(/,/g, '');

            let hasUserAuth = false;
            try { hasUserAuth = Boolean(window.localStorage.getItem('user_auth')); } catch (e) {}
            return { hasHeader, isErrorPage, hasLoginPrompt, headerBalance, labeledBalance, hasUserAuth };
        }
    """)
    # Prefer the header wallet pill (e.g. "Refer & Earn ₹636") over body text
    # so receipt/checkout payment amounts never override the real wallet balance.
    if data.get("headerBalance") is not None:
        balance_str = data.get("headerBalance")
        balance_source = "header"
    elif data.get("labeledBalance") is not None:
        balance_str = data.get("labeledBalance")
        balance_source = "labeled"
    else:
        balance_str = None
        balance_source = None
    wallet_balance = _to_float(balance_str)
    has_header = bool(data.get("hasHeader"))
    is_error_page = bool(data.get("isErrorPage"))
    logged_in = (
        has_header
        and (not is_error_page)
        and (not data.get("hasLoginPrompt"))
        and (wallet_balance is not None or bool(data.get("hasUserAuth")))
    )
    return {
        "logged_in": logged_in,
        "wallet_balance": wallet_balance,
        "balance_source": balance_source,
        "has_login_prompt": bool(data.get("hasLoginPrompt")),
        "has_header": has_header,
        "is_error_page": is_error_page,
    }


async def click_top_up_tab_if_present(page, status_callback=None) -> bool:
    """Reliably locates the '+ Top up' / 'Top up' tab using TreeWalker and clicks it whenever present."""
    try:
        before_labels = await page.evaluate(r"""
            () => Array.from(document.querySelectorAll('label'))
                .map(el => (el.innerText || '').replace(/\s+/g, ' ').trim())
                .filter(Boolean).slice(0, 6).join('|')
        """)

        tab_info = await page.evaluate(r"""
            () => {
                document.querySelectorAll('[data-bot-topup-tab]').forEach(e => e.removeAttribute('data-bot-topup-tab'));
                const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);
                let node;
                while ((node = walker.nextNode())) {
                    const txt = (node.nodeValue || '').replace(/\s+/g, ' ').trim().toLowerCase();
                    if (!/^(\+\s*)?(?:direct\s+)?top[\s-]*up$/.test(txt)) continue;
                    let el = node.parentElement;
                    let bestEl = null;
                    for (let depth = 0; depth < 6 && el; depth++) {
                        const style = window.getComputedStyle(el);
                        const rect = el.getBoundingClientRect();
                        const visible = (
                            style.display !== 'none' && style.visibility !== 'hidden' &&
                            Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0
                        );
                        if (visible && rect.top > 100 && rect.top < 550 && rect.height >= 26 && rect.height <= 90 && rect.width >= 75 && rect.width <= 380) {
                            bestEl = el;
                            if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'tab' || el.getAttribute('role') === 'button') break;
                        }
                        el = el.parentElement;
                    }
                    if (!bestEl && node.parentElement) {
                        const r0 = node.parentElement.getBoundingClientRect();
                        if (r0.width > 10 && r0.height > 10 && r0.top > 100 && r0.top < 550) bestEl = node.parentElement;
                    }
                    if (bestEl) {
                        const rect = bestEl.getBoundingClientRect();
                        bestEl.setAttribute('data-bot-topup-tab', '1');
                        return { found: true, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
                    }
                }
                return { found: false };
            }
        """)
        if not tab_info or not tab_info.get("found"):
            return False

        await page.mouse.move(tab_info["x"], tab_info["y"])
        await _pause(page, 150)
        await page.mouse.click(tab_info["x"], tab_info["y"])
        await _pause(page, 1800)

        after_labels = await page.evaluate(r"""
            () => Array.from(document.querySelectorAll('label'))
                .map(el => (el.innerText || '').replace(/\s+/g, ' ').trim())
                .filter(Boolean).slice(0, 6).join('|')
        """)
        if before_labels and after_labels == before_labels:
            try:
                tab_loc = page.locator("[data-bot-topup-tab='1']").first
                await tab_loc.click(force=True, timeout=_ms(3000))
                await _pause(page, 1800)
            except Exception:
                pass
        return True
    except Exception as e:
        logger.debug("Top-up tab click error: %s", e)
        return False


_DISMISS_OVERLAY_JS = r"""
(opts) => {
    const CLOSE_WORDS = ['close', 'dismiss', 'cross', 'skip', 'not now', 'no thanks', 'maybe later'];
    const CLOSE_GLYPHS = ['×', '✕', '✖', '✗', '✘', '⨯', 'x'];
    const report = { closed: [], removed: [], blocker: null };

    // Shadow roots count: CleverTap renders its popup inside a custom element,
    // so a plain querySelectorAll never reaches the close button.
    const roots = [];
    (function collect(root) {
        roots.push(root);
        for (const el of root.querySelectorAll('*')) if (el.shadowRoot) collect(el.shadowRoot);
    })(document);

    const describe = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '');

    const isVisible = (el) => {
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return false;
        const s = getComputedStyle(el);
        return s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0';
    };

    const classOf = (el) => {
        const c = el.className;
        return (c && c.baseVal !== undefined) ? c.baseVal : (typeof c === 'string' ? c : '');
    };

    // Never touch the checkout modal, or anything holding the element we are on
    // our way to click. A promo popup is noise; the Pay dialog is the order.
    const isProtected = (el, target) => {
        if (target && (el === target || el.contains(target))) return true;
        for (const b of el.querySelectorAll('button, [role=button]')) {
            if (/pay via|pay ₹|confirm|proceed|place order/i.test(b.innerText || '')) return true;
        }
        return false;
    };

    const findCloseControl = (container) => {
        const scopes = [container];
        for (const el of container.querySelectorAll('*')) if (el.shadowRoot) scopes.push(el.shadowRoot);
        for (const scope of scopes) {
            for (const c of scope.querySelectorAll('button, a, [role=button], svg, span, div, img, i')) {
                if (!isVisible(c)) continue;
                const r = c.getBoundingClientRect();
                if (r.width > 80 || r.height > 80) continue;   // a close control is small
                const label = [
                    c.getAttribute('aria-label'), c.getAttribute('title'), c.getAttribute('alt'),
                    c.id, classOf(c), c.getAttribute('data-testid'),
                ].filter(Boolean).join(' ').toLowerCase();
                const text = (c.innerText || c.textContent || '').trim().toLowerCase();
                if (CLOSE_WORDS.some(w => label.includes(w))) return c;
                if (text.length <= 2 && CLOSE_GLYPHS.includes(text)) return c;
                if (CLOSE_WORDS.some(w => text === w)) return c;
            }
        }
        return null;
    };

    const dismiss = (container, target) => {
        if (!container || !isVisible(container) || isProtected(container, target)) return;
        const closer = findCloseControl(container);
        if (closer) {
            closer.click();
            report.closed.push(describe(container));
            return;
        }
        // No reachable control: take the node out. Only vendor promo chrome and
        // proven blockers reach this line, both already cleared by isProtected.
        container.remove();
        report.removed.push(describe(container));
    };

    const target = opts.selector ? document.querySelector(opts.selector) : null;

    for (const sel of opts.vendorSelectors) {
        for (const root of roots) {
            for (const el of root.querySelectorAll(sel)) dismiss(el, target);
        }
    }

    // Whatever is demonstrably covering the element we want to click.
    if (target) {
        const r = target.getBoundingClientRect();
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        if (cx >= 0 && cy >= 0 && cx <= innerWidth && cy <= innerHeight) {
            const top = document.elementFromPoint(cx, cy);
            if (top && top !== target && !target.contains(top) && !top.contains(target)) {
                // Climb to the outermost positioned box, so we close the popup
                // rather than one label inside it.
                //
                // The climb must never swallow the element we are going to click.
                // A promo backdrop whose positioned ancestors run all the way up to
                // the app wrapper used to climb into that wrapper, which contains
                // both the target and the Pay button -- so `isProtected` refused it
                // and the sweep reported a blocker it had not actually cleared.
                // That is the EXTRA10 overlay that timed the pack click out at
                // 12.5s, three attempts running.
                let box = top;
                while (box.parentElement && box.parentElement !== document.body) {
                    if (getComputedStyle(box.parentElement).position === 'static') break;
                    if (box.parentElement.contains(target)) break;
                    box = box.parentElement;
                }
                report.blocker = describe(box);
                dismiss(box, target);
                // Still covered? Act on the exact node that is in the way rather
                // than giving up on a climbed box we were not allowed to touch.
                const stillTop = document.elementFromPoint(cx, cy);
                if (stillTop && stillTop !== target && !target.contains(stillTop)
                    && !stillTop.contains(target) && stillTop !== box) {
                    dismiss(stillTop, target);
                }
            }
        }
    }
    return report;
}
"""


async def dismiss_blocking_overlays(page, selector: Optional[str] = None) -> dict:
    """
    Close whatever Rooter has dropped on top of the page — the CleverTap promo
    popup, or anything else covering `selector`.

    Clicking the vendor's own close control is preferred over ripping the node
    out, because that is what stops the popup being re-shown on the next page.
    Removal is the fallback for a popup with no reachable control.
    """
    try:
        report = await page.evaluate(
            _DISMISS_OVERLAY_JS,
            {"selector": selector, "vendorSelectors": list(_VENDOR_OVERLAY_SELECTORS)},
        )
    except Exception as exc:
        logger.debug("Overlay sweep failed harmlessly: %s", exc)
        return {"closed": [], "removed": [], "blocker": None}
    if report.get("closed") or report.get("removed"):
        logger.info(
            "Dismissed overlay(s): closed=%s removed=%s blocking=%s",
            report.get("closed"), report.get("removed"), report.get("blocker"),
        )
    return report


async def _click_past_overlays(
    page, locator, selector: str, timeout: int, attempts: int = 3, verify=None
):
    """
    Click something, clearing anything that gets in the way first.

    Rooter drops a promo popup over its own storefront at unpredictable moments.
    When it lands on the element we are mid-click on, Playwright reports
    "subtree intercepts pointer events" and keeps retrying until the timeout.
    The retry here is not hiding a flake: each attempt removes a cause the
    previous attempt proved was there.
    """
    last_error: Optional[Exception] = None
    for attempt in range(attempts):
        # Probe briefly while there is still a retry left; spend the caller's
        # full budget only on the final attempt.
        budget = timeout if attempt == attempts - 1 else max(1500, timeout // 2)
        try:
            await locator.click(timeout=_ms(budget))
            return
        except Exception as exc:
            last_error = exc
            if attempt == attempts - 1:
                break
            report = await dismiss_blocking_overlays(page, selector)
            logger.info(
                "Click on %s blocked (attempt %d/%d); cleared %s",
                selector, attempt + 1, attempts, report.get("blocker") or "no named blocker",
            )
            await _pause(page, 400)
            try:
                await locator.scroll_into_view_if_needed()
            except Exception:
                pass

    # Dismissal failed. Rooter's promo popup is a third party's widget that it
    # re-renders on its own schedule and can hide behind a closed shadow root,
    # so "find the node and close it" is a race we do not always win — and
    # losing it fails an order over an advertisement.
    #
    # A dispatched event is not a pointer: it goes straight to the element, so
    # nothing can sit on top of it and there is no hit-test to lose. Mantine's
    # chip is a <label> with a React onClick, which is exactly what this fires.
    # Verified below rather than assumed, because a dispatched click that the
    # page ignores would otherwise look like success and buy the wrong pack.
    try:
        logger.warning(
            "Overlay still covering %s after %d attempts; dispatching the click "
            "directly past it.", selector, attempts,
        )
        await locator.dispatch_event("click")
        await _pause(page, 900)
        # No verifier means the caller has a downstream guard that catches a
        # no-op safely — the checkout button is one: if the modal never opens,
        # the Pay button lookup fails and the order stops before any money.
        if verify is None or await verify():
            return
        logger.warning("Dispatched click on %s did not register.", selector)
    except Exception as exc:
        logger.warning("Dispatched click on %s failed: %s", selector, exc)

    raise last_error


async def _selection_registered(page, selector: str) -> bool:
    """
    Did the chip actually take? Mantine marks the checked input, and the label
    carries a data-checked attribute, so either is proof the page acted on the
    dispatched event rather than swallowing it.
    """
    try:
        return bool(
            await page.evaluate(
                """(sel) => {
                    const el = document.querySelector(sel);
                    if (!el) return false;
                    if (el.getAttribute('data-checked') !== null) return true;
                    if (el.matches('[aria-checked="true"], [data-active="true"]')) return true;
                    const id = el.getAttribute('for');
                    const input = id ? document.getElementById(id) : el.querySelector('input');
                    return Boolean(input && input.checked);
                }""",
                selector,
            )
        )
    except Exception:
        return False


async def handle_popup_and_banners(page):
    # Sweep the vendor promo chrome first — it is the overlay that has actually
    # broken checkouts, and it is cheap to clear before anything else is tried.
    await dismiss_blocking_overlays(page)
    for phrase in ("No, stay on this site", "stay on this site"):
        try:
            stay_btn = page.get_by_text(phrase, exact=False).first
            if await _wait_visible(stay_btn, timeout=1200):
                await stay_btn.click(timeout=_ms(2500))
                await _pause(page, 700)
                break
        except Exception:
            pass
    try:
        close_banner = page.locator(
            "header ~ div button, [class*='banner'] button, [class*='sale'] button, svg[class*='close']"
        ).first
        if await _wait_visible(close_banner, timeout=800):
            await close_banner.click()
            await _pause(page, 500)
    except Exception:
        pass


async def check_account_session(storage_path: str) -> dict:
    """Verifies whether a saved account session is active and fetches its real wallet balance."""
    if not storage_path or not Path(storage_path).is_file():
        return {"healthy": False, "logged_in": False, "wallet_balance": None, "reason": "Session file missing"}

    async with browser_manager.managed_context(storage_path) as context:
        page = await context.new_page()
        try:
            response = await page.goto("https://shop.rooter.gg/", wait_until="domcontentloaded", timeout=_ms(45000))
            http_status = response.status if response else 0
            await _pause(page, 2800)
            if http_status >= 400 or http_status == 0:
                return {
                    "healthy": False,
                    "logged_in": False,
                    "wallet_balance": None,
                    "reason": f"Rooter returned HTTP {http_status} (session cookie invalid or expired)",
                }
            await handle_popup_and_banners(page)
            auth_state = await _extract_wallet_and_auth_state(page)
            if auth_state.get("is_error_page") or not auth_state.get("has_header"):
                return {
                    "healthy": False,
                    "logged_in": False,
                    "wallet_balance": None,
                    "reason": "Rooter returned an error or blank page (session cookie invalid)",
                }
            if not auth_state["logged_in"]:
                return {
                    "healthy": False,
                    "logged_in": False,
                    "wallet_balance": auth_state["wallet_balance"],
                    "reason": "Session expired or not logged in",
                }
            return {
                "healthy": True,
                "logged_in": True,
                "wallet_balance": auth_state["wallet_balance"],
                "reason": "Session active",
            }
        except Exception as e:
            return {
                "healthy": False,
                "logged_in": False,
                "wallet_balance": None,
                "reason": f"Verification error: {str(e)[:150]}",
            }


async def perform_login(
    mobile_number: str,
    otp_future: asyncio.Future,
    storage_path: str,
    status_callback: Optional[Callable[..., Awaitable[Any]]] = None,
) -> dict:
    """Logs in to Rooter via Mobile Number + OTP and saves Playwright storage_state."""
    run_id = f"login_{uuid.uuid4().hex[:8]}"

    async def _notify(msg: str, photo_path: Optional[str] = None):
        if status_callback:
            try:
                if photo_path:
                    await status_callback(msg, photo_path=photo_path)
                else:
                    await status_callback(msg)
            except TypeError:
                await status_callback(msg)

    clean_mobile = re.sub(r"[^\d+]", "", (mobile_number or "").strip())
    if len(re.sub(r"\D", "", clean_mobile)) < 10:
        await _notify("❌ Invalid mobile number. Please enter a valid 10-digit number.")
        return {"success": False, "error": "Invalid mobile number"}

    async with browser_manager.managed_context(storage_path=None) as context:
        page = await context.new_page()
        try:
            await _notify("🌐 Opening Rooter website...")
            await page.goto("https://shop.rooter.gg/", wait_until="domcontentloaded", timeout=_ms(60000))
            await _pause(page, 3500)
            await handle_popup_and_banners(page)

            await _notify("🖱️ Opening Login popup...")
            opened_login = False
            for selector in (
                "header button:has-text('Login')",
                "header button:has-text('Sign In')",
                "header a:has-text('Login')",
                "header svg",
            ):
                try:
                    loc = page.locator(selector).last
                    if await _wait_visible(loc, timeout=1500):
                        await loc.click(force=True, timeout=_ms(2500))
                        await _pause(page, 1200)
                        opened_login = True
                        break
                except Exception:
                    pass
            if not opened_login:
                await page.mouse.click(1310, 40)
                await _pause(page, 900)
                await page.mouse.click(1250, 40)
                await _pause(page, 1200)

            number_input = page.locator(
                "input[type='tel'], input[placeholder*='obile' i], input[placeholder*='Number' i], input[type='text']"
            ).last
            await number_input.wait_for(state="visible", timeout=_ms(12000))
            await number_input.click()
            await number_input.fill("")
            await number_input.press_sequentially(clean_mobile, delay=40)

            continue_btn = page.locator(
                "button:has-text('Continue'), button:has-text('CONTINUE'), button:has-text('Send OTP'), button:has-text('Get OTP')"
            ).first
            await continue_btn.click(timeout=_ms(10000))
            await _notify(
                f"📱 Number `{clean_mobile}` entered!\n\n"
                "⏳ Waiting for OTP (5 min timeout)...\n"
                "Seedha OTP digits chat mein bhej do (e.g. `123456`) ya `/otp 123456`:"
            )

            try:
                otp_code = await asyncio.wait_for(otp_future, timeout=300.0)
            except (asyncio.TimeoutError, asyncio.CancelledError):
                await _notify("❌ OTP timeout or login cancelled.")
                return {"success": False, "error": "OTP timeout or cancelled"}

            otp_str = re.sub(r"\D", "", str(otp_code or "").strip())
            if not otp_str:
                await _notify("❌ Invalid OTP format.")
                return {"success": False, "error": "Invalid OTP format"}

            await _notify("🔐 OTP received. Verifying...")
            otp_input = page.locator(
                "input[autocomplete='one-time-code'], input[placeholder*='OTP' i], input[type='tel'], input[type='number'], input[type='text']"
            ).last
            await otp_input.wait_for(state="visible", timeout=_ms(10000))
            await otp_input.click()
            await otp_input.fill("")
            await otp_input.press_sequentially(otp_str, delay=50)

            verify_btn = page.locator(
                "button:has-text('Verify Now'), button:has-text('VERIFY NOW'), button:has-text('Verify')"
            ).first
            await verify_btn.click(timeout=_ms(15000))
            await _pause(page, 4500)

            if await _wait_visible(page.locator("text=/Verify Now|Invalid OTP|Incorrect OTP/i").first, timeout=1500):
                err_shot = _shot_path("login_otp_fail", run_id)
                await page.screenshot(path=err_shot)
                await _notify("❌ Login failed. OTP incorrect or expired.", photo_path=err_shot)
                return {"success": False, "error": "OTP verification failed"}

            target_path = Path(storage_path)
            target_path.parent.mkdir(parents=True, exist_ok=True)
            await context.storage_state(path=str(target_path))
            auth_state = await _extract_wallet_and_auth_state(page)
            bal = auth_state.get("wallet_balance")
            bal_line = f"\n💰 Wallet Balance: ₹{bal:.2f}" if bal is not None else ""
            await _notify(f"✅ *Login Successful! Session saved.*{bal_line}")
            return {
                "success": True,
                "wallet_balance": bal,
                "logged_in": auth_state.get("logged_in", True),
                "storage_path": str(target_path),
            }
        except Exception as e:
            err_shot = _shot_path("login_error", run_id)
            try:
                await page.screenshot(path=err_shot)
                await _notify(f"❌ Login error:\n{str(e)[:250]}", photo_path=err_shot)
            except Exception:
                await _notify(f"❌ Login error: {str(e)[:250]}")
            return {"success": False, "error": str(e)}


async def import_cookie_detailed(
    raw_input: str,
    caption: Optional[str] = None,
    storage_path: str = "session_state.json",
) -> dict:
    """Structured cookie/token importer for Website Admin Panel APIs (supports Playwright JSON, EditThisCookie array, or raw user_auth)."""
    try:
        text_data = (raw_input or "").strip() or (caption or "").strip()
        if not text_data:
            return {"ok": False, "message": "❌ Koi token ya cookie JSON nahi mila!", "wallet_balance": None, "logged_in": False}

        future_expiry = int(time.time()) + (365 * 24 * 3600)
        storage_data = None
        user_auth = ""
        device_id = f"dev_{uuid.uuid4().hex[:16]}"
        client_id = f"client_{uuid.uuid4().hex[:16]}"

        if text_data.startswith("{") or text_data.startswith("["):
            try:
                parsed_json = json.loads(text_data)
                if isinstance(parsed_json, dict) and isinstance(parsed_json.get("cookies"), list):
                    for ck in parsed_json["cookies"]:
                        if isinstance(ck, dict) and ck.get("expires", 0) and ck["expires"] < int(time.time()) + 86400:
                            ck["expires"] = future_expiry
                    storage_data = parsed_json
                elif isinstance(parsed_json, list):
                    norm_cookies = list(_get_indian_region_cookies())
                    for item in parsed_json:
                        if isinstance(item, dict) and "name" in item and "value" in item:
                            norm_cookies.append({
                                "name": str(item["name"]),
                                "value": str(item["value"]),
                                "domain": str(item.get("domain", ".rooter.gg")),
                                "path": str(item.get("path", "/")),
                                "expires": float(item.get("expirationDate") or item.get("expires") or future_expiry),
                                "httpOnly": bool(item.get("httpOnly", False)),
                                "secure": bool(item.get("secure", True)),
                                "sameSite": "Lax",
                            })
                    storage_data = {"cookies": norm_cookies, "origins": []}
                elif isinstance(parsed_json, dict):
                    user_auth = parsed_json.get("user_auth") or parsed_json.get("token") or parsed_json.get("cookie", "")
                    device_id = parsed_json.get("deviceId") or parsed_json.get("device_id") or device_id
                    client_id = parsed_json.get("client_id") or client_id
            except Exception:
                user_auth = text_data
        else:
            user_auth = text_data

        if storage_data is None:
            if not user_auth:
                return {"ok": False, "message": "❌ Token ya user_auth extract nahi ho paya!", "wallet_balance": None, "logged_in": False}
            storage_data = {
                "cookies": _get_indian_region_cookies() + [
                    {"name": "user_auth", "value": user_auth, "domain": ".rooter.gg", "path": "/", "expires": future_expiry, "httpOnly": False, "secure": True, "sameSite": "Lax"},
                    {"name": "deviceId", "value": device_id, "domain": ".rooter.gg", "path": "/", "expires": future_expiry, "httpOnly": False, "secure": True, "sameSite": "Lax"},
                    {"name": "client_id", "value": client_id, "domain": ".rooter.gg", "path": "/", "expires": future_expiry, "httpOnly": False, "secure": True, "sameSite": "Lax"},
                ],
                "origins": [{
                    "origin": "https://shop.rooter.gg",
                    "localStorage": [
                        {"name": "COUNTRY", "value": "IN"},
                        {"name": "COUNTRY_LOCALE", "value": "en-IN"},
                        {"name": "LANGUAGE", "value": "en"},
                        {"name": "user_auth", "value": user_auth},
                        {"name": "deviceId", "value": device_id},
                        {"name": "client_id", "value": client_id},
                    ],
                }],
            }

        target_path = Path(storage_path)
        target_path.parent.mkdir(parents=True, exist_ok=True)
        with target_path.open("w", encoding="utf-8") as f:
            json.dump(storage_data, f, indent=2)

        session_info = await check_account_session(str(target_path))
        bal = session_info.get("wallet_balance")
        logged_in = bool(session_info.get("logged_in"))
        if logged_in:
            wallet_info = f"💰 Wallet Balance: ₹{bal:.2f}" if bal is not None else "✅ Session Active!"
            return {
                "ok": True,
                "message": f"✅ *Cookie / Token Imported Successfully!*\n\n{wallet_info}",
                "wallet_balance": bal,
                "logged_in": True,
            }
        return {
            "ok": True,
            "message": f"⚠️ Cookie saved, lekin login verify nahi hua ({session_info.get('reason')}). Check via Screenshot.",
            "wallet_balance": bal,
            "logged_in": False,
        }
    except Exception as e:
        return {"ok": False, "message": f"❌ Cookie import failed: {str(e)[:250]}", "wallet_balance": None, "logged_in": False}


async def handle_cookie_import(
    raw_input: str,
    caption: Optional[str] = None,
    storage_path: str = "session_state.json",
) -> tuple[bool, str]:
    """Backward-compatible 2-tuple wrapper used by Telegram main.py."""
    res = await import_cookie_detailed(raw_input, caption, storage_path)
    return bool(res["ok"]), str(res["message"])


async def take_manual_screenshot(storage_path: Optional[str] = None, url: str = "https://shop.rooter.gg/"):
    screenshot_path = _shot_path("manual_debug")
    async with browser_manager.managed_context(storage_path) as context:
        page = await context.new_page()
        try:
            await page.goto(url, wait_until="domcontentloaded", timeout=_ms(45000))
            await _pause(page, 3000)
            await handle_popup_and_banners(page)
            await page.screenshot(path=screenshot_path)
            return True, screenshot_path, None
        except Exception as e:
            return False, None, str(e)


async def fetch_live_denominations(product_url: str, storage_path: Optional[str] = None) -> dict:
    """
    Fetches live denominations with multi-fallback pack detection and UI-Drift detection.
    Whenever a product has both Voucher and Top-Up tabs, switches to Top-Up tab first.
    """
    clean_url = validate_product_url(product_url)
    async with browser_manager.managed_context(storage_path) as context:
        page = await context.new_page()
        response = await page.goto(clean_url, wait_until="domcontentloaded", timeout=_ms(60000))
        http_status = response.status if response else 0
        await _pause(page, 3200)
        await handle_popup_and_banners(page)

        is_topup_mode = await click_top_up_tab_if_present(page, status_callback=None)

        allow_custom = False
        custom_input = page.locator(
            "input[placeholder*='Enter a value' i], input[placeholder*='Custom' i], input[placeholder*='value between' i]"
        ).first
        if await _wait_visible(custom_input, timeout=1800):
            try:
                if not await custom_input.is_disabled():
                    allow_custom = True
            except Exception:
                allow_custom = True

        # Multi-layer self-healing pack scanner: primary <label>, fallback [role=radio]/[role=option]
        raw_cards = await page.evaluate(r"""
            () => {
                const visible = (el) => {
                    const style = window.getComputedStyle(el);
                    const rect = el.getBoundingClientRect();
                    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 50 && rect.height > 32 && rect.top > 160;
                };
                let els = Array.from(document.querySelectorAll('label')).filter(visible);
                if (els.length === 0) {
                    els = Array.from(document.querySelectorAll('[role="radio"], [role="option"], [data-testid*="pack"]')).filter(visible);
                }
                const results = [];
                for (const el of els) {
                    const txt = (el.innerText || '').replace(/\s+/g, ' ').trim();
                    if (!txt || txt.length > 180) continue;
                    const disabled = Boolean(
                        el.disabled || el.getAttribute('aria-disabled') === 'true' ||
                        el.closest('[aria-disabled="true"], [data-disabled="true"]')
                    );
                    results.push({ text: txt, disabled });
                }
                return results;
            }
        """)

        in_stock_options, oos_options, all_options = [], [], []
        seen = set()

        for item in raw_cards:
            text = normalize_text(item.get("text", ""))
            if not text or not is_product_option(text):
                continue
            clean_lbl = normalize_text(
                re.sub(
                    r"(?:you\s+will\s+get\s+(?:₹|Rs\.?\s*)?\s*[0-9,]+(?:\.[0-9]+)?\s*credits?|\s*[-−]\s*\d+\s*\+\s*)",
                    " ",
                    text,
                    flags=re.IGNORECASE,
                )
            )
            key = clean_lbl.lower()
            if key in seen:
                continue
            seen.add(key)

            opt = make_option(clean_lbl, tag="label", disabled=bool(item.get("disabled")))
            all_options.append(opt)

            if opt["stock_status"] != "IN STOCK" or not opt["payable_price_candidate"]:
                oos_options.append(opt["denomination"])
                continue

            payable_price = opt["payable_price_candidate"]
            face_value = opt["original_price_candidate"] or payable_price
            clean_disp = (
                f"{opt['denomination']} — Pay ₹{payable_price}"
                if opt["discount_percent"] > 0
                else f"{opt['denomination']} (₹{payable_price})"
            )
            in_stock_options.append({
                "label": clean_lbl,
                "denomination": opt["denomination"],
                "value": payable_price,
                "payable_price": _to_float(payable_price),
                "face_value": _to_float(face_value),
                "discount_percent": opt["discount_percent"],
                "in_stock": True,
                "display": clean_disp,
            })

        ui_drift_suspected = (
            http_status == 200
            and len(all_options) == 0
            and not allow_custom
        )
        drift_shot = None
        if ui_drift_suspected:
            drift_shot = _shot_path("ui_drift_sync")
            try:
                await page.screenshot(path=drift_shot)
            except Exception:
                drift_shot = None

        return {
            "http_status": http_status,
            "options": in_stock_options,
            "oos_options": oos_options,
            "all_options": all_options,
            "out_of_stock_count": len(oos_options),
            "allow_custom": allow_custom,
            "is_topup_mode": is_topup_mode,
            "ui_drift_suspected": ui_drift_suspected,
            "drift_screenshot_path": drift_shot,
        }


async def inspect_product(product_url: str, storage_path: Optional[str] = None) -> dict:
    clean_url = validate_product_url(product_url)
    effective_storage = storage_path or os.getenv("ROOTER_STORAGE_STATE_PATH", "session_state.json").strip()
    async with browser_manager.managed_context(effective_storage) as context:
        page = await context.new_page()
        response = await page.goto(clean_url, wait_until="domcontentloaded", timeout=_ms(60000))
        await _pause(page, 3000)
        await handle_popup_and_banners(page)
        await click_top_up_tab_if_present(page)

        page_data = await page.evaluate(r"""
            () => {
                const visible = (el) => {
                    const style = window.getComputedStyle(el);
                    const rect = el.getBoundingClientRect();
                    return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;
                };
                const selectors = ["button", '[role="button"]', "input", "select", "option", "label", '[role="radio"]', '[role="option"]'];
                const controls = Array.from(document.querySelectorAll(selectors.join(","))).filter(visible).map(el => ({
                    tag: el.tagName.toLowerCase(),
                    text: (el.innerText || el.textContent || el.value || "").trim(),
                    aria: (el.getAttribute("aria-label") || el.getAttribute("title") || ""),
                    disabled: Boolean(el.disabled || el.getAttribute("aria-disabled") === "true")
                }));
                const labels = Array.from(document.querySelectorAll("label")).filter(visible).map(el => ({
                    text: (el.innerText || el.textContent || "").trim(),
                    disabled: Boolean(el.closest('[aria-disabled="true"], [data-disabled="true"]'))
                }));
                return { bodyText: document.body ? document.body.innerText : "", controls, labels };
            }
        """)
        options, seen = [], set()
        for item in page_data["labels"]:
            label = normalize_text(item.get("text", ""))
            if not label or not is_product_option(label) or label.lower() in seen:
                continue
            seen.add(label.lower())
            options.append(make_option(label=label, tag="label", disabled=item.get("disabled", False)))
        stock_status, stock_reason = classify_stock(page_data["bodyText"], page_data["controls"])
        auth_state = await _extract_wallet_and_auth_state(page)
        return {
            "status": response.status if response else None,
            "title": await page.title(),
            "url": page.url,
            "body_text": page_data["bodyText"],
            "controls": page_data["controls"],
            "options": options,
            "stock_status": stock_status,
            "stock_reason": stock_reason,
            "wallet_balance": auth_state.get("wallet_balance"),
            "logged_in": auth_state.get("logged_in"),
        }


async def inspect_rooter() -> dict:
    base_url = os.getenv("ROOTER_BASE_URL", "https://shop.rooter.gg").rstrip("/")
    async with browser_manager.managed_context(storage_path=None) as context:
        page = await context.new_page()
        response = await page.goto(base_url, wait_until="domcontentloaded", timeout=_ms(60000))
        await _pause(page, 3000)
        await handle_popup_and_banners(page)
        products = await page.locator("a:visible").evaluate_all(r"""
            links => links.map(a => ({
                name: (a.innerText || a.getAttribute("aria-label") || "").trim(),
                url: a.href
            })).filter(item => item.url.startsWith("https://shop.rooter.gg/product/"))
        """)
        unique, seen = [], set()
        for p in products:
            clean_u = p["url"].split("?")[0]
            if clean_u not in seen:
                seen.add(clean_u)
                unique.append({"name": p["name"], "url": clean_u})
        return {"status": response.status if response else None, "title": await page.title(), "url": page.url, "products": unique}


async def _find_checkout_button(page):
    selectors = (
        "button:has-text('Pay via wallet')",
        "button:has-text('Pay ₹')",
        "button:has-text('Pay Rs')",
        "button:has-text('Buy Now')",
        "button:has-text('Proceed to Pay')",
        "button:has-text('Checkout')",
    )
    for sel in selectors:
        loc = page.locator(sel).first
        if await _wait_visible(loc, timeout=1800):
            return loc
    return None


async def _find_foreground_pay_button_coords(page) -> Optional[dict]:
    """Uses document.elementFromPoint(cx, cy) to guarantee we click ONLY the topmost unoccluded modal Pay button."""
    return await page.evaluate(r"""
        () => {
            document.querySelectorAll('[data-bot-modal-pay]').forEach(e => e.removeAttribute('data-bot-modal-pay'));
            const btns = Array.from(document.querySelectorAll('button'));
            const candidates = [];
            for (const b of btns) {
                const style = window.getComputedStyle(b);
                const rect = b.getBoundingClientRect();
                if (style.display === 'none' || style.visibility === 'hidden' || rect.width < 40 || rect.height < 20) continue;
                const txt = (b.innerText || '').trim().toLowerCase();
                if (!(txt.includes('pay via wallet') || txt.includes('pay ₹') || txt.includes('pay rs') || txt.includes('confirm & pay'))) continue;
                const cx = rect.left + rect.width / 2;
                const cy = rect.top + rect.height / 2;
                if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) continue;
                const topEl = document.elementFromPoint(cx, cy);
                const isTopmost = Boolean(topEl && (topEl === b || b.contains(topEl)));
                candidates.push({
                    el: b, cx, cy, isTopmost,
                    centerDist: Math.abs(cx - window.innerWidth / 2),
                    disabled: Boolean(b.disabled || b.getAttribute('aria-disabled') === 'true'),
                    text: (b.innerText || '').trim(),
                });
            }
            if (candidates.length === 0) return null;
            candidates.sort((a, b) => (a.isTopmost !== b.isTopmost ? (a.isTopmost ? -1 : 1) : a.centerDist - b.centerDist));
            const chosen = candidates[0];
            chosen.el.setAttribute('data-bot-modal-pay', '1');
            return {
                x: chosen.cx,
                y: chosen.cy,
                isTopmost: chosen.isTopmost,
                disabled: chosen.disabled,
                text: chosen.text,
                totalPayButtons: candidates.length,
            };
        }
    """)


async def _read_checkout_payable_price(page) -> Optional[float]:
    try:
        summary_price = await page.evaluate(r"""
            () => {
                const bodyText = document.body ? (document.body.innerText || '') : '';
                const m = bodyText.match(/(?:₹|Rs\.?\s*)\s*([0-9,]+(?:\.[0-9]+)?)\s*\(\s*Wallet\s*Balance/i);
                if (m) return m[1].replace(/,/g, '');
                const m2 = bodyText.match(/(?:Total\s*(?:Payable|Amount)|Payable\s*Amount|To\s*Pay)\s*[:\-]?\s*(?:₹|Rs\.?\s*)\s*([0-9,]+(?:\.[0-9]+)?)/i);
                if (m2) return m2[1].replace(/,/g, '');
                return null;
            }
        """)
        if summary_price:
            val = _to_float(summary_price)
            if val is not None and val > 0:
                return val
    except Exception:
        pass
    try:
        pay_btn = page.locator("button:has-text('Pay via wallet'), button:has-text('Pay ₹'), button:has-text('Pay Rs')").last
        if await _wait_visible(pay_btn, timeout=1500):
            prices = parse_price(normalize_text(await pay_btn.inner_text()))
            if prices:
                return _to_float(prices[-1])
    except Exception:
        pass
    return None


async def _select_exact_pack_card(page, target_float: Optional[float], selected_label: Optional[str]) -> dict:
    match_info = await page.evaluate(
        r"""
        ({ targetFloat, targetLabel }) => {
            document.querySelectorAll('[data-bot-target]').forEach(e => e.removeAttribute('data-bot-target'));
            document.querySelectorAll('[data-bot-clear-minus]').forEach(e => e.removeAttribute('data-bot-clear-minus'));
            const visible = (el) => {
                const style = window.getComputedStyle(el);
                const rect = el.getBoundingClientRect();
                return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 40 && rect.height > 28 && rect.top > 120;
            };
            const cleanCardText = (raw) => (raw || '')
                .replace(/you\s+will\s+get\s+(?:₹|Rs\.?\s*)?\s*[0-9,]+(?:\.[0-9]+)?\s*credits?/gi, ' ')
                .replace(/\(?\s*(?:₹|Rs\.?\s*)\s*[0-9,]+(?:\.[0-9]+)?\s*\/\s*[a-zA-Z0-9]+\s*\)?/gi, ' ')
                .replace(/\s*[-−]\s*\d+\s*\+\s*/g, ' ')
                .replace(/\s+/g, ' ').trim();
            const extractPrices = (text) => (cleanCardText(text).match(/(?:₹|Rs\.?\s*)\s*([0-9,]+(?:\.[0-9]+)?)/gi) || [])
                .map(m => parseFloat(m.replace(/[^0-9.]/g, ''))).filter(n => !isNaN(n) && n > 0);
            const extractUnitToken = (text) => {
                const m = (text || '').match(/\b(\d[\d,]*(?:\.\d+)?)\s*(uc|diamonds?|pokecoins?|coins?|robux|months?|days?)\b/i);
                return m ? (m[1].replace(/,/g, '') + ' ' + m[2].toLowerCase()) : null;
            };

            let candidates = Array.from(document.querySelectorAll('label')).filter(visible);
            if (candidates.length === 0) {
                candidates = Array.from(document.querySelectorAll('[role="radio"], [role="option"], button')).filter(visible);
            }
            const cleanTarget = cleanCardText((targetLabel || '').replace(/\s*\(Pay[^)]*\)/i, '')).toLowerCase();
            const targetUnit = extractUnitToken(cleanTarget);
            let bestMatch = null;

            for (const el of candidates) {
                const rawTxt = (el.innerText || '').replace(/\s+/g, ' ').trim();
                const txt = cleanCardText(rawTxt);
                if (!txt || txt.length > 180) continue;
                const lower = txt.toLowerCase();
                if (lower.includes('select options') || lower.includes('pay via wallet') || lower.includes('unlock reward')) continue;

                const prices = extractPrices(rawTxt);
                const minPrice = prices.length > 0 ? Math.min(...prices) : null;
                const elUnit = extractUnitToken(txt);

                const exactLabel = Boolean(cleanTarget && lower === cleanTarget);
                const exactUnitAndPrice = Boolean(
                    targetUnit && elUnit && targetUnit === elUnit &&
                    (targetFloat === null || (minPrice !== null && Math.abs(minPrice - targetFloat) < 0.05))
                );
                const exactPriceOnly = Boolean(
                    targetFloat !== null && minPrice !== null && Math.abs(minPrice - targetFloat) < 0.05
                );

                let score = 0;
                if (exactLabel) score = 100;
                else if (exactUnitAndPrice) score = 90;
                else if (exactPriceOnly && !targetUnit) score = 75;
                else if (exactPriceOnly) score = 50;

                if (score > 0 && (!bestMatch || score > bestMatch.score)) {
                    const isOos = lower.includes('out of stock') || lower.includes('sold out') || lower.includes('unavailable') ||
                        Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true' || el.closest('[aria-disabled="true"], [data-disabled="true"]'));
                    bestMatch = { found: true, score, isOos, text: txt, minPrice, el };
                }
            }
            if (!bestMatch) return { found: false };
            bestMatch.el.setAttribute('data-bot-target', '1');

            let otherStepperCount = 0;
            for (const el of candidates) {
                if (el === bestMatch.el) continue;
                for (const b of Array.from(el.querySelectorAll('button'))) {
                    const bt = (b.innerText || '').trim();
                    if (bt === '-' || bt === '−') {
                        b.setAttribute('data-bot-clear-minus', '1');
                        otherStepperCount++;
                    }
                }
            }
            return { found: true, isOos: bestMatch.isOos, text: bestMatch.text, minPrice: bestMatch.minPrice, otherStepperCount };
        }
        """,
        {"targetFloat": target_float, "targetLabel": selected_label or ""},
    )

    if not match_info or not match_info.get("found") or match_info.get("isOos"):
        return match_info or {"found": False}

    if match_info.get("otherStepperCount", 0) > 0:
        minus_btns = page.locator("[data-bot-clear-minus='1']")
        for idx in range(await minus_btns.count()):
            btn = minus_btns.nth(idx)
            for _ in range(3):
                try:
                    if await _wait_visible(btn, timeout=500):
                        await btn.click(timeout=_ms(2000))
                        await _pause(page, 350)
                    else:
                        break
                except Exception:
                    break

    target_loc = page.locator("[data-bot-target='1']").first
    await target_loc.scroll_into_view_if_needed()
    await _pause(page, 300)
    await _click_past_overlays(
        page, target_loc, "[data-bot-target='1']", 5000,
        verify=lambda: _selection_registered(page, "[data-bot-target='1']"),
    )
    await _pause(page, 1200)

    try:
        plus_inside = target_loc.locator("button:has-text('+')").first
        minus_inside = target_loc.locator("button:has-text('-'), button:has-text('−')").first
        if await _wait_visible(plus_inside, timeout=400) and not await _wait_visible(minus_inside, timeout=300):
            await plus_inside.click(timeout=_ms(2000))
            await _pause(page, 800)
    except Exception:
        pass
    return match_info


async def _handle_uid_verification_if_visible(
    page,
    provided_uid: Optional[str],
    uid_input_callback: Optional[Callable[..., Awaitable[str]]],
    notify_fn,
    run_id: str,
) -> tuple[bool, Optional[dict]]:
    uid_input_locator = page.locator(
        "input[placeholder*='gaming ID' i], input[placeholder*='UID' i], "
        "input[placeholder*='Game ID' i], input[placeholder*='Character ID' i], "
        "input[placeholder*='Player' i], input[placeholder*='User ID' i]"
    ).first
    if not await _wait_visible(uid_input_locator, timeout=2200):
        return False, None

    max_attempts = 1 if provided_uid is not None else 3
    for attempt in range(max_attempts):
        if provided_uid is not None:
            user_uid = str(provided_uid).strip()
        elif uid_input_callback:
            prompt_text = (
                "🎮 *Game ID / UID Required!*\nPlease send your BGMI / Gaming UID in chat right now:"
                if attempt == 0
                else "❌ *Invalid Game ID / UID!*\nRooter rejected that ID. Please send a valid Game ID / UID:"
            )
            user_uid = (await uid_input_callback(prompt_text)).strip()
        else:
            return False, {"success": False, "status": "FAILED", "error_code": "UID_REQUIRED", "error": "Game UID required but not provided"}

        try:
            current_val = (await uid_input_locator.input_value()).strip()
        except Exception:
            current_val = ""

        already_linked = await _wait_visible(page.locator("text=/is linked with|linked with/i").first, timeout=900)
        if current_val == user_uid and already_linked:
            logger.info("UID %s already pre-filled & verified on Rooter", user_uid)
            return True, None

        await uid_input_locator.scroll_into_view_if_needed()
        await uid_input_locator.click()
        await uid_input_locator.fill("")
        await uid_input_locator.press_sequentially(user_uid, delay=35)
        await _pause(page, 600)

        verify_btn = page.locator("button:has-text('Verify')").first
        if await _wait_visible(verify_btn, timeout=1800):
            await verify_btn.click(force=True)
        await _pause(page, 2200)

        invalid_err = await _wait_visible(page.locator("text=/ID is invalid|invalid ID|not found|incorrect.*id/i").first, timeout=1000)
        if not invalid_err:
            return True, None

        err_shot = _shot_path(f"uid_invalid_{attempt + 1}", run_id)
        await page.screenshot(path=err_shot)
        await notify_fn(f"⚠️ Rooter says: ID `{user_uid}` is invalid!", photo_path=err_shot)

    return False, {"success": False, "status": "FAILED", "error_code": "INVALID_UID", "error": "Game UID verification failed on Rooter."}


async def purchase_product(
    product_url: str,
    target_value: Any,
    storage_path: str,
    status_callback: Optional[Callable[..., Awaitable[Any]]] = None,
    confirm_future: Optional[asyncio.Future] = None,
    uid_input_callback: Optional[Callable[..., Awaitable[str]]] = None,
    is_custom: bool = False,
    selected_label: Optional[str] = None,
    provided_uid: Optional[str] = None,
    expected_payable_price: Optional[float] = None,
    price_tolerance: float = 0.5,
    dry_run: bool = False,
    strict_topup_manual_review: bool = False,
    order_ref: Optional[str] = None,
) -> dict:
    """
    V3 Self-Healing Purchase Engine:
    - India warmup + region cookies + Idle RAM Reaper context management.
    - Hard wrong-pack & live pre-payment price-mismatch guard.
    - API-first JSON extraction (orderId, code, pin) with DOM fallback.
    - Full 4xx header diagnostics (x-s-country-code etc.) & safe fallback click guard.
    - Returns live closing wallet_after and ui_drift flag for automated self-healing.
    """
    clean_url = validate_product_url(product_url)
    run_id = order_ref or f"ord_{uuid.uuid4().hex[:10]}"
    started_at = time.monotonic()

    async def _notify(text: str, photo_path: Optional[str] = None, ask_confirmation: bool = False):
        if status_callback:
            await status_callback(text, photo_path=photo_path, ask_confirmation=ask_confirmation)

    if not storage_path or not Path(storage_path).is_file():
        err = "Account session file missing. Login or import cookie first."
        await _notify(f"❌ {err}")
        return {"success": False, "status": "FAILED", "error_code": "SESSION_MISSING", "error": err}

    async with browser_manager.managed_context(storage_path) as context:
        page = await context.new_page()
        response_tasks: set[asyncio.Task] = set()
        # Set the instant the Pay button is clicked: everything after that point is
        # ambiguous money and must never be auto-retried.
        payment_attempted = False
        try:
            # Step 0: Homepage warmup (sets valid Indian session cookies & region)
            try:
                await page.goto("https://shop.rooter.gg/", wait_until="domcontentloaded", timeout=_ms(35000))
                await _pause(page, 400)
                await handle_popup_and_banners(page)
            except Exception:
                pass

            prod_response = await page.goto(clean_url, wait_until="domcontentloaded", timeout=_ms(60000))
            prod_status = prod_response.status if prod_response else 0
            await _pause(page, 800)
            await handle_popup_and_banners(page)

            auth_state = await _extract_wallet_and_auth_state(page)
            if (
                prod_status >= 400
                or auth_state.get("is_error_page")
                or auth_state.get("has_login_prompt")
                or not auth_state.get("logged_in")
            ):
                shot = _shot_path("session_expired", run_id)
                await page.screenshot(path=shot)
                err = (
                    f"Rooter returned HTTP {prod_status} (session cookie invalid/expired)."
                    if prod_status >= 400 or auth_state.get("is_error_page")
                    else "Rooter session expired. Re-login required."
                )
                await _notify(f"🔐 {err}", photo_path=shot)
                return {"success": False, "status": "FAILED", "error_code": "SESSION_EXPIRED", "error": err, "screenshot_path": shot}

            wallet_before = auth_state.get("wallet_balance")
            # Where the opening reading came from, so the post-pay comparison can
            # refuse to measure a header pill against a body label.
            wallet_before_source = auth_state.get("balance_source")
            is_topup_mode = await click_top_up_tab_if_present(page)

            target_str = str(target_value).strip()
            target_float = _to_float(target_str)
            effective_expected = expected_payable_price if expected_payable_price is not None else target_float

            custom_input_handled = False
            if is_custom:
                custom_input = page.locator(
                    "input[placeholder*='Enter a value' i], input[placeholder*='Custom' i], "
                    "input[placeholder*='value between' i], input[type='number']"
                ).first
                if await _wait_visible(custom_input, timeout=4500):
                    try:
                        await custom_input.scroll_into_view_if_needed()
                        await custom_input.click()
                        await custom_input.fill("")
                        await custom_input.press_sequentially(target_str, delay=45)
                        await custom_input.evaluate(
                            "el => { el.dispatchEvent(new Event('input', {bubbles: true})); el.dispatchEvent(new Event('change', {bubbles: true})); el.blur(); }"
                        )
                        custom_input_handled = True
                        await _pause(page, 1600)
                    except Exception as e:
                        logger.warning("Custom input entry error: %s", e)

                if not custom_input_handled:
                    shot = _shot_path("custom_unavailable", run_id)
                    await page.screenshot(path=shot)
                    err = "Custom amount input box unavailable on Rooter page."
                    await _notify(f"❌ {err}", photo_path=shot)
                    return {"success": False, "status": "FAILED", "error_code": "CUSTOM_INPUT_UNAVAILABLE", "error": err, "screenshot_path": shot}

            selected_card_details = ""
            if not custom_input_handled:
                card_info = await _select_exact_pack_card(page=page, target_float=target_float, selected_label=selected_label)
                if not card_info or not card_info.get("found"):
                    shot = _shot_path("pack_not_found", run_id)
                    await page.screenshot(path=shot)
                    err = f"Pack not found on Rooter: {selected_label or target_str}"
                    await _notify(f"❌ {err}", photo_path=shot)
                    return {"success": False, "status": "FAILED", "error_code": "PACK_NOT_FOUND", "error": err, "ui_drift": True, "screenshot_path": shot}
                if card_info.get("isOos"):
                    shot = _shot_path("oos_blocked", run_id)
                    await page.screenshot(path=shot)
                    await _notify(f"❌ *PRODUCT IS OUT OF STOCK!* (`{card_info.get('text')}`)", photo_path=shot)
                    return {"success": False, "status": "FAILED", "error_code": "OUT_OF_STOCK", "error": "Pack is Out of Stock", "screenshot_path": shot}
                selected_card_details = card_info.get("text", "")

            await _pause(page, 400)
            clean_details = normalize_text(selected_card_details) or f"₹{target_str}"

            # Secondary OOS text double-check on selected pack card
            if re.search(r"out of stock|sold out|unavailable", clean_details, re.IGNORECASE):
                await _notify(f"❌ *OUT OF STOCK DETECTED!*\n`{clean_details}`")
                return {"success": False, "status": "FAILED", "error_code": "OUT_OF_STOCK", "error": "Out of Stock"}

            # Hard pre-checkout wrong-pack / price-mismatch guard
            pre_checkout_payable = await _read_checkout_payable_price(page)
            if effective_expected is not None and pre_checkout_payable is not None:
                max_allowed = float(effective_expected) + float(price_tolerance)
                if pre_checkout_payable > max_allowed or pre_checkout_payable < (float(effective_expected) * 0.5):
                    shot = _shot_path("wrong_pack_blocked", run_id)
                    await page.screenshot(path=shot)
                    err = f"🛑 WRONG PACK / PRICE MISMATCH BLOCKED! Expected ₹{effective_expected:.2f}, saw ₹{pre_checkout_payable:.2f}."
                    await _notify(err, photo_path=shot)
                    return {
                        "success": False,
                        "status": "FAILED",
                        "error_code": "WRONG_PACK_OR_PRICE_MISMATCH",
                        "error": err,
                        "live_payable_price": pre_checkout_payable,
                        "screenshot_path": shot,
                    }

            uid_verified, uid_err = await _handle_uid_verification_if_visible(page, provided_uid, uid_input_callback, _notify, run_id)
            if uid_err:
                await _notify(f"❌ {uid_err['error']}")
                return uid_err

            checkout_btn = await _find_checkout_button(page)
            if checkout_btn is None:
                shot = _shot_path("checkout_missing", run_id)
                await page.screenshot(path=shot, full_page=True)
                err = "Checkout button missing (possible UI change or OOS)."
                await _notify(f"❌ {err}", photo_path=shot)
                return {"success": False, "status": "FAILED", "error_code": "CHECKOUT_NOT_FOUND", "error": err, "ui_drift": True, "screenshot_path": shot}

            await checkout_btn.scroll_into_view_if_needed()
            await _pause(page, 500)
            if await checkout_btn.is_disabled():
                btn_txt = normalize_text(await checkout_btn.inner_text())
                shot = _shot_path("checkout_disabled", run_id)
                await page.screenshot(path=shot)
                err = f"Checkout button (`{btn_txt}`) disabled — pack may be OOS or amount invalid."
                await _notify(f"❌ {err}", photo_path=shot)
                return {"success": False, "status": "FAILED", "error_code": "CHECKOUT_DISABLED", "error": err, "screenshot_path": shot}

            # Tagged so the overlay sweep can hit-test this exact button; the
            # locator is a text match and `document.querySelector` needs a
            # selector it can resolve to the same node.
            await checkout_btn.evaluate(
                "el => el.setAttribute('data-bot-checkout', '1')"
            )
            await _click_past_overlays(
                page, checkout_btn, "[data-bot-checkout='1']", 10000
            )
            await _pause(page, 800)

            if not uid_verified:
                uid_verified, uid_err = await _handle_uid_verification_if_visible(page, provided_uid, uid_input_callback, _notify, run_id)
                if uid_err:
                    await _notify(f"❌ {uid_err['error']}")
                    return uid_err

            live_payable = await _read_checkout_payable_price(page) or pre_checkout_payable
            if effective_expected is not None and live_payable is not None:
                if live_payable > (float(effective_expected) + float(price_tolerance)):
                    shot = _shot_path("price_mismatch", run_id)
                    await page.screenshot(path=shot)
                    err = f"🛑 Live checkout total ₹{live_payable:.2f} > expected ₹{effective_expected:.2f}. Aborted safely."
                    await _notify(err, photo_path=shot)
                    return {"success": False, "status": "FAILED", "error_code": "PRICE_CHANGED", "error": err, "live_payable_price": live_payable, "screenshot_path": shot}

            popup_shot = _shot_path("popup", run_id)
            await page.screenshot(path=popup_shot)

            if confirm_future is not None:
                price_line = f"\n• *Verified Total:* `₹{live_payable:.2f}`" if live_payable is not None else ""
                mode_line = "\n• *Mode:* `Direct Top-Up`" if (is_topup_mode or uid_verified) else "\n• *Mode:* `Gift Voucher`"
                await _notify(
                    f"📸 *Delivery Popup Ready!*\n• *Selected Pack:* `{clean_details}`{price_line}{mode_line}\nClick *Confirm & Pay Now*:",
                    photo_path=popup_shot,
                    ask_confirmation=True,
                )
                try:
                    if not await asyncio.wait_for(confirm_future, timeout=300.0):
                        return {"success": False, "status": "CANCELLED", "error_code": "USER_CANCELLED", "error": "User Cancelled"}
                except asyncio.TimeoutError:
                    await _notify("❌ Confirmation timeout. Cancelled.")
                    return {"success": False, "status": "CANCELLED", "error_code": "CONFIRMATION_TIMEOUT", "error": "Confirmation timeout"}

            if dry_run:
                elapsed = round(time.monotonic() - started_at, 2)
                await _notify(
                    f"🧪 *DRY RUN COMPLETE* ({elapsed}s)\n• *Selected:* `{clean_details}`\n• *Verified Total:* `₹{live_payable}`",
                    photo_path=popup_shot,
                )
                return {
                    "success": True,
                    "status": "COMPLETED",
                    "delivery_type": "DRY_RUN",
                    "code": f"DRYRUN-{run_id.upper()}",
                    "pin": "000000",
                    "payable_price": live_payable or expected_payable_price or target_float,
                    "provider_order_id": f"DRY_{run_id}",
                    "duration_seconds": elapsed,
                    "wallet_after": wallet_before,
                    "screenshot_path": popup_shot,
                }

            # Step 7: API-First Network Interception + Topmost Foreground Pay Click
            api_errors: list[str] = []
            api_order_ids: list[str] = []
            api_codes: list[str] = []
            api_pins: list[str] = []
            order_request_fired = False

            def _track_request(req):
                nonlocal order_request_fired
                try:
                    u = req.url.lower()
                    if "rooter" in u and req.method == "POST" and any(k in u for k in ("order", "pay", "checkout", "purchase")):
                        order_request_fired = True
                except Exception:
                    pass

            async def _capture_response(resp):
                try:
                    url_l = resp.url.lower()
                    if "rooter" not in url_l:
                        return
                    if not any(k in url_l for k in ("order", "pay", "wallet", "checkout", "purchase", "voucher", "topup", "cart")):
                        return
                    status_code = resp.status
                    ctype = (resp.headers.get("content-type") or "").lower()
                    if "json" not in ctype and status_code < 400:
                        return
                    body_txt = (await resp.text())[:4000]
                    if status_code >= 400:
                        req_path = urlparse(resp.url).path
                        req_method = resp.request.method
                        raw_post = ""
                        hdr_summary = ""
                        try:
                            raw_post = resp.request.post_data or ""
                            hdrs = await resp.request.all_headers()
                            keep = ("country", "device", "app-version", "client", "origin")
                            picked = {
                                k: v for k, v in hdrs.items()
                                if any(t in k.lower() for t in keep)
                                and "auth" not in k.lower()
                                and "token" not in k.lower()
                            }
                            if picked:
                                hdr_summary = f" | hdr={json.dumps(picked)[:260]}"
                        except Exception:
                            pass
                        safe_post = _sanitize_payload_preview(raw_post, limit=950)
                        logger.error(
                            "Rooter API %s [%s %s] resp=%s%s | req=%s",
                            status_code,
                            req_method,
                            req_path,
                            body_txt[:600],
                            hdr_summary,
                            safe_post,
                        )
                        tail_preview = f" | tail={safe_post[-300:]}" if safe_post else ""
                        api_errors.append(
                            f"HTTP {status_code} [{req_method} {req_path}]: {body_txt[:100]}{hdr_summary}{tail_preview}"
                        )
                    else:
                        j = json.loads(body_txt)
                        if isinstance(j, dict):
                            if j.get("success") is False or j.get("error"):
                                api_errors.append(f"API: {j.get('message') or j.get('error') or body_txt[:140]}")
                            extracted_api = _deep_extract_voucher_fields(j)
                            if extracted_api["order_id"]:
                                api_order_ids.append(extracted_api["order_id"])
                            if extracted_api["code"]:
                                api_codes.append(extracted_api["code"])
                            if extracted_api["pin"]:
                                api_pins.append(extracted_api["pin"])
                except Exception:
                    pass

            def _on_response(resp):
                t = asyncio.create_task(_capture_response(resp))
                response_tasks.add(t)
                t.add_done_callback(response_tasks.discard)

            page.on("request", _track_request)
            page.on("response", _on_response)

            btn_info = await _find_foreground_pay_button_coords(page)
            if not btn_info or btn_info.get("disabled"):
                err = "Foreground modal Pay button disabled or missing (check wallet balance)."
                await _notify(f"❌ {err}", photo_path=popup_shot)
                return {"success": False, "status": "FAILED", "error_code": "INSUFFICIENT_OR_DISABLED", "error": err, "screenshot_path": popup_shot}

            logger.info(
                "Clicking foreground Pay button at (%.1f, %.1f) topmost=%s text=%s",
                btn_info["x"],
                btn_info["y"],
                btn_info["isTopmost"],
                btn_info["text"],
            )

            # A coordinate click lands on whatever owns those pixels. With the
            # promo popup over the modal that is the popup, not Pay — and
            # `payment_attempted` below would then claim a payment that never
            # happened, which is how an order reaches MANUAL_REVIEW saying the
            # confirmation was "ambiguous" with nothing having been charged.
            if not btn_info.get("isTopmost"):
                logger.warning("Pay button is occluded; clearing overlays before paying.")
                await dismiss_blocking_overlays(page, "[data-bot-modal-pay='1']")
                await _pause(page, 600)
                btn_info = await _find_foreground_pay_button_coords(page) or btn_info

            if not btn_info.get("isTopmost"):
                # Still covered, and the popup cannot be removed — so stop
                # aiming at pixels. `_find_foreground_pay_button_coords` has
                # already marked this exact button, chosen by its own text and
                # proven not disabled, so dispatching to that element is *more*
                # precise than a coordinate click, not less: a coordinate click
                # is the one that can land on an advertisement instead.
                pay_el = page.locator("[data-bot-modal-pay='1']").first
                if not await _wait_visible(pay_el, timeout=1500) or await pay_el.is_disabled():
                    shot = _shot_path("pay_occluded", run_id)
                    await page.screenshot(path=shot)
                    err = "Pay button covered by an overlay and not reachable — refused to click blind."
                    logger.warning(err)
                    await _notify(f"❌ {err}", photo_path=shot)
                    return {
                        "success": False,
                        "status": "FAILED",
                        "error_code": "PAY_BUTTON_OCCLUDED",
                        "error": err,
                        "screenshot_path": shot,
                    }
                logger.warning(
                    "Pay button occluded; dispatching to the marked button (%s).",
                    btn_info.get("text"),
                )
                payment_attempted = True
                await pay_el.dispatch_event("click")
                await _pause(page, 800)
            else:
                await page.mouse.move(btn_info["x"], btn_info["y"])
                await _pause(page, 150)
                payment_attempted = True
                await page.mouse.click(btn_info["x"], btn_info["y"])
            # The receipt poll below is what waits for the code. A long settle
            # here only delays a purchase whose network reply already carries it.
            if not api_codes:
                await _pause(page, 800)

            if not api_codes and not order_request_fired and await _wait_visible(page.locator("text=Delivery Details").first, timeout=800):
                try:
                    modal_btn = page.locator("[data-bot-modal-pay='1']").first
                    if await _wait_visible(modal_btn, timeout=1000) and not await modal_btn.is_disabled():
                        await modal_btn.click(timeout=_ms(5000))
                        await _pause(page, 800)
                except Exception as fallback_err:
                    logger.debug("Fallback modal click skipped/closed safely: %s", fallback_err)
            elif not api_codes:
                await _pause(page, 400)

            # Step 8: Post-Payment Extraction (API-first + DOM fallback)
            code_found = api_codes[0] if api_codes else None
            pin_found = api_pins[0] if api_pins else None
            provider_order_id = api_order_ids[0] if api_order_ids else None
            explicit_failure = None
            topup_verified_signal = False
            page_status_snippet = ""
            wallet_after = None

            # Poll the receipt against a wall-clock budget, not a fixed count of
            # iterations: a slow box stretches every probe inside the loop, so a
            # count would have shrunk the real window just when the page needed
            # more of it. Success still breaks out on the first clean read.
            confirm_deadline = time.monotonic() + _ms(CONFIRM_WINDOW_MS) / 1000
            loop_idx = -1

            while time.monotonic() < confirm_deadline:
                loop_idx += 1
                if api_order_ids and not provider_order_id:
                    provider_order_id = api_order_ids[0]
                if api_codes and not code_found:
                    code_found = api_codes[0]
                if api_pins and not pin_found:
                    pin_found = api_pins[0]
                # Finish immediately only when the pin arrived with the code.
                # Flipkart often returns the code first and keeps the pin
                # behind Show Pin. Breaking on the code alone handed the
                # customer a card they could not redeem. The receipt loop
                # below still stops after one Show Pin attempt if no pin
                # appears, so a brand that issues none is not held for the
                # whole confirmation window.
                if code_found and (pin_found or is_topup_mode):
                    break

                try:
                    recheck_btn = page.locator("text=/recheck/i").first
                    if await _wait_visible(recheck_btn, timeout=700):
                        await recheck_btn.click(timeout=_ms(1500))
                except Exception:
                    pass

                try:
                    show_pin_btn = page.locator("button:has-text('Show Pin'), div:has-text('Show Pin'), span:has-text('Show Pin')").last
                    if await _wait_visible(show_pin_btn, timeout=900):
                        await show_pin_btn.click(force=True)
                        await _pause(page, 1400)
                except Exception:
                    pass

                await _pause(page, 700)

                extracted = await page.evaluate(r"""
                    () => {
                        let code = null, pin = null, orderId = null;
                        const bodyText = document.body ? (document.body.innerText || '') : '';
                        const lower = bodyText.toLowerCase();
                        const moMatch = bodyText.match(/#?(MO_[A-Z0-9_]{6,32})/i);
                        if (moMatch) orderId = moMatch[1].trim();
                        else {
                            const om = bodyText.match(/(?:Order\s*(?:ID|#)|Transaction\s*ID)\s*[:#\-]?\s*([A-Z0-9_-]{6,32})/i);
                            if (om) orderId = om[1].trim();
                        }
                        const lines = bodyText.split('\n').map(l => l.trim()).filter(Boolean);
                        for (let i = 0; i < lines.length; i++) {
                            if (/^Code(\s*#\d+)?$/i.test(lines[i]) && lines[i + 1]) {
                                const c = lines[i + 1].replace(/Copy/i, '').trim();
                                if (/^[A-Z0-9-]{8,25}$/i.test(c)) code = c;
                            }
                            if (/^Pin$/i.test(lines[i]) && lines[i + 1]) {
                                const p = lines[i + 1].replace(/Copy/i, '').trim();
                                if (/^[A-Z0-9]{4,12}$/i.test(p) && p.toLowerCase() !== 'copy') pin = p;
                            }
                        }
                        if (!code) {
                            const matches = bodyText.match(/\b([A-Z0-9]{12,22})\b/g) || [];
                            const blacklist = ["PROCESSING","DELIVERED","SUCCESSFUL","ROOTERSHOP","FLIPKART","SUPPORT","COUPON","CODES","TRANSACTION","COMPLETED","VERIFICATION","CONFIRMATION"];
                            const valid = matches.filter(m => {
                                const up = m.toUpperCase();
                                return !blacklist.includes(up) && !up.startsWith("MO_") && !up.startsWith("ORD_") && (!orderId || up !== orderId.toUpperCase()) && /[A-Z]/.test(up) && /[0-9]/.test(up);
                            });
                            if (valid.length > 0) code = valid[0];
                        }
                        const failPats = [
                            /insufficient\s*(?:wallet\s*)?balance/i,
                            /payment\s*failed/i,
                            /order\s*failed/i,
                            /transaction\s*failed/i,
                            /something\s*went\s*wrong/i,
                            /please\s*enter\s*(?:valid\s*)?phone/i
                        ];
                        let failureReason = null;
                        for (const fp of failPats) {
                            const m = bodyText.match(fp);
                            if (m) { failureReason = m[0]; break; }
                        }
                        const hasSuccessWords = /(?:items?\s*delivered\s*successfully|delivered\s*successfully|order\s*successful|order\s*completed|order\s*placed|successfully\s*delivered|top[\s-]*up\s*successful|delivered\s*to\s*your\s*account|credited\s*successfully)/i.test(bodyText);
                        const hasPendingWords = /(?:your\s*order\s*is\s*processing|still\s*processing|processing|pending|please\s*wait|recheck)/i.test(lower);
                        const statusSnippet = lines
                            .filter(l => /(?:order|success|deliver|process|fail|credit|top[\s-]*up|wallet|id|error)/i.test(l))
                            .slice(0, 4)
                            .join(' | ')
                            .slice(0, 220);
                        return { code, pin, orderId, failureReason, hasSuccessWords, hasPendingWords, statusSnippet, currentUrl: window.location.href };
                    }
                """)

                provider_order_id = extracted.get("orderId") or provider_order_id
                if extracted.get("statusSnippet"):
                    page_status_snippet = extracted["statusSnippet"]

                if extracted.get("failureReason"):
                    explicit_failure = extracted["failureReason"]
                    break
                if api_errors and loop_idx >= 1 and not extracted.get("hasPendingWords") and not provider_order_id:
                    explicit_failure = api_errors[-1]
                    break
                if extracted.get("code") or code_found:
                    code_found = code_found or extracted.get("code")
                    pin_found = pin_found or extracted.get("pin")
                    if not pin_found:
                        try:
                            sp_btn = page.locator("text=Show Pin").first
                            if await _wait_visible(sp_btn, timeout=700):
                                await sp_btn.click(force=True)
                                await _pause(page, 1400)
                                continue
                        except Exception:
                            pass
                    break
                if (is_topup_mode or uid_verified) and extracted.get("hasSuccessWords") and not extracted.get("hasPendingWords"):
                    topup_verified_signal = True
                    break

                if (
                    loop_idx == 3
                    and not order_request_fired
                    and "/product/" in (extracted.get("currentUrl") or "")
                    and not extracted.get("hasPendingWords")
                    and not provider_order_id
                ):
                    after_auth = await _extract_wallet_and_auth_state(page)
                    if _no_charge_proven(wallet_before, after_auth, wallet_before_source):
                        explicit_failure = api_errors[-1] if api_errors else "Checkout did not submit (wallet unchanged)."
                        break

            # Do not scrape wallet_after from the checkout/receipt page: Rooter's
            # receipt DOM lags behind the real header balance and previously showed
            # the order amount (e.g. ₹9.75). AccountManager updates balance via
            # exact ledger subtraction; manual/periodic health checks sync from homepage.
            wallet_after = None

            final_shot = _shot_path("final_receipt", run_id)
            await page.screenshot(path=final_shot)
            elapsed = round(time.monotonic() - started_at, 2)

            if code_found:
                msg = f"🎉 *PURCHASE SUCCESSFUL!* ({elapsed}s)\n\n🎟️ *Code:* `{code_found}`"
                if pin_found:
                    msg += f"\n🔒 *Pin:* `{pin_found}`"
                await _notify(msg, photo_path=final_shot)
                return {
                    "success": True,
                    "status": "COMPLETED",
                    "delivery_type": "VOUCHER",
                    "code": code_found,
                    "pin": pin_found,
                    "payable_price": live_payable or expected_payable_price or target_float,
                    "provider_order_id": provider_order_id,
                    "wallet_after": wallet_after,
                    "duration_seconds": elapsed,
                    "screenshot_path": final_shot,
                }

            if explicit_failure:
                await _notify(f"❌ *Payment/Order Failed ({elapsed}s):*\n`{explicit_failure}`", photo_path=final_shot)
                return {
                    "success": False,
                    "status": "FAILED",
                    "error_code": "PAYMENT_FAILED",
                    "error": explicit_failure,
                    "provider_order_id": provider_order_id,
                    "wallet_after": wallet_after,
                    "duration_seconds": elapsed,
                    "screenshot_path": final_shot,
                }

            if topup_verified_signal and provider_order_id and not strict_topup_manual_review:
                await _notify(f"✅ *Direct Top-Up Verified!* ({elapsed}s)\n🧾 *Rooter Order ID:* `{provider_order_id}`", photo_path=final_shot)
                return {
                    "success": True,
                    "status": "COMPLETED",
                    "delivery_type": "DIRECT_TOPUP",
                    "code": None,
                    "pin": None,
                    "payable_price": live_payable or expected_payable_price or target_float,
                    "provider_order_id": provider_order_id,
                    "wallet_after": wallet_after,
                    "duration_seconds": elapsed,
                    "screenshot_path": final_shot,
                }

            if not provider_order_id and not topup_verified_signal:
                try:
                    final_auth = await _extract_wallet_and_auth_state(page)
                except Exception:
                    final_auth = {}
                if _no_charge_proven(wallet_before, final_auth, wallet_before_source):
                    reason = (
                        "Rooter sent the checkout back to the product page and the wallet "
                        "never moved, so nothing was charged."
                    )
                    await _notify(f"❌ *Checkout blocked* ({elapsed}s)\n{reason}", photo_path=final_shot)
                    return {
                        "success": False,
                        "status": "FAILED",
                        "payment_attempted": True,
                        "charge_verified_absent": True,
                        "error_code": "CHECKOUT_DID_NOT_SUBMIT",
                        "error": reason,
                        "payable_price": live_payable or expected_payable_price or target_float,
                        "provider_order_id": None,
                        "wallet_after": wallet_before,
                        "duration_seconds": elapsed,
                        "screenshot_path": final_shot,
                    }

            # The receipt did not resolve in time, but Rooter's own order page
            # still knows the answer and keeps it long after our window closes.
            # Ask it before handing the customer's money to a human queue: every
            # order held tonight turned out to be delivered, with the voucher
            # sitting on that page the whole time.
            if provider_order_id:
                verdict = await fetch_order_outcome(page.context, provider_order_id)
                if verdict["status"] == "DELIVERED" and verdict["code"]:
                    logger.info(
                        "Order page settles %s as delivered (%s)", provider_order_id, verdict["reason"]
                    )
                    await _notify(
                        f"✅ *Reconciled from Rooter's order page* ({elapsed}s)\n"
                        f"🧾 *Rooter Order ID:* `{provider_order_id}`",
                        photo_path=final_shot,
                    )
                    return {
                        "success": True,
                        "status": "COMPLETED",
                        "delivery_type": "VOUCHER",
                        "code": verdict["code"],
                        "pin": verdict.get("pin"),
                        "payable_price": live_payable or expected_payable_price or target_float,
                        "provider_order_id": provider_order_id,
                        "wallet_after": wallet_after,
                        "duration_seconds": elapsed,
                        "screenshot_path": final_shot,
                        "reconciled_from_order_page": True,
                    }
                if verdict["status"] == "FAILED":
                    logger.info(
                        "Order page settles %s as failed (%s)", provider_order_id, verdict["reason"]
                    )
                    await _notify(
                        f"❌ *Rooter's order page reports a failed order* ({elapsed}s)\n"
                        f"🧾 `{provider_order_id}`",
                        photo_path=final_shot,
                    )
                    return {
                        "success": False,
                        "status": "FAILED",
                        "payment_attempted": True,
                        "error_code": "ORDER_FAILED_ON_ROOTER",
                        "error": "Rooter's order page reports the order failed; it auto-refunds the wallet.",
                        "payable_price": live_payable or expected_payable_price or target_float,
                        "provider_order_id": provider_order_id,
                        "wallet_after": wallet_after,
                        "duration_seconds": elapsed,
                        "screenshot_path": final_shot,
                        "reconciled_from_order_page": True,
                    }
                logger.warning(
                    "Order page gave no verdict for %s (%s); holding for review",
                    provider_order_id,
                    verdict["reason"],
                )

            review_reason = "Payment clicked but final voucher/top-up confirmation was ambiguous. Auto-retry disabled."
            extra_lines = []
            if provider_order_id:
                extra_lines.append(f"🧾 *Rooter Order ID:* `{provider_order_id}`")
            if api_errors:
                extra_lines.append(f"🌐 *API:* `{api_errors[-1][:180]}`")
            if page_status_snippet:
                extra_lines.append(f"📄 *Screen:* `{page_status_snippet}`")
            await _notify(
                f"⚠️ *MANUAL REVIEW REQUIRED* ({elapsed}s)\n{review_reason}"
                + ("\n" + "\n".join(extra_lines) if extra_lines else ""),
                photo_path=final_shot,
            )
            return {
                "success": False,
                "status": "MANUAL_REVIEW",
                "needs_manual_review": True,
                "delivery_type": "DIRECT_TOPUP" if (is_topup_mode or uid_verified) else "UNKNOWN",
                "code": None,
                "pin": None,
                "payable_price": live_payable or expected_payable_price or target_float,
                "provider_order_id": provider_order_id,
                "wallet_after": wallet_after,
                "duration_seconds": elapsed,
                "screenshot_path": final_shot,
                "error_code": "MANUAL_REVIEW_REQUIRED",
                "error": review_reason,
            }
        except Exception as e:
            err_shot = _shot_path("buy_error", run_id)
            try:
                await page.screenshot(path=err_shot)
                await _notify(f"❌ Purchase error:\n`{str(e)[:250]}`", photo_path=err_shot)
            except Exception:
                err_shot = None
                await _notify(f"❌ Purchase error: {str(e)[:250]}")
            if payment_attempted:
                return {
                    "success": False,
                    "status": "MANUAL_REVIEW",
                    "needs_manual_review": True,
                    "payment_attempted": True,
                    "error_code": "POST_PAY_EXCEPTION",
                    "error": f"Exception after Pay click ({str(e)[:180]}). Auto-retry disabled for safety.",
                    "screenshot_path": err_shot,
                }
            return {
                "success": False,
                "status": "FAILED",
                "payment_attempted": False,
                "error_code": "AUTOMATION_EXCEPTION",
                "error": str(e),
                "screenshot_path": err_shot,
            }
        finally:
            if response_tasks:
                await asyncio.gather(*response_tasks, return_exceptions=True)
