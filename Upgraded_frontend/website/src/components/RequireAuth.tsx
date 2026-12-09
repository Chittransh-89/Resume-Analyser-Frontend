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
 * A signed-in token lives in memory, so a full page reload is signed out by
 * design and lands on the login page. That is the honest behaviour for a token
 * that is never written to storage.
 */
const RequireAuth = ({ children }: { children: ReactNode }) => {
  const { status } = useAuth()
  const location = useLocation()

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
