import { safeEval, demoOrder, demoCityIndex } from './tools.js'
import { webSearch, spokenSummary } from './webSearch.js'

const delay = (ms) => new Promise((r) => setTimeout(r, ms))

const DAYS = /monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today|tonight|next week|this weekend/i

function toolOn(config, id) {
  return config.tools?.[id] !== false
}

function strip(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s'?!+\-*/.:%x]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function extractName(msgs) {
  for (const m of msgs) {
    const hit = m.text.match(
      /\b(?:my name is|my name's|call me|i am|i'm|it's|this is)\s+([a-z][a-z'\-]{1,20})\b/i,
    )
    if (hit && !/tired|sad|happy|fine|good|okay|ok|here|back|confused|lost|new|sorry|not|sure|curious|done|glad|going|working|looking/i.test(hit[1])) {
      return hit[1]
    }
  }
  return null
}

/* --------------------------------------------------------- web intent */

// Questions about the playground itself must never be sent to a search engine.
const APP_TOPIC =
  /\b(barge|voice|latency|session|microphone|mic|speaker|api key|settings|playground|this app|yourself|you|your|tools?|recap)\b/

// Question openers as speech recognition actually produces them: no
// punctuation guarantees, contractions collapsed to "whats", filler up front.
const WEB_START =
  /^(?:hey|ok|okay|so|and|um|uh)?\s*(?:please\s+)?(?:could you\s+|can you\s+|do you know\s+)?(search(?: the web)?(?: for)?|google|look up|find out about|find|tell me about|who'?s|who (?:is|was|are|were|won|invented|wrote|discovered|played|plays)|what'?s|what (?:is|are|was|were|happened)|where'?s|where (?:is|was|are)|when'?s|when (?:did|was|were|is)|how (?:many|much|old|tall|far|long)(?: (?:is|are|does|do|did|was|were|has|have))?)\s+(.+)$/

// Chit-chat that happens to start like a question after the opener is stripped.
const CHAT_QUERY = /^(up|going on|happening|new|the matter|wrong|the deal|good|the time|that|this)\b/

/**
 * Returns a search query when the user is asking a factual question, or null
 * when this is ordinary conversation. Kept deliberately strict so "what's up"
 * or "what is barge-in" never turns into a web call.
 */
function webQuery(lower) {
  if (APP_TOPIC.test(lower)) return null
  const hit = lower.match(WEB_START)
  if (!hit) return null
  const query = String(hit[2] || '')
    .replace(/^(?:the|a|an)\s+/, '')
    .replace(/^(?:in|at|on|about)\s+/, '')
    .replace(/[?.!]+$/, '')
    .trim()
  if (query.length < 3) return null
  if (CHAT_QUERY.test(query)) return null
  if (/^\d/.test(query) && !/[a-z]{3,}/.test(query)) return null
  return query
}

/* ------------------------------------------------------- topic reply bank */

const TOPICS = [
  {
    re: /\b(cricket|ipl|match|batsman|bowler|wicket|world cup|football|kabaddi)\b/i,
    replies: [
      `Sports talk — always a safe bet. Everyone has a strong opinion here. Who are you backing right now?`,
      `A {topic} fan, I see. Are we watching the season properly or just keeping tabs?`,
    ],
  },
  {
    re: /\b(music|song|spotify|playlist|band|guitar|bollywood|singer)\b/i,
    replies: [
      `Music makes everything better. What has been on repeat lately — something new or an old favourite?`,
      `Is {topic} a focus thing, a mood thing, or a nostalgia thing for you?`,
    ],
  },
  {
    re: /\b(movie|film|series|netflix|ott|show|anime)\b/i,
    replies: [
      `Story time. Are you a three-episodes-a-night person or a finish-the-season-in-one-sitting person?`,
      `Good taste. Comfort rewatch, or hunting for something new?`,
    ],
  },
  {
    re: /\b(food|hungry|lunch|dinner|recipe|cook|baking|restaurant|chai|coffee|biryani|pizza)\b/i,
    replies: [
      `Food talk, the universal icebreaker. Cooking something ambitious, or ordering everything?`,
      `{topic} time is sacred time. Sweet tooth or spicy tooth?`,
    ],
  },
  {
    re: /\b(travel|trip|vacation|holiday|flight|hotel|beach|mountain|goa|manali|abroad)\b/i,
    replies: [
      `Any discussion about travel is a good discussion. Plan-everything traveller or land-and-wing-it traveller?`,
      `That sounds like a trip worth taking. Mountains or beaches — commit to one for me.`,
    ],
  },
  {
    re: /\b(work|job|boss|office|colleague|meeting|deadline|interview|resume|promotion|team)\b/i,
    replies: [
      `Work stuff, noted. Vent first, or is this a plan-for-{topic} situation?`,
      `Deadlines and meetings — the usual suspects. What happened today that brought it up?`,
    ],
  },
  {
    re: /\b(study|exam|college|class|syllabus|placement|course|semester|marks)\b/i,
    replies: [
      `Study grind — respect. Is this staying ahead, or the classic catching-up-at-the-last-minute route?`,
      `Exam season? Tell me what is due and when.`,
    ],
  },
  {
    re: /\b(gym|exercise|fitness|workout|running|yoga|diet|weight|health)\b/i,
    replies: [
      `Wellness check. Starting something new, or restarting something old?`,
      `Consistency beats intensity, so they say. What would make this easy to keep going with?`,
    ],
  },
  {
    re: /\b(code|coding|program|developer|debug|javascript|python|react|software|algorithm)\b/i,
    replies: [
      `A fellow builder out here. What are you working on right now? I enjoy a good architecture story.`,
      `Code brain activated. What is the most annoying bug you have squashed recently?`,
    ],
  },
  {
    re: /\b(ai|machine learning|llm|chatgpt|neural|agents|robot)\b/i,
    replies: [
      `Meta, isn't it — discussing AI with an AI. What interests you: how the models work, building one, or where it all goes?`,
      `You are literally in a demo of AI tooling right now. Ask about my tools, or switch the brain to API and watch it upgrade.`,
    ],
  },
  {
    re: /\b(family|parents|kid|baby|sister|brother|mom|dad|home)\b/i,
    replies: [
      `Home matters. Tell me what is going on — good or complicated?`,
      `That sounds like it means a lot. What would help most right now?`,
    ],
  },
  {
    re: /\b(weekend|party|plans|celebrat|birthday|festival|diwali|holi|eid)\b/i,
    replies: [
      `Plans! Big plans, or glorified nothing-and-chill plans?`,
      `Nice. Social mode or sleep mode this time?`,
    ],
  },
  {
    re: /\b(book|reading|novel|author|writting|poetry)\b/i,
    replies: [
      `A reader! Are you mid-book, or between books right now?`,
      `Fiction or non-fiction — what are you into at the moment?`,
    ],
  },
  {
    re: /\b(game|gaming|valorant|bgmi|chess|ps5|xbox|steam)\b/i,
    replies: [
      `Gamer mood. Casual tonight, or the one-more-rank rabbit hole?`,
      `What are you playing at the moment — and are you winning?`,
    ],
  },
  {
    re: /\b(biography|history|science|space|planet|universe|how things work)\b/i,
    replies: [
      `Curiosity is my favourite fuel. What pulled you toward {topic}?`,
      `Fascinating territory. Want the short version or the rabbit hole?`,
    ],
  },
]

/* --------------------------------------------------------------- personas */

function bookingReply({ userMsgs, personaName }) {
  const all = userMsgs.map((m) => m.text).join(' | ')
  const name = extractName(userMsgs)
  const dayHit = all.match(new RegExp(DAYS.source, 'i'))
  const timeHit =
    all.match(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i) ||
    all.match(/\bat\s+(\d{1,2})\b/i)

  const day = dayHit ? dayHit[0].toLowerCase() : null
  const time = timeHit
    ? `${timeHit[1]}${timeHit[2] ? ':' + timeHit[2] : ':00'}${timeHit[3] ? ' ' + timeHit[3].toUpperCase().replace(/\./g, '') : ''}`
    : null

  if (!day) return { text: 'Of course. What day should I hold?', done: false }
  if (!time) return { text: `Got it — ${day}. What time works for you?`, done: false }
  if (!name) return { text: `${day} at ${time} works. Whose name should I put down?`, done: false }
  if (!userMsgs.some((m) => /^\s*(yes|yep|yeah|sure|confirm|go ahead)\b/i.test(m.text))) {
    return {
      text: `Perfect — ${day} at ${time}, under the details we have. Should I confirm that booking?`,
      done: false,
    }
  }
  return {
    text: `You are all set${name ? ', ' + name : ''}. ${day} at ${time} is confirmed and I have logged the details. See you then!`,
    done: true,
  }
}

function supportReply(lower, config) {
  if (/(password|log ?in|sign ?in|locked out)/.test(lower)) {
    return 'For a locked account, use the reset link on the sign-in screen and I can get a fresh one moving. Would you like me to do that now?'
  }
  if (/(refund|money back|return)/.test(lower)) {
    return 'Refunds land on the original card within three to five business days. I can start one as soon as you give me the order number — do you have it handy?'
  }
  if (/(ship|deliver|arrive|track)/.test(lower) && toolOn(config, 'order')) {
    return "I can check that right now — give me your order number, or say something like 'look up order 48213'."
  }
  if (/(slow|bug|broken|crash|error|not working)/.test(lower)) {
    return 'Sorry about that — that should go to engineering with detail. What were you doing right before it broke?'
  }
  if (/(cancel|subscription|plan|billing)/.test(lower)) {
    return 'I can walk you through cancellation or a plan change. One heads-up: some features sit behind the higher tier. Want the exact steps?'
  }
  return 'I hear you. Tell me a bit more about what happened and I will find the fastest path to a fix.'
}

function guideReply(lower) {
  if (/(barge|interrupt|stop.*talk|cut.*off)/.test(lower)) {
    return 'Barge-in means you can talk over me — I stop speaking as soon as your voice is detected. Flip the barge-in toggle in settings, then try it while I am talking.'
  }
  if (/(voice|sound|speak|tone|accent)/.test(lower)) {
    return 'The voice picker lists every voice your browser ships with, and the rate and pitch sliders tune it. Pick one, start a session, and you will hear it immediately.'
  }
  if (/(latency|fast|slow|delay|how long)/.test(lower)) {
    return 'Each reply reports three numbers: thinking time for the model, first-audio time for speech synthesis, and total round trip. They sit under the last agent bubbles.'
  }
  if (/(tool|function|weather|calculate|order)/.test(lower)) {
    return 'I carry demo tools for time, calculator, weather, and order lookup, plus a web lookup that answers factual questions from the live web. Toggle any of them off in the tools list and I stop calling them.'
  }
  if (/(key|api|model|brain|llm|openai|sarvam|groq)/.test(lower)) {
    return 'Settings → Brain → API. Pick a provider chip or paste your own base URL and key — the key never leaves this browser, and the reply then comes from a real model.'
  }
  if (/(recap|repeat|what did i say|summary)/.test(lower)) {
    return 'Just say "give me a recap" and I will read the whole thread back to you.'
  }
  if (/(voice mode|session|start|mic|microphone|permission)/.test(lower)) {
    return 'Press Start session, allow the microphone, and speak normally — I hand the turn back after the silence cutoff you set. Prefer typing? The composer below works any time.'
  }
  return 'Good question. Configure the agent on the left, start a session, then talk or type. Ask about barge-in, tools, voices, or latency for specifics.'
}

/* ------------------------------------------------------------- small talk */

function casualReply(lower, turnCount, userName) {
  const nameBit = userName ? `, ${userName}` : ''
  if (/^(hi|hello|hey|yo|howdy|good (morning|afternoon|evening)|namaste)\b/.test(lower)) {
    const hellos = [
      `Hey${nameBit}, good to hear you. Where should we start?`,
      `Hi${nameBit}! What are you in the mood to talk about?`,
      `Hello${nameBit}. So — what is on your mind today?`,
      `Namaste${nameBit}. What would you like to try first?`,
    ]
    return hellos[turnCount % hellos.length]
  }
  if (/(how are you|how's it going|how do you do|how is everything)/.test(lower)) {
    return 'Running smoothly — audio in, audio out, no complaints. How is your day going?'
  }
  if (/(who are you|your name|are you (a )?(bot|human|ai|robot|person)|are you real)/.test(lower)) {
    return 'I am a demo voice agent running right here in your browser — a scripted brain by default, and a real API brain the moment you paste a key. Not human, but I do listen.'
  }
  if (/(what can you do|^help$|capabilities|what should i ask)/.test(lower)) {
    return 'I can look things up on the web, keep the time, do arithmetic on the fly, look up a demo order, check demo weather, book an appointment, and walk you through this playground. Try asking me who someone is, or ask about barge-in if you want the party trick.'
  }
  if (/(recap|what did i say|catch me up|summary of our)/.test(lower)) {
    return 'Say "recap" once more and I will read the whole thread back to you.'
  }
  if (/(thank|thanks|appreciate|cheers)/.test(lower)) {
    return `Anytime${nameBit}. Anything else you want to try?`
  }
  if (/(bye|goodbye|see ya|that's all|that is all|have a good|good night)/.test(lower)) {
    return 'Sounds good — ending here. Start a new session whenever you want to pick this back up.'
  }
  if (/(joke|make me laugh|something funny)/.test(lower)) {
    return 'Why did the microphone break up with the speaker? Too much feedback. Want one more, or back to business?'
  }
  if (/(love you|you'?re the best|you are the best|amazing|impressive)/.test(lower)) {
    return 'Careful — that goes straight to my coefficients. But thank you. Anything else?'
  }
  if (/(how do you work|what are you made of|under the hood|how does this work)\b/.test(lower)) {
    return 'Under the hood: your microphone feeds a voice-activity detector, the Web Speech API turns your words into text, a brain writes the reply — scripted here, your API key elsewhere — and speech synthesis talks it back. Latency is measured per turn.'
  }
  return null
}

/* -------------------------------------------------------------- fallbacks */

const QUESTION_TEMPLATES = [
  'On {topic}: my practical take — start with the smaller outcome you could hit this week, not the perfect end state. What is the context around it for you?',
  'Depends on constraints. {topic} is the same as anything: time, money, or people — which one is actually tight for you?',
  'The honest take on {topic}: the bottleneck is rarely the plan, it is week three. What would success look like for you?',
  'Let me split that. {topic} has a "what", a "why" and a "how" — which part is the live question for you?',
  'Good question. My two cents on {topic}: the obvious path usually works when someone actually does it. What has stopped things so far?',
]

const STATEMENT_TEMPLATES = [
  'Noted — {topic}. Give me one more detail: what happened right before this, or what happens next?',
  'So — {topic}. Two ways we can go: dig into the detail, or zoom out and plan. Your call.',
  'Okay, {topic}. If you want a concrete next step, give me one constraint — time, money, or people — and I will suggest one.',
  'Got it, {topic}. What would a good outcome look like on your end? Even one sentence helps.',
]

const LISTEN_ACKS = [
  'Right — and then?',
  'Interesting. What did that change for you?',
  'Okay, that helps me picture it. Keep going.',
  'Mm-hm. What is the part you are least sure about?',
  'Following you. What happened next?',
  'I am with you so far. What came of it?',
]

function recap(userMsgs) {
  const joined = userMsgs
    .map((m) => m.text.replace(/\s+/g, ' ').trim())
    .join(' ')
  const words = joined.split(' ').filter(Boolean)
  const lastFew = words.slice(-45).join(' ')
  return `Quick recap of what you have told me: ${lastFew}. That is the thread so far — where shall we take it next?`
}

/* -------------------------------------------------------------------- main */

export async function respondLocal({ messages, persona, config }) {
  await delay(240 + Math.random() * 320)

  const userMsgs = messages.filter((m) => m.role === 'user')
  const agentMsgs = messages.filter((m) => m.role === 'agent')
  const last = userMsgs[userMsgs.length - 1]?.text ?? ''
  const lower = strip(last)
  const turnCount = userMsgs.length
  const userName = extractName(userMsgs)
  const toolsUsed = []

  // Admit the demo-brain limitation at most once per session.
  const alreadyNagged = agentMsgs.some(
    (m) => m.text.includes('offline demo brain') || m.text.includes('Key in settings'),
  )

  const finish = (text, extraTool) => ({
    text,
    tool: extraTool || toolsUsed[0] || null,
    meta: { brain: 'local' },
  })

  if (!lower) return finish("I didn't catch that — say it once more?")

  if (/^(stop|wait|hold on|pause|actually|never ?mind|cancel|scratch that)\b/.test(lower)) {
    return finish('Sure, paused. Where were we?')
  }

  // Recap support — read the user's own thread back.
  if (/\b(recap|what did i say|catch me up|summary of our|repeat the session)\b/.test(lower)) {
    return finish(recap(userMsgs))
  }

  // Tool intents ------------------------------------------------------------
  if (
    toolOn(config, 'calc') &&
    (/[\d)\s]\s*[+\-*/x%]\s*\d/.test(lower) ||
      (/\b(calculat|compute|what'?s|how much is)\b/.test(lower) && /\d/.test(lower)))
  ) {
    const exprSource = last.replace(/^[^0-9(-]*/, '').replace(/[?]$/, '')
    const value = safeEval(exprSource)
    if (value != null) {
      toolsUsed.push('calc')
      await delay(140)
      return finish(`${exprSource.trim()} is ${value}. Anything else on the numbers front?`)
    }
  }

  if (
    toolOn(config, 'time') &&
    /\b(time|date|today|clock|day is it)\b/.test(lower) &&
    !/\b(your|best|good|working|spare)\b\s*time\b/.test(lower)
  ) {
    const now = new Date()
    const time = now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    const date = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
    toolsUsed.push('time')
    await delay(140)
    return finish(`It is ${time} on ${date}. Need anything else before we wrap up?`)
  }

  if (toolOn(config, 'weather') && /\bweather\b|\b(rain|sunny|temperature outside)\b/.test(lower)) {
    const cityHit = last.match(/\b(?:in|for|at)\s+([A-Za-z\s-]{2,30})/)
    const city = (cityHit?.[1] || 'Seattle').replace(/[.?!]+$/, '').trim()
    const w = ['clear skies', 'light rain', 'overcast', 'partly cloudy'][demoCityIndex(city)]
    const t = 14 + (demoCityIndex(city) % 8)
    toolsUsed.push('weather')
    await delay(160)
    return finish(`Demo forecast for ${city}: ${t} degrees and ${w} — placeholder data, not a real forecast. Anything else?`)
  }

  if (
    toolOn(config, 'order') &&
    /\b(order|package|shipment|delivery|track)\b/.test(lower) &&
    /\d{3,}/.test(last)
  ) {
    const id = (last.match(/\d{3,}/) || ['0'])[0]
    const o = demoOrder(id)
    toolsUsed.push('order')
    await delay(160)
    return finish(`Order ${o.orderId} is ${o.status} and should arrive ${o.eta}, shipped from the ${o.from}. Demo data, but the real workflow.`)
  }

  if (toolOn(config, 'order') && /\b(where.?s|track|status of|check my) .*order\b|\border (status|track)/.test(lower)) {
    const support = supportReply(lower, config)
    if (support) return finish(support)
    return finish('Give me the order number and I will pull it up right away.')
  }

  // Web lookup — the thing that makes factual questions answerable offline.
  if (toolOn(config, 'web')) {
    const query = webQuery(lower)
    if (query) {
      try {
        const found = await webSearch({
          query,
          provider: config.search?.provider || 'auto',
          apiKey: config.search?.apiKey || '',
        })
        const summary = spokenSummary(found.answer || found.results[0]?.snippet || '')
        toolsUsed.push('web')
        if (summary) {
          return finish(`Here is what I found on ${query}: ${summary}`)
        }
        return finish(
          `I searched but nothing solid came back for ${query}. Try a slightly different phrase?`,
        )
      } catch (err) {
        toolsUsed.push('web')
        return finish(
          `I tried to look up ${query} but the search failed — ${err.message || 'network error'}.`,
        )
      }
    }
  }

  // Persona-specific flows ----------------------------------------------------
  if (persona.id === 'booking') {
    return finish(bookingReply({ userMsgs, personaName: 'your appointment' }).text)
  }
  if (persona.id === 'support') {
    const reply = supportReply(lower, config)
    if (reply) return finish(reply)
  }
  if (persona.id === 'guide') {
    return finish(guideReply(lower))
  }

  // Small talk /
  const casual = casualReply(lower, turnCount, userName)
  if (casual) return finish(casual)

  if (/\b(?:my name is|call me)\s+/.test(lower)) {
    return finish(`Nice to meet you, ${userName || 'there'}. What is on your mind today?`)
  }

  const topicWords = lower.match(/\b[a-z]{5,}\b/g) || []
  const subject = topicWords[topicWords.length - 1] || 'that'
  const seed = turnCount + (lower.length % 5)

  // Topic library — keeps the chat alive about common real-world things.
  for (const t of TOPICS) {
    if (t.re.test(lower)) {
      const pick = t.replies[seed % t.replies.length].replace('{topic}', 'this')
      return finish(pick)
    }
  }

  const isQuestion =
    /\?$/.test(last.trim()) ||
    /^(what|why|how|when|where|who|which|can|could|should|would|will|is|are|do|does|did)\b/.test(lower)

  if (isQuestion) {
    if (!alreadyNagged && seed % 3 === 0 && !toolOn(config, 'web')) {
      return finish(
        `Straight answer on ${subject}: I am the offline demo brain, so ${subject} questions get a scripted take rather than real research. To unlock real answers, open the Settings panel on the left, switch Brain to API, and paste your API key there — it stays in your browser. Meanwhile I can keep time, run math, or track a demo order — want one?`,
      )
    }
    const pool = QUESTION_TEMPLATES.map((t) => t.replaceAll('{topic}', subject))
    return finish(pool[seed % pool.length])
  }

  if (/\b(interesting|nice|good|great|cool|awesome|haha|lol|wow)\b/.test(lower) && last.length < 30) {
    return finish(LISTEN_ACKS[seed % LISTEN_ACKS.length])
  }

  const interesting = lower
    .split(' ')
    .filter((w) => w.length > 4 && !/^(about|would|could|there|their|think)/.test(w))
  if (interesting.length) {
    const statements = STATEMENT_TEMPLATES.map((t) => t.replaceAll('{topic}', interesting[0]))
    return finish(statements[seed % statements.length])
  }

  return finish(LISTEN_ACKS[(seed + 2) % LISTEN_ACKS.length])
}

function trimEnd(s) {
  return String(s).trim()
}
