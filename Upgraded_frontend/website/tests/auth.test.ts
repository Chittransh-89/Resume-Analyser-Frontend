import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { AxiosError } from 'axios'
import type { AxiosAdapter, AxiosResponse, InternalAxiosRequestConfig } from 'axios'
import {
  ApiError,
  ApiService,
  PROTECTED_PATHS,
  isSessionScopeError,
  needsAuthorization,
} from '../src/services/api.ts'
import {
  completeSignIn,
  getAccessToken,
  getAuthState,
  getSessionId,
  resetAuthState,
  setSessionId,
  signOut,
} from '../src/services/auth.ts'
import { resolveAuthDestination } from '../src/services/authRoutes.ts'
import {
  clearSignedInBefore,
  hasSignedInBefore,
  markSignedInBefore,
  SESSION_MARKER_KEY,
} from '../src/services/sessionMarker.ts'

const source = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

interface Reply {
  status?: number
  data?: unknown
  headers?: Record<string, string>
}

/** A recording adapter: no network, and every request is inspectable. */
function recorder(reply: Reply = {}) {
  const calls: InternalAxiosRequestConfig[] = []

  const adapter: AxiosAdapter = async (config) => {
    calls.push(config)
    const response: AxiosResponse = {
      data: reply.data ?? {},
      status: reply.status ?? 200,
      statusText: reply.status && reply.status >= 400 ? 'Error' : 'OK',
      headers: reply.headers ?? {},
      config,
    }

    // An adapter settles the request itself; axios does not inspect the status
    // of whatever the adapter returns.
    if (response.status >= 400) {
      throw new AxiosError(
        `Request failed with status code ${response.status}`,
        response.status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST',
        config,
        null,
        response,
      )
    }

    return response
  }

  return { adapter, calls }
}

function client(reply: Reply = {}) {
  const { adapter, calls } = recorder(reply)
  return { service: new ApiService({ adapter }), calls }
}

function headerOf(call: InternalAxiosRequestConfig, name: string): string | undefined {
  const value = call.headers?.get?.(name)
  return typeof value === 'string' ? value : undefined
}

/** The request body as sent, whether axios serialised it or not. */
function bodyOf(call: InternalAxiosRequestConfig): Record<string, unknown> {
  const raw = call.data
  if (typeof raw === 'string') return JSON.parse(raw) as Record<string, unknown>
  return raw as Record<string, unknown>
}

beforeEach(() => {
  resetAuthState()
})

test('the token is attached to exactly the listed protected endpoints', () => {
  // The saved-chat routes are protected too: the backend is owner-scoped there
  // and has no anonymous partition for them.
  assert.deepEqual([...PROTECTED_PATHS], [
    '/api/chat',
    '/api/chat/clear',
    '/classify/',
    '/analyze/',
    '/api/chats',
    '/api/chats/get',
    '/api/chats/create',
    '/api/chats/rename',
    '/api/chats/delete',
  ])

  for (const path of PROTECTED_PATHS) assert.equal(needsAuthorization(path), true, path)

  assert.equal(needsAuthorization('/api/health'), false)
  assert.equal(needsAuthorization('/'), false)
  assert.equal(needsAuthorization('/classify'), false)
  assert.equal(needsAuthorization(undefined), false)
})

test('every saved-chat call carries the ID token', async () => {
  completeSignIn('id-token-abc')
  const { service, calls } = client({ data: { chats: [], durable: false } })

  await service.listChats()
  await service.openChat('c_' + 'a'.repeat(20))
  await service.createChat()
  await service.renameChat('c_' + 'a'.repeat(20), 'Renamed')
  await service.deleteChat('c_' + 'a'.repeat(20))

  assert.equal(calls.length, 5)
  for (const call of calls) {
    assert.equal(headerOf(call, 'Authorization'), 'Bearer id-token-abc', call.url)
  }
})

test('a saved-chat turn sends chat_id and no anonymous session id', async () => {
  completeSignIn('id-token-abc')
  const { service, calls } = client({ data: { response: 'ok' } })
  const chatId = 'c_' + 'a'.repeat(20)

  await service.sendChatMessage('hi', false, 's_' + 'b'.repeat(32), chatId)

  const saved = bodyOf(calls[0])
  assert.equal(saved.chat_id, chatId)
  assert.equal(saved.session_id, undefined, 'a saved chat must not send a second handle')
  assert.equal(saved.message, 'hi')

  // A turn with no saved chat keeps the original payload shape.
  await service.sendChatMessage('plain')
  const plain = bodyOf(calls[1])
  assert.equal('chat_id' in plain, false)
  assert.equal('session_id' in plain, false)
})

test('a 503 never clears the token or signs the user out', async () => {
  for (const code of ['authentication_misconfigured', 'authentication_unavailable']) {
    resetAuthState()
    completeSignIn('id-token-abc')
    const { service } = client({ status: 503, data: { detail: 'not now', code } })

    await assert.rejects(
      () => service.listChats(),
      (error: unknown) => {
        assert.ok(error instanceof ApiError)
        assert.equal(error.status, 503)
        assert.equal(error.code, code)
        return true
      },
    )

    assert.equal(getAccessToken(), 'id-token-abc', 'the credential is still good')
    assert.equal(getAuthState().status, 'signed-in', 'a server fault is not a sign-out')
    assert.equal(getAuthState().signInRequired, false)
  }
})

test('sign-in from any entry point returns to that same page', () => {
  for (const page of ['/analyze', '/classify', '/advisor', '/advisor?chat=c_1']) {
    assert.equal(resolveAuthDestination(page), page)
  }
  // No usable destination, or the auth pages themselves: the Advisor.
  assert.equal(resolveAuthDestination(undefined), '/advisor')
  assert.equal(resolveAuthDestination('/login'), '/advisor')
  assert.equal(resolveAuthDestination('https://evil.example/'), '/advisor')
})

test('every page reads one shared auth state, and the guarded pages wait for it', () => {
  const app = source('../src/App.tsx')
  // The three feature pages cannot render before a verified caller exists.
  for (const page of ['AnalyzePage', 'ClassifyPage', 'AdvisorPage']) {
    assert.match(app, new RegExp(`guarded\\(<${page} />\\)`), page)
  }

  // One store, read through one hook: no page keeps its own token or status.
  assert.match(source('../src/components/RequireAuth.tsx'), /useAuth/)
  for (const page of ['AdvisorPage', 'LoginPage', 'SignUpPage']) {
    const text = source(`../src/pages/${page}.tsx`)
    assert.match(text, /from '\.\.\/hooks\/useAuth'/, page)
    assert.ok(!text.includes('localStorage'), `${page} must not store a credential`)
    assert.ok(!text.includes('sessionStorage'), `${page} must not store a credential`)
  }
})

test('a reload restores only for a browser that signed in before', async () => {
  const { startSessionRestore, RESTORE_TIMEOUT_MS } = await import('../src/services/session.ts')

  // The wait must outlast a cold load of the Google script, or a real restore is
  // cut off before Google can answer.
  assert.ok(RESTORE_TIMEOUT_MS >= 8000, 'the restore wait must not be shorter than 8 s')

  // No marker in this process: nothing is fetched and nobody is signed in.
  startSessionRestore()
  assert.equal(getAuthState().status, 'signed-out')
  assert.equal(getAccessToken(), null)
})

test('the "signed in before" marker is one boolean that is written, read and cleared', () => {
  const values = new Map<string, string>()
  const fakeStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  }

  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: fakeStorage },
    configurable: true,
  })

  try {
    assert.equal(hasSignedInBefore(), false)
    markSignedInBefore()
    assert.equal(values.get(SESSION_MARKER_KEY), '1')
    assert.equal(hasSignedInBefore(), true)
    clearSignedInBefore()
    assert.equal(hasSignedInBefore(), false)
    assert.equal(values.size, 0, 'nothing else may be stored')
  } finally {
    Reflect.deleteProperty(globalThis, 'window')
  }
})

test('a signed-out user makes protected requests without any credential', async () => {
  const { service, calls } = client({ data: { response: 'hello', session_id: 's_abc' } })

  await service.sendChatMessage('hi')

  assert.equal(calls.length, 1)
  assert.equal(headerOf(calls[0], 'Authorization'), undefined)
  assert.equal(getAccessToken(), null)
})

test('a signed-in request carries the ID token as a bearer credential', async () => {
  completeSignIn('id-token-abc')
  const { service, calls } = client({ data: { response: 'hello' } })

  await service.sendChatMessage('hi')

  assert.equal(headerOf(calls[0], 'Authorization'), 'Bearer id-token-abc')
})

test('the health check never carries the token', async () => {
  completeSignIn('id-token-abc')
  const { service, calls } = client({ data: { status: 'online', name: 'CareerBuddy' } })

  await service.checkHealth()

  assert.equal(calls.length, 1)
  assert.equal(headerOf(calls[0], 'Authorization'), undefined)
})

test('signing in discards the anonymous session id', () => {
  setSessionId('s_' + 'a'.repeat(32))
  const epoch = getAuthState().sessionEpoch

  completeSignIn('id-token-abc')

  assert.equal(getSessionId(), null)
  assert.equal(getAuthState().status, 'signed-in')
  assert.equal(getAuthState().sessionResetReason, 'sign-in')
  assert.ok(getAuthState().sessionEpoch > epoch, 'the chat page must reset the transcript')
})

test('signing out clears the token, the session id and the transcript epoch', () => {
  completeSignIn('id-token-abc')
  setSessionId('u_' + 'b'.repeat(32))
  const epoch = getAuthState().sessionEpoch

  signOut()

  assert.equal(getAccessToken(), null)
  assert.equal(getSessionId(), null)
  assert.equal(getAuthState().status, 'signed-out')
  assert.ok(getAuthState().sessionEpoch > epoch)
})

test('switching account never reuses the previous account session', () => {
  completeSignIn('token-account-a')
  setSessionId('u_accountA')

  signOut()
  completeSignIn('token-account-b')

  assert.equal(getAccessToken(), 'token-account-b')
  assert.equal(getSessionId(), null)
})

test('an anonymous id is never sent once a token is present', async () => {
  completeSignIn('id-token-abc')
  const { service, calls } = client({ data: { response: 'hello' } })

  await service.sendChatMessage('hi', false, 's_' + 'a'.repeat(32))

  assert.equal(calls.length, 1)
  assert.equal((calls[0].data as Record<string, unknown>).session_id, undefined)

  // Clearing an anonymous conversation while signed in is not this account's
  // business, so no request is made at all.
  await service.clearChat('s_' + 'a'.repeat(32))
  assert.equal(calls.length, 1)
})

test('a 401 clears the invalid token, requires sign-in and is not retried', async () => {
  completeSignIn('expired-token')
  const { service, calls } = client({
    status: 401,
    data: { detail: 'Your sign-in has expired. Please sign in again.', code: 'token_expired' },
  })

  await assert.rejects(
    () => service.sendChatMessage('hi'),
    (error: unknown) => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.status, 401)
      assert.equal(error.code, 'token_expired')
      return true
    },
  )

  assert.equal(calls.length, 1, 'the same token must never be retried')
  assert.equal(getAccessToken(), null)
  assert.equal(getAuthState().status, 'signed-out')
  assert.equal(getAuthState().signInRequired, true)
  assert.equal(getSessionId(), null)
})

test('a 401 for an anonymous caller asks for sign-in', async () => {
  const { service } = client({
    status: 401,
    data: { detail: 'Sign-in is required for this action.', code: 'authentication_required' },
  })

  await assert.rejects(() => service.sendChatMessage('hi'))

  assert.equal(getAuthState().signInRequired, true)
  assert.equal(getAuthState().status, 'signed-out')
})

test('a 403 ownership mismatch drops the session and starts a fresh one', async () => {
  completeSignIn('id-token-abc')
  setSessionId('u_someoneElse')
  const epoch = getAuthState().sessionEpoch
  const { service } = client({
    status: 403,
    data: {
      detail: 'This conversation belongs to a different account.',
      code: 'session_owner_mismatch',
    },
  })

  await assert.rejects(
    () => service.sendChatMessage('hi', false, 'u_someoneElse'),
    (error: unknown) => {
      assert.ok(isSessionScopeError(error))
      assert.equal((error as ApiError).code, 'session_owner_mismatch')
      return true
    },
  )

  assert.equal(getSessionId(), null)
  assert.equal(getAuthState().sessionResetReason, 'scope-mismatch')
  assert.ok(getAuthState().sessionEpoch > epoch)
  assert.equal(getAccessToken(), 'id-token-abc', 'the credential itself was valid')
})

test('multipart uploads keep working and let the browser set the boundary', async () => {
  completeSignIn('id-token-abc')
  const { service, calls } = client({
    data: { validation: { resume: true, job_role: 'backend_developer' } },
  })

  const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'resume.pdf', {
    type: 'application/pdf',
  })

  await service.classifyDocument(file)

  assert.equal(calls.length, 1)
  assert.ok(calls[0].data instanceof FormData)
  assert.equal(headerOf(calls[0], 'Authorization'), 'Bearer id-token-abc')

  // The app must never set a multipart type by hand: a fixed value has no
  // boundary, and the browser has to generate one.
  const contentType = headerOf(calls[0], 'Content-Type') ?? ''
  assert.ok(!contentType.includes('multipart/form-data'), 'multipart type was set by the app')
})

test('a misconfigured authentication service is not retried', async () => {
  const { service, calls } = client({
    status: 503,
    data: { detail: 'Sign-in is unavailable.', code: 'authentication_misconfigured' },
  })

  const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'jd.pdf', {
    type: 'application/pdf',
  })

  await assert.rejects(
    () => service.classifyDocument(file),
    (error: unknown) => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.code, 'authentication_misconfigured')
      assert.equal(error.status, 503)
      return true
    },
  )

  assert.equal(calls.length, 1, 'a configuration error never succeeds on retry')
})
