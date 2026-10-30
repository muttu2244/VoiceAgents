"""Recording verification: duration, streams, and black-frame scan via ffprobe/ffmpeg."""

from __future__ import annotations

import json
import logging
import os
import re
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

log = logging.getLogger("recorder.verify")

BLACK_RE = re.compile(r"black_start:(?P<start>[\d.]+)\s+black_end:(?P<end>[\d.]+)")


@dataclass
class VerifyReport:
    path: str
    ok: bool
    duration_s: float = 0.0
    has_video: bool = False
    has_audio: bool = False
    black_seconds: float = 0.0
    size_bytes: int = 0
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "path": self.path,
            "ok": self.ok,
            "duration_s": round(self.duration_s, 2),
            "has_video": self.has_video,
            "has_audio": self.has_audio,
            "black_seconds": round(self.black_seconds, 2),
            "size_bytes": self.size_bytes,
            "errors": self.errors,
            "warnings": self.warnings,
        }


def _subprocess_env() -> dict:
    """A complete environment for child processes.

    MCP clients can spawn the server with a stripped-down environment; ffmpeg
    crawls (or fails) without TEMP/SYSTEMROOT/processor count, and on Windows
    every child would otherwise flash a console window.
    """
    import tempfile

    env = dict(os.environ)
    tmp = tempfile.gettempdir()
    env.setdefault("TEMP", tmp)
    env.setdefault("TMP", tmp)
    env.setdefault("SYSTEMROOT", "C:\\Windows")
    env.setdefault("NUMBER_OF_PROCESSORS", "4")
    env.setdefault("PATH", os.defpath)
    return env


CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def _run(args: list[str], timeout: int = 300) -> subprocess.CompletedProcess:
    """Run a media subprocess.

    Two Windows-specific traps are avoided here:
      * ffmpeg reads stdin for its interactive 'q' handler; inside an MCP
        stdio server stdin is the protocol pipe, which is held open and silent,
        so ffmpeg blocks forever. `-nostdin` + DEVNULL makes it deterministic.
      * CREATE_NO_WINDOW stops a console flashing per ffmpeg invocation.
    """
    args = list(args)
    # ffprobe rejects -nostdin; ffmpeg (which reads stdin for 'q') needs it.
    if args and args[0] == "ffmpeg" and "-nostdin" not in args:
        args.insert(1, "-nostdin")
    return subprocess.run(
        args,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        stdin=subprocess.DEVNULL,
        env=_subprocess_env(),
        creationflags=CREATE_NO_WINDOW if os.name == "nt" else 0,
    )


def probe(path: Path) -> dict:
    """Return ffprobe JSON for a media file. Raises on failure."""
    proc = _run(
        [
            "ffprobe",
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(path),
        ]
    )
    if proc.returncode != 0:
        raise RuntimeError(f"ffprobe failed for {path}: {proc.stderr.strip()[:400]}")
    return json.loads(proc.stdout or "{}")


def detect_black_seconds(path: Path, min_black_s: float = 0.5, timeout: int = 600) -> float:
    """Total seconds of near-black frames, via ffmpeg's blackdetect filter."""
    proc = _run(
        [
            "ffmpeg",
            "-hide_banner",
            "-nostats",
            "-i",
            str(path),
            "-vf",
            f"blackdetect=d={min_black_s}:pix_th=0.10",
            "-an",
            "-f",
            "null",
            "-",
        ],
        timeout=timeout,
    )
    total = 0.0
    for match in BLACK_RE.finditer(proc.stderr or ""):
        total += float(match.group("end")) - float(match.group("start"))
    return total


def verify(
    path: Path | str,
    *,
    min_duration_s: float = 5.0,
    require_audio: bool = True,
    blackdetect_s: float = 0.0,
) -> VerifyReport:
    """Check a recording is usable: present, long enough, has the right streams."""
    p = Path(path)
    report = VerifyReport(path=str(p), ok=False)

    if not p.exists():
        report.errors.append("file does not exist")
        return report
    report.size_bytes = p.stat().st_size
    if report.size_bytes == 0:
        report.errors.append("file is empty")
        return report

    try:
        data = probe(p)
    except Exception as exc:
        report.errors.append(f"unreadable media: {exc}")
        return report

    fmt = data.get("format", {})
    report.duration_s = float(fmt.get("duration") or 0.0)

    streams = data.get("streams", [])
    report.has_video = any(s.get("codec_type") == "video" for s in streams)
    report.has_audio = any(s.get("codec_type") == "audio" for s in streams)

    if not report.has_video:
        report.errors.append("no video stream")
    if require_audio and not report.has_audio:
        report.errors.append("no audio stream — check PulseAudio/virtual sink")
    if report.duration_s < min_duration_s:
        report.errors.append(
            f"duration {report.duration_s:.1f}s is below the {min_duration_s:.1f}s minimum"
        )

    if blackdetect_s > 0 and report.has_video:
        try:
            report.black_seconds = detect_black_seconds(p)
            if report.black_seconds > blackdetect_s:
                report.errors.append(
                    f"{report.black_seconds:.1f}s of black frames exceeds the "
                    f"{blackdetect_s:.1f}s limit (DRM/capture failure?)"
                )
        except subprocess.TimeoutExpired:
            report.warnings.append("black-frame scan timed out; skipped")
        except Exception as exc:
            report.warnings.append(f"black-frame scan failed: {exc}")

    report.ok = not report.errors
    return report


def remux_to_mp4(src: Path, dest: Path | None = None) -> Path:
    """MKV -> MP4 stream copy (crash-safe container to a shareable one)."""
    dest = dest or src.with_suffix(".mp4")
    proc = _run(
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-i",
            str(src),
            "-c",
            "copy",
            "-movflags",
            "+faststart",
            str(dest),
        ]
    )
    if proc.returncode != 0:
        raise RuntimeError(f"remux failed: {proc.stderr.strip()[:400]}")
    return dest
