"""OBS control through obs-websocket (built into OBS 28+).

If OBS is unreachable and ``OBS_REQUIRED`` is not set we degrade to
``NullObsClient`` so the rest of the pipeline (and its tests) still run —
the job then reports honestly that no capture happened.
"""

from __future__ import annotations

import logging
import time
from pathlib import Path
from typing import Protocol

log = logging.getLogger("recorder.obs")


class ObsUnavailable(RuntimeError):
    pass


class ObsClient(Protocol):
    def start_recording(self) -> dict: ...
    def stop_recording(self) -> dict: ...
    def status(self) -> dict: ...
    def last_recording_path(self) -> Path | None: ...
    def close(self) -> None: ...


class NullObsClient:
    """No-op stand-in: reports dry-run status, never produces a file."""

    def __init__(self, reason: str):
        self.reason = reason
        self._started_at: float | None = None

    def start_recording(self) -> dict:
        self._started_at = time.time()
        return {"ok": True, "dry_run": True, "detail": self.reason}

    def stop_recording(self) -> dict:
        elapsed = round(time.time() - self._started_at, 1) if self._started_at else 0
        self._started_at = None
        return {"ok": True, "dry_run": True, "elapsed_s": elapsed, "detail": self.reason}

    def status(self) -> dict:
        return {"connected": False, "recording": False, "backend": "null", "detail": self.reason}

    def last_recording_path(self) -> Path | None:
        return None

    def close(self) -> None:
        return None


class ObsWebSocketClient:
    def __init__(self, host: str, port: int, password: str):
        try:
            import obsws_python as obs
        except ImportError as exc:  # pragma: no cover - environment dependent
            raise ObsUnavailable(
                "obsws-python is not installed (pip install obsws-python)"
            ) from exc
        self._host = host
        self._port = port
        self._client = obs.ReqClient(
            host=host, port=port, password=password, timeout=5, ignore_version_diff=True
        )
        self._record_dir: Path | None = None
        self._last_path: Path | None = None
        self._started_at: float | None = None

    def _record_directory(self) -> Path | None:
        try:
            resp = self._client.get_record_directory()
            raw = getattr(resp, "record_directory", None)
            if raw:
                self._record_dir = Path(raw)
                return self._record_dir
        except Exception:  # pragma: no cover - older OBS builds
            log.debug("GetRecordDirectory unsupported; falling back to output_path")
        return self._record_dir

    def start_recording(self) -> dict:
        self._record_directory()
        before = self.status()
        if not before.get("recording"):
            self._client.start_record()
        self._started_at = time.time()
        time.sleep(0.4)
        return {"ok": True, "recording": self.status().get("recording", True)}

    def stop_recording(self) -> dict:
        elapsed = round(time.time() - self._started_at, 1) if self._started_at else 0
        path: Path | None = None
        if self.status().get("recording"):
            resp = self._client.stop_record()
            raw = getattr(resp, "output_path", None)
            if raw:
                path = Path(raw)
                self._last_path = path
        self._started_at = None
        if path is None:
            path = newest_recording(self._record_dir())
            if path:
                self._last_path = path
        return {"ok": True, "elapsed_s": elapsed, "path": str(path) if path else None}

    def status(self) -> dict:
        try:
            resp = self._client.get_record_status()
            return {
                "connected": True,
                "recording": bool(getattr(resp, "is_recording", getattr(resp, "output_active", False))),
                "paused": bool(getattr(resp, "is_paused", getattr(resp, "output_paused", False))),
                "backend": "obsws",
            }
        except Exception as exc:  # pragma: no cover - connection loss
            return {"connected": False, "recording": False, "backend": "obsws", "detail": str(exc)}

    def last_recording_path(self) -> Path | None:
        return self._last_path or newest_recording(self._record_dir())

    def close(self) -> None:
        try:
            del self._client
        except Exception:  # pragma: no cover
            pass


def newest_recording(directory: Path | None, exts=(".mkv", ".mp4", ".flv", ".mov", ".ts")) -> Path | None:
    if directory is None or not directory.exists():
        return None
    candidates = [p for p in directory.iterdir() if p.is_file() and p.suffix.lower() in exts]
    if not candidates:
        return None
    return max(candidates, key=lambda p: p.stat().st_mtime)


def connect(cfg) -> ObsClient:
    """Return a live OBS client, or a NullObsClient unless OBS_REQUIRED=1."""
    if not cfg.obs_password:
        return NullObsClient("OBS_PASSWORD is not set — obs-websocket authentication disabled")
    try:
        client = ObsWebSocketClient(cfg.obs_host, cfg.obs_port, cfg.obs_password)
        state = client.status()
        if not state.get("connected"):
            raise ObsUnavailable(state.get("detail") or "handshake failed")
        return client
    except Exception as exc:
        if cfg.obs_required:
            raise ObsUnavailable(
                f"OBS unreachable at {cfg.obs_host}:{cfg.obs_port} and OBS_REQUIRED=1: {exc}"
            ) from exc
        log.warning("OBS unreachable (%s); continuing with a dry-run recorder", exc)
        return NullObsClient(f"OBS unreachable: {exc}")
