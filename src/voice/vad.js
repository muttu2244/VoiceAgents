// Microphone amplitude meter + voice-activity detection (endpointing and
// barge-in).
//
// Barge-in is the tricky part: while the agent talks, the microphone hears the
// agent's own loudspeakers. A fixed loudness threshold cannot tell that echo
// apart from a person interrupting, which is why a reply used to be cancelled
// right after its first word. Instead, while the agent speaks we continuously
// learn the actual echo level in the room and only treat something as an
// interruption when it is decisively louder than that echo for a sustained
// stretch (~200ms). Headphones make it instant; loudspeakers need a firm voice.

export async function createVad({
  onLevel,
  onSpeechStart,
  onSpeechEnd,
  silenceMs = 900,
  threshold = 0.02,
  endpointing = true,
  bargeGate = false,
} = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  })

  const AudioCtx = window.AudioContext || window.webkitAudioContext
  const ctx = new AudioCtx()
  const source = ctx.createMediaStreamSource(stream)
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 1024
  analyser.smoothingTimeConstant = 0.2
  source.connect(analyser)

  const buffer = new Float32Array(analyser.fftSize)
  let noiseFloor = 0.004
  let speaking = false
  let hotFrames = 0
  let quietSince = null
  let raf = 0
  let lastLevelAt = 0
  let stopped = false
  let config = { silenceMs, threshold, endpointing, bargeGate }

  // Barge-in state.
  let echoFloor = 0
  let gateOnAt = 0
  let loudStreak = 0

  const BARGE_WARMUP_MS = 400 // let the agent's voice establish the echo level
  const BARGE_STREAK_FRAMES = 10 // ≈200ms of sustained loudness
  const BARGE_ECHO_FACTOR = 2.5 // must be this much louder than the echo

  const resetBarge = () => {
    echoFloor = 0
    loudStreak = 0
    gateOnAt = performance.now()
  }

  const loop = () => {
    if (stopped) return
    analyser.getFloatTimeDomainData(buffer)
    let sum = 0
    for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i]
    const rms = Math.sqrt(sum / buffer.length)

    const now = performance.now()
    if (now - lastLevelAt > 50) {
      lastLevelAt = now
      if (onLevel) onLevel(Math.min(1, rms * 9))
    }

    if (config.bargeGate) {
      // --- the agent is speaking: only look for a genuine interruption -------
      const bargeLevel = Math.max(echoFloor * BARGE_ECHO_FACTOR, config.threshold * 2, 0.02)
      const warmedUp = now - gateOnAt >= BARGE_WARMUP_MS

      if (warmedUp && rms >= bargeLevel) {
        loudStreak += 1
      } else {
        loudStreak = Math.max(0, loudStreak - 2)
        // Learn the echo level only from frames that are NOT candidate
        // interruptions, otherwise a real voice would raise its own bar.
        echoFloor = rms > echoFloor ? rms : echoFloor * 0.995 + rms * 0.005
      }

      if (loudStreak >= BARGE_STREAK_FRAMES) {
        loudStreak = 0
        speaking = false
        quietSince = null
        if (onSpeechStart) onSpeechStart()
      }

      raf = window.requestAnimationFrame(loop)
      return
    }

    // --- the agent is silent: normal turn detection -------------------------
    if (!speaking) noiseFloor = noiseFloor * 0.995 + rms * 0.005
    const gate = Math.max(noiseFloor * 3, config.threshold)

    if (rms >= gate) {
      hotFrames += 1
      quietSince = null
      if (!speaking && hotFrames >= 2) {
        speaking = true
        if (onSpeechStart) onSpeechStart()
      }
    } else if (speaking) {
      hotFrames = 0
      if (quietSince == null) quietSince = now
      if (config.endpointing && now - quietSince >= config.silenceMs) {
        speaking = false
        quietSince = null
        if (onSpeechEnd) onSpeechEnd()
      }
    } else {
      hotFrames = 0
    }

    raf = window.requestAnimationFrame(loop)
  }

  raf = window.requestAnimationFrame(loop)

  return {
    // The microphone stream is shared with the Deepgram recognizer so the
    // browser does not open the device twice.
    stream,
    update(patch) {
      const wasGated = config.bargeGate
      config = { ...config, ...patch }
      if (config.bargeGate && !wasGated) {
        speaking = false
        quietSince = null
        hotFrames = 0
        resetBarge()
      } else if (!config.bargeGate && wasGated) {
        loudStreak = 0
        echoFloor = 0
      }
    },
    isSpeaking() {
      return speaking
    },
    stop() {
      stopped = true
      window.cancelAnimationFrame(raf)
      stream.getTracks().forEach((t) => t.stop())
      if (ctx.state !== 'closed') ctx.close().catch(() => {})
    },
  }
}
