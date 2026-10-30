"""Job notifications: a webhook POST (Slack/Discord-compatible) plus a log line."""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request

from .config import Config

log = logging.getLogger("recorder.notify")


def notify(status: str, detail: str = "", cfg: Config | None = None, extra: dict | None = None) -> dict:
    payload = {
        "status": status,
        "detail": detail,
        "source": "video-recorder",
        **(extra or {}),
    }
    sent = False
    error = None
    if cfg and cfg.notify_webhook:
        body = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            cfg.notify_webhook,
            data=body,
            headers={"Content-Type": "application/json", "User-Agent": "video-recorder/0.1"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                sent = 200 <= resp.status < 300
                if not sent:
                    error = f"HTTP {resp.status}"
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            error = str(exc)
    log.info("notify [%s] %s %s", status, detail, f"({error})" if error else "")
    return {"sent": sent, "status": status, **({"error": error} if error else {})}
