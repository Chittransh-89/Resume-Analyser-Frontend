/**
 * Restoring a session after a reload.
 *
 * Two paths, in this order:
 *
 * 1. The token saved for this tab (`sessionTokenStore.ts`) is adopted at once.
 *    The server verifies it on the next request, so a page that was open a
 *    moment ago stays signed in. This is the normal path.
 * 2. If there is no usable saved token, ask Google Identity Services for a
 *    fresh one with no UI, and only for a browser that signed in here before.
 *    Google answers only under conditions this app cannot control (a Google
 *    session, consent, no One Tap cooldown, FedCM allowed), so this is a
 *    fallback, not a promise.
 *
 * If both fail, the visitor signs in again. A stored token that is expired or
 * unreadable is deleted first, so it can never be sent to the API.
 */

import {
  beginRestore,
  completeSignIn,
  finishRestore,
  getAuthState,
  restoreStoredSession,
} from './auth.ts'
import { googleClientId, requestSilentCredential } from './google.ts'
import { hasSignedInBefore, markSignedInBefore } from './sessionMarker.ts'

/**
 * How long the Google fallback waits for a credential before giving up.
 *
 * Eight seconds, not four: a reload with a cold cache loads the Google script
 * first, and a prompt asked for before that script is ready is dropped without
 * an answer. Four seconds cut real restores off.
 *
 * A saved token skips this wait entirely.
 */
export const RESTORE_TIMEOUT_MS = 8000

/** Said once, on the login page, when a reload could not bring a session back. */
export const RESTORE_FAILED_NOTICE =
  'Your saved sign-in could not be restored automatically. Sign in again to open your chats.'

/**
 * True while a silent Google request may still produce a session.
 *
 * A started restore can be invalidated by a manual sign-in or sign-out. This
 * flag makes that explicit, so a credential that arrives later is discarded
 * instead of replacing the account the user chose.
 */
let silentRestorePending = false

/**
 * Mark a silent restore as started. `startSessionRestore` calls this after its
 * cheaper checks; it is exported so tests can drive a late credential without a
 * real Google script.
 */
export function beginSilentRestore(): void {
  silentRestorePending = true
  beginRestore()
}

/**
 * Invalidate a pending silent restore. Called on a manual sign-in and on
 * sign-out, so a late credential can never switch the account back.
 */
export function cancelSessionRestore(): void {
  silentRestorePending = false
}

/**
 * Apply a silent Google credential, but only for a restore that is still
 * pending. Returns true when it was applied.
 *
 * Two checks, not one: the pending flag catches an explicit cancel from a
 * manual sign-in or sign-out, and the state check catches any other path that
 * already moved on. A manual sign-in sets `signed-in`; a sign-out sets
 * `signed-out`. A late credential for the previous account fails both.
 */
export function acceptSilentCredential(token: string): boolean {
  if (!silentRestorePending) return false
  if (getAuthState().status !== 'restoring') {
    silentRestorePending = false
    return false
  }

  silentRestorePending = false
  markSignedInBefore()
  completeSignIn(token)
  return true
}

/**
 * Start the restore decision synchronously, then finish it in the background.
 *
 * Runs before the first render: a protected page must show "restoring" rather
 * than redirect to the login page for a session that is about to appear.
 */
export function startSessionRestore(): void {
  if (getAuthState().status === 'signed-in') return

  // Normal reload path: the token saved for this tab is verified by the server
  // on the next request, so there is nothing to wait for.
  if (restoreStoredSession()) return

  if (!googleClientId() || !hasSignedInBefore()) {
    finishRestore()
    return
  }

  // Fallback: Google may return a fresh token without any UI. It often will
  // not, which is why step 1 exists.
  beginSilentRestore()

  void requestSilentCredential(RESTORE_TIMEOUT_MS)
    .then((token) => {
      // A manual sign-in or sign-out may have cancelled this restore while the
      // request was in flight. Then this credential belongs to the past.
      if (!silentRestorePending) return

      if (token) {
        acceptSilentCredential(token)
        return
      }

      silentRestorePending = false
      finishRestore(RESTORE_FAILED_NOTICE)
    })
    .catch(() => {
      if (!silentRestorePending) return
      // A blocked script or a rejected prompt is a normal outcome, not an error,
      // but the user still needs to know why the session went away.
      silentRestorePending = false
      finishRestore(RESTORE_FAILED_NOTICE)
    })
}

/** Record that this browser has signed in, so a reload may restore it. */
export function rememberSignedInBrowser(): void {
  markSignedInBefore()
}
