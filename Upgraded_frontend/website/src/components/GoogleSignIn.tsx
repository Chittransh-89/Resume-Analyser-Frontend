import { useEffect, useRef, useState } from 'react'
import { beginSignIn, completeSignIn, failSignIn } from '../services/auth'
import { googleClientId, loadGoogleIdentity } from '../services/google'
import { cancelSessionRestore, rememberSignedInBrowser } from '../services/session'

/**
 * Google Sign-In, using Google Identity Services and the ID-token flow.
 *
 * Only `VITE_GOOGLE_CLIENT_ID` is used. It is public configuration: it names
 * the OAuth client, it is not a credential, and no client secret exists in a
 * browser app. The token that comes back is kept in memory by
 * `src/services/auth.ts` and is never written to storage.
 *
 * A profile object or an email address from any other source is never treated
 * as proof of identity. Only the ID token is sent to the backend, which
 * verifies it itself.
 */

// Read once, through the one accessor that copes with a missing `import.meta.env`.
const clientId = googleClientId()

interface GoogleSignInProps {
  size?: 'large' | 'medium'
  text?: 'signin_with' | 'signup_with' | 'continue_with'
  theme?: 'outline' | 'filled_black'
  width?: number
}

const GoogleSignIn = ({
  size = 'large',
  text = 'signin_with',
  theme = 'outline',
  width = 300,
}: GoogleSignInProps) => {
  const holderRef = useRef<HTMLDivElement>(null)
  const [scriptError, setScriptError] = useState('')

  useEffect(() => {
    if (!clientId) return

    let cancelled = false

    void loadGoogleIdentity()
      .then(() => {
        const gis = window.google?.accounts.id
        const holder = holderRef.current
        if (cancelled || !gis || !holder) return

        gis.initialize({
          client_id: clientId,
          // Never reuse the previous account silently: switching accounts must
          // be a visible choice, because the session id depends on it.
          auto_select: false,
          cancel_on_tap_outside: true,
          callback: (response) => {
            const credential = typeof response?.credential === 'string' ? response.credential : ''
            if (!credential) {
              failSignIn('Google did not return an ID token. Please try again.')
              return
            }
            beginSignIn()
            // A manual choice wins over any silent restore still in flight.
            cancelSessionRestore()
            completeSignIn(credential)
            // Record that this browser signed in, so a later reload asks Google
            // for a fresh token instead of showing the login page again. The
            // record is one boolean and grants nothing on its own.
            rememberSignedInBrowser()
          },
        })

        holder.replaceChildren()
        gis.renderButton(holder, {
          type: 'standard',
          theme,
          size,
          text,
          shape: 'pill',
          logo_alignment: 'left',
          width,
        })
      })
      .catch((reason: unknown) => {
        if (cancelled) return
        setScriptError(
          reason instanceof Error ? reason.message : 'Google sign-in could not be loaded.',
        )
      })

    return () => {
      cancelled = true
    }
  }, [size, text, theme, width])

  if (!clientId) {
    return (
      <div className="rounded-lg border border-warn/30 bg-warn/10 px-4 py-3 text-sm text-warn" role="alert">
        <p className="font-semibold">Sign-in is not configured.</p>
        <p className="mt-1 text-warn/90">
          Set <code className="text-xs">VITE_GOOGLE_CLIENT_ID</code> in this project&apos;s
          environment, then rebuild.
        </p>
      </div>
    )
  }

  return (
    <div>
      <div ref={holderRef} className="min-h-[44px]" />
      {scriptError && (
        <p className="mt-2 text-sm text-bad" role="alert">
          {scriptError}
        </p>
      )}
    </div>
  )
}

export default GoogleSignIn
