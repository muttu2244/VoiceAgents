import { CATEGORIES } from '../catalog/models.js'

const TILES = [
  {
    icon: '📞',
    title: 'Voice Agents',
    desc: 'Build AI agents that can make and answer phone calls, speaking naturally in Indian languages.',
    cta: 'Open voice playground',
    href: '#/playground',
    status: 'Live',
  },
  {
    icon: '⚡',
    title: 'Agentplay API',
    desc: 'Add AI-powered voice and language features to your own product with a few lines of code.',
    cta: 'Browse catalogue',
    href: '#/catalog',
    status: 'Live',
  },
  {
    icon: '🎬',
    title: 'Content Studio',
    desc: 'Dub videos and generate voiceovers in Indian languages, with an editor to fine-tune.',
    cta: null,
    href: null,
    status: 'Coming soon',
  },
  {
    icon: '🧩',
    title: 'Cowork',
    desc: 'Ask a question, give it a task, and let Cowork do the work.',
    cta: null,
    href: null,
    status: 'Coming soon',
  },
]

const USE_CASES = [
  { icon: '🚀', label: 'Outbound campaigns', detail: 'Dial contact lists and track pickup + completion per call.' },
  { icon: '🎧', label: 'Inbound support', detail: 'Route customer issues and answer FAQs on live calls.' },
  { icon: '💬', label: 'WhatsApp bots', detail: 'Respond to text messages and voice notes in language.' },
  { icon: '🎥', label: 'Dubbing & voiceover', detail: 'Localize audio and video across the language grid.' },
]

function Tile({ tile }) {
  const body = (
    <div className={`tile ${tile.href ? 'tile-live' : 'tile-soonbox'}`}>
      <header>
        <span className="card-icon">{tile.icon}</span>
        <span className={`badge ${tile.status === 'Live' ? 'badge-ok' : 'badge-default'}`}>
          {tile.status}
        </span>
      </header>
      <h3>{tile.title}</h3>
      <p>{tile.desc}</p>
      {tile.href ? (
        <span className="tile-cta">
          {tile.cta} <em>→</em>
        </span>
      ) : (
        <span className="tile-cta dim">Planned — not in this build</span>
      )}
    </div>
  )
  return tile.href ? (
    <a className="tile-link" href={tile.href}>
      {body}
    </a>
  ) : (
    <div className="tile-link">{body}</div>
  )
}

export default function Home() {
  return (
    <div className="home">
      <section className="hero">
        <span className="kicker">Agentplay — an agentic AI platform</span>
        <h1>
          India's full-stack AI platform<span className="hero-dot">.</span>
          <br />
          <span className="hero-sub">
            For work, voice, coding, and content.
          </span>
        </h1>
        <p className="hero-copy">
          Discover every model in one catalogue, then talk to a live voice agent in your browser —
          configure instructions, voices, VAD endpointing, barge-in, and tool calling, and watch
          per-turn latency.
        </p>
        <div className="hero-cta">
          <a className="btn primary lg" href="#/playground">
            Open voice playground →
          </a>
          <a className="btn ghost lg" href="#/catalog">
            Browse the model catalogue
          </a>
        </div>
      </section>

      <section className="tiles">
        {TILES.map((t) => (
          <Tile key={t.title} tile={t} />
        ))}
      </section>

      <section className="home-band">
        <h2>Built for real voice workloads</h2>
        <ul className="usecases">
          {USE_CASES.map((u) => (
            <li key={u.label}>
              <span className="card-icon sm">{u.icon}</span>
              <div>
                <b>{u.label}</b>
                <p>{u.detail}</p>
              </div>
            </li>
          ))}
        </ul>
        <div className="langstrip">
          {CATEGORIES.map((c) => (
            <span key={c.id} className="langchip" title={c.label}>
              {c.icon} {c.label}
            </span>
          ))}
        </div>
      </section>
    </div>
  )
}
