/**
 * Loading Google Identity Services, once.
 *
 * Kept out of the component so the sign-in button and the sign-out control can
 * share one `<script>` and one `disableAutoSelect()` call. Only the ID-token
 * credential flow is loaded: no access-token client, no client secret.
 */

const GIS_SRC = 'https://accounts.google.com/gsi/client'

let scriptPromise: Promise<void> | null = null

export function loadGoogleIdentity(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve()

  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script')
      script.src = GIS_SRC
      script.async = true
      script.defer = true
      script.onload = () => resolve()
      script.onerror = () => {
        // Allow a later attempt (a blocked script is often temporary).
        scriptPromise = null
        reject(new Error('Google sign-in could not be loaded. Check the connection and try again.'))
      }
      document.head.appendChild(script)
    })
  }

  return scriptPromise
}

/**
 * Stop Google from pre-selecting the account that just signed out. Without it
 * the next visit can silently sign the same person back in, which makes an
 * account switch look like nothing happened.
 */
export function disableGoogleAutoSelect(): void {
  try {
    window.google?.accounts.id.disableAutoSelect()
  } catch {
    // The library may be absent (offline, blocked script). Signing out is local
    // state, so it must still happen.
  }
}
