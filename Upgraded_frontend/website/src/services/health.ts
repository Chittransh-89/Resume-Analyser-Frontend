/**
 * What the backend badge is allowed to say.
 *
 * Two answers, not five. A visitor only wants to know one thing: can this app
 * talk to its backend right now? "Starting up" and "Not ready" looked like a
 * backend that was nearly there and then was not, and the badge flickered
 * between them while nothing was wrong with the connection. If `/api/health`
 * answers with this API's own shape and `status: "online"`, the backend is
 * online. Anything else is offline.
 *
 * `brain_loaded` is deliberately **not** part of the verdict: the model layer
 * loads on first use and the API answers requests without it, so a false value
 * describes a warm-up, not an outage. The Health response still carries it for
 * anyone who wants the detail.
 *
 * No React and no network here, so the rule can be tested with the Node runner.
 */

export type BackendState = 'checking' | 'online' | 'offline'

/**
 * A reachable URL is not the same as this backend. Online requires the payload
 * to be this API's own shape: a `name` field, which a generic mock or a
 * different service on the same port will not return, and `status: "online"`.
 */
export function interpretHealth(payload: unknown): BackendState {
  if (!payload || typeof payload !== 'object') return 'offline'

  const record = payload as Record<string, unknown>
  if (typeof record.name !== 'string' || record.name.trim() === '') return 'offline'
  if (record.status !== 'online') return 'offline'

  return 'online'
}
