"""Phase 3: the deterministic happy-path workflow.

login -> navigate -> start OBS -> wait for video.ended -> stop OBS ->
remux -> verify -> deliver -> notify.

The LLM (recorder.agent) is only consulted when something breaks, and only if
AGENT_ENABLED=1 — that keeps cost and flakiness down, per the plan.
"""

from __future__ import annotations

import json
import logging
import subprocess
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path

from . import agent, notify, obs as obs_mod, upload
from .browser import BrowserTool, PlaybackError
from .config import Config
from .verify import remux_to_mp4, verify

log = logging.getLogger("recorder.pipeline")


@dataclass
class JobResult:
    job_id: str
    ok: bool
    mode: str = "record"
    steps: list[dict] = field(default_factory=list)
    file: str | None = None
    verify: dict | None = None
    upload: dict | None = None
    notify: dict | None = None
    error: str | None = None
    elapsed_s: float = 0.0

    def to_dict(self) -> dict:
        return {
            "job_id": self.job_id,
            "ok": self.ok,
            "mode": self.mode,
            "steps": self.steps,
            "file": self.file,
            "verify": self.verify,
            "upload": self.upload,
            "notify": self.notify,
            "error": self.error,
            "elapsed_s": round(self.elapsed_s, 1),
        }


class _Steps:
    def __init__(self, job_id: str):
        self.job_id = job_id
        self.items: list[dict] = []

    def add(self, name: str, ok: bool, detail: str = "", data: dict | None = None) -> dict:
        item = {"step": name, "ok": bool(ok), "detail": detail}
        if data:
            item["data"] = data
        self.items.append(item)
        log.info("[%s] %s %s %s", self.job_id, "OK " if ok else "FAIL", name, detail)
        return item


def _new_job_id() -> str:
    return time.strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:6]


def simulate_recording(cfg: Config, job_id: str) -> Path:
    """Synthetic 6s clip with audio — exercises verify/deliver without OBS."""
    from .verify import _run

    out = cfg.output_dir / f"{job_id}-sim.mkv"
    out.parent.mkdir(parents=True, exist_ok=True)
    _run(
        [
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=30",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
            "-t", "6",
            "-c:v", "libx264", "-preset", "ultrafast",
            "-c:a", "aac",
            "-shortest",
            str(out),
        ],
        timeout=300,
    ).check_returncode()
    return out


def describe_plan(cfg: Config, url: str, do_login: bool, simulate: bool) -> list[dict]:
    if simulate:
        steps = ["simulate: generate synthetic clip with ffmpeg"]
    else:
        steps = ["connect obs-websocket", "start playwright (chromium)"]
        if do_login:
            steps.append("browser_login (credentials read from env at call time)")
        steps += ["obs_start", f"play {url} and wait for video.ended", "obs_stop"]
    steps += ["remux mkv->mp4 (if enabled)", "verify (ffprobe + optional blackdetect)", "deliver + notify"]
    return [{"step": s} for s in steps]


def run_job(
    cfg: Config | None = None,
    *,
    url: str | None = None,
    do_login: bool = False,
    simulate: bool = False,
    dry_run: bool = False,
) -> JobResult:
    cfg = cfg or Config.from_env()

    job_id = _new_job_id()
    mode = "simulate" if simulate else "record"
    target = url or cfg.site_url
    steps = _Steps(job_id)
    started = time.time()

    if dry_run:
        steps.add("dry-run", True, "no side effects")
        return JobResult(
            job_id=job_id,
            ok=True,
            mode="dry-run",
            steps=steps.items + describe_plan(cfg, target, do_login, simulate),
            elapsed_s=time.time() - started,
        )

    cfg.ensure_dirs()

    if not simulate and not target:
        return JobResult(
            job_id=job_id,
            ok=False,
            mode=mode,
            steps=steps.items,
            error="no target URL — pass --url or set SITE_URL",
            elapsed_s=time.time() - started,
        )

    result = JobResult(job_id=job_id, ok=False, mode=mode)
    recorder = obs_mod.NullObsClient("not started")
    browser: BrowserTool | None = None
    source_file: Path | None = None

    try:
        recorder = obs_mod.connect(cfg)
        steps.add("connect_obs", recorder.status().get("connected", False), recorder.status().get("detail", ""))

        if simulate:
            source_file = simulate_recording(cfg, job_id)
            steps.add("simulate", True, str(source_file))
        else:
            browser = BrowserTool(cfg)
            browser.start()
            steps.add("browser_start", True, "headless" if not cfg.headed else "headed")

            if do_login:
                login_state = browser.login(cfg.login_url or target)
                steps.add("login", bool(login_state.get("logged_in")), "logged_in=%s" % login_state.get("logged_in"))

            steps.add("obs_start", True, json.dumps(recorder.start_recording()))
            play_error: Exception | None = None
            try:
                steps.add("browser_play", True, f"waiting for video.ended on {target}")
                browser.play(target)
            except PlaybackError as exc:
                play_error = exc
                recovery = agent.suggest_recovery(
                    cfg,
                    failure=str(exc),
                    url=target,
                    video_state=browser.video_state(),
                    screenshot=exc.screenshot,
                ) if cfg.agent_enabled else None

                if recovery and recovery.get("action") == "dismiss_selector" and recovery.get("selector"):
                    try:
                        browser.page.locator(recovery["selector"]).first.click(timeout=3000)
                        browser.dismiss_banners()
                        browser.play(target)
                        play_error = None
                        steps.add("agent_recovery", True, recovery.get("reason", ""))
                    except Exception as retry_exc:
                        steps.add("agent_recovery", False, str(retry_exc))
                elif recovery and recovery.get("action") == "human":
                    steps.add("human_in_the_loop", True, recovery.get("reason", ""))
                    if agent.human_in_the_loop("Resolve the blocker in the open browser window, then continue."):
                        try:
                            browser.play(target)
                            play_error = None
                        except Exception as retry_exc:
                            steps.add("human_retry", False, str(retry_exc))
                if play_error is not None:
                    raise play_error
            finally:
                stop_info = recorder.stop_recording()
                steps.add("obs_stop", bool(stop_info.get("ok")), str(stop_info.get("path") or stop_info))
                raw = stop_info.get("path")
                source_file = Path(raw) if raw else recorder.last_recording_path()

        if source_file is None or not Path(source_file).exists():
            raise RuntimeError(
                "no recording file was produced — is OBS running with obs-websocket enabled "
                "(OBS > Settings > WebSocket > Enable), and is OBS_PASSWORD set? "
                "Use --simulate to test everything downstream of the capture."
            )

        file = Path(source_file)
        if cfg.remux_to_mp4 and file.suffix.lower() == ".mkv":
            try:
                mp4 = remux_to_mp4(file)
                steps.add("remux", True, mp4.name)
                file = mp4
            except Exception as exc:
                steps.add("remux", False, str(exc))

        report = verify(
            file,
            min_duration_s=cfg.min_duration_s,
            require_audio=cfg.require_audio,
            blackdetect_s=cfg.blackdetect_s,
        )
        steps.add("verify", report.ok, "; ".join(report.errors) or "passed", data=report.to_dict())
        result.verify = report.to_dict()

        if not report.ok:
            raise RuntimeError(f"verification failed: {'; '.join(report.errors)}")

        delivered = upload.upload(file, cfg, dest=f"{job_id}/{file.name}")
        steps.add("upload", True, str(delivered.get("path") or delivered.get("key") or delivered))
        result.upload = delivered
        result.file = str(delivered.get("path") or file)

        result.notify = notify.notify(
            "succeeded", f"recording {file.name} verified and delivered", cfg,
            extra={"job_id": job_id, "file": result.file},
        )
        result.ok = True

    except Exception as exc:
        result.error = str(exc)
        steps.add("job", False, str(exc))
        if browser is not None:
            shot = browser.screenshot(f"job-{job_id}-failure")
            if shot:
                steps.add("screenshot", True, shot)
        result.notify = notify.notify(
            "failed", str(exc)[:500], cfg, extra={"job_id": job_id}
        )
    finally:
        if browser is not None:
            browser.close()
        recorder.close()

    result.steps = steps.items
    result.elapsed_s = time.time() - started
    return result
