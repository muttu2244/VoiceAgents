// Model catalogue data. Modeled on Sarvam's public model lineup (docs.sarvam.ai),
// with the fields a catalogue card and detail view need, kept separate from
// presentation so the dataset can be swapped for a real API later.
// Prices are Sarvam's published pay-as-you-go rates in INR (ex-GST).

export const CATEGORIES = [
  { id: 'llm', label: 'Conversational LLM', icon: '🧠' },
  { id: 'stt', label: 'Speech-to-text', icon: '🎙️' },
  { id: 'tts', label: 'Text-to-speech', icon: '🔊' },
  { id: 'translate', label: 'Translation', icon: '🌐' },
  { id: 'vision', label: 'Vision & OCR', icon: '🛰️' },
  { id: 'clone', label: 'Voice cloning', icon: '🧬' },
  { id: 'legacy', label: 'Legacy & open-weight', icon: '🗄️' },
]

const INR = '₹'
const CAT = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]))

export const MODELS = [
  {
    id: 'sarvam-105b',
    name: 'Sarvam-105B',
    category: 'llm',
    status: 'Live',
    input: ['Text'],
    output: ['Text'],
    languages: '10 Indian languages + English (incl. native, romanized, code-mixed)',
    contextWindow: '128K tokens',
    contextShort: '128K ctx',
    pricing: `${INR}15 / 1M input · ${INR}60 / 1M output`,
    blurb:
      'Flagship reasoning model for complex tasks across text generation, summarization, and agentic workflows.',
    bullets: [
      'Strong reasoning, coding, and synthesis on Indic inputs',
      'Cached input tokens billed at ₹5 / 1M',
      'Works for chat, extraction, classification, and tool calling',
    ],
    apiExample: `curl https://api.sarvam.ai/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer $SARVAM_API_KEY" \\
  -d '{
    "model": "sarvam-105b",
    "messages": [{"role": "user", "content": "Summarize this in Hindi"}]
  }'`,
    docs: 'https://docs.sarvam.ai/api/getting-started/models/sarvam-105b',
    playground: 'agent',
  },
  {
    id: 'sarvam-105b-conversations',
    name: 'Sarvam-M Conversations',
    category: 'llm',
    status: 'Live',
    input: ['Text'],
    output: ['Text'],
    languages: '10 Indian languages + English (incl. native, romanized, code-mixed)',
    contextWindow: '32K tokens',
    contextShort: '32K ctx',
    pricing: `${INR}15 / 1M input · ${INR}60 / 1M output`,
    blurb:
      'Chat-tuned sibling of the flagship, built for real-time conversational agents and fast, turn-based dialogue.',
    bullets: [
      'Optimized for low-latency conversation loops',
      'Handles code-mixed and romanized Indic speech transcripts',
      'Same chat-completions interface as Sarvam-105B',
    ],
    apiExample: `curl https://api.sarvam.ai/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer $SARVAM_API_KEY" \\
  -d '{
    "model": "sarvam-105b-conversations",
    "messages": [{"role": "user", "content": "Namaste, account block ho gaya hai"}]
  }'`,
    docs: 'https://docs.sarvam.ai/api/getting-started/models/sarvam-105b',
    playground: 'agent',
  },
  {
    id: 'saaras-v4',
    name: 'Saaras v4',
    category: 'stt',
    status: 'Live',
    input: ['Audio', 'Text'],
    output: ['Text'],
    languages: '22 Indian languages + English, Global English',
    contextWindow: null,
    contextShort: null,
    pricing: `${INR}0.49 / min (standard) · diarization billed separately`,
    blurb:
      'Speech recognition and translation with five output modes: transcribe, translate, verbatim, transliterate, and code-mix.',
    bullets: [
      'One model, five output modes',
      'Covers 23 language targets including Global English',
      'Streaming-friendly for voice agents',
    ],
    apiExample: `curl https://api.sarvam.ai/speech-to-text \\
  -H "Authorization: Bearer $SARVAM_API_KEY" \\
  -F "file=@sample.wav" \\
  -F "model=saaras_v4" \\
  -F "mode=transcribe"`,
    docs: 'https://docs.sarvam.ai/api/getting-started/models/saaras',
    playground: 'voice',
  },
  {
    id: 'saaras-v3',
    name: 'Saaras v3',
    category: 'stt',
    status: 'Live',
    input: ['Audio', 'Text'],
    output: ['Text'],
    languages: '22 Indian languages + English',
    contextWindow: null,
    contextShort: null,
    pricing: `${INR}0.49 / min (standard)`,
    blurb:
      'The widely default Saaras generation: robust multilingual speech-to-text with translate and transliterate modes.',
    bullets: [
      'Battle-tested default until v4',
      'Same multimodal audio input as v4',
      'Ideal when v4 English tuning is not needed',
    ],
    apiExample: `curl https://api.sarvam.ai/speech-to-text \\
  -H "Authorization: Bearer $SARVAM_API_KEY" \\
  -F "file=@sample.wav" \\
  -F "model=saaras_v3"`,
    docs: 'https://docs.sarvam.ai/api/getting-started/models/saaras',
    playground: 'voice',
  },
  {
    id: 'bulbul-v4-flash',
    name: 'Bulbul v4 Flash',
    category: 'tts',
    status: 'Live',
    input: ['Text'],
    output: ['Audio'],
    languages: '22 Indian languages + English (per-speaker coverage varies)',
    contextWindow: null,
    contextShort: null,
    pricing: `${INR}1 / 1,000 characters`,
    blurb:
      'Fast voice generation with 200+ persona voices, tuned for agents that need instantly audible replies.',
    bullets: [
      '200+ persona voices',
      'Low latency for voice-agent flows',
      'Per-character pricing at the standard tier',
    ],
    apiExample: `curl https://api.sarvam.ai/text-to-speech \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer $SARVAM_API_KEY" \\
  -d '{
    "model": "bulbul_v4_flash",
    "text": "आपका ऑर्डर शिप हो गया है",
    "speaker": "anushka"
  }'`,
    docs: 'https://docs.sarvam.ai/api/getting-started/models/bulbul',
    playground: 'voice',
  },
  {
    id: 'bulbul-v3',
    name: 'Bulbul v3',
    category: 'tts',
    status: 'Live',
    input: ['Text'],
    output: ['Audio'],
    languages: 'Multiple Indian languages',
    contextWindow: null,
    contextShort: null,
    pricing: `${INR}3 / 1,000 characters`,
    blurb:
      'Prior Bulbul generation with 30+ named speakers; current API default when no model is specified.',
    bullets: [
      '30+ named speakers, per-language coverage',
      'Same payload shape as v4 Flash',
      'Fallback voice for production apps',
    ],
    apiExample: `curl https://api.sarvam.ai/text-to-speech \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer $SARVAM_API_KEY" \\
  -d '{
    "model": "bulbul_v3",
    "text": "Namaste, aapka swagat hai",
    "speaker": "meera"
  }'`,
    docs: 'https://docs.sarvam.ai/api/getting-started/models/bulbul',
    playground: 'voice',
  },
  {
    id: 'sarvam-translate',
    name: 'Sarvam Translate',
    category: 'translate',
    status: 'Live',
    input: ['Text'],
    output: ['Text'],
    languages: '22 Indian languages + English',
    contextWindow: null,
    contextShort: null,
    pricing: `${INR}2 / 1,000 characters`,
    blurb:
      'Text translation across all major Indian languages and English with high-frequency coverage.',
    bullets: [
      'Same 23-language grid as Saaras',
      'Per-character pricing on self-serve plans',
      'Single POST with source and target language',
    ],
    apiExample: `curl https://api.sarvam.ai/translate \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer $SARVAM_API_KEY" \\
  -d '{
    "input": "Where is my order?",
    "source_language_code": "en-IN",
    "target_language_code": "hi-IN"
  }'`,
    docs: 'https://docs.sarvam.ai/api/getting-started/models/saaras',
    playground: 'agent',
  },
  {
    id: 'mayura',
    name: 'Mayura',
    category: 'translate',
    status: 'Live',
    input: ['Text'],
    output: ['Text'],
    languages: '10 Indian languages + English',
    contextWindow: null,
    contextShort: null,
    pricing: `${INR}2 / 1,000 characters`,
    blurb:
      'Translation model tuned for the ten most-served Indian languages, used alongside Saaras translate mode.',
    bullets: [
      'Narrower but smoother language grid',
      'Pairs well with chat flows that need a translation hop',
      'Same translate endpoint family',
    ],
    apiExample: `curl https://api.sarvam.ai/translate \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer $SARVAM_API_KEY" \\
  -d '{
    "input": "Confirm the booking",
    "source_language_code": "en-IN",
    "target_language_code": "kn-IN",
    "model": "mayura"
  }'`,
    docs: 'https://docs.sarvam.ai/api/getting-started/models/saaras',
    playground: 'agent',
  },
  {
    id: 'sarvam-vision',
    name: 'Sarvam Vision',
    category: 'vision',
    status: 'Live',
    input: ['Image', 'Text'],
    output: ['Text'],
    languages: '22 Indian languages + English',
    contextWindow: '3B params (VLM)',
    contextShort: '3B VLM',
    pricing: `${INR}0.50 / page digitized · ${INR}1 / page extracted`,
    blurb:
      '3B vision-language model for document extraction, table-to-text conversion, and structure-preserving OCR on 22 Indic scripts.',
    bullets: [
      'Reads scanned and native-script documents',
      'Table extraction to markdown or JSON',
      'Per-page pricing on digitization and extraction',
    ],
    apiExample: `curl https://api.sarvam.ai/ocr \\
  -H "Authorization: Bearer $SARVAM_API_KEY" \\
  -F "file=@invoice.jpg" \\
  -F "model=sarvam_vision"`,
    docs: 'https://docs.sarvam.ai/api/getting-started/models/sarvam-vision',
    playground: null,
  },
  {
    id: 'sarvam-instant-voice-cloning',
    name: 'Sarvam Instant Voice Cloning',
    category: 'clone',
    status: 'Beta',
    input: ['Audio', 'Text'],
    output: ['Audio'],
    languages: 'Per-language availability mirrors Bulbul coverage',
    contextWindow: null,
    contextShort: null,
    pricing: 'Per-character TTS billing, beta pricing via contact',
    blurb:
      'Build a reusable voice from a small sample, then generate speech in it through the TTS pipeline.',
    bullets: [
      'Instant cloning from short reference audio',
      'Integrates with Bulbul speakers list',
      'Beta capability pending general availability',
    ],
    apiExample: `curl https://api.sarvam.ai/clone-voice \\
  -H "Authorization: Bearer $SARVAM_API_KEY" \\
  -F "reference=@my_voice.wav" \\
  -F "name=vocalist"`,
    docs: 'https://docs.sarvam.ai/api/getting-started/models/bulbul',
    playground: 'voice',
  },
  {
    id: 'sarvam-1',
    name: 'Sarvam-1',
    category: 'legacy',
    status: 'Legacy',
    input: ['Text'],
    output: ['Text'],
    languages: 'Multilingual (open weights)',
    contextWindow: '2B params',
    contextShort: '2B',
    pricing: 'Open weights (free on Hugging Face)',
    blurb:
      'Compact 2B text-completion model released as open weights — useful for on-device or fine-tuned experiments.',
    bullets: [
      '2B parameters, chat + completion format',
      'Hosted weights on Hugging Face',
      'Not on current hosted API line',
    ],
    apiExample: `from transformers import AutoModelForCausalLM, AutoTokenizer\nmodel = AutoModelForCausalLM.from_pretrained("sarvamai/sarvam-1")\ntok = AutoTokenizer.from_pretrained("sarvamai/sarvam-1")`,
    docs: 'https://huggingface.co/sarvamai/sarvam-1',
    playground: 'agent',
  },
  {
    id: 'sarvam-m',
    name: 'Sarvam-M',
    category: 'legacy',
    status: 'Deprecated',
    input: ['Text'],
    output: ['Text'],
    languages: '10 Indian languages + English',
    contextWindow: '≈8K tokens',
    contextShort: '8K ctx',
    pricing: 'No longer sold; see Sarvam-105B',
    blurb:
      'Earlier flagship chat model, now marked deprecated and retired from the API in favor of the 105B line.',
    bullets: [
      'Retired from hosted API',
      'Retained here for compatibility history',
      'Migrate chat flows to Sarvam-105B',
    ],
    apiExample: `curl https://api.sarvam.ai/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer $SARVAM_API_KEY" \\
  -d '{
    "model": "sarvam-m",
    "messages": [{"role": "user", "content": "Hello"}]
  }'`,
    docs: 'https://docs.sarvam.ai/api/getting-started/models',
    playground: 'agent',
  },
]

export const CAT_INFO = CAT

export function getModel(id) {
  return MODELS.find((m) => m.id === id) || null
}

export function categoryInfo(id) {
  return CAT[id] || { id, label: id, icon: '■' }
}
