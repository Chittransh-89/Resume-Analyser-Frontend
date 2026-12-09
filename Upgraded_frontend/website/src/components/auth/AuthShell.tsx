import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight } from '../icons'

/**
 * The frame shared by the Login and Sign Up pages.
 *
 * The auth pages sit outside `Layout` on purpose: a page whose job is to sign
 * you in must not also show a sign-in button in the navbar. The frame keeps the
 * product's identity — navy canvas, cyan accent, one bordered card — and stays
 * a single readable column at every width.
 */

interface AuthShellProps {
  eyebrow: string
  title: string
  description: string
  children: ReactNode
  footer: ReactNode
}

const AuthShell = ({ eyebrow, title, description, children, footer }: AuthShellProps) => (
  <div className="flex min-h-screen flex-col bg-canvas">
    <header className="shell flex h-16 items-center">
      <Link to="/" className="flex items-center gap-2.5">
        <span
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-cyan font-display text-sm font-bold text-[#061021]"
          aria-hidden="true"
        >
          R
        </span>
        <span className="font-display text-[15px] font-bold tracking-[-0.02em] text-ink">
          Resume Analyser
        </span>
      </Link>
    </header>

    <main className="flex flex-1 items-center justify-center px-5 py-8 sm:py-12">
      <div className="w-full max-w-[430px]">
        <p className="meta-label">{eyebrow}</p>
        <h1 className="page-title mt-2">{title}</h1>
        <p className="page-lede">{description}</p>

        <div className="panel mt-6 p-5 sm:p-6">{children}</div>

        <div className="mt-4 text-xs leading-relaxed text-muted">{footer}</div>
      </div>
    </main>

    <div className="shell flex flex-wrap items-center justify-between gap-3 py-6 text-xs text-muted-2">
      <p>CareerBuddy · free, no password, no card</p>
      <Link to="/" className="inline-flex items-center gap-1.5 text-muted hover:text-ink">
        Back to the app
        <ArrowRight size={12} />
      </Link>
    </div>
  </div>
)

export default AuthShell
