# Frontend tests

What is tested, how to run it, and — just as important — what the tests do **not**
prove.

The tests use the **Node test runner** with no browser, no network and no server.
They test the modules that hold the rules: the auth store, the API layer and the
chat store.

---

## 1. Run them

```bash
cd Upgraded_frontend/website

npm test           # node --test tests/auth.test.ts tests/auth-account.test.ts tests/chats.test.ts
npm run typecheck  # tsc --noEmit
npm run lint       # eslint . --ext .ts,.tsx
npm run build      # typecheck + production build
```

## 2. Latest verified result (2026-12-10)

```
npm test          → 32 tests, 32 passed, 0 failed   (~0.4 s)
npm run typecheck → 0 errors
npm run lint      → 0 problems
npm run build     → success, built in 1.93 s
```

Per file:

| File | Tests | Result |
|---|---|---|
| `tests/auth.test.ts` | 13 | all pass |
| `tests/auth-account.test.ts` | 8 | all pass |
| `tests/chats.test.ts` | 11 | all pass |

Counts are a snapshot. Run the command and read the number.

## 3. How the tests run TypeScript with no toolchain

`node --test` loads the `.ts` files directly (Node 22+ type stripping). Three
rules keep that possible:

1. `services/` modules import with an explicit extension (`./auth.ts`), because
   the runner does not guess.
2. `services/auth.ts`, `authRoutes.ts` and `sessionMarker.ts` import nothing, so
   they load without React or a bundler.
3. The network is behind an interface: `ApiService` takes an axios `adapter`,
   and `chats.ts` exposes `setChatTransport`. A test replaces one function, not
   a module graph.

`import.meta.env` is read defensively in `api.ts`, because it does not exist
under the Node runner.

## 4. What each file protects

### `tests/auth.test.ts` (13)

| Test | Rule |
|---|---|
| the token is attached to exactly the four protected endpoints | path-scoped header; no blanket interceptor |
| a signed-out user makes protected requests without any credential | no empty `Authorization` header |
| a signed-in request carries the ID token as a bearer credential | the shape the backend expects |
| the health check never carries the token | probes stay anonymous |
| signing in discards the anonymous session id | no anonymous history crosses into an account |
| signing out clears the token, the session id and the transcript epoch | a clean slate |
| switching account never reuses the previous account session | isolation |
| an anonymous id is never sent once a token is present | no stale `s_` id with a `u_` identity |
| a 401 clears the invalid token, requires sign-in and is not retried | no loop, no stale credential |
| a 401 for an anonymous caller asks for sign-in | correct message |
| a 403 ownership mismatch drops the session and starts a fresh one | recovery path |
| multipart uploads keep working and let the browser set the boundary | uploads are not broken by the header work |
| a misconfigured authentication service is not retried | 503 is a decision, not a glitch |

### `tests/auth-account.test.ts` (8)

| Test | Rule |
|---|---|
| signing in shows the Google profile from the token claims | display data comes from the token |
| the profile is display only, so a non-https picture is dropped | no `http:` or `data:` image |
| a token with no readable payload signs in with no profile shown | no crash on a malformed token |
| signing out clears the token and the profile | nothing left behind |
| an expired token clears the token and the profile | the 401 path |
| the post-sign-in destination is always a same-site app path | no open redirect |
| only `/login` and `/signup` are auth pages | no redirect loop |
| the auth module never touches browser storage | no credential at rest |

### `tests/chats.test.ts` (11)

| Test | Rule |
|---|---|
| the list is newest first and belongs to the signed-in account | ordering and ownership |
| opening a chat restores its stored conversation | the server is the source of truth |
| a new chat becomes the open chat and the first turn titles it | create + auto title |
| a failed turn is rolled back instead of looking saved | optimistic UI is honest |
| renaming updates the sidebar and the open chat | both copies stay in step |
| deleting removes exactly one chat and closes it when it was open | delete scope |
| switching accounts drops the previous account chats before anything is fetched | no cross-account display |
| signing out clears every chat the browser was showing | wipe on sign-out |
| a signed-out browser cannot load a chat list | no request without an owner |
| chat data is never written to browser storage | the no-storage rule, by source scan |
| the one browser-storage value is a sign-in marker, not a credential | the marker stays harmless |

## 5. What the suite does not test

| Not tested | Why | How it was covered, if at all |
|---|---|---|
| rendering, layout, CSS | no browser in the suite | a manual browser check against a stub API (not automated) |
| real Google sign-in | the local origin is not authorised on the OAuth client | not covered |
| real session restore after a reload | same reason | not covered |
| a real backend | the API is stubbed with an axios adapter | backend has its own 953-test suite |
| the 409 "chat busy" answer in the UI | needs a concurrent real turn | unit-tested at the store level, not seen in a browser |
| accessibility behaviour | needs an audit tool | aria attributes are present in the markup, unverified |
| performance and bundle size budgets | no budget exists | the build reports chunk sizes |

## 6. Adding a test

1. Put the rule in a pure module if it is not already one (`services/` has no
   React).
2. Replace the network with an adapter or `setChatTransport`.
3. Assert the rule, not the implementation: "a reload fetches from the server",
   not "it called axios once".
4. Add the file to the `test` script in `package.json` — the script lists files
   explicitly.
5. Run `npm test` and `npm run typecheck` before committing.

## 7. Commands for one file

```bash
node --test tests/chats.test.ts
node --test --test-name-pattern="rolled back" tests/chats.test.ts
```
