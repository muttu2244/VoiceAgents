"""Verification tests. They generate real media with ffmpeg when available."""

from __future__ import annotations

import shutil
import subprocess

import pytest

from recorder.verify import detect_black_seconds, probe, remux_to_mp4, verify

FFMPEG = shutil.which("ffmpeg") and shutil.which("ffprobe")
pytestmark = pytest.mark.skipif(not FFMPEG, reason="ffmpeg/ffprobe not on PATH")


def _make(path, *, seconds=6, audio=True, source="pattern"):
    if source == "black":
        lavfi = "color=c=black:s=640x360:rate=30"
    else:
        lavfi = "testsrc=size=640x360:rate=30"
    args = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", lavfi]
    if audio:
        args += ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000"]
    args += ["-t", str(seconds), "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"]
    args += ["-c:a", "aac"] if audio else ["-an"]
    args += ["-shortest", str(path)]
    subprocess.run(args, check=True, capture_output=True)
    return path


def test_good_recording_passes(tmp_path):
    f = _make(tmp_path / "good.mkv")
    report = verify(f, min_duration_s=3, require_audio=True)
    assert report.ok, report.errors
    assert report.has_video and report.has_audio
    assert report.duration_s >= 5
    assert report.size_bytes > 0


def test_video_without_audio_fails(tmp_path):
    f = _make(tmp_path / "silent.mkv", audio=False)
    report = verify(f, min_duration_s=3, require_audio=True)
    assert not report.ok
    assert any("no audio" in e for e in report.errors)
    # ...but passes when the caller opts out of the audio requirement
    assert verify(f, min_duration_s=3, require_audio=False).ok


def test_too_short_fails(tmp_path):
    f = _make(tmp_path / "short.mkv", seconds=1)
    report = verify(f, min_duration_s=5, require_audio=True)
    assert not report.ok
    assert any("below" in e for e in report.errors)


def test_missing_file_fails(tmp_path):
    report = verify(tmp_path / "nope.mkv")
    assert not report.ok
    assert report.errors == ["file does not exist"]


def test_black_frames_detected_and_flagged(tmp_path):
    f = _make(tmp_path / "black.mkv", source="black")
    assert detect_black_seconds(f) > 1.0
    report = verify(f, min_duration_s=1, require_audio=True, blackdetect_s=0.5)
    assert not report.ok
    assert any("black frames" in e for e in report.errors)


def test_blackdetect_disabled_by_default(tmp_path):
    f = _make(tmp_path / "black2.mkv", source="black")
    report = verify(f, min_duration_s=1, require_audio=True, blackdetect_s=0)
    assert report.ok, report.errors
    assert report.black_seconds == 0


def test_remux_mkv_to_mp4(tmp_path):
    src = _make(tmp_path / "clip.mkv")
    out = remux_to_mp4(src)
    assert out.exists() and out.suffix == ".mp4"
    data = probe(out)
    streams = {s["codec_type"] for s in data["streams"]}
    assert "video" in streams and "audio" in streams
