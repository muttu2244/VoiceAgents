import { useEffect, useMemo, useRef, useState } from 'react'
import { PRESETS, getPersona } from '../presets.js'
import { useLiveSession } from '../session/useLiveSession.js'
import { TOOLS, TOOL_MAP } from '../agent/tools.js'
import { onVoicesChanged, ttsVoices, speakText, speechLog, onSpeechLog } from '../voice/speech.js'
import { DEEPGRAM_VOICES, deepgramConfigured } from '../voice/deepgram.js'
import { WHISPER_MODELS, DEFAULT_WHISPER_MODEL, whisperConfigured } from '../voice/whisper.js'
import { getModel, categoryInfo } from '../catalog/models.js'

function Chip({ tone = 'default', children }) {
  return <span className={`chip chip-${tone}`}>{children}</span>
}

function msLabel(v) {
  if (v == null) return null
  return v >= 1000 ? `${(v / 1000).toFixed(2)}s` : `${Math.round(v)}ms`
}

const TOOL_LABELS = {
  time: 'Current time',
  calc: 'Calculator',
  weather: 'Weather (demo data)',
  order: 'Order lookup (demo data)',
  web: 'Web search (live)',
}

const API_PRESETS = [
  { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  { label: 'Ollama (local)', baseUrl: 'http://localhost:11434/v1', model: 'llama3.1' },
]

export default function Playground({ modelId, onBrowseCatalogue }) {
  const deepModel = getModel(modelId)
  const [personaId, setPersonaId] = useState('casual')
  const [instructions, setInstructions] = useState('')
  const [brain, setBrain] = useState('local')
  const [api, setApi] = useState(() => ({
    baseUrl: localStorage.getItem('pg.baseUrl') || 'https://api.openai.com/v1',
    apiKey: localStorage.getItem('pg.apiKey') || '',
    model: localStorage.getItem('pg.model') || 'gpt-4o-mini',
  }))
  const [voice, setVoice] = useState({
    engine: localStorage.getItem('pg.engine') || 'browser',
    dgModel: localStorage.getItem('pg.dgModel') || 'aura-2-thalia-en',
    whisperModel: localStorage.getItem('pg.whisperModel') || DEFAULT_WHISPER_MODEL,
    groqKey: localStorage.getItem('pg.groqKey') || '',
    uri: '',
    lang: 'en-US',
    rate: 1,
    pitch: 1,
  })
  const [vad, setVad] = useState({
    silenceMs: 900,
    threshold: 0.02,
    endpointing: true,
    bargeIn: true,
  })
  const [tools, setTools] = useState({
    time: true,
    calc: true,
    weather: true,
    order: true,
    web: true,
  })
  const [search, setSearch] = useState(() => ({
    provider: localStorage.getItem('pg.searchProvider') || 'auto',
    apiKey: localStorage.getItem('pg.searchKey') || '',
  }))
  const [voices, setVoices] = useState(() => ttsVoices())

  useEffect(() => {
    return onVoicesChanged((list) => setVoices(list))
  }, [])

  // Speech diagnostics: proves what reached the speech engine and whether a
  // reply was cut by the browser or cancelled by barge-in.
  const [speechEvents, setSpeechEvents] = useState(() => speechLog())
  useEffect(() => onSpeechLog(() => setSpeechEvents(speechLog())), [])

  const testVoice = () => {
    speakText(
      'This is the voice you picked. If you hear both sentences in full, speech output is working and any reply that stops early is being cancelled by barge-in rather than by the browser.',
      {
        provider: voice.engine,
        model: voice.dgModel,
        voiceURI: voice.uri,
        lang: voice.lang,
        rate: voice.rate,
        pitch: voice.pitch,
      },
    )
  }

  useEffect(() => {
    localStorage.setItem('pg.baseUrl', api.baseUrl)
    localStorage.setItem('pg.apiKey', api.apiKey)
    localStorage.setItem('pg.model', api.model)
  }, [api])

  useEffect(() => {
    localStorage.setItem('pg.searchProvider', search.provider)
    localStorage.setItem('pg.searchKey', search.apiKey)
  }, [search])

  useEffect(() => {
    localStorage.setItem('pg.engine', voice.engine)
    localStorage.setItem('pg.dgModel', voice.dgModel)
    localStorage.setItem('pg.whisperModel', voice.whisperModel)
    localStorage.setItem('pg.groqKey', voice.groqKey)
  }, [voice.engine, voice.dgModel, voice.whisperModel, voice.groqKey])

  const appliedRef = useRef(null)
  useEffect(() => {
    if (!modelId || appliedRef.current === modelId) return
    const m = getModel(modelId)
    if (!m) return
    appliedRef.current = modelId
    setPersonaId(m.category === 'llm' || m.category === 'translate' ? 'support' : 'guide')
  }, [modelId])

  const persona = getPersona(personaId)
  const config = useMemo(
    () => ({ persona, instructions, brain, api, voice, vad, tools, search }),
    [persona, instructions, brain, api, voice, vad, tools, search],
  )
  const s = useLiveSession(config)

  const activeVoiceList = voices.filter((v) => v.lang?.startsWith('en') || v.default)
  const pickerVoices = activeVoiceList.length ? activeVoiceList : voices

  const statusLabel = {
    idle: deepModel ? 'Catalogue model loaded — start to talk' : 'Not started',
    starting: 'Starting…',
    listening: 'Listening',
    thinking: 'Thinking…',
    speaking: 'Speaking',
  }[s.status] || s.status

  return (
    <div className="playground">
      <section className="panel config">
        <h3 className="panel-title">Settings</h3>
        {deepModel && (
          <div className="deep-model">
            <span className="deep-model-badge">
              {categoryInfo(deepModel.category).icon} {deepModel.name}
            </span>
            <span className="deep-model-note">
              {categoryInfo(deepModel.category).label} · API model deep-link. Configure below, or{' '}
              <a href="#/catalog">browse the catalogue</a>.
            </span>
          </div>
        )}

        <h3 className="panel-title">Preset</h3>
        <select className="field" value={personaId} onChange={(e) => setPersonaId(e.target.value)}>
          {PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <p className="hint">{persona.description}</p>
        <textarea
          className="field"
          rows={4}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          placeholder="Extra instructions appended to the persona prompt…"
        />

        <h3 className="panel-title">Brain</h3>
        <div className="seg">
          <button
            type="button"
            className={brain === 'local' ? 'seg-btn on' : 'seg-btn'}
            onClick={() => setBrain('local')}
          >
            Local demo
          </button>
          <button
            type="button"
            className={brain === 'api' ? 'seg-btn on' : 'seg-btn'}
            onClick={() => setBrain('api')}
          >
            API
          </button>
        </div>
        {brain === 'api' && (
          <div className="api-fields">
            <div className="chips api-presets">
              {API_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className={`chip btn-chip ${api.baseUrl === p.baseUrl ? 'on' : ''}`}
                  onClick={() => setApi({ ...api, baseUrl: p.baseUrl, model: p.model })}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <input
              className="field"
              value={api.baseUrl}
              onChange={(e) => setApi({ ...api, baseUrl: e.target.value })}
              placeholder="Base URL (OpenAI-compatible chat completions)"
            />
            <input
              className="field"
              type="password"
              value={api.apiKey}
              onChange={(e) => setApi({ ...api, apiKey: e.target.value })}
              placeholder="API key — stored only in this browser"
              autoComplete="off"
            />
            <input
              className="field"
              value={api.model}
              onChange={(e) => setApi({ ...api, model: e.target.value })}
              placeholder="Model name (e.g. gpt-4o-mini)"
            />
          </div>
        )}

        <h3 className="panel-title">Voice</h3>
        <div className="seg">
          <button
            type="button"
            className={voice.engine === 'browser' ? 'seg-btn on' : 'seg-btn'}
            onClick={() => setVoice({ ...voice, engine: 'browser' })}
          >
            Browser speech
          </button>
          <button
            type="button"
            className={voice.engine === 'deepgram' ? 'seg-btn on' : 'seg-btn'}
            onClick={() => setVoice({ ...voice, engine: 'deepgram' })}
          >
            Deepgram
          </button>
          <button
            type="button"
            className={voice.engine === 'whisper' ? 'seg-btn on' : 'seg-btn'}
            onClick={() => setVoice({ ...voice, engine: 'whisper' })}
          >
            Groq Whisper
          </button>
        </div>
        {voice.engine === 'deepgram' ? (
          <>
            <p className="hint">
              {deepgramConfigured()
                ? 'Deepgram key found. Speech-to-text uses nova-3, and text-to-speech uses an Aura voice.'
                : 'No Deepgram key found. Add VITE_DEEPGRAM_API_KEY to .env, then restart the dev server.'}
            </p>
            <label className="field-label" htmlFor="dgModel">
              Deepgram voice
            </label>
            <select
              id="dgModel"
              className="field"
              value={voice.dgModel}
              onChange={(e) => setVoice({ ...voice, dgModel: e.target.value })}
            >
              {DEEPGRAM_VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
            <p className="hint">
              Rate and pitch apply to the browser engine only. Deepgram voices are fixed.
            </p>
          </>
        ) : (
          <>
            {voice.engine === 'whisper' && (
              <>
                <p className="hint">
                  {whisperConfigured(voice.groqKey)
                    ? 'Groq key found. Whisper hears one turn at a time, so the reply starts after a short pause.'
                    : 'No Groq key found. Paste a Groq key below, or add VITE_GROQ_API_KEY to .env and restart the dev server.'}
                </p>
                <label className="field-label" htmlFor="whisperModel">
                  Whisper model
                </label>
                <select
                  id="whisperModel"
                  className="field"
                  value={voice.whisperModel}
                  onChange={(e) => setVoice({ ...voice, whisperModel: e.target.value })}
                >
                  {WHISPER_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <input
                  className="field"
                  type="password"
                  value={voice.groqKey}
                  onChange={(e) => setVoice({ ...voice, groqKey: e.target.value })}
                  placeholder="Groq API key — stored only in this browser"
                  autoComplete="off"
                />
                <p className="hint">
                  Whisper does speech-to-text only. Replies use the browser voice, so rate and pitch
                  still apply.
                </p>
              </>
            )}
        <label className="slider-row">
          Rate <output>{voice.rate.toFixed(2)}</output>
          <input
            type="range"
            min="0.5"
            max="1.6"
            step="0.05"
            value={voice.rate}
            onChange={(e) => setVoice({ ...voice, rate: Number(e.target.value) })}
          />
        </label>
        <label className="slider-row">
          Pitch <output>{voice.pitch.toFixed(2)}</output>
          <input
            type="range"
            min="0.5"
            max="1.5"
            step="0.05"
            value={voice.pitch}
            onChange={(e) => setVoice({ ...voice, pitch: Number(e.target.value) })}
          />
        </label>
          </>
        )}
        <button type="button" className="btn small" onClick={testVoice}>
          Test this voice
        </button>
        <p className="hint">
          Plays two sentences with no session running. If both are audible, speech is fine and any
          early stop during a session is barge-in reacting to your speakers.
        </p>

        <h3 className="panel-title">Listening</h3>
        <label className="slider-row">
          Silence cutoff <output>{vad.silenceMs}ms</output>
          <input
            type="range"
            min="400"
            max="2000"
            step="50"
            value={vad.silenceMs}
            onChange={(e) => setVad({ ...vad, silenceMs: Number(e.target.value) })}
          />
        </label>
        <label className="slider-row">
          Mic threshold <output>{vad.threshold.toFixed(3)}</output>
          <input
            type="range"
            min="0.005"
            max="0.1"
            step="0.005"
            value={vad.threshold}
            onChange={(e) => setVad({ ...vad, threshold: Number(e.target.value) })}
          />
        </label>
        <label className="check-row">
          <input
            type="checkbox"
            checked={vad.endpointing}
            onChange={(e) => setVad({ ...vad, endpointing: e.target.checked })}
          />{' '}
          End turn after silence (VAD endpointing)
        </label>
        {vad.endpointing === false && (
          <p className="hint">VAD endpointing is off — when your turn is complete, press End turn to submit it to the agent.</p>
        )}
        <label className="check-row">
          <input
            type="checkbox"
            checked={vad.bargeIn}
            onChange={(e) => setVad({ ...vad, bargeIn: e.target.checked })}
          />{' '}
          Barge-in (talk over the agent — close and firm works best)
        </label>

        <h3 className="panel-title">Tools</h3>
        {TOOLS.map((t) => (
          <label key={t.id} className="check-row">
            <input
              type="checkbox"
              checked={tools[t.id] !== false}
              onChange={(e) =>
                setTools((prev) => ({ ...prev, [t.id]: e.target.checked }))
              }
            />{' '}
            {TOOL_LABELS[t.id] || t.name}
          </label>
        ))}
        <p className="hint">
          {tools.web === false
            ? 'Web lookup is off — the agent will not answer factual questions from the web.'
            : 'Weather and order lookup use demo data; web lookup returns real results.'}
        </p>

        <label className="field-label" htmlFor="searchProvider">
          Web lookup provider
        </label>
        <select
          id="searchProvider"
          className="field"
          value={search.provider}
          onChange={(e) => setSearch({ ...search, provider: e.target.value })}
        >
          <option value="auto">Auto — key if given, otherwise Wikipedia</option>
          <option value="wikipedia">Wikipedia (no key, works offline of any account)</option>
          <option value="exa">Exa (needs key — full web search)</option>
          <option value="tavily">Tavily (needs key — full web search)</option>
        </select>
        {search.provider !== 'wikipedia' && search.provider !== 'auto' && (
          <input
            className="field"
            type="password"
            value={search.apiKey}
            onChange={(e) => setSearch({ ...search, apiKey: e.target.value })}
            placeholder="Search API key — stored only in this browser"
            autoComplete="off"
          />
        )}
        <p className="hint">
          Wikipedia needs nothing and answers “who is…” / “what is…” questions. For live news and
          recent events, paste an Exa or Tavily key from Settings.
        </p>
      </section>

      <section className="panel session">
        <div className="session-head">
          <h3 className="panel-title">
            Live session{' '}
            <Chip tone={s.status === 'listening' ? 'ok' : s.status === 'speaking' ? 'warn' : 'default'}>
              {statusLabel}
            </Chip>
          </h3>
          <div className="session-btns">
            {s.status === 'idle' ? (
              <button type="button" className="btn primary" onClick={s.startSession}>
                Start session
              </button>
            ) : (
              <button type="button" className="btn danger" onClick={s.stopSession}>
                Stop session
              </button>
            )}
            {vad.endpointing === false && s.status !== 'idle' && (
              <button type="button" className="btn" onClick={s.finalizeTurn}>
                End turn
              </button>
            )}
          </div>
        </div>

        <div className="mic-meter" aria-hidden>
          <div
            className="mic-meter-fill"
            style={{ width: `${Math.round(Math.min(1, s.micLevel) * 100)}%` }}
          />
        </div>

        {s.error && <div className="error">{s.error}</div>}

        <div className="transcript">
          {s.messages.length === 0 && (
            <p className="empty">
              Configure in <strong>Settings</strong> (left panel — persona, Brain, voice, VAD, tools),
              then press <strong>Start session</strong> and speak, or type in the composer below. For
              full LLM answers: Settings → Brain → API, pick a provider chip, paste your key.
            </p>
          )}
          {s.messages.map((m) => (
            <article key={m.id} className={`bubble ${m.role}`}>
              <header className="bubble-head">
                <strong>{m.role === 'user' ? 'You' : 'Agent'}</strong>
                {m.meta?.greeting && <Chip tone="ok">greeting</Chip>}
                {m.meta?.brain && <Chip>{m.meta.brain === 'api' ? 'API brain' : 'Local brain'}</Chip>}
                {m.meta?.tool && <Chip tone="warn">tool: {m.meta.tool}</Chip>}
                {m.meta?.interrupted && <Chip tone="warn">interrupted</Chip>}
              </header>
              <p>{m.text}</p>
              {m.role === 'agent' && !m.meta?.pending && (
                <footer className="bubble-meta">
                  {m.meta.thinkingMs != null && <span>think {msLabel(m.meta.thinkingMs)}</span>}
                  {m.meta.firstAudioMs != null && <span>first audio {msLabel(m.meta.firstAudioMs)}</span>}
                  {m.meta.totalMs != null && <span>total {msLabel(m.meta.totalMs)}</span>}
                  {m.meta?.usage?.tokens && (
                    <span title="Tokens billed by the API provider for this turn">
                      tokens {m.meta.usage.tokens.prompt} in / {m.meta.usage.tokens.completion} out
                    </span>
                  )}
                  {m.meta?.usage?.ttsChars > 0 && (
                    <span title="Characters sent to Deepgram Aura text-to-speech">
                      Deepgram speech {m.meta.usage.ttsChars} chars
                    </span>
                  )}
                </footer>
              )}
              {m.role === 'user' && m.meta?.usage?.sttSeconds > 0 && (
                <footer className="bubble-meta">
                  <span title="Audio sent to the speech-to-text service">
                    {m.meta.usage.sttLabel || 'Deepgram'} heard{' '}
                    {m.meta.usage.sttSeconds.toFixed(1)}s
                  </span>
                </footer>
              )}
            </article>
          ))}
          {(s.interim || s.status === 'listening') && s.status !== 'idle' && (
            <div className="interim">{s.interim || <span className="ghost">listening…</span>}</div>
          )}
        </div>

        <details className="speech-log">
          <summary>Speech log · {speechEvents.length} event(s)</summary>
          {speechEvents.length === 0 ? (
            <p className="hint">Nothing spoken yet. Press “Test this voice” or start a session.</p>
          ) : (
            <ol>
              {speechEvents
                .slice(-14)
                .reverse()
                .map((ev, i) => (
                  <li key={`${ev.t}-${i}`} className={`log-${ev.kind}`}>
                    <span className="log-time">
                      {new Date(ev.t).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                    <span className="log-kind">{ev.kind}</span>
                    <span className="log-detail">{ev.detail}</span>
                  </li>
                ))}
            </ol>
          )}
        </details>

        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault()
            const input = e.currentTarget.elements.composerText
            s.sendText(input.value)
            input.value = ''
          }}
        >
          <input
            name="composerText"
            className="field"
            placeholder="Type to try the agent without audio…"
            autoComplete="off"
          />
          <button type="submit" className="btn">
            Send
          </button>
        </form>
      </section>
    </div>
  )
}
