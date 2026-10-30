import { respondLocal } from './brainLocal.js'
import { respondRemote } from './brainRemote.js'

/**
 * Dispatches to the configured brain. `messages` uses roles
 * user | agent | system with `{ role, text }`.
 * Resolves { text, tool, meta } or rejects with an Error surfaced in the UI.
 */
export async function respondAgent({ messages, persona, config }) {
  if (config.brain === 'api') {
    return respondRemote({ messages, persona, config })
  }
  return respondLocal({ messages, persona, config })
}
