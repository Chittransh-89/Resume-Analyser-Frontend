import { useEffect, useRef, useState } from 'react'
import { beginSignIn, completeSignIn, failSignIn, signOut } from '../services/auth'
import { useAuth } from '../hooks/useAuth'

/**
 * Google Sign-In, using Google Identity Services and the ID-token flow.
 *
 * Only `VITE_GOOGLE_CLIENT_ID` is used. It is a public value: it names the
 * OAuth client, it is not a credential, and no client secret exists in a
 * browser app. The token that comes back is kept in memory by
 * `src/services/auth.ts` and is never written to storage.
 *
 * A profile object or an email address from any other source is never treated
 * as proof of identity. Only the ID token is sent to the backend, which
 * verifies it itself.
 */

const GIS_SRC = 'https://accounts.google.com/gsi/client'

// Read once. Vite inlines this at build time.
const clientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim()

let scriptPromise: Promise<void> | null = null

function loadGoogleIdentity(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve()

  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script')
      script.src = GIS_SRC
      script.async = true
      script.defer = true
      script.onload = () => resolve()
      script.onerror = () => {
        scriptPromise = null
        reject(new Error('Google sign-in could not be loaded. Check the connection and retry.'))
      }
      document.head.appendChild(script)
    })
  }

  return scriptPromise
}

const GoogleSignIn = () => {
  const { status, error } = useAuth()
  const holderRef = useRef<HTMLDivElement>(null)
  const [scriptError, setScriptError] = useState('')

  const signedIn = status === 'signed-in'

  useEffect(() => {
    if (!clientId || signedIn) return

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
            completeSignIn(credential)
          },
        })

        holder.replaceChildren()
        gis.renderButton(holder, {
          type: 'standard',
          theme: 'outline',
          size: 'medium',
          text: 'signin_with',
          shape: 'pill',
          logo_alignment: 'left',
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
  }, [signedIn])

  const handleSignOut = () => {
    try {
      // Stops Google from pre-selecting this account on the next visit.
      window.google?.accounts.id.disableAutoSelect()
    } catch {
      // The library may be absent (offline, blocked script). Signing out is
      // local state, so it must still happen.
    }
    signOut()
  }

  if (!clientId) {
    return (
      <span
        className="tag"
        title="Set VITE_GOOGLE_CLIENT_ID in .env for local work, and in the Vercel project for the deployed build."
      >
        Sign-in not configured
      </span>
    )
  }

  if (signedIn) {
    return (
      <button
        type="button"
        className="btn btn-secondary min-h-[38px] px-3 py-1.5 text-sm"
        onClick={handleSignOut}
        title="Sign out and forget this conversation"
      >
        Sign out
      </button>
    )
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <div ref={holderRef} className="min-h-[32px]" />
      {scriptError && <p className="text-[11px] text-bad">{scriptError}</p>}
      {status === 'signing-in' && <p className="text-[11px] text-muted">Signing in…</p>}
      {status === 'auth-error' && error && <p className="text-[11px] text-bad">{error}</p>}
    </div>
  )
}

export default GoogleSignIn
