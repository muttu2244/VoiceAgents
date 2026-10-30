"""Phase 5: LLM-assisted recovery for the messy parts (popups, changed UI, 2FA).

Off by default. The agent never sees credentials — it gets the failure summary,
the page URL, the video state, and optionally a screenshot, and returns a small
JSON decision the deterministic workflow can act on.
"""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path

from .config import Config

log = logging.getLogger("recorder.agent")

ACTIONS = {"dismiss_selector", "retry", "human", "abort"}


def available(cfg: Config) -> bool:
    if not cfg.agent_enabled:
        return False
    if not os.getenv("ANTHROPIC_API_KEY"):
        return False
    return bool(os.getenv("AGENT_MODEL"))


def suggest_recovery(
    cfg: Config,
    *,
    failure: str,
    url: str = "",
    video_state: dict | None = None,
    screenshot: str | None = None,
) -> dict | None:
    """Ask the model for a recovery decision. Returns None when unavailable."""
    if not available(cfg):
        return None
    try:
        import anthropic
    except ImportError:  # pragma: no cover
        log.warning("anthropic SDK missing; agent recovery disabled")
        return None

    prompt = (
        "You are the exception handler for an automated video recording pipeline. "
        "Return ONLY a JSON object with keys: action "
        "(one of dismiss_selector | retry | human | abort), selector (CSS selector or empty), "
        "reason (short).\n\n"
        f"Failure: {failure}\nURL: {url}\nVideo state: {json.dumps(video_state or {})}\n"
        "If the page is a consent/overlay wall, use dismiss_selector with a concrete CSS selector. "
        "If it is a CAPTCHA/2FA, use human. If the content is DRM-protected or blocked, use abort."
    )
    try:
        client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])
        kwargs = {"model": os.environ["AGENT_MODEL"], "max_tokens": 400, "messages": [{"role": "user", "content": prompt}]}
        if screenshot and Path(screenshot).exists():
            import base64

            data = base64.b64encode(Path(screenshot).read_bytes()).decode()
            kwargs["messages"][0]["content"] = [
                {"type": "text", "text": prompt},
                {
                    "type": "image",
                    "source": {"type": "base64", "media_type": "image/png", "data": data},
                },
            ]
        msg = client.messages.create(**kwargs)
        text = "".join(b.text for b in msg.content if getattr(b, "type", "") == "text").strip()
        raw = text[text.find("{") : text.rfind("}") + 1] or "{}"
        decision = json.loads(raw)
    except Exception as exc:
        log.warning("agent recovery failed: %s", exc)
        return None

    action = decision.get("action")
    if action not in ACTIONS:
        return {"action": "abort", "selector": "", "reason": f"unparseable agent reply: {text[:120]}"}
    decision.setdefault("selector", "")
    decision.setdefault("reason", "")
    log.info("agent suggests %s — %s", action, decision["reason"])
    return decision


def human_in_the_loop(prompt: str) -> bool:
    """Phase 3's human step for CAPTCHA/2FA. Returns True if the user did it."""
    try:
        if not os.isatty():
            return False
        answer = input(f"\n{prompt}\nPress Enter when done (or type 'skip'): ").strip().lower()
        return answer not in {"skip", "n", "no", "quit"}
    except (EOFError, KeyboardInterrupt):
        return False
