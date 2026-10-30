# Automated Video Recording Pipeline

OBS Studio + Playwright + MCP tools — the implementation of *Automated Video Recording
Pipeline - Plan*, narrowed to: **your own content**, a **local Windows pilot** with a
Docker image ready for the cloud VM, and **local-disk delivery** for now.

```
trigger (CLI / MCP / cron)
   └── run_job.py  ── deterministic happy path (Phase 3)
         ├── browser tool  (Playwright: login, play, wait video.ended)   Phase 2
         ├── obs tool      (obs-websocket: start / stop / status)        Phase 2
         ├── verify        (ffprobe: duration, streams, black frames)
         ├── deliver       (local manifest | s3 | terabox = Phase 4)
         └── notify        (webhook)
   agent (optional, AGENT_ENABLED=1) only fires on failures              Phase 5
```

## Quick start

```bash
cd video-recorder
pip install -r requirements.txt
playwright install chromium        # one-time browser download

python run_job.py --simulate       # self-test: no OBS, no browser
python run_job.py --dry-run        # print the planned steps, touch nothing
pytest                             # tests (ffmpeg required for the media ones)
```

`--simulate` generates a synthetic clip with ffmpeg and runs it through the real
verify → deliver → notify path, so you can prove the back half of the pipeline works
before OBS is even installed.

### Pilot run (Phase 1 → 3 on this machine)

1. Install [OBS Studio](https://obsproject.com/) (28+ has obs-websocket built in).
2. OBS → **Settings → WebSocket Server → Enable**, set a password.
3. `cp .env.example .env` and fill in `SITE_URL`, `OBS_PASSWORD`, and (if needed)
   `PLAY_SELECTOR` / `VIDEO_SELECTOR`.
4. `python run_job.py --url https://your-site/talk --login`

OBS unreachable? The job degrades to a dry-run recorder and reports
`no recording file was produced` instead of pretending it worked. Set
`OBS_REQUIRED=true` to fail fast instead.

### What a run gives you

- `recordings/<job_id>/<name>.mp4` — MKV recorded, remuxed to MP4 (`REMUX_TO_MP4=false` to skip)
- `recordings/manifest.jsonl` — one line per delivery: path, size, sha256, timestamp
- `recordings/.artifacts/*.png` — screenshots whenever something fails
- exit code `0` only when verify **and** delivery both passed

## MCP server (Phase 4/5)

```bash
python mcp_server.py        # stdio transport
```

Claude Desktop / Claude Code config:

```json
{
  "mcpServers": {
    "video-recording": {
      "command": "python",
      "args": ["C:/path/to/video-recorder/mcp_server.py"],
      "cwd": "C:/path/to/video-recorder"
    }
  }
}
```

Tools exposed (plan §4): `browser_login`, `browser_navigate`, `browser_play`,
`obs_start`, `obs_stop`, `obs_status`, `verify_recording`, `upload`,
`upload_terabox`, `notify`, plus a one-shot `run_recording_job`.

## Map to the plan's phases

| Plan phase | Status in this repo |
|---|---|
| 1 Recording environment | Local pilot ready; `docker/` has Ubuntu + Xvfb + PulseAudio + OBS image (**image not built yet** — run `docker compose -f docker/docker-compose.yml build`) |
| 2 Tools (MCP) | Done — `recorder/browser.py`, `recorder/obs.py`, `mcp_server.py` |
| 3 Orchestration | Done — `recorder/pipeline.py` deterministic path, `video.ended` detection (no fixed sleeps), retries + human-in-the-loop + screenshots on failure |
| 4 Terabox upload | **Intentionally not implemented.** `UPLOAD_BACKEND=local` works, `s3` is coded (needs `S3_BUCKET` + credentials, untested here), `terabox` returns the plan's four options as guidance |
| 5 Security / ops | Secrets only from env via `Config.secret()`, login tool returns `logged_in: true` and never the password, artifacts + structured logs, optional agent |
| 6 Build order | Steps 1–3 are runnable today (simulate → scripted run → verify); step 4 = S3, step 5 = MCP, step 6 = schedule/alerts |
| Agent (Phase 5) | `recorder/agent.py`, **off by default**; needs `AGENT_ENABLED=1`, `ANTHROPIC_API_KEY`, `AGENT_MODEL` |

## Security notes (plan §7)

- `SITE_PASSWORD` / `OBS_PASSWORD` live in `.env` (gitignored) and are read at call
  time only. Nothing prints them; the agent receives `{"logged_in": true}` and nothing more.
- Use a dedicated, low-privilege account for the automation login.
- `.gitignore` covers `.env`, `.session/` (browser cookies) and `recordings/`.

## Caveats (plan §9)

- Recording is real time: a 1-hour video takes 1 hour of wall clock.
- **ffmpeg hangs forever inside an MCP stdio server** unless it is launched with
  `-nostdin` and `stdin=DEVNULL`: the server's stdin is the MCP protocol pipe,
  which is open and silent, and ffmpeg blocks on its interactive `q` handler.
  All media subprocesses in `recorder/verify.py::_run` already do this — keep it
  that way if you add new ffmpeg calls (ffprobe rejects `-noststdin`; it only
  needs the `DEVNULL` stdin).
- DRM-protected streams capture as black — set `BLACKDETECT_S=1` to catch that
  instead of shipping a black file.
- CAPTCHA/2FA: the pipeline surfaces `human` and waits for you when
  `AGENT_ENABLED=1`; otherwise it fails with a screenshot.
- **Verified here:** simulate end-to-end, ffprobe verification, black-frame
  detection, remux, local delivery + manifest, MCP tool listing, dry-run.
  **Not verified on this machine:** real OBS capture (OBS not installed) and the
  Docker image (not built).

## Layout

```
video-recorder/
├── run_job.py            CLI for the deterministic workflow
├── mcp_server.py         MCP tools over stdio
├── recorder/
│   ├── config.py         env-driven settings; secrets via Config.secret()
│   ├── browser.py        Playwright: login, banners, play, video.ended wait
│   ├── obs.py            obs-websocket client + NullObsClient dry-run
│   ├── verify.py         ffprobe/ffmpeg checks, remux
│   ├── upload.py         local | s3 | terabox (Phase 4 stub)
│   ├── notify.py         webhook notifications
│   ├── agent.py          optional LLM recovery + human-in-the-loop
│   └── pipeline.py       the workflow itself
├── docker/               Phase 1 image (Xvfb + PulseAudio + OBS + Chromium)
├── tests/                pytest: verify, pipeline simulate, MCP stdio
└── .env.example          every setting, documented
```
