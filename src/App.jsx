import { useEffect, useState } from 'react'
import Home from './ui/Home.jsx'
import Catalogue from './ui/Catalogue.jsx'
import Playground from './ui/Playground.jsx'

function readHash() {
  return String(window.location.hash || '#/')
}

export default function App() {
  const [hash, setHash] = useState(readHash)

  useEffect(() => {
    const onChange = () => setHash(readHash())
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  const view = hash.startsWith('#/playground')
    ? 'playground'
    : hash.startsWith('#/catalog')
      ? 'catalog'
      : 'home'
  const modelId =
    view === 'playground'
      ? new URLSearchParams(hash.split('?')[1] || '').get('model')
      : null

  const openPlaygroundWithModel = (modelId) => {
    window.location.hash = modelId
      ? `#/playground?model=${encodeURIComponent(modelId)}`
      : '#/playground'
  }

  return (
    <div className="shell">
      <header className="topbar">
        <a href="#/" className="brand">
          <span className="brand-mark">A</span>
          <span>
            <b>Agentplay</b>
            <small>an agentic AI platform</small>
          </span>
        </a>
        <nav className="topnav">
          <a href="#/" className={`toplink ${view === 'home' ? 'on' : ''}`}>
            Home
          </a>
          <a href="#/catalog" className={`toplink ${view === 'catalog' ? 'on' : ''}`}>
            Catalogue
          </a>
          <a href="#/playground" className={`toplink ${view === 'playground' ? 'on' : ''}`}>
            Voice playground
          </a>
        </nav>
      </header>
      {view === 'playground' ? (
        <Playground modelId={modelId} onBrowseCatalogue={() => openPlaygroundWithModel(null)} />
      ) : view === 'catalog' ? (
        <Catalogue onOpenPlayground={openPlaygroundWithModel} />
      ) : (
        <Home />
      )}
      <footer className="foot">
        Demo catalogue with sample models — for an Indus-style UI. Voice uses your browser's
        speech engine by default; choose Deepgram in Settings to use a Deepgram key.
        Bring your own API key for real models.
      </footer>
    </div>
  )
}
