/**
 * "This browser has signed in before" — one boolean, and nothing else.
 *
 * Why it exists
 * -------------
 * Google Identity Services can return a fresh ID token without any UI, but only
 * if it is asked. Asking with `prompt()` on every page load shows a one-tap
 * dialog to people who have never used the app, so the app asks only for a
 * browser that has signed in here before.
 *
 * What it is not
 * --------------
 * It is not a credential and it is not a session. It says one bit: this browser
 * used the app once. It grants nothing — the API still requires a freshly
 * verified ID token for every request — and it identifies nobody: no name, no
 * email, no subject, no token.
 *
 * Nothing else goes into browser storage. `src/services/auth.ts` holds the ID
 * token in memory only, and `tests/chats.test.ts` asserts that.
 */

const MARKER_KEY = 'careerbuddy.signedInBefore'

function storage(): Storage | null {
  try {
    // Private mode and a blocked storage API both throw on access; the app must
    // still work, only without silent restore.
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function hasSignedInBefore(): boolean {
  try {
    return storage()?.getItem(MARKER_KEY) === '1'
  } catch {
    return false
  }
}

export function markSignedInBefore(): void {
  try {
    storage()?.setItem(MARKER_KEY, '1')
  } catch {
    // Not fatal: the user signs in again next time instead of silently.
  }
}

export function clearSignedInBefore(): void {
  try {
    storage()?.removeItem(MARKER_KEY)
  } catch {
    // Same as above.
  }
}

export const SESSION_MARKER_KEY = MARKER_KEY
