/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { healthService } from '../services/api'
import { interpretHealth, type BackendState } from '../services/health'

interface BackendStatusValue {
  status: BackendState
  label: string
  refresh: () => void
}

const BackendStatusContext = createContext<BackendStatusValue>({
  status: 'checking',
  label: 'Checking…',
  refresh: () => undefined,
})

// Two answers, and "Checking…" only until the first answer arrives. There is no
// in-between state: a backend that answers is online, and one that does not is
// offline, so the badge cannot say "nearly" and then take it back.
const STATUS_LABELS: Record<BackendState, string> = {
  checking: 'Checking…',
  online: 'Online',
  offline: 'Offline',
}

/** Whole pill carries the state colour, so it is readable without hunting for the dot. */
const PILL_CLASS: Record<BackendState, string> = {
  checking: 'border-line bg-surface-2 text-ink-soft',
  online: 'border-good/40 bg-good/10 text-good',
  offline: 'border-bad/40 bg-bad/10 text-bad',
}

const DOT_CLASS: Record<BackendState, string> = {
  checking: 'bg-muted-2 animate-pulse',
  online: 'bg-good',
  offline: 'bg-bad',
}

export function useBackendStatus() {
  return useContext(BackendStatusContext)
}

export function BackendStatusProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<BackendState>('checking')

  const statusRef = useRef<BackendState>('checking')
  statusRef.current = status

  const check = useCallback(async () => {
    try {
      const health: unknown = await healthService.checkHealth()
      setStatus(interpretHealth(health))
    } catch {
      setStatus('offline')
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    let timer = 0

    // Re-check quickly while degraded, slowly once healthy.
    // The first check always runs so the badge never sits on "Checking…" — a
    // page opened in a background tab must still resolve its state.
    const tick = async (first = false) => {
      if (cancelled) return
      if (first || document.visibilityState === 'visible') await check()
      if (cancelled) return
      const delay = statusRef.current === 'online' ? 30000 : 6000
      timer = window.setTimeout(() => void tick(), delay)
    }

    void tick(true)

    const onVisible = () => {
      if (document.visibilityState === 'visible') void check()
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [check])

  return (
    <BackendStatusContext.Provider
      value={{ status, label: STATUS_LABELS[status], refresh: () => void check() }}
    >
      {children}
    </BackendStatusContext.Provider>
  )
}

interface BackendStatusProps {
  /** Adds the word "Backend" for places without surrounding context, like the footer. */
  showContext?: boolean
}

export function BackendStatus({ showContext = false }: BackendStatusProps) {
  const { status, label, refresh } = useBackendStatus()
  const text = showContext ? `Backend ${label.toLowerCase()}` : label

  return (
    <button
      type="button"
      onClick={refresh}
      title="Check the backend again"
      className={`inline-flex min-h-0 items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors ${PILL_CLASS[status]}`}
      role="status"
      aria-live="polite"
      aria-label={`${text}. Re-check now.`}
    >
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT_CLASS[status]}`}
        aria-hidden="true"
      />
      {text}
    </button>
  )
}
