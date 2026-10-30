"""MCP server exposing the pipeline as tools (Phase 2/4 of the plan).

Tools map 1:1 to the plan's table:

  browser_login      -> browser_login(site)
  browser_navigate   -> browser_navigate(url)
  browser_play       -> browser_play(url)
  obs_start/stop/status
  verify_recording   -> verify_recording(file)
  upload_terabox     -> upload(file, path)   (backend from UPLOAD_BACKEND)
  notify             -> notify(status, detail)
  run_recording_job  -> full deterministic happy path

Run with:  python mcp_server.py     (stdio transport)
Secrets stay in the server process — the agent only sees the returned dicts.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from mcp.server.fastmcp import FastMCP

from recorder import notify as notify_mod
from recorder import obs as obs_mod, upload as upload_mod
from recorder.browser import BrowserTool
from recorder.config import Config
from recorder.pipeline import run_job
from recorder.verify import verify as verify_mod

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-7s %(name)s | %(message)s")
log = logging.getLogger("recorder.mcp")

mcp = FastMCP(
    "video-recording-pipeline",
    instructions=(
        "Tools for recording a web video with OBS via Playwright, verifying the file, "
        "and delivering it. Call tools in order: browser_login (if needed), browser_play "
        "(or the one-shot run_recording_job), verify_recording, upload, notify."
    ),
)

_cfg: Config | None = None
_browser: BrowserTool | None = None
_obs: obs_mod.ObsClient | None = None


def cfg() -> Config:
    global _cfg
    if _cfg is None:
        _cfg = Config.from_env()
        _cfg.ensure_dirs()
    return _cfg


def browser() -> BrowserTool:
    global _browser
    if _browser is None:
        _browser = BrowserTool(cfg())
        _browser.start()
    return _browser


def obs_client() -> obs_mod.ObsClient:
    global _obs
    if _obs is None:
        _obs = obs_mod.connect(cfg())
    return _obs


def _safe_browser_call(fn, *args, **kwargs) -> dict[str, Any]:
    """Run a browser action, converting failures into report dicts (with screenshot)."""
    from recorder.browser import PlaybackError

    try:
        return dict(fn(*args, **kwargs))
    except PlaybackError as exc:
        return {"ok": False, "error": str(exc), "screenshot": exc.screenshot or None}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


@mcp.tool()
def browser_login(site: str = "") -> dict:
    """Log into a site. Credentials come from the server env; the caller only
    ever gets logged_in: true/false."""
    try:
        out = browser().login(site or None)
        return {"ok": True, **out}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


@mcp.tool()
def browser_navigate(url: str) -> dict:
    """Open a URL in the recording browser and dismiss cookie/consent overlays."""
    try:
        page = browser().page
        page.goto(url)
        dismissed = browser().dismiss_banners()
        return {"ok": True, "url": page.url, "title": page.title()[:200], "dismissed": dismissed}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


@mcp.tool()
def browser_play(url: str, timeout_s: int = 0) -> dict:
    """Play a video at `url` and block until the DOM reports video.ended
    (or the timeout elapses). Returns elapsed time, not a fixed sleep."""
    return _safe_browser_call(browser().play, url, timeout_s=timeout_s or None)


@mcp.tool()
def obs_start() -> dict:
    """Start OBS recording. Returns {'dry_run': true} if OBS is unreachable."""
    try:
        return {"ok": True, **obs_client().start_recording()}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


@mcp.tool()
def obs_stop() -> dict:
    """Stop OBS recording and return the path of the file it wrote."""
    try:
        return {"ok": True, **obs_client().stop_recording()}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


@mcp.tool()
def obs_status() -> dict:
    """Report OBS connectivity and whether a recording is in progress."""
    try:
        return obs_client().status()
    except Exception as exc:
        return {"connected": False, "error": str(exc)}


@mcp.tool()
def verify_recording(file: str, blackdetect: bool = False) -> dict:
    """ffprobe checks: duration, video/audio streams, optional black-frame scan."""
    c = cfg()
    try:
        report = verify_mod.verify(
            file,
            min_duration_s=c.min_duration_s,
            require_audio=c.require_audio,
            blackdetect_s=c.blackdetect_s if blackdetect else 0,
        )
        return report.to_dict()
    except Exception as exc:
        return {"ok": False, "path": file, "errors": [str(exc)]}


@mcp.tool()
def upload(file: str, path: str = "") -> dict:
    """Deliver a recording. UPLOAD_BACKEND=local moves it into the job folder
    and writes the manifest; s3 uploads to the bucket; terabox returns staged
    Phase-4 guidance rather than an unofficial client."""
    try:
        return {"ok": True, **upload_mod.upload(file, cfg(), dest=path)}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


@mcp.tool()
def upload_terabox(file: str, path: str = "") -> dict:
    """Terabox delivery (Phase 4). Backed by UPLOAD_BACKEND; reports the
    recommended options when it is not yet configured."""
    return upload(file, path)


@mcp.tool()
def notify(status: str, detail: str = "") -> dict:
    """Send a job status notification to NOTIFY_WEBHOOK (and the log)."""
    return notify_mod.notify(status, detail, cfg())


@mcp.tool()
def run_recording_job(url: str = "", login_first: bool = False, simulate: bool = False) -> dict:
    """One-shot: run the full deterministic pipeline (login, capture, verify,
    deliver, notify) and return the structured result."""
    result = run_job(cfg(), url=url or None, do_login=login_first, simulate=simulate)
    return result.to_dict()


def main() -> None:
    mcp.run()


if __name__ == "__main__":
    main()
