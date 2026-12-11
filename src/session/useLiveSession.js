import { useCallback, useEffect, useRef, useState } from 'react'
import { createVad } from '../voice/vad.js'
import {
  createRecognizer,
  sttSupported,
  speakText,
  cancelSpeech,
  isSpeaking,
} from '../voice/speech.js'
import { respondAgent } from '../agent/brain.js'

const uid = () => Math.random().toString(36).slice(2, 9)

/** The speech engine named in the settings. */
function engineOf(voice) {
  if (voice?.engine === 'deepgram') return 'deepgram'
  if (voice?.engine === 'whisper') return 'whisper'
  return 'browser'
}

/**
 * Drives one live voice session.
 * config comes from the playground panel and is read through a ref so the
 * turn loop always runs against the latest settings without reconnecting.
 */
export function useLiveSession(config) {
  const cfgRef = useRef(config)
  cfgRef.current = config

  const [status, setStatus] = useState('idle') // idle | starting | listening | thinking | speaking
  const statusRef = useRef(status)
  statusRef.current = status
  const [messages, setMessages] = useState([])
  const [interim, setInterim] = useState('')
  const [micLevel, setMicLevel] = useState(0)
  const [error, setError] = useState(null)

  const sessionOnRef = useRef(false)
  const busyRef = useRef(false)
  const pendingRef = useRef('')
  const committedRef = useRef('')
  const messagesRef = useRef([])
  const vadRef = useRef(null)
  const recRef = useRef(null)
  // When the current spoken reply started. Barge-in is ignored for a short
  // opening window: the agent's first word reaches the mic before the echo
  // gate can settle, and cancelling there is what left only one word audible.
  const speechAtRef = useRef(0)

  const addMsg = useCallback((m) => {
    messagesRef.current = [...messagesRef.current, m]
    setMessages(messagesRef.current)
    return m
  }, [])

  const patchMsg = useCallback((id, patch) => {
    messagesRef.current = messagesRef.current.map((m) =>
      m.id === id ? { ...m, meta: { ...m.meta, ...patch } } : m,
    )
    setMessages(messagesRef.current)
  }, [])

  // Deepgram bills speech-to-text by the second. The recognizer hands over the
  // audio it sent since the last turn, and the user bubble shows that number.
  const takeSttUsage = useCallback(() => {
    const seconds = recRef.current?.takeAudioSeconds?.()
    if (!seconds) return undefined
    const label = engineOf(cfgRef.current.voice) === 'whisper' ? 'Groq' : 'Deepgram'
    return { usage: { sttSeconds: seconds, sttLabel: label } }
  }, [])

  const runTurn = useCallback(
    async (text) => {
      const cfg = cfgRef.current
      const extra = String(cfg.instructions || '').trim()
      const persona = {
        ...cfg.persona,
        instructions: extra
          ? `${cfg.persona.instructions}\nAdditional instructions:\n${extra}`
          : cfg.persona.instructions,
      }
      if (!sessionOnRef.current) {
        addMsg({ id: uid(), role: 'user', text })
        const t0 = performance.now()
        busyRef.current = true
        setStatus('thinking')
        const msgObject = addMsg({
          id: uid(),
          role: 'agent',
          text: '…',
          meta: { pending: true },
        })
        try {
          const res = await respondAgent({
            messages: messagesRef.current.filter((m) => m.id !== msgObject.id),
            persona,
            config: cfg,
          })
          patchMsg(msgObject.id, {
            text: res.text,
            greeting: false,
            pending: false,
            tool: res.tool || null,
            brain: res.meta?.brain || 'local',
            totalMs: Math.round(performance.now() - t0),
          })
        } catch (err) {
          patchMsg(msgObject.id, { text: `API error: ${err.message}`, greeting: false, pending: false })
        } finally {
          busyRef.current = false
          setStatus('idle')
        }
        return
      }

      if (busyRef.current) {
        pendingRef.current = pendingRef.current ? `${pendingRef.current} ${text}` : text
        return
      }
      busyRef.current = true
      addMsg({ id: uid(), role: 'user', text, meta: takeSttUsage() })
      const t0 = performance.now()
      setStatus('thinking')
      let agentMsg = null
      let speech = null
      try {
        const res = await respondAgent({
          messages: messagesRef.current,
          persona,
          config: cfg,
        })
        agentMsg = addMsg({
          id: uid(),
          role: 'agent',
          text: res.text,
          meta: {
            greeting: false,
            tool: res.tool || null,
            brain: res.meta?.brain || 'local',
            thinkingMs: res.meta?.thinkingMs ?? null,
          },
        })
        setStatus('speaking')
        startSpeakingGate()
        speech = await speakText(res.text, {
          provider: cfg.voice?.engine === 'deepgram' ? 'deepgram' : 'browser',
          model: cfg.voice?.dgModel,
          voiceURI: cfg.voice?.uri,
          lang: cfg.voice?.lang || 'en-US',
          rate: cfg.voice?.rate ?? 1,
          pitch: cfg.voice?.pitch ?? 1,
        })
        endSpeakingGate()
        patchMsg(agentMsg.id, {
          firstAudioMs: speech.firstAudioMs,
          totalMs: Math.round(performance.now() - t0),
          interrupted: Boolean(speech.cancelled),
          usage: {
            tokens: res.meta?.usage || null,
            ttsChars: Number(speech.chars) || 0,
          },
        })
      } catch (err) {
        addMsg({
          id: uid(),
          role: 'agent',
          text: `API error: ${err.message}`,
          meta: { error: true },
        })
      } finally {
        busyRef.current = false
        if (sessionOnRef.current) {
          setStatus('listening')
          // Words spoken over the agent belong to the next turn — do not wipe
          // them along with the recognition buffer.
          const heardDuringSpeech = committedRef.current.trim()
          committedRef.current = ''
          recRef.current?.reset()
          if (speech?.cancelled && heardDuringSpeech) {
            setTimeout(() => {
              if (sessionOnRef.current) runTurn(heardDuringSpeech)
            }, 400)
          } else {
            const queued = pendingRef.current.trim()
            pendingRef.current = ''
            if (queued) setTimeout(() => runTurn(queued), 150)
          }
        }
      }
    },
    [addMsg, patchMsg, takeSttUsage],
  )

  const startSpeakingGate = useCallback(() => {
    speechAtRef.current = performance.now()
    // Set synchronously — do not wait for the status effect — so the very first
    // word is already protected from speaker echo.
    vadRef.current?.update({ bargeGate: true })
  }, [])

  const endSpeakingGate = useCallback(() => {
    vadRef.current?.update({ bargeGate: false })
  }, [])

  const onSpeechStart = useCallback(() => {
    if (!isSpeaking()) return
    if (cfgRef.current.vad?.bargeIn === false) return
    if (performance.now() - speechAtRef.current < 450) return
    cancelSpeech('barge-in (you spoke over the agent)')
  }, [])

  // Deepgram finals can arrive a few hundred milliseconds after the VAD stops
  // the turn, so the Deepgram path waits briefly for the text instead of
  // dropping the utterance.
  const finalizeTurn = useCallback(async (waitMs = 0) => {
    if (!sessionOnRef.current) return
    // Whisper sends the turn as a file, so its text arrives only after the
    // request finishes. Wait for that before looking at the transcript.
    if (recRef.current?.flush) {
      try {
        await recRef.current.flush()
      } catch {
        /* flush reports its own errors */
      }
    }
    if (!sessionOnRef.current) return
    const startedAt = performance.now()
    const attempt = () => {
      if (!sessionOnRef.current) return
      const text = committedRef.current.trim()
      if (!text && waitMs && performance.now() - startedAt < waitMs) {
        setTimeout(attempt, 120)
        return
      }
      if (!text) {
        // Nothing was heard (silence, or the request failed). Keep recording so
        // the next thing said is not lost, because the status will not change.
        recRef.current?.setArmed?.(true)
        return
      }
      committedRef.current = ''
      recRef.current?.reset()
      setInterim('')
      runTurn(text)
    }
    attempt()
  }, [runTurn])

  const startSession = useCallback(async () => {
    if (sessionOnRef.current) return
    setError(null)
    setMessages([])
    messagesRef.current = []
    committedRef.current = ''
    pendingRef.current = ''
    setInterim('')

    const cfg = cfgRef.current
    const engine = engineOf(cfg.voice)
    if (!sttSupported(engine, cfg.voice?.groqKey)) {
      setError(
        engine === 'deepgram'
          ? 'Deepgram is selected but no key was found. Add VITE_DEEPGRAM_API_KEY to .env and restart the dev server.'
          : engine === 'whisper'
            ? 'Groq Whisper is selected but no key was found. Add VITE_GROQ_API_KEY to .env or paste a Groq key in Settings.'
            : 'This browser has no speech recognition (Speech API). Use Chrome/Edge, or type in the composer instead.',
      )
      return
    }

    setStatus('starting')
    try {
      vadRef.current = await createVad({
        onLevel: (level) => setMicLevel(level),
        onSpeechStart: onSpeechStart,
        onSpeechEnd: () => {
          if (cfgRef.current.vad?.endpointing !== false) {
            finalizeTurn(cfgRef.current.voice?.engine === 'deepgram' ? 800 : 0)
          }
        },
        silenceMs: cfg.vad?.silenceMs ?? 900,
        threshold: cfg.vad?.threshold ?? 0.02,
        endpointing: cfg.vad?.endpointing !== false,
      })
    } catch (err) {
      setStatus('idle')
      setError(
        `Could not open the microphone (${err.message || err.name || 'denied'}). Check browser permissions and type in the composer meanwhile.`,
      )
      return
    }

    sessionOnRef.current = true
    const rec = createRecognizer({
      provider: engine,
      stream: vadRef.current?.stream,
      apiKey: cfg.voice?.groqKey,
      model: cfg.voice?.whisperModel,
      lang: cfg.voice?.lang || 'en-US',
      onTranscript: ({ committed, interim: live }) => {
        committedRef.current = committed
        setInterim(live)
      },
      onEnd: () => {
        if (!sessionOnRef.current) return
        setTimeout(() => {
          if (!sessionOnRef.current) return
          try {
            recRef.current?.start()
          } catch {
            /* restart raced a restart */
          }
        }, 200)
      },
      onError: (code) => {
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setError('Speech recognition permission denied. Allow the microphone and retry.')
          stopSession()
        }
      },
    })
    recRef.current = rec
    rec.start()

    const greeting = cfg.persona.greeting
    if (greeting) {
      const greetingMsg = addMsg({
        id: uid(),
        role: 'agent',
        text: greeting,
        meta: { greeting: true },
      })
      setStatus('speaking')
      startSpeakingGate()
      const speech = await speakText(greeting, {
        provider: cfg.voice?.engine === 'deepgram' ? 'deepgram' : 'browser',
        model: cfg.voice?.dgModel,
        voiceURI: cfg.voice?.uri,
        lang: cfg.voice?.lang || 'en-US',
        rate: cfg.voice?.rate ?? 1,
        pitch: cfg.voice?.pitch ?? 1,
      })
      endSpeakingGate()
      patchMsg(greetingMsg.id, {
        firstAudioMs: speech.firstAudioMs,
        interrupted: Boolean(speech.cancelled),
        usage: { tokens: null, ttsChars: Number(speech.chars) || 0 },
      })
    }
    if (sessionOnRef.current) setStatus('listening')
  }, [onSpeechStart, finalizeTurn, addMsg, patchMsg, startSpeakingGate, endSpeakingGate])

  const stopSession = useCallback(() => {
    sessionOnRef.current = false
    busyRef.current = false
    pendingRef.current = ''
    cancelSpeech('session stopped')
    recRef.current?.dispose()
    recRef.current = null
    vadRef.current?.stop()
    vadRef.current = null
    committedRef.current = ''
    setMicLevel(0)
    setInterim('')
    setStatus('idle')
  }, [])

  // Keep settings changes live on the running session.
  useEffect(() => {
    vadRef.current?.update({
      silenceMs: config.vad?.silenceMs ?? 900,
      threshold: config.vad?.threshold ?? 0.02,
      endpointing: config.vad?.endpointing !== false,
    })
  }, [
    config.vad?.silenceMs,
    config.vad?.threshold,
    config.vad?.endpointing,
  ])

  // Echo-proof barge-in: while the agent's own voice is on the speakers, the
  // microphone is gated so the speaker echo does not kill replies mid-word.
  // Whisper records only while your turn is open, so it needs the same switch.
  useEffect(() => {
    vadRef.current?.update({ bargeGate: status === 'speaking' })
    recRef.current?.setArmed?.(status === 'listening')
  }, [status])

  // Hard cleanup on unmount.
  useEffect(() => stopSession, [stopSession])

  const sendText = useCallback(
    (text) => {
      const trimmed = String(text || '').trim()
      if (!trimmed) return
      runTurn(trimmed)
    },
    [runTurn],
  )

  return {
    status,
    statusRef,
    messages,
    interim,
    micLevel,
    error,
    startSession,
    stopSession,
    finalizeTurn,
    sendText,
    busy: busyRef.current,
  }
}
