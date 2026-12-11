import { useMemo, useState } from 'react'
import { MODELS, CATEGORIES, categoryInfo } from '../catalog/models.js'

const STATUS_TONE = { Live: 'ok', Beta: 'warn', Legacy: 'default', Deprecated: 'bad' }

function Card({ model, onDetails, onTry }) {
  const cat = categoryInfo(model.category)
  const playable = Boolean(model.playground)
  return (
    <article className="card">
      <header className="card-head">
        <span className="card-icon">{cat.icon}</span>
        <div>
          <h3>{model.name}</h3>
          <p className="card-cat">{cat.label}</p>
        </div>
        <span className={`badge badge-${STATUS_TONE[model.status] || 'default'}`}>
          {model.status}
        </span>
      </header>
      <p className="card-blurb">{model.blurb}</p>
      <ul className="card-meta">
        <li>
          <span>in → out</span>{model.input.join(', ')} → {model.output.join(', ')}
        </li>
        <li><span>languages</span>{model.languages}</li>
        {model.contextShort && <li><span>size</span>{model.contextShort}</li>}
        <li>
          <span>price</span>
          <b>{model.pricing}</b>
        </li>
      </ul>
      <footer className="card-actions">
        <button type="button" className="btn ghost" onClick={() => onDetails(model)}>
          Details
        </button>
        {playable ? (
          <button type="button" className="btn primary" onClick={() => onTry(model)}>
            Open in playground →
          </button>
        ) : (
          model.docs && (
            <a className="btn ghost" href={model.docs} target="_blank" rel="noreferrer">
              Docs ↗
            </a>
          )
        )}
      </footer>
    </article>
  )
}

function Drawer({ model, onClose, onTry }) {
  const cat = categoryInfo(model.category)
  const playable = Boolean(model.playground)
  return (
    <div className="drawer-overlay" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="drawer-close" onClick={onClose} aria-label="Close">
          ✕
        </button>
        <span className="card-icon big">{cat.icon}</span>
        <h2>
          {model.name} <span className="badge badge-ok">{model.status}</span>
        </h2>
        <p className="card-blurb">{model.blurb}</p>
        <table className="spec">
          <tbody>
            <tr><th>Provider</th><td>Agentplay Labs (demo data)</td></tr>
            <tr><th>Category</th><td>{cat.label}</td></tr>
            <tr><th>Input</th><td>{model.input.join(', ')}</td></tr>
            <tr><th>Output</th><td>{model.output.join(', ')}</td></tr>
            <tr><th>Languages</th><td>{model.languages}</td></tr>
            {model.contextWindow && (
              <tr><th>Context / size</th><td>{model.contextWindow}</td></tr>
            )}
            <tr>
              <th>Price (pay-as-you-go)</th>
              <td>
                {model.pricing}
                <span className="hint"> — sample rates, INR ex-GST</span>
              </td>
            </tr>
          </tbody>
        </table>
        <h4>Highlights</h4>
        <ul>
          {model.bullets.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
        <h4>Quickstart</h4>
        <pre className="code">{model.apiExample}</pre>
        <footer className="drawer-actions">
          {model.docs && (
            <a className="btn ghost" href={model.docs} target="_blank" rel="noreferrer">
              Documentation ↗
            </a>
          )}
          {playable && (
            <button type="button" className="btn primary" onClick={() => { onClose(); onTry(model) }}>
              Open in playground →
            </button>
          )}
        </footer>
      </aside>
    </div>
  )
}

export default function Catalogue({ onOpenPlayground }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [detail, setDetail] = useState(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return MODELS.filter((m) => {
      const catOk = category === 'all' || m.category === category
      if (!catOk) return false
      if (!q) return true
      const hay = [m.name, m.blurb, m.languages, categoryInfo(m.category).label, ...m.input, ...m.output]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [query, category])

  return (
    <div className="catalog">
      <section className="catalog-head">
        <div>
          <h1>Model catalogue</h1>
          <p>
            Browse model families and open the voice-capable ones straight into the live playground.
            Prices are published pay-as-you-go rates, before GST.
          </p>
        </div>
      </section>

      <div className="filters">
        <input
          className="field search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder='Search models — try "voice" or "hindi"'
        />
        <div className="chips">
          <button
            type="button"
            className={`chip btn-chip ${category === 'all' ? 'on' : ''}`}
            onClick={() => setCategory('all')}
          >
            All ({MODELS.length})
          </button>
          {CATEGORIES.map((c) => {
            const count = MODELS.filter((m) => m.category === c.id).length
            if (!count) return null
            return (
              <button
                key={c.id}
                type="button"
                className={`chip btn-chip ${category === c.id ? 'on' : ''}`}
                onClick={() => setCategory(c.id)}
              >
                {c.icon} {c.label} ({count})
              </button>
            )
          })}
        </div>
      </div>

      <p className="result-count">
        {filtered.length} model{filtered.length === 1 ? '' : 's'}
      </p>

      <div className="grid">
        {filtered.map((m) => (
          <Card
            key={m.id}
            model={m}
            onDetails={setDetail}
            onTry={(model) => onOpenPlayground(model.id)}
          />
        ))}
      </div>

      {detail && <Drawer model={detail} onClose={() => setDetail(null)} onTry={onOpenPlayground} />}
    </div>
  )
}
