// Speech-to-text (Web Speech API) and text-to-speech (speechSynthesis) helpers.
// An optional Deepgram engine sits behind the same functions, so callers pass
// `provider: 'deepgram'` and nothing else changes.

import {
  cancelDeepgramSpeech,
  createDeepgramRecognizer,
  deepgramConfigured,
  deepgramSpeak,
  deepgramSpeaking,
} from './deepgram.js'
import { createWhisperRecognizer, whisperConfigured, whisperSupported } from './whisper.js'
import { logPush, snippet, splitSentences } from './speechShared.js'

export { onSpeechLog, speechLog } from './speechShared.js'

const SpeechRecognitionCtor =
  typeof window !== 'undefined'
    ? window.SpeechRecognition || window.webkitSpeechRecognition
    : undefined

export function sttSupported(provider = 'browser', apiKey) {
  if (provider === 'deepgram') return deepgramConfigured()
  if (provider === 'whisper') return whisperConfigured(apiKey) && whisperSupported()
  return Boolean(SpeechRecognitionCtor)
}

export function ttsSupported(provider = 'browser') {
  if (provider === 'deepgram') return deepgramConfigured()
  // Whisper is speech-to-text only; its replies use the browser voice.
  return typeof window !== 'undefined' && 'speechSynthesis' in window
}

export function ttsVoices() {
  if (!ttsSupported()) return []
  return window.speechSynthesis.getVoices()
}

/** Subscribe to speechSynthesis voice-list changes (it loads async in Chrome). */
export function onVoicesChanged(cb) {
  if (!ttsSupported()) return () => {}
  const handler = () => cb(ttsVoices())
  handler()
  window.speechSynthesis.addEventListener('voiceschanged', handler)
  return () => window.speechSynthesis.removeEventListener('voiceschanged', handler)
}

/**
 * Creates a continuous recognizer.
 * Emits `onTranscript({ committed, interim })` where `committed` is the text
 * finalized since the last reset() and `interim` is the in-flight hypothesis.
 */
export function createRecognizer({ provider = 'browser', ...options }) {
  if (provider === 'deepgram') return createDeepgramRecognizer(options)
  if (provider === 'whisper') return createWhisperRecognizer(options)
  const { lang, onTranscript, onEnd, onError } = options
  if (!SpeechRecognitionCtor) return null
  const rec = new SpeechRecognitionCtor()
  rec.lang = lang
  rec.continuous = true
  rec.interimResults = true
  rec.maxAlternatives = 1

  let committed = ''
  let interim = ''

  rec.onresult = (event) => {
    let finalDelta = ''
    let live = ''
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i]
      const text = res[0]?.transcript ?? ''
      if (res.isFinal) finalDelta += text
      else live += text
    }
    if (finalDelta) {
      const trimmed = finalDelta.trim()
      if (trimmed) committed = `${committed} ${trimmed}`.trim()
      interim = ''
    }
    if (live) interim = live
    if (onTranscript) onTranscript({ committed, interim })
  }

  rec.onerror = (event) => onError && onError(event.error, event.message)
  rec.onend = () => onEnd && onEnd()

  return {
    start() {
      try {
        rec.start()
      } catch {
        /* already started */
      }
    },
    stop() {
      try {
        rec.stop()
      } catch {
        /* not started */
      }
    },
    reset() {
      committed = ''
      interim = ''
      if (onTranscript) onTranscript({ committed, interim })
    },
    dispose() {
      rec.onresult = null
      rec.onerror = null
      rec.onend = null
      try {
        rec.abort()
      } catch {
        /* ignore */
      }
    },
  }
}

// Handle for the utterance currently being spoken; lets barge-in cancel it
// and still settle the caller's promise.
let activeHandle = null

export function isSpeaking() {
  return Boolean(activeHandle) || deepgramSpeaking()
}

/** Cancels in-flight speech (barge-in / session end). Always settles the promise. */
export function cancelSpeech(reason = 'cancelled') {
  cancelDeepgramSpeech(reason)
  if (!ttsSupported()) return
  const handle = activeHandle
  if (handle) {
    handle.cancelled = true
    handle.cancelReason = reason
  }
  if (handle) logPush('cancel', reason)
  try {
    window.speechSynthesis.cancel()
  } catch {
    /* ignore */
  }
  if (handle) window.setTimeout(() => handle.finish(false, true), 250)
}

/**
 * Speaks text sentence by sentence so long replies never stall.
 * Resolves { firstAudioMs, completed, cancelled, skipped }.
 */
export function speakText(text, { provider = 'browser', ...options } = {}) {
  if (provider === 'deepgram') return deepgramSpeak(text, options)
  const { voiceURI, lang, rate, pitch, onState } = options
  const parts = splitSentences(text)
  if (!ttsSupported() || parts.length === 0) {
    return Promise.resolve({
      firstAudioMs: null,
      completed: true,
      cancelled: false,
      skipped: !ttsSupported(),
    })
  }

  logPush(
    'say',
    `${parts.length} chunk(s) — "${snippet(text)}"`,
  )

  const synth = window.speechSynthesis
  const voices = synth.getVoices()
  const voice =
    (voiceURI && voices.find((v) => v.voiceURI === voiceURI)) ||
    voices.find((v) => v.lang === lang) ||
    voices.find((v) => v.lang?.startsWith(String(lang || 'en').slice(0, 2))) ||
    voices[0] ||
    null

  return new Promise((resolve) => {
    const t0 = performance.now()
    let idx = 0
    let firstAudioMs = null
    let settled = false
    const handle = {
      cancelled: false,
      cancelReason: '',
      finish(completed, cancelled) {
        if (settled) return
        settled = true
        if (activeHandle === handle) activeHandle = null
        if (onState) onState('idle')
        logPush(
          cancelled ? 'stopped' : 'done',
          cancelled
            ? `after ${idx} of ${parts.length} chunk(s) — ${handle.cancelReason || 'unknown reason'}`
            : `${parts.length} chunk(s) spoken`,
        )
        resolve({ firstAudioMs, completed, cancelled, skipped: false })
      },
    }
    activeHandle = handle

    // Chrome occasionally swallows an utterance without firing 'end', which
    // would leave the session stuck in "speaking" forever. This watchdog moves
    // the queue along after a generous estimate of the chunk's duration.
    let chunkTimer = null
    const clearChunkTimer = () => {
      if (chunkTimer != null) {
        window.clearTimeout(chunkTimer)
        chunkTimer = null
      }
    }

    const speakNext = () => {
      clearChunkTimer()
      if (settled) return
      if (handle.cancelled) return handle.finish(false, true)
      if (idx >= parts.length) return handle.finish(true, false)
      const u = new SpeechSynthesisUtterance(parts[idx])
      if (voice) u.voice = voice
      u.lang = voice?.lang || lang || 'en-US'
      u.rate = rate ?? 1
      u.pitch = pitch ?? 1
      u.onstart = () => {
        logPush('start', `${idx + 1}/${parts.length} "${snippet(parts[idx], 55)}"`)
        if (firstAudioMs == null) {
          firstAudioMs = Math.round(performance.now() - t0)
        }
        if (onState) onState('speaking')
        // Chrome occasionally suspends the synthesis queue; resume() on every
        // utterance start keeps long replies from stalling after one chunk.
        try {
          synth.resume()
        } catch {
          /* ignore */
        }
      }
      // Set by the watchdog so its own synth.cancel() does not advance the
      // queue a second time when Chrome fires 'end' for the flushed chunk.
      let skippedByWatchdog = false
      u.onend = () => {
        clearChunkTimer()
        if (skippedByWatchdog) return
        if (handle.cancelled || settled) return handle.finish(false, true)
        idx += 1
        speakNext()
      }
      u.onerror = (event) => {
        clearChunkTimer()
        logPush('error', `${event?.error || 'unknown'} on chunk ${idx + 1}`)
        if (handle.cancelled || settled) return handle.finish(false, true)
        idx += 1
        speakNext()
      }
      synth.speak(u)

      const words = parts[idx].split(/\s+/).filter(Boolean).length
      const budget = Math.round((words * 420) / (rate || 1)) + 3000
      chunkTimer = window.setTimeout(() => {
        chunkTimer = null
        if (settled || handle.cancelled) return
        logPush('watchdog', `chunk ${idx + 1} never signalled end — flushing`)
        skippedByWatchdog = true
        try {
          synth.cancel()
        } catch {
          /* ignore */
        }
        idx += 1
        window.setTimeout(speakNext, 60)
      }, budget)
    }

    try {
      synth.cancel()
    } catch {
      /* ignore */
    }
    // Let the cancel flush before queueing fresh utterances.
    window.setTimeout(speakNext, 60)
  })
}
