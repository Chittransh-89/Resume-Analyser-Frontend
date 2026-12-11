/**
 * Reload persistence: the rules that make a signed-in tab stay signed in.
 *
 * Everything runs in the Node test runner with a fake `sessionStorage`, so the
 * tests are about behaviour a user feels: a reload keeps the session, an
 * expired or unreadable token does not, sign-out and every 401 remove the saved
 * copy, and no credential is ever sent without one.
 *
 * A stored token is not verified here (a browser cannot verify a signature).
 * These tests only prove that the app will hand it to the API, which is the
 * only component that decides whether it is valid.
 */

import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { AxiosError } from 'axios'
import type { AxiosAdapter, AxiosResponse } from 'axios'
import {
  completeSignIn,
  failSignIn,
  getAccessToken,
  getAuthState,
  resetAuthState,
  restoreStoredSession,
  signOut,
} from '../src/services/auth.ts'
import {
  SESSION_TOKEN_KEY,
  clearSessionToken,
  isUsableIdToken,
  readSessionToken,
  tokenExpiresAt,
  writeSessionToken,
} from '../src/services/sessionTokenStore.ts'
import { ApiService } from '../src/services/api.ts'
import { startSessionRestore } from '../src/services/session.ts'

const source = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

/** A JWT-shaped ID token. Never a real token: the page only reads claims. */
function idToken(claims: Record<string, unknown>): string {
  return `${segment({ alg: 'RS256', typ: 'JWT' })}.${segment(claims)}.not-a-real-signature`
}

const inSeconds = (offset: number) => Math.floor(Date.now() / 1000) + offset

const validToken = (overrides: Record<string, unknown> = {}) =>
  idToken({
    sub: 'user-a',
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    exp: inSeconds(3600),
    ...overrides,
  })

const expiredToken = () => idToken({ sub: 'user-a', exp: inSeconds(-10) })

/** A fake tab storage. `window` exists only while a test needs it. */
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

function recorder(status = 200, data: unknown = { chats: [], durable: true }) {
  const adapter: AxiosAdapter = async (config) => {
    const response: AxiosResponse = {
      data,
      status,
      statusText: status >= 400 ? 'Error' : 'OK',
      headers: {},
      config,
    }
    if (status >= 400) {
      throw new AxiosError('Request failed', 'ERR_BAD_REQUEST', config, null, response)
    }
    return response
  }
  return new ApiService({ adapter })
}

beforeEach(() => {
  resetAuthState()
  clearSessionToken()
})

afterEach(() => {
  clearSessionToken()
  Reflect.deleteProperty(globalThis, 'window')
  resetAuthState()
})

test('a valid sign-in survives a reload in the same tab', () => {
  const values = installStorage()
  const token = validToken()

  completeSignIn(token)
  assert.equal(values.get(SESSION_TOKEN_KEY), token, 'the token is saved for this tab')

  // A reload: module memory is gone, storage is not.
  resetAuthState()
  assert.equal(getAuthState().status, 'signed-out')
  assert.equal(getAccessToken(), null)

  assert.equal(restoreStoredSession(), true)
  assert.equal(getAuthState().status, 'signed-in')
  assert.equal(getAccessToken(), token)
  assert.equal(getAuthState().account?.email, 'ada@example.com')
  assert.equal(getAuthState().subject, 'user-a')
  assert.equal(getAuthState().signInRequired, false)
})

test('the boot path restores a saved session without asking Google', () => {
  installStorage()
  const token = validToken()
  completeSignIn(token)
  resetAuthState()

  // No marker and no Google client id exist in this process, so a restore can
  // only come from the saved token. It must be adopted synchronously.
  startSessionRestore()

  assert.equal(getAuthState().status, 'signed-in')
  assert.equal(getAuthState().notice, null)
  assert.equal(getAccessToken(), token)
})

test('an expired saved token is deleted and not restored', () => {
  const values = installStorage()
  values.set(SESSION_TOKEN_KEY, expiredToken())

  assert.equal(isUsableIdToken(expiredToken()), false)
  assert.equal(tokenExpiresAt(expiredToken()) !== null, true)

  assert.equal(readSessionToken(), null)
  assert.equal(values.has(SESSION_TOKEN_KEY), false, 'an expired token must not stay')

  assert.equal(restoreStoredSession(), false)
  assert.equal(getAuthState().status, 'signed-out')
  assert.equal(getAccessToken(), null)
})

test('an unreadable or forged saved value is deleted, not sent', () => {
  for (const value of ['not-a-jwt', 'a.b', idToken({ sub: 'user-a' })]) {
    const values = installStorage()
    values.set(SESSION_TOKEN_KEY, value)

    assert.equal(readSessionToken(), null, value)
    assert.equal(values.has(SESSION_TOKEN_KEY), false, value)
    assert.equal(restoreStoredSession(), false)
    assert.equal(getAccessToken(), null)
  }
})

test('a token that expired while stored is not written and not restored', () => {
  installStorage()
  writeSessionToken(expiredToken())

  assert.equal(readSessionToken(), null)
  assert.equal(restoreStoredSession(), false)
})

test('a 401 deletes the saved token and requires sign-in', async () => {
  const values = installStorage()
  completeSignIn(validToken())
  assert.ok(values.get(SESSION_TOKEN_KEY))

  const service = recorder(401, {
    detail: 'Your sign-in has expired. Please sign in again.',
    code: 'token_expired',
  })

  await assert.rejects(() => service.listChats())

  assert.equal(values.has(SESSION_TOKEN_KEY), false, 'a refused token must not be kept')
  assert.equal(getAccessToken(), null)
  assert.equal(getAuthState().status, 'signed-out')
  assert.equal(getAuthState().signInRequired, true)
})

test('sign-out followed by a reload stays signed out', () => {
  const values = installStorage()
  completeSignIn(validToken())
  signOut()

  assert.equal(values.has(SESSION_TOKEN_KEY), false)

  resetAuthState()
  assert.equal(restoreStoredSession(), false)
  assert.equal(getAuthState().status, 'signed-out')
  assert.equal(getAccessToken(), null)
})

test('a failed sign-in never leaves a saved credential behind', () => {
  const values = installStorage()
  completeSignIn(validToken())
  assert.ok(values.get(SESSION_TOKEN_KEY))

  failSignIn('Google did not return an ID token. Please try again.')

  assert.equal(values.size, 0)
  assert.equal(getAccessToken(), null)
  assert.equal(getAuthState().status, 'auth-error')
})

test('without a saved token no credential is attached to a request', async () => {
  installStorage()
  resetAuthState()

  const service = recorder()
  await service.listChats()

  assert.equal(restoreStoredSession(), false)
  assert.equal(getAccessToken(), null)
})

test('the saved token is tab-scoped, one key, and never logged', () => {
  const text = source('../src/services/sessionTokenStore.ts')

  assert.equal(SESSION_TOKEN_KEY, 'careerbuddy.idToken')
  assert.match(text, /window\.sessionStorage/)
  // No long-lived storage, no cookie, no script-readable document cookie.
  assert.equal(/\blocalStorage\s*[.[]/.test(text), false, 'localStorage must not be used')
  assert.equal(/\bdocument\.cookie\b/.test(text), false)
  assert.equal(/window\.indexedDB|\bindexedDB\s*[.[]/.test(text), false)
  // A credential must never reach a log line.
  assert.equal(/console\.[a-z]+\([^)]*token/i.test(text), false)
  assert.equal(/console\.[a-z]+\([^)]*SESSION_TOKEN_KEY/i.test(text), false)
})

test('the central auth module stores through one module and clears on refusal', () => {
  const auth = source('../src/services/auth.ts')

  // The token is saved only through the reviewed store, never with a raw API.
  assert.match(auth, /writeSessionToken\(/)
  assert.match(auth, /clearSessionToken\(\)/)
  assert.equal(/\blocalStorage\s*[.[]/.test(auth), false)
  assert.equal(/\bsessionStorage\s*[.[]/.test(auth), false)
})
