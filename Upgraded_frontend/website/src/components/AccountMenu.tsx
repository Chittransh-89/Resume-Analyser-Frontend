import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { signOut } from '../services/auth'
import { disableGoogleAutoSelect } from '../services/google'
import { clearSignedInBefore } from '../services/sessionMarker'
import { cancelSessionRestore } from '../services/session'
import { useAuth } from '../hooks/useAuth'

/**
 * The account area of the navbar.
 *
 * Signed out: a link to log in and a link to sign up, so a sign-in button never
 * competes with the page's own sign-in control. Restoring: one quiet line, so a
 * reload does not look like a sign-out while Google is answering.
 *
 * Signed in: the Google profile from the token, and a sign-out control that asks
 * once before it acts. Signing out drops the token, the profile, the chats shown
 * on screen and the "this browser signed in" marker — but it never deletes the
 * account's saved chats, which live on the server.
 *
 * The name and picture are read from the ID token for display only. They are not
 * proof of anything: the backend decides identity from the token itself, and no
 * field on this screen is ever sent as an identity claim.
 */
const AccountMenu = () => {
  const { status, account } = useAuth()
  const [confirming, setConfirming] = useState(false)
  const navigate = useNavigate()

  const handleSignOut = () => {
    setConfirming(false)
    // Stops Google pre-selecting this account, and stops the next reload from
    // asking for a silent credential for the person who just left.
    disableGoogleAutoSelect()
    clearSignedInBefore()
    // Nothing may restore the account that just left.
    cancelSessionRestore()
    signOut()
    navigate('/login', { replace: true })
  }

  if (status === 'restoring') {
    return (
      <span className="tag" role="status">
        Restoring sign-in…
      </span>
    )
  }

  if (status !== 'signed-in' || !account) {
    return (
      <div className="flex items-center gap-1.5">
        <Link to="/login" className="btn btn-quiet min-h-[38px] px-2.5 py-1.5 text-sm">
          Log in
        </Link>
        <Link to="/signup" className="btn btn-secondary min-h-[38px] px-3 py-1.5 text-sm">
          Sign up
        </Link>
      </div>
    )
  }

  const label = account.name || account.email || 'Signed in'
  const initial = label.trim().charAt(0).toUpperCase() || '?'

  return (
    <div className="relative flex items-center gap-2">
      {account.picture ? (
        <img
          src={account.picture}
          alt=""
          width={28}
          height={28}
          referrerPolicy="no-referrer"
          className="h-7 w-7 shrink-0 rounded-full border border-line"
        />
      ) : (
        <span
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-3 text-xs font-semibold text-ink-soft"
          aria-hidden="true"
        >
          {initial}
        </span>
      )}

      <span className="hidden max-w-[11rem] truncate text-sm text-ink-soft sm:inline" title={label}>
        {label}
      </span>

      <button
        type="button"
        className="btn btn-quiet min-h-[38px] px-2 py-1.5 text-sm"
        onClick={() => setConfirming((open) => !open)}
        aria-expanded={confirming}
        title={account.email ? `Sign out of ${account.email}` : 'Sign out'}
      >
        Sign out
      </button>

      {confirming && (
        <div
          role="group"
          aria-label="Confirm sign out"
          className="absolute right-0 top-full z-50 mt-2 w-60 rounded-lg border border-line bg-surface p-3 shadow-panel"
        >
          <p className="text-xs text-ink-soft">
            Sign out of this browser? Your saved chats stay with your account.
          </p>
          <div className="mt-2 flex items-center gap-1.5">
            <button
              type="button"
              className="btn btn-primary min-h-[32px] flex-1 px-2 py-1 text-xs"
              onClick={handleSignOut}
            >
              Sign out
            </button>
            <button
              type="button"
              className="btn btn-quiet min-h-[32px] px-2 py-1 text-xs"
              onClick={() => setConfirming(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default AccountMenu
