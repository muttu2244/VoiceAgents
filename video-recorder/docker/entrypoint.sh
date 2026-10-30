#!/usr/bin/env bash
# Boot order: virtual display -> virtual audio -> OBS -> pipeline.
# Audio is the usual failure point on headless VMs, so the null sink is
# created and made the default BEFORE anything captures.
set -euo pipefail

DISPLAY_NUM="${DISPLAY:-:99}"
RESOLUTION="${RESOLUTION:-1920x1080x24}"

echo "[entrypoint] starting Xvfb on ${DISPLAY_NUM} (${RESOLUTION})"
Xvfb "$DISPLAY_NUM" -screen 0 "$RESOLUTION" -ac +extension RANDR >/tmp/xvfb.log 2>&1 &
sleep 1

echo "[entrypoint] starting PulseAudio with a virtual sink"
pulseaudio --start --exit-idle-time=-1 || true
pactl load-module module-null-sink sink_name=virtual_sink \
    sink_properties=device.description=virtual_sink >/dev/null || true
pactl set-default-sink virtual_sink || true

if [[ "${SKIP_OBS:-0}" != "1" ]]; then
  echo "[entrypoint] starting OBS Studio (obs-websocket on ${OBS_PORT:-4455})"
  obs --minimize-to-tray --disable-missing-hw-check >/tmp/obs.log 2>&1 &
  # wait for the websocket to accept connections
  for _ in $(seq 1 30); do
    if python3 - <<'PY' >/dev/null 2>&1
import os, socket
s = socket.socket(); s.settimeout(1)
s.connect((os.getenv("OBS_HOST", "127.0.0.1"), int(os.getenv("OBS_PORT", "4455"))))
PY
    then
      echo "[entrypoint] obs-websocket is up"
      break
    fi
    sleep 1
  done
fi

exec python3 run_job.py "$@"
