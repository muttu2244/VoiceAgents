import { enabledTools, toOpenAITool, TOOL_MAP } from './tools.js'

const MAX_TOOL_ROUNDS = 3

function endpoint(baseUrl) {
  return `${String(baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')}/chat/completions`
}

/**
 * Talks to any OpenAI-compatible chat/completions API using the key the user
 * pasted in the playground (stored in the browser, never anywhere else).
 * Follows tool_call turns by running the matching demo tools locally.
 */
export async function respondRemote({ messages, persona, config }) {
  const key = config.api?.apiKey?.trim()
  if (!key) {
    throw new Error('Add an API key in settings (Brain: API). Keys stay in this browser only.')
  }

  const t0 = performance.now()
  const tools = enabledTools(config.tools)
  const history = messages.map((m) => ({
    role: m.role === 'agent' ? 'assistant' : m.role,
    content: m.text,
  }))

  const payload = {
    model: config.api?.model?.trim() || 'gpt-4o-mini',
    temperature: 0.6,
    messages: [{ role: 'system', content: persona.instructions }, ...history],
  }
  if (tools.length) payload.tools = tools.map(toOpenAITool)

  // Providers report spend on every chat/completions call. Tool rounds make
  // several calls per turn, so the counts are added up for the whole turn.
  const usage = { prompt: 0, completion: 0, total: 0 }
  const addUsage = (u) => {
    if (!u) return
    usage.prompt += Number(u.prompt_tokens) || 0
    usage.completion += Number(u.completion_tokens) || 0
    usage.total += Number(u.total_tokens) || (Number(u.prompt_tokens) || 0) + (Number(u.completion_tokens) || 0)
  }

  let responseText = ''
  let usedTool = null
  let toolResults = []

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
    const res = await fetch(endpoint(config.api?.baseUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(payload),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`API error ${res.status}: ${body.slice(0, 180) || res.statusText}`)
    }
    const data = await res.json()
    addUsage(data.usage)
    const msg = data.choices?.[0]?.message
    if (!msg) throw new Error('API returned no assistant message.')

    const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : []
    if (!calls.length) {
      responseText = String(msg.content ?? '').trim() || '(empty reply)'
      return {
        text: responseText,
        tool: usedTool,
        meta: {
          brain: 'api',
          thinkingMs: Math.round(performance.now() - t0),
          usage: usage.total ? usage : null,
        },
      }
    }

    usedTool = usedTool || calls[0]?.function?.name || null
    payload.messages.push(msg)
    for (const call of calls) {
      const name = call.function?.name
      const tool = Object.values(TOOL_MAP).find((t) => t.name === name)
      let result
      try {
        const args = JSON.parse(call.function?.arguments || '{}')
        result = tool ? await tool.run(args, config) : { error: `Tool "${name}" not available.` }
      } catch (err) {
        result = { error: err.message || 'Tool execution failed.' }
      }
      toolResults.push({ name, result })
      payload.messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(result),
      })
    }
  }

  return {
    text: responseText || 'I still have no answer — the tool loop kept going.',
    tool: usedTool,
    meta: {
      brain: 'api',
      thinkingMs: Math.round(performance.now() - t0),
      usage: usage.total ? usage : null,
      toolResults,
    },
  }
}
