// Deepgram engine: live speech-to-text over a WebSocket and Aura text-to-speech
// over REST. Both hide behind the same interface as the browser speech module,
// so the session loop does not care which engine is selected.
//
// The key comes from .env as VITE_DEEPGRAM_API_KEY. Vite inlines that value into
// the browser bundle, so it is a local-demo key, not a production secret.

import { logPush, snippet, splitSentences } from './speechShared.js'

const KEY = String(import.meta.env?.VITE_DEEPGRAM_API_KEY || '').trim()

const LISTEN_URL = 'wss://api.deepgram.com/v1/listen'
const SPEAK_URL = 'https://api.deepgram.com/v1/speak'
const STT_MODEL = 'nova-3'
const MAX_CHARS = 2000
const CHUNK_TIMEOUT_MS = 15000

export const DEEPGRAM_VOICES = [
  { id: 'aura-2-thalia-en', label: 'Thalia · Aura-2, US female' },
  { id: 'aura-2-andromeda-en', label: 'Andromeda · Aura-2, US female' },
  { id: 'aura-2-apollo-en', label: 'Apollo · Aura-2, US male' },
  { id: 'aura-2-arcas-en', label: 'Arcas · Aura-2, US male' },
  { id: 'aura-2-athena-en', label: 'Athena · Aura-2, US female' },
  { id: 'aura-2-hera-en', label: 'Hera · Aura-2, US female' },
  { id: 'aura-asteria-en', label: 'Asteria · Aura-1, US female' },
  { id: 'aura-luna-en', label: 'Luna · Aura-1, US female' },
  { id: 'aura-stella-en', label: 'Stella · Aura-1, US female' },
  { id: 'aura-orion-en', label: 'Orion · Aura-1, US male' },
]

export const DEFAULT_DEEPGRAM_VOICE = 'aura-2-thalia-en'

export function deepgramConfigured() {
  return Boolean(KEY)
}

function languageTag(lang) {
  const value = String(lang || 'en-US').trim()
  return value || 'en-US'
}

/* ------------------------------------------------------------------ STT */

/**
 * Creates a live recognizer. Audio comes from the already-open microphone
 * stream (the VAD owns it), is converted to 16-bit PCM at 16 kHz by a worklet,
 * and is streamed to Deepgram.
 *
 * Emits the same shape as the browser recognizer:
 *   onTranscript({ committed, interim })
 */
export function createDeepgramRecognizer({
  lang = 'en-US',
  stream,
  onTranscript,
  onError,
}) {
  if (!KEY) return null
  if (!stream) throw new Error('Deepgram needs the microphone stream from the VAD.')

  let committed = ''
  let interim = ''
  let ws = null
  let ctx = null
  let source = null
  let node = null
  let sink = null
  let keepAlive = 0
  let retryTimer = null
  let retryMs = 500
  let active = false
  let closing = false
  let openedOnce = false
  // Deepgram bills speech-to-text by the second of audio it receives. This
  // counts the PCM actually sent, so the UI can show what a turn cost.
  let audioSeconds = 0

  const emit = () => {
    if (onTranscript) onTranscript({ committed, interim })
  }

  const url = () => {
    const params = new URLSearchParams({
      model: STT_MODEL,
      language: languageTag(lang),
      encoding: 'linear16',
      sample_rate: '16000',
      channels: '1',
      interim_results: 'true',
      smart_format: 'true',
      punctuate: 'true',
      // Finalize words quickly; the VAD still decides when a turn ends.
      endpointing: '300',
      vad_events: 'false',
    })
    return `${LISTEN_URL}?${params.toString()}`
  }

  const connect = () => {
    if (!active || closing) return
    try {
      // Browsers cannot set an Authorization header on a WebSocket, so
      // Deepgram accepts the key as a subprotocol: ['token', KEY].
      ws = new WebSocket(url(), ['token', KEY])
    } catch (err) {
      onError?.(err?.message || 'Deepgram WebSocket could not open.')
      return
    }

    ws.onopen = () => {
      openedOnce = true
      retryMs = 500
      logPush('stt', `Deepgram live (${STT_MODEL}, ${languageTag(lang)})`)
      window.clearInterval(keepAlive)
      keepAlive = window.setInterval(() => {
        try {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'KeepAlive' }))
          }
        } catch {
          /* socket already gone */
        }
      }, 8000)
    }

    ws.onmessage = (event) => {
      let data
      try {
        data = JSON.parse(event.data)
      } catch {
        return
      }
      if (data.type === 'Error') {
        logPush('error', `Deepgram: ${data.message || data.description || 'unknown error'}`)
        return
      }
      if (data.type !== 'Results') return
      const text = String(data.channel?.alternatives?.[0]?.transcript || '').trim()
      if (data.is_final) {
        if (text) committed = `${committed} ${text}`.trim()
        interim = ''
        emit()
      } else if (text) {
        interim = text
        emit()
      }
    }

    ws.onerror = () => {
      // onclose always follows and owns the retry, so nothing is done here.
    }

    ws.onclose = () => {
      window.clearInterval(keepAlive)
      ws = null
      if (!active || closing) return
      if (!openedOnce) {
        onError?.(
          'Deepgram refused the connection. Check that VITE_DEEPGRAM_API_KEY is valid and that the app was restarted after you added it.',
        )
        closing = true
        return
      }
      // The socket expires after a stretch with no audio (for example while the
      // agent speaks). Reconnect quietly and keep the same transcript buffer.
      logPush('stt', `Deepgram socket closed — reconnecting in ${retryMs}ms`)
      retryTimer = window.setTimeout(() => {
        retryTimer = null
        connect()
      }, retryMs)
      retryMs = Math.min(retryMs * 2, 4000)
    }
  }

  const openAudio = async () => {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) throw new Error('This browser has no AudioContext.')
    if (!('audioWorklet' in AudioCtx.prototype)) {
      throw new Error('This browser has no AudioWorklet. Use a recent Chrome or Edge.')
    }
    ctx = new AudioCtx({ sampleRate: 16000 })
    await ctx.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url))
    source = ctx.createMediaStreamSource(stream)
    node = new AudioWorkletNode(ctx, 'pcm-tap')
    node.port.onmessage = (event) => {
      try {
        if (ws?.readyState === WebSocket.OPEN) {
          ws.send(event.data)
          // 16-bit mono samples at 16 kHz: bytes / 2 / 16000 is seconds.
          audioSeconds += event.data.byteLength / 32000
        }
      } catch {
        /* socket closed between the check and the send */
      }
    }
    source.connect(node)
    // A worklet node only pulls audio when it reaches the destination. This
    // gain node is silent, so nothing is played back into the room.
    sink = ctx.createGain()
    sink.gain.value = 0
    node.connect(sink)
    sink.connect(ctx.destination)
  }

  const stopAll = () => {
    active = false
    window.clearInterval(keepAlive)
    if (retryTimer != null) {
      window.clearTimeout(retryTimer)
      retryTimer = null
    }
    if (ws) {
      const socket = ws
      ws = null
      try {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'CloseStream' }))
        }
      } catch {
        /* already closing */
      }
      try {
        socket.close()
      } catch {
        /* ignore */
      }
    }
  }

  return {
    async start() {
      if (active) return
      active = true
      closing = false
      try {
        await openAudio()
      } catch (err) {
        active = false
        onError?.(err?.message || 'Deepgram could not read the microphone.')
        return
      }
      connect()
    },
    stop() {
      stopAll()
    },
    reset() {
      committed = ''
      interim = ''
      emit()
    },
    /** Seconds of microphone audio sent since the last call. */
    takeAudioSeconds() {
      const seconds = audioSeconds
      audioSeconds = 0
      return Math.round(seconds * 10) / 10
    },
    dispose() {
      closing = true
      stopAll()
      try {
        node?.port && (node.port.onmessage = null)
        source?.disconnect()
        node?.disconnect()
        sink?.disconnect()
      } catch {
        /* ignore */
      }
      if (ctx && ctx.state !== 'closed') ctx.close().catch(() => {})
      ctx = null
      node = null
      source = null
      sink = null
    },
  }
}

/* ------------------------------------------------------------------ TTS */

let activeDg = null

export function deepgramSpeaking() {
  return Boolean(activeDg)
}

export function cancelDeepgramSpeech(reason = 'cancelled') {
  const handle = activeDg
  if (!handle) return
  handle.cancelled = true
  handle.reason = reason
  logPush('cancel', `deepgram — ${reason}`)
  try {
    handle.abort?.abort()
  } catch {
    /* ignore */
  }
  const audio = handle.audio
  if (audio) {
    try {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    } catch {
      /* ignore */
    }
  }
  handle.finish(false, true)
}

async function fetchSpeech(text, model) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), CHUNK_TIMEOUT_MS)
  try {
    const res = await fetch(`${SPEAK_URL}?model=${encodeURIComponent(model)}`, {
      method: 'POST',
      headers: {
        Authorization: `Token ${KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text }),
      signal: controller.signal,
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`Deepgram TTS ${res.status}: ${body.slice(0, 160) || res.statusText}`)
    }
    return await res.blob()
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Speaks text sentence by sentence through Deepgram Aura. Resolves with the
 * same shape as the browser engine:
 * { firstAudioMs, completed, cancelled, skipped }.
 */
export function deepgramSpeak(text, { model = DEFAULT_DEEPGRAM_VOICE, onState } = {}) {
  const parts = splitSentences(text)
  if (!KEY || parts.length === 0) {
    return Promise.resolve({
      firstAudioMs: null,
      completed: true,
      cancelled: false,
      skipped: !KEY,
    })
  }

  logPush('say', `${parts.length} chunk(s) via Deepgram — "${snippet(text)}"`)

  return new Promise((resolve) => {
    const t0 = performance.now()
    let idx = 0
    let firstAudioMs = null
    let settled = false
    // Aura bills by the character, so count the text actually synthesized.
    let chars = 0

    const handle = {
      cancelled: false,
      reason: '',
      audio: null,
      abort: null,
      finish(completed, cancelled) {
        if (settled) return
        settled = true
        if (activeDg === handle) activeDg = null
        if (onState) onState('idle')
        logPush(
          cancelled ? 'stopped' : 'done',
          cancelled
            ? `after ${idx} of ${parts.length} chunk(s) — ${handle.reason || 'unknown reason'}`
            : `${parts.length} chunk(s) spoken`,
        )
        resolve({ firstAudioMs, completed, cancelled, skipped: false, chars })
      },
    }
    activeDg = handle

    const next = async () => {
      if (settled) return
      if (handle.cancelled) return handle.finish(false, true)
      if (idx >= parts.length) return handle.finish(true, false)

      const chunk = parts[idx].slice(0, MAX_CHARS)
      const controller = new AbortController()
      handle.abort = controller
      let blob
      try {
        blob = await fetchSpeech(chunk, model)
      } catch (err) {
        if (handle.cancelled) return handle.finish(false, true)
        logPush('error', err?.message || 'Deepgram TTS request failed')
        idx += 1
        next()
        return
      }
      if (settled || handle.cancelled) return handle.finish(false, true)
      chars += chunk.length

      const url = URL.createObjectURL(blob)
      const audio = new Audio(url)
      handle.audio = audio
      audio.onended = () => {
        URL.revokeObjectURL(url)
        if (settled || handle.cancelled) return
        idx += 1
        next()
      }
      audio.onerror = () => {
        URL.revokeObjectURL(url)
        logPush('error', 'Deepgram audio could not be played')
        idx += 1
        next()
      }
      try {
        await audio.play()
      } catch (err) {
        URL.revokeObjectURL(url)
        if (handle.cancelled) return handle.finish(false, true)
        logPush('error', `Deepgram playback blocked — ${err?.message || 'autoplay policy'}`)
        idx += 1
        next()
        return
      }
      if (firstAudioMs == null) {
        firstAudioMs = Math.round(performance.now() - t0)
      }
      if (onState) onState('speaking')
      logPush('start', `${idx + 1}/${parts.length} "${snippet(chunk, 55)}"`)
    }

    next()
  })
}
