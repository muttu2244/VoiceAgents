"""Boots the MCP server over stdio and checks the plan's tool inventory."""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

ROOT = Path(__file__).resolve().parents[1]

EXPECTED = {
    "browser_login",
    "browser_navigate",
    "browser_play",
    "obs_start",
    "obs_stop",
    "obs_status",
    "verify_recording",
    "upload",
    "upload_terabox",
    "notify",
    "run_recording_job",
}


async def _list_tools() -> set[str]:
    params = StdioServerParameters(
        command=sys.executable,
        args=["mcp_server.py"],
        cwd=str(ROOT),
        env={"PATH": __import__("os").environ.get("PATH", ""), "PYTHONPATH": str(ROOT)},
    )
    async with stdio_client(params) as (reader, writer):
        async with ClientSession(reader, writer) as session:
            await session.initialize()
            listed = await session.list_tools()
            return {t.name for t in listed.tools}


def test_server_exposes_plan_tools():
    names = asyncio.run(_list_tools())
    missing = EXPECTED - names
    assert not missing, f"missing tools: {sorted(missing)}"


def test_run_recording_job_tool_simulate():
    """The one-shot happy path must work through MCP, not just in-process."""
    import shutil

    if not shutil.which("ffmpeg"):
        import pytest

        pytest.skip("ffmpeg not on PATH")

    async def call():
        params = StdioServerParameters(
            command=sys.executable,
            args=["mcp_server.py"],
            cwd=str(ROOT),
            env={"PATH": __import__("os").environ.get("PATH", ""), "PYTHONPATH": str(ROOT)},
        )
        async with stdio_client(params) as (reader, writer):
            async with ClientSession(reader, writer) as session:
                await session.initialize()
                # A regression here (e.g. ffmpeg inheriting the MCP stdin pipe)
                # hangs forever, so bound the call.
                return await asyncio.wait_for(
                    session.call_tool("run_recording_job", {"simulate": True}), 120
                )

    result = asyncio.run(call())
    payload = result.structuredContent or {}
    if isinstance(payload, dict) and "result" in payload:
        payload = payload["result"]
    if not payload:
        import json

        text = "".join(getattr(c, "text", "") for c in result.content)
        payload = json.loads(text) if text else {}
    assert payload.get("ok") is True, payload.get("error")
    assert payload.get("verify", {}).get("ok") is True
    assert Path(payload["file"]).exists()


def test_verify_tool_reports_missing_file():
    async def call():
        params = StdioServerParameters(
            command=sys.executable,
            args=["mcp_server.py"],
            cwd=str(ROOT),
            env={"PATH": __import__("os").environ.get("PATH", ""), "PYTHONPATH": str(ROOT)},
        )
        async with stdio_client(params) as (reader, writer):
            async with ClientSession(reader, writer) as session:
                await session.initialize()
                res = await session.call_tool(
                    "verify_recording", {"file": str(ROOT / "does-not-exist.mkv")}
                )
                return res

    result = asyncio.run(call())
    payload = result.structuredContent or {}
    if isinstance(payload, dict) and "result" in payload:
        payload = payload["result"]
    if not payload:
        # Fallback: FastMCP may return the dict as a JSON text block.
        import json

        text = "".join(getattr(c, "text", "") for c in result.content)
        payload = json.loads(text) if text else {}
    assert payload.get("ok") is False
    assert payload.get("errors")
