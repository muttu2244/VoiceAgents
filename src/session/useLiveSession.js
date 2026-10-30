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
      addMsg({ id: uid(), role: 'user', text })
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
    [addMsg, patchMsg],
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

  const finalizeTurn = useCallback(() => {
    if (!sessionOnRef.current) return
    const text = committedRef.current.trim()
    if (!text) return
    committedRef.current = ''
    recRef.current?.reset()
    setInterim('')
    runTurn(text)
  }, [runTurn])

  const startSession = useCallback(async () => {
    if (sessionOnRef.current) return
    setError(null)
    setMessages([])
    messagesRef.current = []
    committedRef.current = ''
    pendingRef.current = ''
    setInterim('')

    if (!sttSupported()) {
      setError(
        'This browser has no speech recognition (Speech API). Use Chrome/Edge, or type in the composer instead.',
      )
      return
    }

    const cfg = cfgRef.current
    setStatus('starting')
    try {
      vadRef.current = await createVad({
        onLevel: (level) => setMicLevel(level),
        onSpeechStart: onSpeechStart,
        onSpeechEnd: () => {
          if (cfgRef.current.vad?.endpointing !== false) finalizeTurn()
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
        voiceURI: cfg.voice?.uri,
        lang: cfg.voice?.lang || 'en-US',
        rate: cfg.voice?.rate ?? 1,
        pitch: cfg.voice?.pitch ?? 1,
      })
      endSpeakingGate()
      patchMsg(greetingMsg.id, { firstAudioMs: speech.firstAudioMs, interrupted: Boolean(speech.cancelled) })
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
  useEffect(() => {
    vadRef.current?.update({ bargeGate: status === 'speaking' })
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
