"""End-to-end tests that need no OBS and no browser (simulate mode)."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest

from recorder.config import Config
from recorder.pipeline import describe_plan, run_job
from recorder.upload import UploadError, upload

FFMPEG = shutil.which("ffmpeg")


def _cfg(tmp_path) -> Config:
    cfg = Config.from_env()
    cfg.output_dir = tmp_path / "out"
    cfg.artifacts_dir = tmp_path / "artifacts"
    cfg.storage_state_path = tmp_path / "state.json"
    cfg.upload_backend = "local"
    cfg.remux_to_mp4 = True
    cfg.min_duration_s = 2
    cfg.notify_webhook = ""
    return cfg


@pytest.mark.skipif(not FFMPEG, reason="ffmpeg not on PATH")
def test_simulate_job_end_to_end(tmp_path):
    cfg = _cfg(tmp_path)
    result = run_job(cfg, simulate=True)
    assert result.ok, result.error
    assert result.verify and result.verify["ok"]
    assert result.upload and result.upload["backend"] == "local"
    assert Path(result.file).exists()

    manifest = cfg.output_dir / "manifest.jsonl"
    assert manifest.exists()
    entry = json.loads(manifest.read_text().splitlines()[-1])
    assert entry["sha256"] and entry["size_bytes"] > 0
    # MKV was remuxed to MP4 before delivery
    assert str(result.file).endswith(".mp4")


@pytest.mark.skipif(not FFMPEG, reason="ffmpeg not on PATH")
def test_simulate_job_fails_when_audio_required_but_missing(tmp_path):
    cfg = _cfg(tmp_path)
    cfg.min_duration_s = 10_000  # force a verification failure
    result = run_job(cfg, simulate=True)
    assert not result.ok
    assert "verification failed" in (result.error or "")


def test_dry_run_touches_nothing(tmp_path):
    cfg = _cfg(tmp_path)
    result = run_job(cfg, url="https://example.com/x", dry_run=True)
    assert result.ok and result.mode == "dry-run"
    assert not cfg.output_dir.exists()  # no side effects at all
    assert any("video.ended" in s.get("step", "") for s in result.steps)


def test_plan_shape():
    cfg = Config.from_env()
    plan = describe_plan(cfg, "https://example.com", do_login=True, simulate=False)
    joined = " | ".join(s["step"] for s in plan)
    assert "browser_login" in joined
    assert "video.ended" in joined
    assert "verify" in joined


def test_terabox_backend_is_a_guided_stub(tmp_path):
    cfg = _cfg(tmp_path)
    cfg.upload_backend = "terabox"
    f = tmp_path / "clip.mkv"
    f.write_bytes(b"x")
    with pytest.raises(UploadError) as exc:
        upload(f, cfg)
    msg = str(exc.value)
    assert "Phase 4" in msg and "s3" in msg  # points at the plan's option 4


def test_missing_url_fails_cleanly(tmp_path):
    cfg = _cfg(tmp_path)
    cfg.site_url = ""
    result = run_job(cfg)
    assert not result.ok
    assert "SITE_URL" in (result.error or "")
