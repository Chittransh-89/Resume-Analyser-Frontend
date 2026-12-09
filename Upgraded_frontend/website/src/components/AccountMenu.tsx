import { Link, useNavigate } from 'react-router-dom'
import { signOut } from '../services/auth'
import { disableGoogleAutoSelect } from '../services/google'
import { useAuth } from '../hooks/useAuth'

/**
 * The account area of the navbar.
 *
 * Signed out: one link to the login page, so a sign-in button never competes
 * with the page's own sign-in control. Signed in: the Google profile this
 * browser holds in memory, and a sign-out control.
 *
 * The name and picture are read from the ID token for display only. They are
 * not proof of anything: the backend decides identity from the token itself,
 * and no field on this screen is ever sent as an identity claim.
 */
const AccountMenu = () => {
  const { status, account } = useAuth()
  const navigate = useNavigate()

  const handleSignOut = () => {
    // Stops Google pre-selecting this account on the next visit.
    disableGoogleAutoSelect()
    signOut()
    navigate('/login', { replace: true })
  }

  if (status !== 'signed-in' || !account) {
    return (
      <Link
        to="/login"
        className="btn btn-secondary min-h-[38px] px-3.5 py-1.5 text-sm"
      >
        Log in
      </Link>
    )
  }

  const label = account.name || account.email || 'Signed in'
  const initial = label.trim().charAt(0).toUpperCase() || '?'

  return (
    <div className="flex items-center gap-2">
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
        onClick={handleSignOut}
        title={account.email ? `Sign out of ${account.email}` : 'Sign out'}
      >
        Sign out
      </button>
    </div>
  )
}

export default AccountMenu
