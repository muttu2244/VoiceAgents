"""Browser tool: Playwright-driven login, navigation, and playback.

The tool owns credentials — callers (and any LLM agent) only ever receive
``{"logged_in": true}``, never the username or password.
"""

from __future__ import annotations

import logging
import time
from pathlib import Path

from .config import Config

log = logging.getLogger("recorder.browser")

ENDED_JS = """
() => {
  const el = document.querySelector(%s);
  if (!el) return false;
  if (el.ended) return true;
  return el.duration > 0 && el.currentTime >= el.duration - 0.15;
}
"""


class BrowserUnavailable(RuntimeError):
    pass


class PlaybackError(RuntimeError):
    def __init__(self, message: str, screenshot: str | None = None):
        super().__init__(message)
        self.screenshot = screenshot


class BrowserTool:
    def __init__(self, cfg: Config):
        self.cfg = cfg
        self._pw = None
        self._browser = None
        self._ctx = None
        self._page = None

    # -- lifecycle ----------------------------------------------------------
    def start(self) -> None:
        if self._page is not None:
            return
        try:
            from playwright.sync_api import sync_playwright
        except ImportError as exc:  # pragma: no cover - environment dependent
            raise BrowserUnavailable(
                "playwright is not installed (pip install playwright && playwright install chromium)"
            ) from exc

        cfg = self.cfg
        cfg.ensure_dirs()
        self._pw = sync_playwright().start()
        self._browser = self._pw.chromium.launch(
            headless=not cfg.headed,
            args=[
                "--autoplay-policy=no-user-gesture-required",
                "--disable-features=CalculateNativeWinOcclusion",
                "--start-fullscreen",
            ],
        )
        state = cfg.storage_state_path if cfg.storage_state_path.exists() else None
        self._ctx = self._browser.new_context(
            viewport={"width": 1920, "height": 1080},
            storage_state=state,
            locale="en-US",
        )
        self._ctx.set_default_navigation_timeout(cfg.navigation_timeout_s * 1000)
        self._page = self._ctx.new_page()

    @property
    def page(self):
        if self._page is None:
            raise BrowserUnavailable("browser not started")
        return self._page

    def close(self) -> None:
        for closer in (self._ctx, self._browser):
            try:
                if closer:
                    closer.close()
            except Exception:  # pragma: no cover
                pass
        if self._pw:
            try:
                self._pw.stop()
            except Exception:  # pragma: no cover
                pass
        self._pw = self._browser = self._ctx = self._page = None

    # -- helpers ------------------------------------------------------------
    def screenshot(self, label: str = "failure") -> str:
        stamp = time.strftime("%Y%m%d-%H%M%S")
        path = self.cfg.artifacts_dir / f"{label}-{stamp}.png"
        try:
            self.cfg.artifacts_dir.mkdir(parents=True, exist_ok=True)
            self.page.screenshot(path=str(path))
            return str(path)
        except Exception as exc:  # pragma: no cover
            log.warning("screenshot failed: %s", exc)
            return ""

    def dismiss_banners(self) -> list[str]:
        """Click common cookie/consent overlays. Returns labels of what was clicked."""
        clicked: list[str] = []
        for selector in self.cfg.dismiss_selectors:
            try:
                loc = self.page.locator(selector).first
                if loc.count() == 0:
                    continue
                if not loc.is_visible(timeout=400):
                    continue
                loc.click(timeout=1200)
                clicked.append(selector)
                log.info("dismissed overlay: %s", selector)
                self.page.wait_for_timeout(250)
            except Exception:
                continue
        return clicked

    # -- tools --------------------------------------------------------------
    def login(self, url: str | None = None) -> dict:
        """Perform the site login. Returns status only — never credentials."""
        cfg = self.cfg
        target = url or cfg.login_url or cfg.site_url
        if not target:
            raise ValueError("no LOGIN_URL/SITE_URL configured")

        page = self.page
        page.goto(target)
        self.dismiss_banners()

        pw = page.locator(cfg.password_selector).first
        if pw.count() == 0 or not pw.is_visible(timeout=1500):
            self._save_state()
            return {"logged_in": True, "already": True}

        username = cfg.secret("SITE_USERNAME")
        password = cfg.secret("SITE_PASSWORD")
        if not username or not password:
            raise RuntimeError("SITE_USERNAME / SITE_PASSWORD are not set in the environment")

        page.locator(cfg.username_selector).first.fill(username, timeout=8000)
        pw.fill(password, timeout=8000)
        page.locator(cfg.submit_selector).first.click(timeout=5000)

        # Success = the password field is gone (redirect or SPA state change).
        try:
            pw.wait_for(state="detached", timeout=20000)
            logged_in = True
        except Exception:
            logged_in = page.locator(cfg.password_selector).count() == 0

        self._save_state()
        if not logged_in:
            shot = self.screenshot("login-failed")
            raise PlaybackError("login did not complete — check credentials/2FA", shot)
        return {"logged_in": True}

    def _save_state(self) -> None:
        try:
            self.cfg.storage_state_path.parent.mkdir(parents=True, exist_ok=True)
            self._ctx.storage_state(path=str(self.cfg.storage_state_path))
        except Exception as exc:  # pragma: no cover
            log.debug("could not persist session state: %s", exc)

    def play(
        self,
        url: str,
        *,
        timeout_s: int | None = None,
        dismiss: bool = True,
    ) -> dict:
        """Navigate to `url`, start playback, and wait for the video to end.

        Ends on the DOM's own ``video.ended`` signal — never a fixed sleep.
        """
        cfg = self.cfg
        timeout_s = timeout_s or cfg.playback_timeout_s
        page = self.page
        started = time.time()

        page.goto(url)
        if dismiss:
            self.dismiss_banners()

        if cfg.play_selector:
            try:
                page.locator(cfg.play_selector).first.click(timeout=4000)
            except Exception:
                log.debug("play control %s not clickable; trying the video element", cfg.play_selector)

        try:
            page.wait_for_selector(cfg.video_selector, timeout=15000)
        except Exception:
            shot = self.screenshot("no-video-element")
            raise PlaybackError(
                f"no <{cfg.video_selector}> element appeared — set VIDEO_SELECTOR "
                "or check whether the page needs login",
                shot,
            )

        # Some players need an explicit kick, and fullscreen makes the OBS
        # window capture clean.
        try:
            page.evaluate(
                "() => { const v = document.querySelector('%s');"
                " if (v && v.paused) v.play().catch(() => {}); }" % cfg.video_selector
            )
        except Exception:  # pragma: no cover
            pass
        try:
            page.evaluate("() => document.fullscreenElement || document.documentElement.requestFullscreen()")
        except Exception:  # pragma: no cover
            pass

        try:
            page.wait_for_function(
                ENDED_JS % ("'" + cfg.video_selector.replace("'", "") + "'"),
                timeout=timeout_s * 1000,
                polling=1000,
            )
        except Exception:
            shot = self.screenshot("playback-timeout")
            state = self.video_state()
            raise PlaybackError(
                f"video did not reach the end within {timeout_s}s "
                f"(pos={state.get('currentTime')} / dur={state.get('duration')})",
                shot,
            )

        return {
            "ended": True,
            "elapsed_s": round(time.time() - started, 1),
            "title": safe_title(page),
            "dismissed": self.dismiss_banners() if dismiss else [],
        }

    def video_state(self) -> dict:
        try:
            return self.page.evaluate(
                "() => { const v = document.querySelector('%s');"
                " return v ? {currentTime: Math.round(v.currentTime),"
                " duration: isFinite(v.duration) ? Math.round(v.duration) : null,"
                " paused: v.paused} : null; }" % self.cfg.video_selector.replace("'", "")
            ) or {}
        except Exception:  # pragma: no cover
            return {}


def safe_title(page) -> str:
    try:
        return page.title()[:200]
    except Exception:  # pragma: no cover
        return ""
