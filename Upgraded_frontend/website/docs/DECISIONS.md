# Frontend engineering decision log

Why the client is built this way, what it costs, and what is still unproven.

The backend has its own log (`docs/ENGINEERING_DECISION_LOG.md` in the backend
repository) with the decisions that belong to the server: token verification, the
route policy, chat storage, locks and context restoration. This file records the
**browser** half, and marks where the two meet.

Status vocabulary, used exactly:

| Label | Means |
|---|---|
| **IMPLEMENTED** | the code exists in this repository |
| **TESTED LOCALLY** | a Node test in `tests/` pins the behaviour |
| **DEPLOYMENT VERIFIED** | seen working on a deployed site — **none of the entries below has this** |

Every entry below is **IMPLEMENTED · TESTED LOCALLY · DEPLOYMENT VERIFIED: no**,
except where the row says otherwise.

---

## F-01 — Sign in with Google Identity Services, not email and password

**Problem.** The backend needs a verified identity before any protected route can
work. The frontend is a static site with no server, no database and no way to
store a password safely.

**Alternatives considered.**
- Email + password forms in this app: rejected. A static site cannot hash or
  check a password, and it would need a backend account system, reset email and a
  breach policy.
- A hosted auth UI (a third-party widget): rejected. A new vendor, a new cost and
  a second identity path alongside the backend's own token check.
- **Google Identity Services ID token**: chosen.

**Chosen solution.** `src/services/google.ts` loads the GIS script once and
renders Google's own button. On sign-in Google returns an ID token (a JWT), which
the app passes to the backend as `Authorization: Bearer`.

**Why it was selected.** No password is ever handled here, no secret exists in
the bundle, and the backend already verifies Google ID tokens itself. The
frontend cannot mint an identity, and it does not try to.

**Trade-offs accepted.** The app depends on a third-party script being reachable
and on an OAuth client that authorises the app's origins. There is no password
recovery to design, but there is also no account that survives the user losing
access to their Google account.

**Security implications.** The browser never sees a client secret. Google's
origin allow-list is the first control; the backend's signature, issuer and
audience checks are the real one.

**Test evidence.** Not directly unit-tested — the script and the prompt need a
browser and a network. What is tested is everything downstream: the token is
attached to the right paths and nowhere else (`tests/auth.test.ts`).

**Remaining limitations.** Real Google sign-in has not been exercised: the local
origin is not an authorised JavaScript origin on the current client, so
`accounts.google.com/gsi/button` returns 403.

---

## F-02 — Keep the ID token in memory only, and restore a reload by asking Google again

**Problem.** A reload is expected to keep the user signed in, but a token in
browser storage is readable by any script that ever runs in the page and stays
there after a crash or on a shared machine.

**Alternatives considered.**
- `localStorage` or `sessionStorage`: rejected. A persistent credential for
  convenience.
- `IndexedDB`: rejected. The same exposure with more code.
- A cookie set by the backend: rejected. Different registrable domains, SameSite,
  CSRF, and new server state — the backend deliberately has no cookie session.
- No persistence at all, sign in on every reload: rejected as a product decision.
- **Memory only + silent re-authentication**: chosen.

**Chosen solution.** `src/services/auth.ts` keeps the token in a module variable.
`src/services/session.ts` runs before the first render, and if this browser has
signed in before, asks GIS for a fresh token with `auto_select` and no UI. A 4 s
timeout and every failure mode end in the signed-out state, not an error.

**Why it was selected.** The user gets the reload behaviour they expect, and
there is no credential at rest. The claim is stated honestly: a reload restores
the session **when Google answers silently**.

**Trade-offs accepted.** Restore can fail (blocked script, no Google session,
declined prompt). The first render waits up to 4 s in the `restoring` state.

**Security implications.** No token, session id, subject or profile is written to
`localStorage`, `sessionStorage`, a cookie or `IndexedDB`. `tests/chats.test.ts`
scans the sources to keep it that way.

**Test evidence.** `tests/auth.test.ts`: sign-in, sign-out, account switch, 401
handling. `tests/auth-account.test.ts`: `the auth module never touches browser
storage`.

**Remaining limitations.** Real restore was not observed in a browser (same
origin authorisation problem as F-01). A future GIS change to `auto_select` would
degrade restore, not security.

---

## F-03 — One boolean in browser storage, and nothing else

**Problem.** Asking Google for a silent token on every load shows a one-tap
dialog to first-time visitors, which is intrusive and confusing.

**Alternatives considered.**
- Ask every time: rejected (a dialog for new visitors).
- Remember the account (name, email, `sub`): rejected. Personal data at rest for
  no functional gain.
- **One marker, `careerbuddy.signedInBefore = "1"`**: chosen.

**Chosen solution.** `src/services/sessionMarker.ts`. Set on a successful
sign-in or restore, cleared on sign-out. Wrapped in `try/catch`, because private
mode can throw on storage access.

**Why it was selected.** It answers exactly one question — "has this browser used
the app before?" — so the silent prompt is asked only when it might succeed.

**Trade-offs accepted.** Clearing site data means the next load asks for a
sign-in. A second account on the same browser is handled by clearing the marker
on sign-out.

**Security implications.** The marker grants nothing and identifies nobody. The
API requires a freshly verified token for every request, so flipping it with
developer tools only changes whether Google is asked.

**Test evidence.** `tests/chats.test.ts`: `the one browser-storage value is a
sign-in marker, not a credential` — it also asserts no `setItem` call contains
`token`, `subject` or `session`.

**Remaining limitations.** It is still a persistent value; a user who wants a
truly clean browser clears site data.

---

## F-04 — Chat history belongs to the server, not to the browser

**Problem.** A ChatGPT-style feature needs the chat list to survive a reload, a
crash and a second device, and the chats must be separated per account.

**Alternatives considered.**
- A `localStorage` copy of the chats: rejected. It cannot be shared across
  devices, it duplicates the truth, and it would put transcripts at rest in the
  browser.
- A client-side cache with a server sync: rejected for now. Two copies need a
  conflict rule that the product does not need yet.
- **The server is the only copy**: chosen.

**Chosen solution.** `src/services/chats.ts` holds the list and the open chat in
memory. Every read and write is a request. The reload path is `loadChats()`.

**Why it was selected.** One source of truth, ownership enforced where the data
is, and nothing to clean up on sign-out.

**Trade-offs accepted.** A reload needs a working backend. There is no offline
list. The store must handle in-flight races itself (§5 of [CHAT.md](CHAT.md)).

**Security implications.** A signed-out browser holds no transcript. The store
clears itself when the verified subject changes, before any fetch, so one
account's chats cannot be shown under another account.

**Test evidence.** `tests/chats.test.ts`: the list belongs to the account, a
signed-out browser cannot load a list, switching accounts drops the previous
list, and chat data is never written to browser storage.

**Remaining limitations.** No pagination, no offline mode, no local cache.

---

## F-05 — Small module stores with `useSyncExternalStore`, not a state library

**Problem.** Three pieces of state are shared across pages: the auth state, the
chat list, and the backend status. The sidebar and the thread must never disagree
about which chat is open.

**Alternatives considered.**
- Redux or Zustand: rejected. One more dependency and a new convention for three
  small stores; the project already had a working pattern.
- React context only: rejected. Every context consumer re-renders on any change,
  and the stores must also be usable **outside** React (the axios layer reacts to
  a 401 by calling the auth store).
- **Module variables + a listener set, exposed by a hook**: chosen.

**Chosen solution.** `src/services/auth.ts` and `src/services/chats.ts` are plain
modules. `src/hooks/useAuth.ts` and `src/hooks/useChats.ts` wrap them with
`useSyncExternalStore`, so each component re-renders only for the store it reads.

**Why it was selected.** No dependency, no provider tree, and the same store works
inside React, inside the axios interceptor, and in the Node tests.

**Trade-offs accepted.** The team must follow one rule by hand: `services/` never
imports React, and components never call axios. Nothing enforces it but review
and lint.

**Security implications.** The auth store can be cleared from the network layer
(a 401) without a component being mounted, which is what makes "drop the token
immediately" possible.

**Test evidence.** The stores are imported directly by the tests with no React
renderer, which is the point: all three suites run in plain Node.

**Remaining limitations.** No devtools, no time-travel debugging, no automatic
persistence (by design).

---

## F-06 — Attach the Authorization header by path, not to every request

**Problem.** Some routes need a token and some must not have one. A blanket
interceptor silently leaks a credential to any new endpoint, including a health
probe.

**Alternatives considered.**
- Add the header to every request: rejected. One new public endpoint would then
  receive a token it never needed.
- Let each caller pass the token: rejected. Every call site becomes a place to
  forget it.
- **A path allow-list in the interceptor**: chosen.

**Chosen solution.** `PROTECTED_PATHS` in `src/services/api.ts` lists the nine
protected paths, and `needsAuthorization()` matches the path part of the URL. If
there is no token, the header is **deleted**, never sent empty. The backend's own
policy table decides by exact path, so the two lists can be compared.

**Why it was selected.** A credential is sent only where a route asked for one,
and a signed-out request carries no credential at all.

**Trade-offs accepted.** A new protected route must be added in two places (this
list and the backend table). The backend fails closed if it is missed there, and
returns 401 — so a mistake is visible, not silent.

**Security implications.** The health probe and the public pages never receive a
token. A stale anonymous `s_` id is never sent alongside a `u_` token.

**Test evidence.** `tests/auth.test.ts`: the header is attached to exactly the
protected endpoints, health never carries it, and a signed-out request has no
credential.

**Remaining limitations.** The list is literal; a route with an id in the path
would need a pattern rule. The backend uses fixed paths for that reason.

---

## F-07 — Never retry a chat turn

**Problem.** The API layer retries transient failures, but a chat turn is a
POST that **stores** the exchange. A retried turn would append the same question
and answer twice.

**Alternatives considered.**
- Retry everything: rejected (duplicate turns).
- Retry with an idempotency key: rejected. The backend has no idempotency key, and
  adding one was out of scope.
- **Never retry a chat turn; retry the read-only and analysis routes**: chosen.

**Chosen solution.** `sendChatMessage` passes `retries: 0`. Chat-history reads
retry once; classify and analyze retry twice; a turn retries zero times.

**Why it was selected.** One question can never become two stored turns. Every
other route is either read-only or safe to repeat.

**Trade-offs accepted.** A transient network error on a turn is shown to the user,
who can press send again. That is honest and cheap.

**Security implications.** None directly. It prevents silent history corruption,
which is a correctness and a support problem.

**Test evidence.** The 409 and failure paths are covered in
`tests/chats.test.ts` (`a failed turn is rolled back instead of looking saved`);
the retry policy itself is exercised by the auth suite's "not retried" cases.

**Remaining limitations.** A user may see one error for a turn the server did
store (for example, the response was lost). The next `openChat` shows the truth.

---

## F-08 — Optimistic user turn with rollback, and the server's numbers after success

**Problem.** Waiting for an answer before showing the question feels broken. But
showing a message the server never stored is a lie that disappears on reload.

**Alternatives considered.**
- Show nothing until the reply: rejected (feels frozen).
- Show the optimistic message and leave it on failure: rejected (it looks saved).
- **Optimistic plus rollback, then take the server's count and title**: chosen.

**Chosen solution.** `sendChatMessage` appends a temporary user turn with
`sending = true`. On success it appends the assistant turn and uses the reply's
`title` and `message_count`. On any failure it removes the temporary turn, sets
`error`, and re-throws so the page can show the message next to the chat.

**Why it was selected.** The UI feels immediate and stays truthful. The server
remains the only authority on counts and titles.

**Trade-offs accepted.** A flicker on failure: the message appears and then goes.
The alternative is a silent lie.

**Security implications.** Nothing the user typed is stored anywhere until the
server accepts it, so a refused turn leaves no local copy.

**Test evidence.** `tests/chats.test.ts`: a failed turn is rolled back; a new
chat's first turn titles it; rename updates both copies.

**Remaining limitations.** There is no offline queue and no draft persistence: a
reload loses an untyped or unsent message.

---

## F-09 — Free-first, with no new paid service for the frontend

**Problem.** Sign-in, chat history and deployment normally imply paid services.

**Alternatives considered.**
- A hosted auth provider: rejected (vendor, cost, second identity path).
- A database or backend-for-frontend in this repository: rejected. The API already
  exists, and a second server doubles the deployment surface.
- **Google Identity Services (free), the existing backend, Vercel static hosting**:
  chosen.

**Chosen solution.** Static files on Vercel, two public variables, and one backend
call. No server-side runtime, no secret, no new vendor.

**Why it was selected.** The product is free. A cost per user would change the
product, not just the deployment.

**Trade-offs accepted.** `VITE_*` values are build-time, so a change needs a
rebuild. No SSR, so no server-side rendering or secret-holding proxy.

**Security implications.** The bundle contains only public configuration: a client
id and a URL. A secret in the bundle would be readable by everyone, so none is
allowed there.

**Test evidence.** No test asserts cost. The claim is structural: `package.json`
has no auth, database or analytics dependency, and the deploy is static.

**Remaining limitations.** Free-tier limits and vendor terms are not measured
here. Real sign-in needs the OAuth origin to be configured, which is deployment
work and is not done.
