#!/usr/bin/env python3
"""CLI for the deterministic recording workflow (no AI required).

Examples
--------
  python run_job.py --simulate                 # self-test: no OBS, no browser
  python run_job.py --dry-run                  # print the plan, touch nothing
  python run_job.py --url https://example.com/talk --login
  python run_job.py --url https://example.com/talk --headless --json
"""

from __future__ import annotations

import argparse
import json
import logging
import sys

from recorder.config import Config
from recorder.pipeline import run_job


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="OBS + Playwright recording pipeline")
    p.add_argument("--url", default=None, help="page to record (default: SITE_URL)")
    p.add_argument("--login", action="store_true", help="log in before playing")
    p.add_argument("--simulate", action="store_true", help="synthetic clip; no OBS or browser needed")
    p.add_argument("--dry-run", action="store_true", help="print the planned steps and exit")
    p.add_argument("--headless", action="store_true", help="run Chromium headless (CI/Docker)")
    p.add_argument("--no-remux", action="store_true", help="keep the MKV, skip the MP4 remux")
    p.add_argument("--min-duration", type=float, default=None, help="minimum accepted duration (s)")
    p.add_argument("--no-audio-check", action="store_true", help="accept video-only recordings")
    p.add_argument("--blackdetect", type=float, default=None, help="max allowed black seconds (0 = off)")
    p.add_argument("--backend", choices=["local", "s3", "terabox"], default=None)
    p.add_argument("--json", action="store_true", help="print the full result as JSON")
    p.add_argument("-v", "--verbose", action="store_true")
    return p


def main(argv: list[str] | None = None) -> int:
    # Windows consoles default to cp1252, which cannot encode check marks.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):  # pragma: no cover
            pass

    args = build_parser().parse_args(argv)
    cfg = Config.from_env()
    if args.headless:
        cfg.headed = False
    if args.no_remux:
        cfg.remux_to_mp4 = False
    if args.min_duration is not None:
        cfg.min_duration_s = args.min_duration
    if args.no_audio_check:
        cfg.require_audio = False
    if args.blackdetect is not None:
        cfg.blackdetect_s = args.blackdetect
    if args.backend:
        cfg.upload_backend = args.backend
    if args.verbose:
        cfg.log_level = "DEBUG"

    logging.basicConfig(
        level=getattr(logging, cfg.log_level, logging.INFO),
        format="%(asctime)s %(levelname)-7s %(name)s | %(message)s",
        datefmt="%H:%M:%S",
    )

    result = run_job(
        cfg,
        url=args.url,
        do_login=args.login,
        simulate=args.simulate,
        dry_run=args.dry_run,
    )

    if args.json:
        print(json.dumps(result.to_dict(), indent=2))
    else:
        for step in result.steps:
            mark = "✓" if step.get("ok", True) else "✗"
            print(f"  {mark} {step['step']:<16} {step.get('detail', '')}")
        if result.verify:
            v = result.verify
            print(f"  duration={v['duration_s']}s audio={v['has_audio']} video={v['has_video']}")
        if result.file:
            print(f"  file: {result.file}")
        print(f"{'PASS' if result.ok else 'FAIL'} job={result.job_id} in {result.elapsed_s:.1f}s")
        if result.error:
            print(f"error: {result.error}", file=sys.stderr)
    return 0 if result.ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
