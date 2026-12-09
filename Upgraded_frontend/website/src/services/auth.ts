/**
 * The one place that holds the Google ID token and the chat session id.
 *
 * Both live in module variables. Nothing is written to localStorage,
 * sessionStorage, a cookie or IndexedDB: a refresh, a new tab or a crash
 * leaves no credential behind in the browser.
 *
 * This module has no imports on purpose. It is plain state plus a listener
 * list, so it can be tested with the Node test runner and used outside React.
 * The React binding is `src/hooks/useAuth.ts`.
 */

export type AuthStatus = 'signed-out' | 'signing-in' | 'signed-in' | 'auth-error'

/**
 * Why the conversation had to be dropped. The chat page listens for this and
 * resets the visible transcript, so no history crosses an account boundary.
 */
export type SessionResetReason =
  | 'sign-in'
  | 'sign-out'
  | 'sign-in-required'
  | 'scope-mismatch'
  | 'manual'

/**
 * The Google profile shown in the UI, read from the ID token's own claims.
 *
 * Display only. The backend never accepts a name, an email or a picture as
 * proof of identity: it verifies the token itself and reads only what it
 * checked. Nothing here is ever sent as an identity claim.
 */
export interface AuthAccount {
  readonly name: string | null
  readonly email: string | null
  readonly picture: string | null
}

function displayString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/**
 * Read the token's payload so the UI can greet the right person.
 *
 * The payload is *not* verified here — a browser cannot verify a signature, and
 * this one does not try. Anything that matters is decided by the API from the
 * same token, so a tampered payload could only change what this browser shows
 * itself.
 */
function accountFromIdToken(token: string): AuthAccount | null {
  const payload = token.split('.')[1]
  if (!payload) return null

  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const claims = JSON.parse(atob(padded)) as Record<string, unknown>

    const picture = displayString(claims.picture)

    return {
      name: displayString(claims.name) ?? displayString(claims.given_name),
      email: displayString(claims.email),
      // Only an https image is ever put in an <img src>.
      picture: picture && /^https:\/\//i.test(picture) ? picture : null,
    }
  } catch {
    return null
  }
}

export interface AuthState {
  readonly status: AuthStatus
  /** Neutral message for the user (for example "your sign-in expired"). */
  readonly notice: string | null
  /** Set only in the `auth-error` state. */
  readonly error: string | null
  /** True after the server refused a request for a missing credential. */
  readonly signInRequired: boolean
  /** Increments every time the conversation must be dropped. */
  readonly sessionEpoch: number
  readonly sessionResetReason: SessionResetReason | null
  /** Google profile claims of the signed-in caller, for display only. */
  readonly account: AuthAccount | null
}

const INITIAL: AuthState = {
  status: 'signed-out',
  notice: null,
  error: null,
  signInRequired: false,
  sessionEpoch: 0,
  sessionResetReason: null,
  account: null,
}

/** The Google ID token. Memory only. Never logged, never rendered. */
let idToken: string | null = null

/** The handle the backend returned (`s_…` anonymous, `u_…` signed in). */
let sessionId: string | null = null

let state: AuthState = INITIAL

const listeners = new Set<() => void>()

function publish(patch: Partial<AuthState>): void {
  state = { ...state, ...patch }
  for (const listener of listeners) listener()
}

export function subscribeAuth(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** A stable snapshot: the object is replaced only when the state changes. */
export function getAuthState(): AuthState {
  return state
}

export function getAccessToken(): string | null {
  return idToken
}

export function getSessionId(): string | null {
  return sessionId
}

/**
 * Store the handle the backend minted. The frontend never invents an id, and
 * never edits the prefix: the server decides the scope.
 */
export function setSessionId(next: string | null): void {
  sessionId = next && next.trim() ? next.trim() : null
}

/** Drop the conversation handle and tell the chat page to clear the transcript. */
export function discardSession(reason: SessionResetReason): void {
  sessionId = null
  publish({
    sessionEpoch: state.sessionEpoch + 1,
    sessionResetReason: reason,
  })
}

export function beginSignIn(): void {
  publish({ status: 'signing-in', error: null, notice: null })
}

/**
 * Adopt a freshly issued ID token. The previous conversation is dropped first:
 * an anonymous `s_` id is never carried into an account, and a `u_` id from a
 * previous account is never reused.
 */
export function completeSignIn(token: string): void {
  const next = typeof token === 'string' ? token.trim() : ''

  if (!next) {
    failSignIn('Google did not return an ID token. Please try again.')
    return
  }

  idToken = next
  sessionId = null
  publish({
    status: 'signed-in',
    error: null,
    notice: null,
    signInRequired: false,
    sessionEpoch: state.sessionEpoch + 1,
    sessionResetReason: 'sign-in',
    account: accountFromIdToken(next),
  })
}

/**
 * A failed sign-in must not throw away a working guest conversation, so this
 * clears the token but leaves the session epoch alone.
 */
export function failSignIn(message: string): void {
  idToken = null
  publish({
    status: 'auth-error',
    error: message,
    notice: null,
    account: null,
  })
}

/**
 * Sign out: forget the token, the `u_` id and the transcript. The caller also
 * disables Google's automatic account selection, so the next sign-in cannot
 * silently reuse the account that just left.
 */
export function signOut(): void {
  idToken = null
  sessionId = null
  publish({
    status: 'signed-out',
    error: null,
    notice: null,
    signInRequired: false,
    sessionEpoch: state.sessionEpoch + 1,
    sessionResetReason: 'sign-out',
    account: null,
  })
}

/**
 * The server refused the credential (401). It cannot be repaired by retrying,
 * so it is dropped and the user must sign in again.
 */
export function requireSignIn(message: string): void {
  idToken = null
  sessionId = null
  publish({
    status: 'signed-out',
    error: null,
    notice: message,
    signInRequired: true,
    sessionEpoch: state.sessionEpoch + 1,
    sessionResetReason: 'sign-in-required',
    account: null,
  })
}

/** Test helper: return to the state a fresh page load has. */
export function resetAuthState(): void {
  idToken = null
  sessionId = null
  state = INITIAL
  for (const listener of listeners) listener()
}
