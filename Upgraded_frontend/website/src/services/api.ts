import axios, {
  type AxiosAdapter,
  type AxiosError,
  type AxiosInstance,
  type AxiosRequestConfig,
  type InternalAxiosRequestConfig,
} from 'axios'
import type {
  AnalysisResponse,
  ChatRequest,
  ChatResponse,
  ClassificationResponse,
  HealthResponse,
} from '../types/api'
import type {
  ChatDeleteResponse,
  ChatDetailEnvelope,
  ChatEnvelope,
  ChatListResponse,
  ChatTurnExtras,
} from '../types/chat'
// Explicit `.ts` so this module also loads in the Node test runner, which does
// not guess file extensions.
import { discardSession, getAccessToken, requireSignIn } from './auth.ts'

// The app API (FastAPI) listens on 8000. Port 11434 is the LLM provider (Ollama)
// that the *backend* talks to — the browser must never call it directly.
const DEFAULT_BASE_URL = 'http://localhost:8000'

// `import.meta.env` is injected by Vite at build time and is absent under the
// Node test runner, so it is read defensively once.
const viteEnv = (import.meta as ImportMeta & { readonly env?: Record<string, string | undefined> })
  .env

const baseURL = ((viteEnv?.VITE_API_BASE_URL ?? '') || DEFAULT_BASE_URL).replace(/\/+$/, '')

export const apiBaseUrl = baseURL

/**
 * A build mistake the browser can see for itself.
 *
 * A deployed page that still points the API at `localhost` sends every request
 * to the visitor's own computer. Each call then fails with "cannot reach the
 * backend", which looks like a server outage but is one missing build-time
 * variable. Nothing on the page said so, so the failure looked like a broken
 * button. This notice names it, and the layout shows it.
 */
export const apiConfigurationNotice: string | null = (() => {
  if (typeof window === 'undefined') return null

  const LOOPBACK = ['localhost', '127.0.0.1', '[::1]', '::1']
  if (LOOPBACK.includes(window.location.hostname)) return null

  try {
    const api = new URL(baseURL, window.location.href)
    if (!LOOPBACK.includes(api.hostname)) return null
    return `This deployment calls the API at ${api.origin}, which only exists on the machine that built it. Set VITE_API_BASE_URL to the public API address in the hosting settings, then redeploy.`
  } catch {
    return null
  }
})()

/**
 * The only endpoints that accept a bearer token. Everything else — health in
 * particular — stays anonymous, so the token is attached by path and never by
 * a blanket "add to every request" rule.
 *
 * The saved-chat routes use fixed paths (no chat id in the path), which is why
 * they can be listed exactly: the access-control table on the server decides by
 * exact path too.
 */
export const PROTECTED_PATHS = [
  '/api/chat',
  '/api/chat/clear',
  '/classify/',
  '/analyze/',
  '/api/chats',
  '/api/chats/get',
  '/api/chats/create',
  '/api/chats/rename',
  '/api/chats/delete',
] as const

function pathOf(url: string | undefined): string {
  if (!url) return ''

  let value = url.trim()

  if (/^https?:\/\//i.test(value)) {
    try {
      value = new URL(value).pathname
    } catch {
      return ''
    }
  }

  const cut = value.search(/[?#]/)
  return cut === -1 ? value : value.slice(0, cut)
}

/** True for exactly the four protected endpoints, and for nothing else. */
export function needsAuthorization(url?: string): boolean {
  return (PROTECTED_PATHS as readonly string[]).includes(pathOf(url))
}

interface RequestOptions {
  retries?: number
  delayMs?: number
  timeoutMs?: number
}

export interface ApiErrorOptions {
  status?: number
  /** The backend's stable error code, for example `token_expired`. */
  code?: string
  retryAfterSeconds?: number
}

export class ApiError extends Error {
  readonly status?: number
  readonly code?: string
  readonly retryAfterSeconds?: number

  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = options.status
    this.code = options.code
    this.retryAfterSeconds = options.retryAfterSeconds
  }
}

/**
 * Fallback text per backend code. The server always sends a human `detail`,
 * which wins; these exist so a code the UI can branch on is never shown as a
 * bare status number.
 */
const CODE_MESSAGES: Record<string, string> = {
  authentication_required: 'Please sign in to continue.',
  token_expired: 'Your sign-in has expired. Please sign in again.',
  token_invalid: 'Your sign-in is not valid any more. Please sign in again.',
  token_not_yet_valid:
    'The sign-in token is not valid yet. Check the device clock, then sign in again.',
  session_owner_mismatch:
    'This conversation belongs to a different account. A new conversation has started.',
  session_scope_mismatch:
    'This conversation cannot be continued after signing in. A new conversation has started.',
  access_policy_missing: 'This action is not available on this deployment.',
  access_denied: 'You do not have access to this action.',
  authentication_unavailable: 'Sign-in is temporarily unavailable. Please try again in a moment.',
  authentication_misconfigured:
    'Sign-in is not configured correctly on this deployment. Please report this.',
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })
}

function readCode(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined
  const code = (data as Record<string, unknown>).code
  return typeof code === 'string' && code.trim() ? code.trim() : undefined
}

function readRetryAfter(error: unknown): number | undefined {
  if (!axios.isAxiosError(error)) return undefined
  const headers = error.response?.headers as Record<string, unknown> | undefined
  const raw = headers?.['retry-after'] ?? headers?.['Retry-After']
  const seconds = Number(raw)
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined
}

function isRetryable(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false
  if (!error.response) return true

  const code = readCode(error.response.data)
  // A deployment that cannot verify identity, or has no policy for the route,
  // will answer the same way every time: retrying only hides the problem.
  if (code === 'authentication_misconfigured' || code === 'access_policy_missing') return false

  const status = error.response.status
  // 401 and 403 are decisions, not glitches. Retrying them with the same token
  // cannot succeed and would look like a loop.
  if (status === 401 || status === 403) return false

  return status === 408 || status === 425 || status === 429 || status >= 500
}

function waitBeforeRetry(error: unknown, attempt: number, delayMs: number): number {
  const retryAfter = readRetryAfter(error)
  // Honour the server's hint, but never wait longer than 20 s in the browser.
  if (retryAfter !== undefined) return Math.min(retryAfter, 20) * 1000
  return delayMs * (attempt + 1)
}

function readDetail(data: unknown): string | undefined {
  if (typeof data === 'string') {
    const text = data.trim()
    if (!text) return undefined
    if (/<(!doctype|html)/i.test(text)) {
      return 'The backend returned an HTML page instead of JSON. It may be waking up — please retry in a few seconds.'
    }
    return text.slice(0, 240)
  }

  if (!data || typeof data !== 'object') return undefined

  const record = data as Record<string, unknown>
  const detail = record.detail ?? record.message ?? record.error

  if (typeof detail === 'string') return detail

  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => {
        if (item && typeof item === 'object' && 'msg' in item) {
          return String((item as Record<string, unknown>).msg)
        }
        return String(item)
      })
      .filter(Boolean)
    if (messages.length > 0) return messages.join('; ')
  }

  return undefined
}

function messageFromError(error: unknown): string {
  if (!axios.isAxiosError(error)) {
    return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
  }

  const axiosError = error as AxiosError
  const detail = readDetail(axiosError.response?.data)
  if (detail) return detail

  const code = readCode(axiosError.response?.data)
  if (code && CODE_MESSAGES[code]) return CODE_MESSAGES[code]

  if (axiosError.code === 'ERR_NETWORK') {
    return `Cannot reach the backend at ${baseURL}. Make sure it is running, then try again.`
  }

  if (axiosError.code === 'ECONNABORTED' || axiosError.code === 'ETIMEDOUT') {
    return 'The backend took too long to respond. Please try again.'
  }

  if (axiosError.response) {
    if (axiosError.response.status === 404) {
      return 'The backend endpoint was not found. Check VITE_API_BASE_URL and the backend routes.'
    }
    return `The backend returned ${axiosError.response.status}. Please try again.`
  }

  return 'Something went wrong while talking to the backend.'
}

function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error

  if (axios.isAxiosError(error)) {
    return new ApiError(messageFromError(error), {
      status: error.response?.status,
      code: readCode(error.response?.data),
      retryAfterSeconds: readRetryAfter(error),
    })
  }

  if (error instanceof Error) return new ApiError(error.message)

  return new ApiError('Something went wrong while talking to the backend.')
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  return messageFromError(error)
}

/** True for a 401, or any refusal whose code names a credential problem. */
export function isAuthError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false
  if (error.status === 401) return true
  return (
    error.code === 'token_expired' ||
    error.code === 'token_invalid' ||
    error.code === 'token_not_yet_valid'
  )
}

/** True when the id was bound to another account or to the other id scope. */
export function isSessionScopeError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.code === 'session_owner_mismatch' || error.code === 'session_scope_mismatch')
  )
}

/** True when the deployment could not verify identity at all (503). */
export function isAuthServiceUnavailable(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.code === 'authentication_unavailable' || error.code === 'authentication_misconfigured')
  )
}

/**
 * An `s_` id must never travel with a bearer token. The server ignores it, so
 * sending it would only hide a client bug — and a stale anonymous id must not
 * look like it opened the account's conversation.
 */
function usableSessionId(candidate?: string): string | undefined {
  if (!candidate) return undefined
  if (getAccessToken() && candidate.trim().startsWith('s_')) return undefined
  return candidate
}

function attachAuthorization(config: InternalAxiosRequestConfig) {
  if (!needsAuthorization(config.url)) return config

  const token = getAccessToken()
  if (token) {
    config.headers.set('Authorization', `Bearer ${token}`)
  } else {
    // Signed out: send no header at all. An empty or stale value would be a
    // credential the server has to reject.
    config.headers.delete('Authorization')
  }

  return config
}

/**
 * The bearer credential a request actually carried, or `null`.
 *
 * A response can arrive after the page has moved on — the user signed in again,
 * or signed out, while the request was in flight. The request's own header is
 * the only honest record of which token the server judged.
 */
function bearerOf(config?: InternalAxiosRequestConfig): string | null {
  const raw = config?.headers?.get?.('Authorization')
  if (typeof raw !== 'string') return null
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim())
  return match ? match[1].trim() : null
}

/**
 * React to a refusal the first time it is seen, before the error reaches the
 * page: a 401 makes the token unusable, and a session-scope 403 makes the id
 * unusable. Neither is ever retried with the same value.
 *
 * A 401 only acts when it belongs to the token this page is using now. A reply
 * for a token that has since been replaced (a new sign-in) or dropped (a sign
 * out) says nothing about the current session, so it is ignored. Without that
 * check a slow 401 for an old account could sign out a newer one.
 */
function recordAuthFailure(error: unknown) {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status
    const code = readCode(error.response?.data)

    if (status === 401) {
      if (bearerOf(error.config) !== getAccessToken()) {
        // Stale reply: the credential that was refused is no longer in use.
        return Promise.reject(error)
      }
      requireSignIn(
        (code && CODE_MESSAGES[code]) || 'Please sign in to continue with this action.',
      )
    } else if (status === 403 && (code === 'session_owner_mismatch' || code === 'session_scope_mismatch')) {
      discardSession('scope-mismatch')
    }
  }

  return Promise.reject(error)
}

export class ApiService {
  private client: AxiosInstance

  constructor(options: { adapter?: AxiosAdapter } = {}) {
    this.client = axios.create({
      baseURL,
      headers: {
        Accept: 'application/json',
      },
      ...(options.adapter ? { adapter: options.adapter } : {}),
    })

    this.client.interceptors.request.use(attachAuthorization)
    this.client.interceptors.response.use((response) => response, recordAuthFailure)
  }

  private async request<T>(config: AxiosRequestConfig, options: RequestOptions = {}): Promise<T> {
    const { retries = 2, delayMs = 3500, timeoutMs = 90000 } = options
    let lastError: unknown

    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        const response = await this.client.request<T>({ ...config, timeout: timeoutMs })
        return response.data
      } catch (error) {
        lastError = error
        if (attempt === retries || !isRetryable(error)) break
        await sleep(waitBeforeRetry(error, attempt, delayMs))
      }
    }

    throw toApiError(lastError)
  }

  checkHealth(): Promise<HealthResponse> {
    // Public endpoint: the request interceptor attaches nothing here.
    return this.request<HealthResponse>(
      { method: 'GET', url: '/api/health' },
      { retries: 0, timeoutMs: 8000 },
    )
  }

  classifyDocument(file: File): Promise<ClassificationResponse> {
    const formData = new FormData()
    formData.append('file', file)

    // No Content-Type here on purpose: the browser must set
    // `multipart/form-data; boundary=…` itself, or the upload cannot be parsed.
    return this.request<ClassificationResponse>(
      { method: 'POST', url: '/classify/', data: formData },
      { retries: 2, delayMs: 4000, timeoutMs: 120000 },
    )
  }

  analyzeResume(resumeFile: File, jdFile: File): Promise<AnalysisResponse> {
    const formData = new FormData()
    formData.append('resume', resumeFile)
    formData.append('jd', jdFile)

    return this.request<AnalysisResponse>(
      { method: 'POST', url: '/analyze/', data: formData },
      { retries: 2, delayMs: 4000, timeoutMs: 150000 },
    )
  }

  sendChatMessage(
    message: string,
    useWebSearch = false,
    sessionId?: string,
    chatId?: string,
  ): Promise<ChatResponse & ChatTurnExtras> {
    const payload: ChatRequest = { message, use_web_search: useWebSearch }
    // Sent only when a conversation is already open, so the first turn stays
    // anonymous and lets the backend mint the id.
    const usable = usableSessionId(sessionId)
    if (usable) payload.session_id = usable
    // A saved chat names its own session on the server, so the id above is
    // ignored for that route: the store is the only thing that decides which
    // conversation a saved chat continues.
    if (chatId) payload.chat_id = chatId

    return this.request<ChatResponse & ChatTurnExtras>(
      { method: 'POST', url: '/api/chat', data: payload },
      // Chat turns are never retried: a retried POST would append the same
      // exchange to the conversation a second time.
      { retries: 0, timeoutMs: 90000 },
    )
  }

  // -- saved chat history -------------------------------------------------- //
  listChats(): Promise<ChatListResponse> {
    return this.request<ChatListResponse>(
      { method: 'GET', url: '/api/chats' },
      { retries: 1, delayMs: 1500, timeoutMs: 15000 },
    )
  }

  openChat(chatId: string): Promise<ChatDetailEnvelope> {
    return this.request<ChatDetailEnvelope>(
      { method: 'GET', url: '/api/chats/get', params: { chat_id: chatId } },
      { retries: 1, delayMs: 1500, timeoutMs: 15000 },
    )
  }

  createChat(): Promise<ChatDetailEnvelope> {
    return this.request<ChatDetailEnvelope>(
      { method: 'POST', url: '/api/chats/create', data: {} },
      { retries: 0, timeoutMs: 15000 },
    )
  }

  renameChat(chatId: string, title: string): Promise<ChatEnvelope> {
    return this.request<ChatEnvelope>(
      { method: 'POST', url: '/api/chats/rename', data: { chat_id: chatId, title } },
      { retries: 0, timeoutMs: 15000 },
    )
  }

  deleteChat(chatId: string): Promise<ChatDeleteResponse> {
    return this.request<ChatDeleteResponse>(
      { method: 'POST', url: '/api/chats/delete', data: { chat_id: chatId } },
      { retries: 0, timeoutMs: 15000 },
    )
  }

  async clearChat(sessionId?: string): Promise<void> {
    const usable = usableSessionId(sessionId)

    // Signed in with an anonymous id: there is nothing of this account's to
    // clear, and the backend would refuse it. Do not call at all.
    if (sessionId && !usable) return

    try {
      await this.request<void>(
        {
          method: 'POST',
          url: '/api/chat/clear',
          data: usable ? { session_id: usable } : {},
        },
        { retries: 0, timeoutMs: 10000 },
      )
    } catch (error) {
      // The transcript is already reset locally, so a failure here only means
      // the backend kept its copy. Log the reason (status or safe message) and
      // never the session id itself, which acts as a bearer token.
      console.warn('clearChat: backend could not clear the conversation:', getErrorMessage(error))
    }
  }
}

export const apiService = new ApiService()

export const healthService = {
  checkHealth: () => apiService.checkHealth(),
}

export const documentService = {
  classify: (file: File) => apiService.classifyDocument(file),
  analyze: (resumeFile: File, jdFile: File) => apiService.analyzeResume(resumeFile, jdFile),
}

export const chatService = {
  sendMessage: (message: string, useWebSearch = false, sessionId?: string, chatId?: string) =>
    apiService.sendChatMessage(message, useWebSearch, sessionId, chatId),
  clear: (sessionId?: string) => apiService.clearChat(sessionId),
}

export const chatHistoryService = {
  list: () => apiService.listChats(),
  open: (chatId: string) => apiService.openChat(chatId),
  create: () => apiService.createChat(),
  rename: (chatId: string, title: string) => apiService.renameChat(chatId, title),
  remove: (chatId: string) => apiService.deleteChat(chatId),
}
