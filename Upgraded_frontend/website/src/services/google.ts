/**
 * Loading Google Identity Services, once.
 *
 * Kept out of the component so the sign-in button and the sign-out control can
 * share one `<script>` and one `disableAutoSelect()` call. Only the ID-token
 * credential flow is loaded: no access-token client, no client secret.
 */

const GIS_SRC = 'https://accounts.google.com/gsi/client'

let scriptPromise: Promise<void> | null = null

// Vite injects `import.meta.env` at build time. It is absent in a plain Node
// run and in any host that does not provide it, so it is read defensively: an
// undefined object must mean "not configured", never a crash before the first
// render.
const viteEnv = (import.meta as ImportMeta & {
  readonly env?: Record<string, string | undefined>
}).env

/**
 * The public OAuth client id. It names the client; it is not a credential, and
 * no client secret exists in a browser app. Empty when the deployment has not
 * configured one.
 */
export function googleClientId(): string {
  return (viteEnv?.VITE_GOOGLE_CLIENT_ID ?? '').trim()
}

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

/**
 * Ask Google for an ID token with no UI, for a browser that signed in before.
 *
 * This is how a reload keeps the user signed in without any token in storage:
 * Google returns a *fresh* credential and the API verifies it from scratch.
 *
 * It is a best effort, and the app says so rather than promising persistence:
 * Google answers silently only while its own session for this browser allows it
 * (third-party cookies, an active Google session, previous consent). Whatever
 * happens, the promise settles with `null` and the visitor signs in again.
 */
export function requestSilentCredential(timeoutMs = 4000): Promise<string | null> {
  if (typeof window === 'undefined') return Promise.resolve(null)

  const clientId = googleClientId()
  if (!clientId) return Promise.resolve(null)

  return new Promise<string | null>((resolve) => {
    let settled = false

    const finish = (credential: string | null) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      resolve(credential)
    }

    // A prompt that never answers must not hold the first paint hostage.
    const timer = window.setTimeout(() => finish(null), timeoutMs)

    void loadGoogleIdentity()
      .then(() => {
        const gis = window.google?.accounts.id
        if (!gis) {
          finish(null)
          return
        }

        gis.initialize({
          client_id: clientId,
          auto_select: true,
          cancel_on_tap_outside: true,
          callback: (response) => {
            const credential =
              typeof response?.credential === 'string' ? response.credential : ''
            finish(credential || null)
          },
        })

        gis.prompt((notification) => {
          // "Not displayed" means Google will not answer, so waiting is pointless.
          // "Skipped" does not: One Tap was dismissed, but an automatic-selection
          // credential can still arrive, so only the timer ends that case.
          if (notification?.isNotDisplayed?.()) {
            finish(null)
          }
        })
      })
      .catch(() => finish(null))
  })
}
