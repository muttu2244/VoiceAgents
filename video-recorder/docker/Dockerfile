# Phase 1: reproducible recording environment.
# Ubuntu + Xvfb (virtual display) + PulseAudio (virtual sink) + OBS + Chromium.
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive \
    DISPLAY=:99 \
    RESOLUTION=1920x1080x24 \
    PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
        xvfb x11-utils xdotool \
        pulseaudio pulseaudio-utils \
        ffmpeg obs-studio \
        python3 python3-pip python3-venv ca-certificates curl \
        fonts-liberation fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip3 install --no-cache-dir --break-system-packages -r requirements.txt \
    && python3 -m playwright install --with-deps chromium

COPY recorder/ ./recorder/
COPY run_job.py mcp_server.py docker/ ./

# Ship a minimal scene collection (full-screen XHSHM capture + desktop audio).
COPY docker/obs-config/ /root/.config/obs-studio/

RUN mkdir -p /app/recordings

COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

ENTRYPOINT ["/entrypoint.sh"]
CMD ["--simulate"]
