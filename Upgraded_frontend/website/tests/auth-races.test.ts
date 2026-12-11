/**
 * The two authentication races, pinned.
 *
 * H-1: a 401 for a token the page no longer uses must not end the current
 * session. H-2: a silent Google credential that arrives after a manual choice
 * must not replace that choice. M-1: several 401s at once must reset once.
 *
 * No network and no real Google script: the API is a recording adapter and the
 * silent restore is driven through its exported seam.
 */

import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { AxiosError } from 'axios'
import type { AxiosAdapter, AxiosResponse, InternalAxiosRequestConfig } from 'axios'
import {
  ApiService,
  needsAuthorization,
} from '../src/services/api.ts'
import {
  completeSignIn,
  getAccessToken,
  getAuthState,
  getSessionId,
  requireSignIn,
  resetAuthState,
  setSessionId,
  signOut,
  subscribeAuth,
} from '../src/services/auth.ts'
import { SESSION_TOKEN_KEY, clearSessionToken } from '../src/services/sessionTokenStore.ts'
import {
  acceptSilentCredential,
  beginSilentRestore,
  cancelSessionRestore,
} from '../src/services/session.ts'

const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

/** A JWT-shaped token. Never real: only `sub` and `exp` are read. */
function idToken(subject: string): string {
  return `${segment({ alg: 'RS256', typ: 'JWT' })}.${segment({
    sub: subject,
    email: `${subject}@example.com`,
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.not-a-real-signature`
}

const TOKEN_A = idToken('user-a')
const TOKEN_B = idToken('user-b')

function installStorage(): Map<string, string> {
  const values = new Map<string, string>()
  const fake = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  }
  Object.defineProperty(globalThis, 'window', {
    value: { sessionStorage: fake },
    configurable: true,
  })
  return values
}

function unauthorizedResponse(config: InternalAxiosRequestConfig): AxiosResponse {
  return {
    data: { detail: 'Your sign-in has expired. Please sign in again.', code: 'token_expired' },
    status: 401,
    statusText: 'Unauthorized',
    headers: {},
    config,
  }
}

/** An adapter that always refuses with 401, optionally running code first. */
function unauthorizedClient(beforeReply?: () => void) {
  const calls: InternalAxiosRequestConfig[] = []
  const adapter: AxiosAdapter = async (config) => {
    calls.push(config)
    beforeReply?.()
    throw new AxiosError(
      'Request failed with status code 401',
      'ERR_BAD_REQUEST',
      config,
      null,
      unauthorizedResponse(config),
    )
  }
  return { service: new ApiService({ adapter }), calls }
}

/** An adapter whose 401 replies are released by the test, so calls overlap. */
function heldUnauthorizedClient() {
  const calls: InternalAxiosRequestConfig[] = []
  const release: Array<() => void> = []
  const adapter: AxiosAdapter = async (config) => {
    calls.push(config)
    await new Promise<void>((resolve) => release.push(resolve))
    throw new AxiosError(
      'Request failed with status code 401',
      'ERR_BAD_REQUEST',
      config,
      null,
      unauthorizedResponse(config),
    )
  }
  return { service: new ApiService({ adapter }), calls, release }
}

const bearerOf = (config: InternalAxiosRequestConfig): string | undefined => {
  const value = config.headers?.get?.('Authorization')
  return typeof value === 'string' ? value : undefined
}

beforeEach(() => {
  resetAuthState()
  clearSessionToken()
})

afterEach(() => {
  cancelSessionRestore()
  clearSessionToken()
  Reflect.deleteProperty(globalThis, 'window')
  resetAuthState()
})

// -- H-1 ------------------------------------------------------------------ //

test('a 401 for token A does not end a session that has moved to token B', async () => {
  const values = installStorage()
  completeSignIn(TOKEN_A)

  // The request leaves with token A; the user signs in as B before the reply.
  const { service, calls } = unauthorizedClient(() => completeSignIn(TOKEN_B))

  await assert.rejects(() => service.listChats())

  assert.equal(bearerOf(calls[0]), `Bearer ${TOKEN_A}`, 'the reply belongs to token A')
  assert.equal(getAccessToken(), TOKEN_B, 'token B is still the active credential')
  assert.equal(getAuthState().status, 'signed-in')
  assert.equal(getAuthState().signInRequired, false)
  assert.equal(values.get(SESSION_TOKEN_KEY), TOKEN_B, 'the saved copy is still B')
})

test('a 401 for the token in use still signs the user out', async () => {
  const values = installStorage()
  completeSignIn(TOKEN_A)
  const epoch = getAuthState().sessionEpoch
  const { service, calls } = unauthorizedClient()

  await assert.rejects(() => service.listChats())

  assert.equal(bearerOf(calls[0]), `Bearer ${TOKEN_A}`)
  assert.equal(getAccessToken(), null)
  assert.equal(getAuthState().status, 'signed-out')
  assert.equal(getAuthState().signInRequired, true)
  assert.ok(getAuthState().sessionEpoch > epoch)
  assert.equal(values.has(SESSION_TOKEN_KEY), false, 'a refused token is not kept')
})

test('a 401 that arrives after sign-out does not notify the user again', async () => {
  installStorage()
  completeSignIn(TOKEN_A)
  const { service } = unauthorizedClient(() => signOut())

  await assert.rejects(() => service.listChats())

  assert.equal(getAuthState().status, 'signed-out')
  assert.equal(getAuthState().signInRequired, false, 'a deliberate sign-out is not an expiry')
  assert.equal(getAuthState().notice, null)
})

// -- M-1 ------------------------------------------------------------------ //

test('several 401s at once reset the session once and keep the first notice', async () => {
  installStorage()
  completeSignIn(TOKEN_A)

  let notifications = 0
  const unsubscribe = subscribeAuth(() => {
    notifications += 1
  })

  const epoch = getAuthState().sessionEpoch
  const { service, release } = heldUnauthorizedClient()

  const first = service.listChats()
  const second = service.listChats()

  // Both requests carry token A before either reply is processed.
  for (let i = 0; i < 20 && release.length < 2; i += 1) {
    await Promise.resolve()
  }
  assert.equal(release.length, 2, 'both replies are waiting')
  for (const resolve of release) resolve()
  await Promise.allSettled([first, second])
  unsubscribe()

  assert.equal(getAuthState().status, 'signed-out')
  assert.equal(getAuthState().sessionEpoch, epoch + 1, 'exactly one reset')
  assert.equal(notifications, 1, 'one state change reaches the UI')
  assert.equal(
    getAuthState().notice,
    'Your sign-in has expired. Please sign in again.',
    'the first notice is not overwritten',
  )
})

test('the sign-in requirement is idempotent when called directly', () => {
  installStorage()
  resetAuthState()
  const epoch = getAuthState().sessionEpoch

  let notifications = 0
  const unsubscribe = subscribeAuth(() => {
    notifications += 1
  })

  requireSignIn('First message.')
  requireSignIn('Second message.')
  unsubscribe()

  assert.equal(getAuthState().sessionEpoch, epoch + 1)
  assert.equal(notifications, 1)
  assert.equal(getAuthState().notice, 'First message.')
})

// -- H-2 ------------------------------------------------------------------ //

test('a late credential for account A cannot replace a manual sign-in as B', () => {
  const values = installStorage()

  beginSilentRestore()
  assert.equal(getAuthState().status, 'restoring')

  // The user signs in by hand while the silent request is in flight.
  cancelSessionRestore()
  completeSignIn(TOKEN_B)

  const applied = acceptSilentCredential(TOKEN_A)

  assert.equal(applied, false, 'the late credential is discarded')
  assert.equal(getAccessToken(), TOKEN_B)
  assert.equal(getAuthState().subject, 'user-b')
  assert.equal(values.get(SESSION_TOKEN_KEY), TOKEN_B)
  assert.equal(getSessionId(), null, 'the old conversation is not reused')
})

test('a late credential cannot sign a user back in after sign-out', () => {
  const values = installStorage()

  beginSilentRestore()
  signOut()
  assert.equal(getAuthState().status, 'signed-out')

  const applied = acceptSilentCredential(TOKEN_A)

  assert.equal(applied, false)
  assert.equal(getAccessToken(), null)
  assert.equal(getAuthState().status, 'signed-out')
  assert.equal(values.has(SESSION_TOKEN_KEY), false)
})

test('a silent restore still applies when it is the live restore', () => {
  const values = installStorage()

  beginSilentRestore()
  const applied = acceptSilentCredential(TOKEN_A)

  assert.equal(applied, true)
  assert.equal(getAccessToken(), TOKEN_A)
  assert.equal(getAuthState().status, 'signed-in')
  assert.equal(getAuthState().subject, 'user-a')
  assert.equal(values.get(SESSION_TOKEN_KEY), TOKEN_A)
  assert.equal(getSessionId(), null, 'a restore never adopts a saved session id')
})

test('a manual sign-in still carries the token to every protected path', () => {
  // The fix must not change how a credential is attached to a request.
  for (const path of ['/api/chat', '/api/chats', '/classify/', '/analyze/']) {
    assert.equal(needsAuthorization(path), true, path)
  }
  assert.equal(needsAuthorization('/api/health'), false)

  completeSignIn(TOKEN_B)
  setSessionId('u_' + 'b'.repeat(32))
  assert.equal(getAccessToken(), TOKEN_B)
  assert.equal(getAuthState().status, 'signed-in')
})
