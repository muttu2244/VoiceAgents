Coming back to this workspace, in priority order:

1. VERIFY THE APP — this session's shell was broken (all run_terminal_command calls failed
   with "bash.exe not found" from the desktop app), so `npm run build` has never been executed.
   Run: npm run build, then npm run dev, and open http://localhost:5173 in Chrome.
   Check: Home hero renders with the four product tiles; nav switches Home / Catalogue /
   Playground; catalogue search + category chips filter; drawer opens; "Open in playground →"
   deep-links with the model banner; Start session requests the mic; typed composer works.

2. FILE INVENTORY (all inside src/):
   App.jsx (hash router #/, #/catalog, #/playground) · ui/Home.jsx (Indus-style hero, four
   product tiles, use-case band) · ui/Catalogue.jsx (search, category chips, cards, detail
   drawer) · ui/Playground.jsx (config panel + live session + transcript) ·
   session/useLiveSession.js (VAD endpointing, turn loop, barge-in, latency metrics) ·
   agent/brain.js + brainLocal.js + brainRemote.js (local scripted brain + BYO OpenAI-compatible
   API brain with bounded tool loop) · agent/tools.js · voice/speech.js (Web Speech STT +
   sentence-wise TTS with barge-in cancel) · voice/vad.js (mic meter + endpointing) ·
   presets.js · catalog/models.js (Sarvam-style dataset, 13 models) · styles.css (dark DevEx
   theme, includes hero/tiles section at the end).

3. POSITIONING (researched): Indus (/indus and /model-catalogue) is login-walled; the public
   page copy confirms the taglines "India's full-stack AI platform" and "Agentic AI platform for
   work, voice, coding, and content", four product tiles (Voice Agents, Sarvam API, Content
   Studio, Cowork), and dev-nav around model catalogue / API playground / API keys / MCP / rate
   limits. Two of the four tiles are honestly marked "Coming soon" in Home.jsx because this
   build only implements the playground and catalogue.

4. KNOWN NITS TO RE-CHECK when the build runs:
   - react/react-dom were installed earlier (node_modules exists); verify nothing else is missing.
   - styles.css uses color-mix() — modern browsers only, fine for dev.
   - The catalogue dataset is a static demo built from public Sarvam docs (docs.sarvam.ai),
     prices are pay-as-you-go INR ex-GST; not live Indus data.

5. NEXT STEPS you may want: wire brainRemote.js against Sarvam's real chat/completions endpoint
   (base URL https://api.sarvam.ai/v1 if their API is OpenAI-compatible), deploy via Freebuff
   Sites, or finish uncommitted git housekeeping.
