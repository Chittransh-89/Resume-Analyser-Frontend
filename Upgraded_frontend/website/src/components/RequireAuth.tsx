import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'

/**
 * The client-side half of route protection.
 *
 * It is a convenience, not a control: the API refuses the request whatever the
 * browser does. Here it only keeps a signed-out person from filling in a form
 * that could not be submitted, and sends them back to the page they asked for
 * after signing in.
 *
 * A reload starts with `restoring` while Google is asked for a fresh token, so
 * this waits instead of redirecting: a redirect on the way to a session that is
 * about to exist would look like a sign-out.
 */
const RequireAuth = ({ children }: { children: ReactNode }) => {
  const { status } = useAuth()
  const location = useLocation()

  if (status === 'restoring') {
    return (
      <div className="shell flex min-h-[60dvh] items-center justify-center py-16">
        <p className="flex items-center gap-2 text-sm text-muted" role="status">
          <span className="h-2 w-2 animate-pulse rounded-full bg-cyan" aria-hidden="true" />
          Restoring your sign-in…
        </p>
      </div>
    )
  }

  if (status !== 'signed-in') {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    )
  }

  return <>{children}</>
}

export default RequireAuth
