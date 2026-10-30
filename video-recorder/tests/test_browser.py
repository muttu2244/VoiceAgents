"""Real-browser test: the Playwright tool must wait on video.ended, not a sleep."""

from __future__ import annotations

import shutil
import subprocess

import pytest

from recorder.browser import BrowserTool, PlaybackError
from recorder.config import Config

FFMPEG = shutil.which("ffmpeg")
pytestmark = pytest.mark.skipif(not FFMPEG, reason="ffmpeg not on PATH")


def _page(tmp_path) -> str:
    clip = tmp_path / "clip.mp4"
    subprocess.run(
        [
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
            "-t", "3", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-shortest", str(clip),
        ],
        check=True,
        capture_output=True,
    )
    html = tmp_path / "index.html"
    html.write_text(
        f"""
        <!doctype html><html><body style="margin:0;background:#000">
          <div id="consent" style="position:fixed;inset:0;background:#fff;display:flex">
            <button onclick="document.getElementById('consent').remove()">Accept cookies</button>
          </div>
          <video id="v" src="{clip.name}" muted playsinline style="width:100vw"></video>
        </body></html>""",
        encoding="utf-8",
    )
    return html.as_uri()


def _cfg(tmp_path) -> Config:
    cfg = Config.from_env()
    cfg.headed = False
    cfg.output_dir = tmp_path / "out"
    cfg.artifacts_dir = tmp_path / "artifacts"
    cfg.storage_state_path = tmp_path / "state.json"
    cfg.navigation_timeout_s = 20
    cfg.playback_timeout_s = 60
    return cfg


def test_play_waits_for_video_end(tmp_path):
    cfg = _cfg(tmp_path)
    tool = BrowserTool(cfg)
    try:
        tool.start()
        result = tool.play(_page(tmp_path))
        assert result["ended"] is True
        assert result["elapsed_s"] >= 2.5  # a real 3s clip, not a fake instant return
        state = tool.video_state()
        assert state.get("paused") is True
    finally:
        tool.close()


def test_cookie_banner_is_dismissed(tmp_path):
    cfg = _cfg(tmp_path)
    tool = BrowserTool(cfg)
    try:
        tool.start()
        tool.page.goto(_page(tmp_path))
        clicked = tool.dismiss_banners()
        assert clicked, "consent overlay was not clicked away"
        assert tool.page.locator("#consent").count() == 0
    finally:
        tool.close()


def test_play_fails_cleanly_without_video_element(tmp_path):
    cfg = _cfg(tmp_path)
    tool = BrowserTool(cfg)
    try:
        tool.start()
        blank = tmp_path / "blank.html"
        blank.write_text("<html><body>nothing here</body></html>", encoding="utf-8")
        with pytest.raises(PlaybackError) as exc:
            tool.play(blank.as_uri(), timeout_s=5)
        assert "VIDEO_SELECTOR" in str(exc.value)
        assert exc.value.screenshot  # failure artifacts per the plan
    finally:
        tool.close()
