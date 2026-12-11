// Groq Whisper engine: speech-to-text that takes a finished piece of audio per
// request, not a live stream. It records one turn with MediaRecorder, sends the
// file to Groq's OpenAI-compatible transcription endpoint, and adds the text to
// the same transcript buffer the other engines fill.
//
// Unlike Nova-3 there is no interim text and no live stream. A turn is
// transcribed when the VAD decides your turn ended, which adds a short wait
// before the agent answers. In return, one turn costs one request, which suits
// the free plan's request limits.
//
// The key comes from .env as VITE_GROQ_API_KEY, or from the Settings field.
// Vite inlines the .env value into the browser bundle, so that is a local-demo
// key, not a production secret.

import { logPush, snippet } from './speechShared.js'

const GROQ_URL = 'https://api.groq.com/openai/v1/audio/transcriptions'
const ENV_KEY = String(import.meta.env?.VITE_GROQ_API_KEY || '').trim()

// A recording shorter than this (or smaller than the file header) holds only a
// click. Skipping it saves a request from the day's allowance.
const MIN_SECONDS = 0.35
const MIN_BYTES = 1200

export const WHISPER_MODELS = [
  { id: 'whisper-large-v3-turbo', label: 'Whisper Large v3 Turbo — fastest, about $0.04/hr' },
  { id: 'whisper-large-v3', label: 'Whisper Large v3 — best accuracy, about $0.11/hr' },
]

export const DEFAULT_WHISPER_MODEL = 'whisper-large-v3-turbo'

export function whisperConfigured(key) {
  return Boolean(String(key || ENV_KEY).trim())
}

export function whisperSupported() {
  return (
    typeof window !== 'undefined' &&
    typeof window.MediaRecorder !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  )
}

function pickMime() {
  const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
  for (const type of types) {
    try {
      if (MediaRecorder.isTypeSupported(type)) return type
    } catch {
      /* unsupported probe */
    }
  }
  return ''
}

/**
 * Creates the Whisper recognizer. It emits the same shape as the other
 * engines: onTranscript({ committed, interim }).
 *
 * Extra methods used by the session loop:
 *   setArmed(on)  record only while the user's turn is open
 *   flush()       stop, transcribe, and resolve with the full text
 */
export function createWhisperRecognizer({
  lang = 'en-US',
  stream,
  onTranscript,
  onError,
  apiKey,
  model = DEFAULT_WHISPER_MODEL,
}) {
  const key = String(apiKey || ENV_KEY).trim()
  if (!key) return null
  if (!stream) throw new Error('Groq Whisper needs the microphone stream from the VAD.')
  if (!whisperSupported()) {
    throw new Error('This browser cannot record audio (no MediaRecorder).')
  }

  const mimeType = pickMime()
  let committed = ''
  let interim = ''
  let recorder = null
  let parts = []
  let onStopped = null
  let startedAt = 0
  let audioSeconds = 0
  let disposed = false
  let busy = false

  const emit = () => onTranscript?.({ committed, interim })

  const startRecorder = () => {
    if (disposed || recorder) return
    try {
      recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType, audioBitsPerSecond: 32000 } : undefined,
      )
    } catch (err) {
      onError?.(`Could not start the recorder: ${err?.message || 'unknown error'}`)
      return
    }
    parts = []
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) parts.push(event.data)
    }
    recorder.onstop = () => {
      const blob = new Blob(parts, { type: mimeType || parts[0]?.type || 'audio/webm' })
      const seconds = Math.max(0, (performance.now() - startedAt) / 1000)
      parts = []
      recorder = null
      audioSeconds += seconds
      const done = onStopped
      onStopped = null
      if (done) done({ blob, seconds })
    }
    try {
      recorder.start()
      startedAt = performance.now()
    } catch (err) {
      recorder = null
      onError?.(`Could not start the recorder: ${err?.message || 'unknown error'}`)
    }
  }

  /** Stops the recorder and resolves with its audio and length, if any. */
  const stopRecorder = () =>
    new Promise((resolve) => {
      const active = recorder
      if (!active || active.state === 'inactive') {
        resolve(null)
        return
      }
      onStopped = resolve
      try {
        active.stop()
      } catch {
        onStopped = null
        resolve(null)
      }
    })

  const transcribe = async (blob) => {
    const form = new FormData()
    const name = blob.type.includes('mp4') ? 'turn.mp4' : 'turn.webm'
    form.append('file', blob, name)
    form.append('model', model)
    form.append('response_format', 'json')
    // Groq expects a bare language code such as "en", not "en-US".
    const code = String(lang || '').split('-')[0]
    if (code) form.append('language', code)

    const res = await fetch(GROQ_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      let detail = body.slice(0, 180)
      try {
        detail = JSON.parse(body)?.error?.message || detail
      } catch {
        /* plain-text error body */
      }
      if (res.status === 401) throw new Error('Groq refused the key. Check the Groq API key.')
      if (res.status === 429) throw new Error('Groq rate limit hit. Wait a minute and retry.')
      throw new Error(`Groq Whisper ${res.status}: ${detail || res.statusText}`)
    }
    const data = await res.json()
    return String(data?.text || '').replace(/\s+/g, ' ').trim()
  }

  return {
    start() {
      if (disposed) return
      startRecorder()
    },
    stop() {
      stopRecorder()
    },
    reset() {
      committed = ''
      interim = ''
      emit()
    },
    /** Records only while the user's turn is open. */
    setArmed(on) {
      if (disposed) return
      if (on) {
        startRecorder()
      } else if (recorder) {
        // Audio from the agent's own reply is not ours to transcribe.
        stopRecorder()
      }
    },
    /** Transcribes the current turn and resolves with the full text. */
    async flush() {
      if (busy || disposed) return committed
      busy = true
      const recorded = await stopRecorder()
      const blob = recorded?.blob
      if (!blob || recorded.seconds < MIN_SECONDS || blob.size < MIN_BYTES) {
        interim = ''
        emit()
        busy = false
        return committed
      }
      interim = 'transcribing…'
      emit()
      try {
        const text = await transcribe(blob)
        if (text) committed = `${committed} ${text}`.trim()
        logPush(
          'stt',
          text ? `Groq ${model} — "${snippet(text, 60)}"` : `Groq ${model} — no words heard`,
        )
      } catch (err) {
        logPush('error', err?.message || 'Groq Whisper request failed')
        onError?.(err?.message || 'Groq Whisper request failed')
      }
      interim = ''
      emit()
      busy = false
      return committed
    },
    /** Seconds of audio sent to Groq since the last call. */
    takeAudioSeconds() {
      const seconds = audioSeconds
      audioSeconds = 0
      return Math.round(seconds * 10) / 10
    },
    dispose() {
      disposed = true
      const active = recorder
      recorder = null
      if (active && active.state !== 'inactive') {
        try {
          active.onstop = null
          active.stop()
        } catch {
          /* ignore */
        }
      }
      parts = []
    },
  }
}
