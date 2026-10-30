"""Environment-driven configuration.

Secrets are read from the process environment at call time via
``Config.secret()`` so they never end up in logs, prompts, or code.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path

try:
    from dotenv import load_dotenv

    load_dotenv()
except Exception:  # pragma: no cover - optional dependency
    pass

ROOT = Path(__file__).resolve().parents[1]

DEFAULT_DISMISS_SELECTORS = (
    "button:has-text('Accept')",
    "button:has-text('Accept all')",
    "button:has-text('Got it')",
    "button:has-text('Agree')",
    "button:has-text('Allow all')",
    "button[aria-label='Close']",
    "#onetrust-accept-btn-handler",
)


def _bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except ValueError:
        return default


def _float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, str(default)))
    except ValueError:
        return default


def _tuple(name: str, default: tuple[str, ...] = ()) -> tuple[str, ...]:
    raw = os.getenv(name, "").strip()
    if not raw:
        return tuple(default)
    if raw.startswith("["):
        try:
            parsed = json.loads(raw)
            return tuple(str(x) for x in parsed)
        except json.JSONDecodeError:
            pass
    return tuple(part.strip() for part in raw.split(",") if part.strip())


def _path(name: str, default: str) -> Path:
    raw = os.getenv(name, default).strip() or default
    p = Path(raw)
    return p if p.is_absolute() else (ROOT / p)


@dataclass
class Config:
    # --- target site -------------------------------------------------------
    site_url: str = ""
    login_url: str = ""
    username_selector: str = (
        "#email, input[type='email'], input[name='username'], input[name='login'], input[name='email']"
    )
    password_selector: str = "input[type='password']"
    submit_selector: str = "button[type='submit'], input[type='submit']"
    play_selector: str = ""
    video_selector: str = "video"
    dismiss_selectors: tuple[str, ...] = DEFAULT_DISMISS_SELECTORS
    navigation_timeout_s: int = 45
    playback_timeout_s: int = 7200
    headed: bool = True
    storage_state_path: Path = field(default_factory=lambda: ROOT / ".session" / "state.json")

    # --- recording ---------------------------------------------------------
    output_dir: Path = field(default_factory=lambda: ROOT / "recordings")
    artifacts_dir: Path = field(default_factory=lambda: ROOT / "recordings" / ".artifacts")
    obs_host: str = "127.0.0.1"
    obs_port: int = 4455
    obs_password: str = ""          # read via secret("OBS_PASSWORD")
    obs_required: bool = False
    remux_to_mp4: bool = True

    # --- verification ------------------------------------------------------
    min_duration_s: float = 5.0
    require_audio: bool = True
    blackdetect_s: float = 0.0      # 0 disables the black-frame scan

    # --- delivery ----------------------------------------------------------
    upload_backend: str = "local"   # local | s3 | terabox
    s3_bucket: str = ""
    s3_prefix: str = "recordings/"
    terabox_dir: str = "/"
    notify_webhook: str = ""

    # --- agent (Phase 5) ---------------------------------------------------
    agent_enabled: bool = False

    log_level: str = "INFO"

    # --- helpers -----------------------------------------------------------
    @classmethod
    def from_env(cls) -> "Config":
        return cls(
            site_url=os.getenv("SITE_URL", "").strip(),
            login_url=os.getenv("LOGIN_URL", "").strip(),
            username_selector=os.getenv("USERNAME_SELECTOR", cls.username_selector).strip(),
            password_selector=os.getenv("PASSWORD_SELECTOR", cls.password_selector).strip(),
            submit_selector=os.getenv("SUBMIT_SELECTOR", cls.submit_selector).strip(),
            play_selector=os.getenv("PLAY_SELECTOR", "").strip(),
            video_selector=os.getenv("VIDEO_SELECTOR", "video").strip() or "video",
            dismiss_selectors=_tuple("DISMISS_SELECTORS", DEFAULT_DISMISS_SELECTORS),
            navigation_timeout_s=_int("NAV_TIMEOUT_S", 45),
            playback_timeout_s=_int("PLAYBACK_TIMEOUT_S", 7200),
            headed=_bool("HEADED", True),
            storage_state_path=_path("SESSION_STATE", ".session/state.json"),
            output_dir=_path("OUTPUT_DIR", "recordings"),
            artifacts_dir=_path("ARTIFACTS_DIR", "recordings/.artifacts"),
            obs_host=os.getenv("OBS_HOST", "127.0.0.1").strip(),
            obs_port=_int("OBS_PORT", 4455),
            obs_password=os.getenv("OBS_PASSWORD", ""),
            obs_required=_bool("OBS_REQUIRED", False),
            remux_to_mp4=_bool("REMUX_TO_MP4", True),
            min_duration_s=_float("MIN_DURATION_S", 5.0),
            require_audio=_bool("REQUIRE_AUDIO", True),
            blackdetect_s=_float("BLACKDETECT_S", 0.0),
            upload_backend=os.getenv("UPLOAD_BACKEND", "local").strip().lower(),
            s3_bucket=os.getenv("S3_BUCKET", "").strip(),
            s3_prefix=os.getenv("S3_PREFIX", "recordings/").strip(),
            terabox_dir=os.getenv("TERABOX_DIR", "/").strip() or "/",
            notify_webhook=os.getenv("NOTIFY_WEBHOOK", "").strip(),
            agent_enabled=_bool("AGENT_ENABLED", False),
            log_level=os.getenv("LOG_LEVEL", "INFO").strip().upper(),
        )

    def secret(self, name: str, default: str = "") -> str:
        """Read a secret from the environment. Never log the result."""
        return os.getenv(name, default)

    def ensure_dirs(self) -> None:
        self.output_dir.mkdir(parents=True, exist_ok=True)
        self.artifacts_dir.mkdir(parents=True, exist_ok=True)
        self.storage_state_path.parent.mkdir(parents=True, exist_ok=True)
