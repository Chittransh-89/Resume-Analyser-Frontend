import { useEffect } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import AuthShell from '../components/auth/AuthShell'
import GoogleSignIn from '../components/GoogleSignIn'
import { useAuth } from '../hooks/useAuth'
import { resolveAuthDestination } from '../services/authRoutes'

/**
 * Sign in.
 *
 * Google is the only method: there is no email or password form, because the
 * backend has no password store to check one against. The token Google returns
 * is verified by the API, and this page only reacts to the result.
 */
const LoginPage = () => {
  const { status, notice, error } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()

  // `from` is set by the route guard when a protected page was requested.
  const from = (location.state as { from?: unknown } | null)?.from

  useEffect(() => {
    if (status !== 'signed-in') return
    navigate(resolveAuthDestination(from), { replace: true })
  }, [status, from, navigate])

  const message = notice || error

  return (
    <AuthShell
      eyebrow="Sign in"
      title="Welcome back"
      description="Sign in with your Google account to open the workspace."
      footer={
        <p>
          Your browser holds the sign-in token in memory only. After a reload it asks Google for a
          fresh one, so nothing is written to browser storage.
        </p>
      }
    >
      <div className="flex justify-center">
        <GoogleSignIn text="signin_with" size="large" />
      </div>

      {status === 'signing-in' && (
        <p className="mt-4 text-center text-sm text-muted" role="status">
          Signing in…
        </p>
      )}

      {message && (
        <div
          className="mt-4 rounded-lg border border-warn/30 bg-warn/10 px-3.5 py-3 text-sm text-warn"
          role="alert"
        >
          {message}
        </div>
      )}

      <div className="mt-6 border-t border-line pt-5 text-sm text-muted">
        <p>
          New to CareerBuddy?{' '}
          <Link to="/signup" className="font-medium text-cyan hover:underline">
            Create an account
          </Link>
        </p>
      </div>
    </AuthShell>
  )
}

export default LoginPage
