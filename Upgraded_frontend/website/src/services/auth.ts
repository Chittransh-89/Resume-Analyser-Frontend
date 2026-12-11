/**
 * The one place that holds the Google ID token and the chat session id.
 *
 * The token lives in a module variable for the life of the page. A copy is kept
 * in `sessionStorage` through `sessionTokenStore.ts`, so a reload in the same
 * tab stays signed in; it is removed on sign-out, on a failed sign-in and on
 * any 401. The session id is never stored: it is a bearer handle, and a reload
 * rebuilds the conversation from the server's saved chats.
 *
 * `sessionStorage` and its reasons are in `sessionTokenStore.ts`. It is not
 * `localStorage`, not a cookie and not IndexedDB: the token never outlives the
 * tab, and no cross-site cookie is involved.
 *
 * This module stays plain state plus a listener list, so it can be tested with
 * the Node test runner and used outside React. The React binding is
 * `src/hooks/useAuth.ts`.
 */

// Explicit `.ts` so this module also loads in the Node test runner, which does
// not guess file extensions.
import {
  clearSessionToken,
  readSessionToken,
  writeSessionToken,
} from './sessionTokenStore.ts'

export type AuthStatus =
  | 'signed-out'
  /** A reload was detected and a silent token request is in flight. */
  | 'restoring'
  | 'signing-in'
  | 'signed-in'
  | 'auth-error'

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

/**
 * The token's `sub`, or `null`. Display-side bookkeeping only: it labels which
 * account this browser is showing so one user's data can be dropped when
 * another signs in. The API never receives it as an identity claim.
 */
function subjectFromIdToken(token: string): string | null {
  const payload = token.split('.')[1]
  if (!payload) return null

  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const claims = JSON.parse(atob(padded)) as Record<string, unknown>
    return displayString(claims.sub)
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
  /**
   * The verified Google `sub`, from the same token payload. Used in this
   * browser only, to tell one account from another: it is what makes the app
   * drop one user's chat list when a different user signs in.
   */
  readonly subject: string | null
}

const INITIAL: AuthState = {
  status: 'signed-out',
  notice: null,
  error: null,
  signInRequired: false,
  sessionEpoch: 0,
  sessionResetReason: null,
  account: null,
  subject: null,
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
 * A reload is about to ask Google for a silent token.
 *
 * The state is entered *before* rendering, so a protected page waits instead of
 * flashing the login page on the way to a session that is about to exist.
 */
export function beginRestore(): void {
  publish({ status: 'restoring', error: null, notice: null })
}

/**
 * The silent request finished without a token (no Google session, no consent, or
 * a blocked prompt). Not an error: the visitor simply signs in again — but a
 * reload that silently drops a session needs one sentence of explanation, or it
 * looks like the app forgot who they were for no reason.
 */
export function finishRestore(notice: string | null = null): void {
  if (state.status !== 'restoring') return
  publish({ status: 'signed-out', notice })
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
  // Save for this tab so a reload keeps the user signed in. A token that is
  // malformed or already expired is not saved.
  writeSessionToken(next)
  publish({
    status: 'signed-in',
    error: null,
    notice: null,
    signInRequired: false,
    sessionEpoch: state.sessionEpoch + 1,
    sessionResetReason: 'sign-in',
    account: accountFromIdToken(next),
    subject: subjectFromIdToken(next),
  })
}

/**
 * A failed sign-in must not throw away a working guest conversation, so this
 * clears the token but leaves the session epoch alone.
 */
export function failSignIn(message: string): void {
  idToken = null
  clearSessionToken()
  publish({
    status: 'auth-error',
    error: message,
    notice: null,
    account: null,
    subject: null,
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
  clearSessionToken()
  publish({
    status: 'signed-out',
    error: null,
    notice: null,
    signInRequired: false,
    sessionEpoch: state.sessionEpoch + 1,
    sessionResetReason: 'sign-out',
    account: null,
    subject: null,
  })
}

/**
 * The server refused the credential (401). It cannot be repaired by retrying,
 * so it is dropped and the user must sign in again.
 *
 * Idempotent: several requests can fail at the same moment. The first 401 does
 * the reset; the rest find the page already signed out and change nothing, so
 * the transcript is not reset again and the notice keeps its first text.
 */
export function requireSignIn(message: string): void {
  // Always remove the stored copy, even when the state is already cleared: the
  // call is cheap and leaves no credential behind.
  clearSessionToken()

  if (state.status === 'signed-out' && state.signInRequired) return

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
    subject: null,
  })
}

/**
 * Adopt the token saved for this tab, if there is a usable one.
 *
 * Runs on boot before the first render. The signature is not checked here (a
 * browser cannot check it); the API verifies it on the first request and a 401
 * runs `requireSignIn`, which clears both copies.
 *
 * The session id is not restored: a reload starts a new conversation and loads
 * saved chats from the server, which is owner-scoped there.
 *
 * Returns true when a session was restored.
 */
export function restoreStoredSession(): boolean {
  if (state.status === 'signed-in' && idToken) return true

  const stored = readSessionToken()
  if (!stored) return false

  idToken = stored
  sessionId = null
  publish({
    status: 'signed-in',
    error: null,
    notice: null,
    signInRequired: false,
    account: accountFromIdToken(stored),
    subject: subjectFromIdToken(stored),
  })
  return true
}

/** Test helper: return to the state a fresh page load has. */
export function resetAuthState(): void {
  idToken = null
  sessionId = null
  state = INITIAL
  for (const listener of listeners) listener()
}
