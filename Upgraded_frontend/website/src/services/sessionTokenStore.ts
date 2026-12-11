/**
 * Tab-scoped storage for the Google ID token, so a reload keeps the session.
 *
 * Why this exists
 * ---------------
 * The backend verifies the token on every request, so the browser only has to
 * carry it. Keeping it in memory alone meant a reload reached the login page:
 * Google's silent One Tap restore (`auto_select` / `prompt()`) is not reliable.
 * Google answers only when the browser has a Google session, the user has not
 * opted out of third-party sign-in, the One Tap cooldown has passed, and FedCM
 * allows the automatic flow. That is a set of conditions this app cannot meet
 * on every reload.
 *
 * Why sessionStorage, not localStorage and not a cookie
 * -----------------------------------------------------
 * - `localStorage` is shared by every tab and lives until it is deleted. A
 *   credential there outlives the visit that created it.
 * - A cookie cannot be relied on here: the frontend and the API are on two
 *   `*.vercel.app` domains, which are different sites, so the cookie is
 *   third-party. Third-party cookies are blocked in several browsers and
 *   private windows. A cookie would also need credentialed CORS and CSRF
 *   protection, which this app does not have.
 * - `sessionStorage` belongs to one tab and is cleared when that tab closes.
 *   The token lives no longer than the visit and never spreads to another tab.
 *
 * What this changes about the threat model
 * ----------------------------------------
 * Script running on this origin can read the token. Such script could already
 * read it from memory while the tab was open, so the new exposure is that the
 * token now survives a reload in the same tab, not a new kind of access. Backend
 * checks are unchanged: the token is still short-lived, audience-bound, owner
 * checked, and refused with 401 when it is expired or invalid.
 *
 * Nothing here is ever logged. The key holds one value: the token.
 */

/** The one key this module writes. */
const TOKEN_KEY = 'careerbuddy.idToken'

/** Treat a token this close to `exp` as spent, so no request races the expiry. */
const EXPIRY_SKEW_SECONDS = 60

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/**
 * The tab's storage, or `null` when it is missing or blocked (private mode,
 * a browser setting, the Node test runner). A caller must treat `null` as
 * "nothing is stored", never as an error.
 */
function storage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch {
    return null
  }
}

/** The token's claims, or `null` when it is not a readable JWT payload. */
function payloadOf(token: string): Record<string, unknown> | null {
  const parts = token.split('.')
  if (parts.length !== 3 || !parts[1]) return null

  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const claims = JSON.parse(atob(padded)) as unknown
    return claims && typeof claims === 'object' ? (claims as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** The token's `exp` in seconds, or `null`. Display-side bookkeeping only. */
export function tokenExpiresAt(token: string): number | null {
  const exp = payloadOf(token)?.exp
  return typeof exp === 'number' && Number.isFinite(exp) ? exp : null
}

/**
 * True when the token is well formed and not expired.
 *
 * This is not verification: a browser cannot check a signature. It only avoids
 * restoring a token the server is certain to refuse. The server decides.
 */
export function isUsableIdToken(token: string, nowMs = Date.now()): boolean {
  const expiresAt = tokenExpiresAt(token)
  if (expiresAt === null) return false
  return expiresAt * 1000 - EXPIRY_SKEW_SECONDS * 1000 > nowMs
}

/** The stored token for this tab, or `null`. An unusable token is removed. */
export function readSessionToken(nowMs = Date.now()): string | null {
  const store = storage()
  if (!store) return null

  let raw: string | null = null
  try {
    raw = store.getItem(TOKEN_KEY)
  } catch {
    return null
  }

  const token = typeof raw === 'string' ? raw.trim() : ''
  if (!token) return null

  if (!isUsableIdToken(token, nowMs)) {
    clearSessionToken()
    return null
  }
  return token
}

/**
 * Save a token for this tab. A malformed or already-expired token is not saved,
 * so a reload can never restore a credential the server would refuse.
 */
export function writeSessionToken(token: string, nowMs = Date.now()): void {
  const store = storage()
  if (!store) return

  const value = typeof token === 'string' ? token.trim() : ''
  if (!value || !isUsableIdToken(value, nowMs)) return

  try {
    store.setItem(TOKEN_KEY, value)
  } catch {
    // Storage can be full or blocked. The in-memory token still works until the
    // next reload; the next reload then asks Google, exactly as before.
  }
}

/** Remove the stored token. Called on sign-out, failure and any 401. */
export function clearSessionToken(): void {
  const store = storage()
  if (!store) return
  try {
    store.removeItem(TOKEN_KEY)
  } catch {
    // Nothing else to do: a token that cannot be removed is also unreadable
    // only if storage is broken; the server still decides every request.
  }
}

export const SESSION_TOKEN_KEY = TOKEN_KEY
