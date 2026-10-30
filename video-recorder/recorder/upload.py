"""Delivery step. Local disk is the pilot backend; S3 and Terabox are staged
behind the same interface so Phase 4 is a one-function change.

Terabox is deliberately NOT implemented as an unofficial client: the plan flags
it as the biggest risk (unofficial libraries break often and can get accounts
banned). Point UPLOAD_BACKEND at `s3` first, then add a Playwright-based
Terabox uploader when you are ready for Phase 4.
"""

from __future__ import annotations

import hashlib
import json
import logging
import shutil
import time
from pathlib import Path

from .config import Config

log = logging.getLogger("recorder.upload")


class UploadError(RuntimeError):
    pass


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _record_manifest(cfg: Config, entry: dict) -> None:
    cfg.output_dir.mkdir(parents=True, exist_ok=True)
    with (cfg.output_dir / "manifest.jsonl").open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry) + "\n")


def upload_local(file: Path, cfg: Config, dest: str = "") -> dict:
    """Move the verified recording into its final on-disk home + manifest."""
    target = cfg.output_dir / (dest or file.name) if dest else file
    target.parent.mkdir(parents=True, exist_ok=True)
    if file.resolve() != target.resolve():
        shutil.move(str(file), str(target))
    entry = {
        "backend": "local",
        "path": str(target),
        "size_bytes": target.stat().st_size,
        "sha256": _sha256(target),
        "recorded_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
    }
    _record_manifest(cfg, entry)
    return {"backend": "local", **entry}


def upload_s3(file: Path, cfg: Config, dest: str = "") -> dict:
    if not cfg.s3_bucket:
        raise UploadError("S3_BUCKET is not set")
    try:
        import boto3
    except ImportError as exc:  # pragma: no cover - environment dependent
        raise UploadError("boto3 is not installed") from exc

    key = f"{cfg.s3_prefix.rstrip('/')}/{dest or file.name}"
    client = boto3.client("s3")
    extra = {"ContentType": "video/mp4" if file.suffix.lower() == ".mp4" else "video/x-matroska"}
    client.upload_file(str(file), cfg.s3_bucket, key, ExtraArgs=extra)
    entry = {
        "backend": "s3",
        "bucket": cfg.s3_bucket,
        "key": key,
        "size_bytes": file.stat().st_size,
        "sha256": _sha256(file),
    }
    _record_manifest(cfg, entry)
    return entry


def upload_terabox(file: Path, cfg: Config, dest: str = "") -> dict:
    raise UploadError(
        "Terabox upload is Phase 4 and intentionally not implemented yet. Per the plan: "
        "(1) official Terabox Open Platform API if your account qualifies, "
        "(2) Playwright automation of the web upload (slow but works), "
        "(3) unofficial libraries (ban risk), or "
        "(4) recommended: keep UPLOAD_BACKEND=s3 as the system of record and sync a copy later. "
        f"Set UPLOAD_BACKEND=local or s3 for now. (requested: {dest or file.name})"
    )


BACKENDS = {
    "local": upload_local,
    "s3": upload_s3,
    "terabox": upload_terabox,
}


def upload(file: Path | str, cfg: Config, dest: str = "") -> dict:
    path = Path(file)
    if not path.exists():
        raise UploadError(f"file not found: {path}")
    backend = cfg.upload_backend
    handler = BACKENDS.get(backend)
    if handler is None:
        raise UploadError(f"unknown UPLOAD_BACKEND '{backend}' (expected one of {list(BACKENDS)})")
    log.info("uploading %s via %s", path.name, backend)
    return handler(path, cfg, dest)
