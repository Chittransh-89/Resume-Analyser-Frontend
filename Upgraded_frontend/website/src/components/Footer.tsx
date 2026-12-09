import { Link } from 'react-router-dom'
import { BackendStatus } from './BackendStatus'
import { Github, Linkedin } from './icons'

const PRODUCT_LINKS = [
  { to: '/analyze', label: 'Resume analysis' },
  { to: '/classify', label: 'Role detection' },
  { to: '/advisor', label: 'Career advisor' },
  { to: '/about', label: 'About' },
]

/**
 * Only what the app actually runs. The advisor is Google Gemini through
 * `google-genai` (Ollama only replaces it in local development), documents are
 * parsed with PyMuPDF, and the API is FastAPI. No other providers are used.
 */
const STACK = [
  'React 18 & TypeScript',
  'Vite & Tailwind CSS',
  'FastAPI',
  'Google Gemini',
  'PyMuPDF',
]

const linkClass =
  'inline-block py-0.5 text-sm text-muted transition-colors hover:text-ink'

const Footer = () => {
  const year = new Date().getFullYear()

  return (
    <footer className="mt-auto border-t border-line bg-canvas">
      <div className="shell py-12 lg:py-14">
        <div className="grid gap-10 md:grid-cols-2 md:gap-x-12 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <Link to="/" className="inline-flex items-center gap-2.5">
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
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted">
              AI-powered resume analysis, job-role detection, skill-gap insights, bullet rewrites,
              and career guidance — all in one workspace.
            </p>
            <div className="mt-5">
              <BackendStatus showContext />
            </div>
          </div>

          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-ink">Product</h3>
            <nav aria-label="Footer" className="mt-3">
              <ul className="space-y-1.5">
                {PRODUCT_LINKS.map((link) => (
                  <li key={link.to}>
                    <Link to={link.to} className={linkClass}>
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </div>

          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-ink">Built with</h3>
            <ul className="mt-3 space-y-1.5">
              {STACK.map((item) => (
                <li key={item} className="text-sm text-muted">
                  {item}
                </li>
              ))}
            </ul>
            <ul className="mt-5 space-y-1.5">
              <li>
                <a
                  href="https://github.com/Chittransh-89"
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${linkClass} flex items-center gap-2`}
                >
                  <Github size={16} />
                  GitHub
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              </li>
              <li>
                <a
                  href="https://www.linkedin.com/in/chittransh-verma-525992338/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${linkClass} flex items-center gap-2`}
                >
                  <Linkedin size={16} />
                  LinkedIn
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col gap-2 border-t border-line pt-6 text-sm text-muted sm:flex-row sm:items-center sm:justify-between sm:gap-6">
          <p>
            © {year} Resume Analyser · Built by{' '}
            <span className="font-medium text-ink">Chittransh Verma</span>
          </p>
          <p className="text-xs leading-relaxed">
            Files are sent only to the configured analysis backend.
          </p>
        </div>
      </div>
    </footer>
  )
}

export default Footer
