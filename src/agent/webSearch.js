// Web lookup for the agent. This app has no backend, so every provider is
// called straight from the page. Wikipedia's API is the default because it
// answers from the browser with no key and no server; Exa and Tavily are
// offered for real web search once the user pastes their own key.

const WIKI = 'https://en.wikipedia.org/w/api.php'
const SNIPPET_CHARS = 400
const SPOKEN_WORDS = 55
const LOOKUP_TIMEOUT_MS = 8000

// In a live voice session a hung request would leave the agent stuck in
// "thinking" with nothing said, so every lookup is bounded.
async function fetchWithTimeout(url, options = {}, ms = LOOKUP_TIMEOUT_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

// Wikipedia intro text carries footnote markers, IPA guides and
// "lit. 'Crown of the Palace'" glosses. None of that is sayable, so it is
// stripped before anything reaches the speech engine.
function clean(html) {
  let out = String(html || '')
    .replace(/<[^>]*>/g, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/&#0?39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&[a-z]+;/gi, ' ')

  // Nested parentheses need repeated passes: "(/tɑːdʒ məˈhɑːl/; lit. ...)".
  let previous
  do {
    previous = out
    out = out.replace(/\([^()]*\)/g, ' ')
  } while (out !== previous)

  return out
    .replace(/\s*[(;,]?\s*lit\.\s*'[^']*'/gi, ' ')
    .replace(/\(\s*[^)]{0,40}\)?/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .trim()
}

/**
 * Turns a search result into something worth saying out loud: at most two
 * sentences and roughly SPOKEN_WORDS words, because a voice agent reading a
 * full encyclopaedia paragraph is unusable.
 */
export function spokenSummary(text, maxWords = SPOKEN_WORDS) {
  const body = clean(text)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!body) return ''

  const sentences = body.match(/[^.!?]+[.!?]+/g) || [body]
  let out = ''
  for (const sentence of sentences.slice(0, 2)) {
    const next = `${out} ${sentence}`.replace(/\s+/g, ' ').trim()
    if (next.split(/\s+/).length > maxWords) break
    out = next
  }
  if (!out) out = body
  const words = out.split(/\s+/)
  if (words.length > maxWords) out = `${words.slice(0, maxWords).join(' ')}…`
  return out.trim()
}

async function wikipediaSearch(query) {
  const searchUrl =
    `${WIKI}?action=query&format=json&origin=*&list=search&srlimit=4&srprop=snippet` +
    `&srsearch=${encodeURIComponent(query)}`
  const res = await fetchWithTimeout(searchUrl)
  if (!res.ok) throw new Error(`Wikipedia search returned ${res.status}`)
  const data = await res.json()
  const hits = data?.query?.search || []
  if (!hits.length) return { provider: 'wikipedia', answer: '', results: [] }

  const titles = hits.map((h) => h.title).slice(0, 4)
  const extractUrl =
    `${WIKI}?action=query&format=json&origin=*&prop=extracts&exintro=1&explaintext=1` +
    `&redirects=1&titles=${encodeURIComponent(titles.join('|'))}`
  let extracts = null
  try {
    const extractRes = await fetchWithTimeout(extractUrl)
    if (extractRes.ok) extracts = await extractRes.json()
  } catch {
    // Fall back to the search snippets; the answer is thinner but still spoken.
  }

  const pages = Object.values(extracts?.query?.pages || {})
  const byTitle = new Map(pages.map((p) => [String(p.title || '').toLowerCase(), p]))

  const results = hits.map((h) => {
    const page = byTitle.get(h.title.toLowerCase())
    const text = clean(page?.extract || '')
    return {
      title: h.title,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(h.title.replace(/\s/g, '_'))}`,
      snippet: (text || clean(h.snippet)).slice(0, SNIPPET_CHARS),
    }
  })

  // Prefer the first hit that actually has prose; a disambiguation stub is a
  // worse answer than a lower-ranked page with real content.
  const withProse = results.find((r) => r.snippet && !/may refer to/i.test(r.snippet))
  const best = withProse || results.find((r) => r.snippet) || results[0]

  return {
    provider: 'wikipedia',
    answer: best?.snippet || '',
    title: best?.title || '',
    url: best?.url || '',
    results,
  }
}

async function exaSearch(query, apiKey) {
  const res = await fetchWithTimeout('https://api.exa.ai/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
    body: JSON.stringify({
      query,
      numResults: 3,
      contents: { text: { maxCharacters: SNIPPET_CHARS } },
    }),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Exa search returned ${res.status}${body ? ': ' + body.slice(0, 120) : ''}`)
  }
  const data = await res.json()
  const results = (data.results || []).map((r) => ({
    title: r.title || r.url,
    url: r.url,
    snippet: clean(r.text).slice(0, SNIPPET_CHARS),
  }))
  return { provider: 'exa', answer: results[0]?.snippet || '', results }
}

async function tavilySearch(query, apiKey) {
  const res = await fetchWithTimeout('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: apiKey,
      query,
      max_results: 3,
      include_answer: true,
      search_depth: 'basic',
    }),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Tavily search returned ${res.status}${body ? ': ' + body.slice(0, 120) : ''}`)
  }
  const data = await res.json()
  const results = (data.results || []).map((r) => ({
    title: r.title || r.url,
    url: r.url,
    snippet: clean(r.content).slice(0, SNIPPET_CHARS),
  }))
  return {
    provider: 'tavily',
    answer: clean(data.answer) || results[0]?.snippet || '',
    results,
  }
}

/**
 * Runs a web lookup. `provider` is 'auto' | 'wikipedia' | 'exa' | 'tavily'.
 * With 'auto', a pasted key means real web search, otherwise Wikipedia.
 * Throws an Error with a message meant to be spoken to the user.
 */
export async function webSearch({ query, provider = 'auto', apiKey = '' } = {}) {
  const q = String(query || '').trim()
  if (!q) throw new Error('I need something to search for.')

  const key = String(apiKey || '').trim()
  const chosen = provider === 'auto' ? (key ? 'exa' : 'wikipedia') : provider

  try {
    if (chosen === 'exa') {
      if (!key) throw new Error('Exa needs an API key — add one in Settings, or use Wikipedia.')
      return await exaSearch(q, key)
    }
    if (chosen === 'tavily') {
      if (!key) throw new Error('Tavily needs an API key — add one in Settings, or use Wikipedia.')
      return await tavilySearch(q, key)
    }
    return await wikipediaSearch(q)
  } catch (err) {
    const message = err?.message || 'network error'
    if (err?.name === 'AbortError') {
      throw new Error(`the search for “${q}” timed out — I did not want to leave you waiting.`)
    }
    throw new Error(
      /failed to fetch|network|load failed/i.test(message)
        ? `Web lookup failed (${chosen}) — the request was blocked. Set the lookup provider to Wikipedia in Settings, or check your connection.`
        : message,
    )
  }
}
