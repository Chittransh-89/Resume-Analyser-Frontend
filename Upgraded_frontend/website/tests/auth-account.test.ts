import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  completeSignIn,
  getAccessToken,
  getAuthState,
  requireSignIn,
  resetAuthState,
  signOut,
} from '../src/services/auth.ts'
import {
  DEFAULT_DESTINATION,
  isAuthPath,
  resolveAuthDestination,
} from '../src/services/authRoutes.ts'

/** A JWT-shaped string. Never a real token: the page only reads the payload. */
function fakeIdToken(claims: Record<string, unknown>): string {
  const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${segment({ alg: 'RS256', typ: 'JWT' })}.${segment(claims)}.not-a-real-signature`
}

beforeEach(() => {
  resetAuthState()
})

test('signing in shows the Google profile from the token claims', () => {
  completeSignIn(
    fakeIdToken({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      picture: 'https://lh3.googleusercontent.com/a/photo',
    }),
  )

  assert.equal(getAuthState().status, 'signed-in')
  assert.deepEqual(getAuthState().account, {
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    picture: 'https://lh3.googleusercontent.com/a/photo',
  })
  assert.equal(getAccessToken() !== null, true)
})

test('the profile is display only, so a non-https picture is dropped', () => {
  completeSignIn(
    fakeIdToken({ name: 'Ada', email: 'ada@example.com', picture: 'http://example.com/a.png' }),
  )

  assert.equal(getAuthState().account?.picture, null)
  assert.equal(getAuthState().account?.name, 'Ada')
})

test('a token with no readable payload signs in with no profile shown', () => {
  completeSignIn('not-a-jwt')

  assert.equal(getAuthState().status, 'signed-in')
  assert.equal(getAuthState().account, null)
})

test('signing out clears the token and the profile', () => {
  completeSignIn(fakeIdToken({ name: 'Ada', email: 'ada@example.com' }))

  signOut()

  assert.equal(getAccessToken(), null)
  assert.equal(getAuthState().account, null)
  assert.equal(getAuthState().status, 'signed-out')
})

test('an expired token clears the token and the profile', () => {
  completeSignIn(fakeIdToken({ name: 'Ada', email: 'ada@example.com' }))

  requireSignIn('Your sign-in has expired. Please sign in again.')

  assert.equal(getAccessToken(), null)
  assert.equal(getAuthState().account, null)
  assert.equal(getAuthState().signInRequired, true)
  assert.equal(getAuthState().notice, 'Your sign-in has expired. Please sign in again.')
})

test('the post-sign-in destination is always a same-site app path', () => {
  assert.equal(resolveAuthDestination('/analyze'), '/analyze')
  assert.equal(resolveAuthDestination('/advisor?tab=1'), '/advisor?tab=1')
  assert.equal(resolveAuthDestination(undefined), DEFAULT_DESTINATION)
  assert.equal(resolveAuthDestination(42), DEFAULT_DESTINATION)
  assert.equal(resolveAuthDestination(''), DEFAULT_DESTINATION)
  // Open redirects and sign-in loops are refused.
  assert.equal(resolveAuthDestination('https://evil.example/steal'), DEFAULT_DESTINATION)
  assert.equal(resolveAuthDestination('//evil.example'), DEFAULT_DESTINATION)
  assert.equal(resolveAuthDestination('/login'), DEFAULT_DESTINATION)
  assert.equal(resolveAuthDestination('/signup'), DEFAULT_DESTINATION)
})

test('only /login and /signup are auth pages', () => {
  assert.equal(isAuthPath('/login'), true)
  assert.equal(isAuthPath('/signup'), true)
  assert.equal(isAuthPath('/signin'), false)
  assert.equal(isAuthPath('/'), false)
})

test('only the reviewed token store touches browser storage', () => {
  // The token is saved for one tab through `sessionTokenStore.ts`; nothing else
  // may read or write storage directly.
  for (const file of ['../src/services/auth.ts', '../src/services/api.ts']) {
    const text = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8')
    // Property access, not the bare word: the doc comments name these APIs to
    // say what is and is not used.
    for (const api of [/localStorage\s*[.[]/, /sessionStorage\s*[.[]/, /indexedDB\s*[.[]/, /document\.cookie/]) {
      assert.equal(api.test(text), false, `${file} must not use ${api}`)
    }
  }

  const store = readFileSync(
    fileURLToPath(new URL('../src/services/sessionTokenStore.ts', import.meta.url)),
    'utf8',
  )
  assert.match(store, /window\.sessionStorage/, 'the tab-scoped store is the one place')
})
