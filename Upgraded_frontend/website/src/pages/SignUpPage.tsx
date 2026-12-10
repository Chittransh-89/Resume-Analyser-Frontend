import { useEffect } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import AuthShell from '../components/auth/AuthShell'
import GoogleSignIn from '../components/GoogleSignIn'
import { useAuth } from '../hooks/useAuth'
import { resolveAuthDestination } from '../services/authRoutes'

/**
 * Create an account.
 *
 * There is no registration form and no fake sign-up: the first Google sign-in
 * *is* the account. Google returns an ID token, our API verifies it, and from
 * then on that verified subject identifies the caller. Nothing is written to a
 * new database — see the note on the page, which is intentionally literal about
 * what is and is not stored.
 */
const SignUpPage = () => {
  const { status, notice, error } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()

  const from = (location.state as { from?: unknown } | null)?.from

  useEffect(() => {
    if (status !== 'signed-in') return
    navigate(resolveAuthDestination(from), { replace: true })
  }, [status, from, navigate])

  const message = notice || error

  return (
    <AuthShell
      eyebrow="Create account"
      title="Start with Google"
      description="One click creates your CareerBuddy account. There is no form to fill in, and no password to remember."
      footer={
        <div className="space-y-2">
          <p className="text-ink-soft">What is stored:</p>
          <p>
            Your Google identity is verified on every request from now on. We do not keep a
            password or a copy of your profile. A resume you upload is used for that report only,
            and Advisor chats are saved to your account so you can come back to them.
          </p>
        </div>
      }
    >
      <div className="flex justify-center">
        <GoogleSignIn text="signup_with" size="large" />
      </div>

      {status === 'signing-in' && (
        <p className="mt-4 text-center text-sm text-muted" role="status">
          Creating your account…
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

      <ul className="mt-5 space-y-2 text-sm text-muted">
        <li>· No password is created or stored.</li>
        <li>· No card, no subscription, no trial.</li>
        <li>· Signing out forgets the token and the conversation.</li>
      </ul>

      <div className="mt-6 border-t border-line pt-5 text-sm text-muted">
        <p>
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-cyan hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </AuthShell>
  )
}

export default SignUpPage
