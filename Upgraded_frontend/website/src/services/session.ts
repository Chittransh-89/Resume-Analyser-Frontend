/**
 * Restoring a session after a reload.
 *
 * The ID token is never written to browser storage, so a reload starts with no
 * credential. Instead of guessing, the app asks Google Identity Services for a
 * fresh one — the same ID-token flow the sign-in button uses, with no UI, and
 * only for a browser that has signed in here before.
 *
 * What this is not
 * ----------------
 * It is not a server session and not a cookie. Nothing is sent to the API that
 * it did not already verify by itself, and no credential is at rest anywhere.
 * So the honest statement is "a reload restores the session when Google answers
 * silently", not "the session always persists".
 *
 * Why the marker matters: `prompt()` shows a one-tap dialog to a visitor who has
 * never used the app. Asking only after a sign-in on this browser keeps that
 * dialog away from new visitors.
 */

import { beginRestore, completeSignIn, finishRestore, getAuthState } from './auth.ts'
import { googleClientId, requestSilentCredential } from './google.ts'
import { hasSignedInBefore, markSignedInBefore } from './sessionMarker.ts'

/**
 * How long a first render waits for a silent credential before giving up.
 *
 * Eight seconds, not four: a reload with a cold cache loads the Google script
 * first, and a prompt asked for before that script is ready is dropped without
 * an answer. Four seconds cut real restores off.
 */
export const RESTORE_TIMEOUT_MS = 8000

/** Said once, on the login page, when a reload could not bring a session back. */
export const RESTORE_FAILED_NOTICE =
  'Your saved sign-in could not be restored automatically. Sign in again to open your chats.'

/**
 * Start the restore decision synchronously, then finish it in the background.
 *
 * Runs before the first render: a protected page must show "restoring" rather
 * than redirect to the login page for a session that is about to appear.
 */
export function startSessionRestore(): void {
  if (getAuthState().status === 'signed-in') return
  if (!googleClientId() || !hasSignedInBefore()) {
    finishRestore()
    return
  }

  beginRestore()

  void requestSilentCredential(RESTORE_TIMEOUT_MS)
    .then((token) => {
      if (token) {
        markSignedInBefore()
        completeSignIn(token)
        return
      }
      finishRestore(RESTORE_FAILED_NOTICE)
    })
    .catch(() => {
      // A blocked script or a rejected prompt is a normal outcome, not an error,
      // but the user still needs to know why the session went away.
      finishRestore(RESTORE_FAILED_NOTICE)
    })
}

/** Record that this browser has signed in, so a reload may restore it. */
export function rememberSignedInBrowser(): void {
  markSignedInBefore()
}
