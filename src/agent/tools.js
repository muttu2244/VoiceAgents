// Tools available to the agent. Each tool exposes both a local runner (used by
// the built-in brain) and an OpenAI-style definition (used by the API brain for
// real function calling). Runners may be async.

import { webSearch } from './webSearch.js'

function safeEval(expr) {
  const src = String(expr || '')
    .replace(/x/gi, '*')
    .replace(/[^0-9+\-*/().%\s]/g, '')
  if (!src.trim()) return null
  let i = 0

  const skip = () => {
    while (i < src.length && /\s/.test(src[i])) i += 1
  }

  function factor() {
    skip()
    if (src[i] === '(') {
      i += 1
      const v = expr0()
      if (src[i] === ')') i += 1
      return v
    }
    if (src[i] === '-') {
      i += 1
      return -factor()
    }
    const start = i
    while (i < src.length && /[0-9.]/.test(src[i])) i += 1
    if (start === i) throw new Error('bad expression')
    return Number.parseFloat(src.slice(start, i))
  }

  function term() {
    let v = factor()
    for (;;) {
      skip()
      if (src[i] === '*') {
        i += 1
        v *= factor()
      } else if (src[i] === '/') {
        i += 1
        v /= factor()
      } else if (src[i] === '%') {
        i += 1
        v %= factor()
      } else return v
    }
  }

  function expr0() {
    let v = term()
    for (;;) {
      skip()
      if (src[i] === '+') {
        i += 1
        v += term()
      } else if (src[i] === '-') {
        i += 1
        v -= term()
      } else return v
    }
  }

  try {
    const value = expr0()
    skip()
    if (i < src.length) return null
    if (!Number.isFinite(value)) return null
    return Math.round(value * 1e6) / 1e6
  } catch {
    return null
  }
}

const DEMO_WEATHER = [
  { cond: 'light rain', temp: 14, wind: 11 },
  { cond: 'clear skies', temp: 21, wind: 6 },
  { cond: 'overcast', temp: 17, wind: 9 },
  { cond: 'partly cloudy', temp: 19, wind: 8 },
]

function demoCityIndex(city) {
  const key = String(city || 'seattle').toLowerCase()
  let hash = 0
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  return hash % DEMO_WEATHER.length
}

function demoOrder(orderId) {
  const id = String(orderId || '0').replace(/\D/g, '') || '42'
  let hash = 0
  for (let i = 0; i < id.length; i++) hash = (hash * 17 + id.charCodeAt(i)) >>> 0
  const statuses = [
    { status: 'shipped', eta: 'Thursday', from: 'Reno warehouse' },
    { status: 'processing', eta: 'next Tuesday', from: 'Columbus warehouse' },
    { status: 'out for delivery', eta: 'today by 6 PM', from: 'local depot' },
    { status: 'delivered', eta: 'yesterday', from: 'Reno warehouse' },
  ]
  const s = statuses[hash % statuses.length]
  return { orderId: id, ...s }
}

export const TOOLS = [
  {
    id: 'time',
    name: 'get_current_time',
    description: "Returns today's date and the user's current local time.",
    parameters: { type: 'object', properties: {}, required: [] },
    run: () => {
      const now = new Date()
      return {
        date: now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }),
        time: now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }
    },
  },
  {
    id: 'calc',
    name: 'calculate',
    description: 'Evaluates an arithmetic expression supplied by the user.',
    parameters: {
      type: 'object',
      properties: { expression: { type: 'string', description: 'Arithmetic expression, e.g. "18 * 4.5"' } },
      required: ['expression'],
    },
    run: ({ expression }) => {
      const value = safeEval(expression)
      if (value == null) return { error: 'I could not read that expression.' }
      return { expression, value }
    },
  },
  {
    id: 'weather',
    name: 'get_weather',
    description: 'Returns current weather for a city. DEMO data, not a real forecast.',
    parameters: {
      type: 'object',
      properties: { city: { type: 'string', description: 'City name' } },
      required: ['city'],
    },
    run: ({ city }) => {
      const w = DEMO_WEATHER[demoCityIndex(city)]
      return { city: city || 'Seattle', ...w, source: 'demo' }
    },
  },
  {
    id: 'web',
    name: 'web_search',
    description:
      'Searches the web for current facts, people, places, news, prices, or anything not already in the conversation. Pass a short natural-language query, not a full sentence with instructions.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to look up, e.g. "capital of Australia"' },
      },
      required: ['query'],
    },
    run: async ({ query }, config) => {
      const found = await webSearch({
        query,
        provider: config?.search?.provider || 'auto',
        apiKey: config?.search?.apiKey || '',
      })
      if (!found.results.length) return { query, found: false, answer: 'No results.', results: [] }
      return {
        query,
        provider: found.provider,
        answer: found.answer.slice(0, 600),
        results: found.results.slice(0, 3).map((r) => ({
          title: r.title,
          url: r.url,
          snippet: r.snippet.slice(0, 300),
        })),
      }
    },
  },
  {
    id: 'order',
    name: 'lookup_order',
    description: 'Looks up an order by its numeric order number. DEMO data.',
    parameters: {
      type: 'object',
      properties: { orderId: { type: 'string', description: 'Numeric order number' } },
      required: ['orderId'],
    },
    run: ({ orderId }) => demoOrder(orderId),
  },
]

export const TOOL_MAP = Object.fromEntries(TOOLS.map((t) => [t.id, t]))

export function enabledTools(flags) {
  return TOOLS.filter((t) => flags?.[t.id] !== false)
}

export function toOpenAITool(tool) {
  return {
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }
}

export { safeEval, demoOrder, demoCityIndex }
