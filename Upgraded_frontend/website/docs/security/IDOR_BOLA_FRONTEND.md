# IDOR / BOLA — Frontend Architecture

**Scope:** the active frontend app in this repository:
`Upgraded_frontend/website` (branch `production-frontend`, commit `1b3fd98`).
The stale `modern-frontend` copy is **not** covered and was not inspected.

**Purpose:** describe what this app does with tokens, chat ids and responses, and
state clearly that it is not the authorization boundary.

**Backend counterpart:** `CAREER_BUDDY_PRODUCTION/docs/security/IDOR_BOLA_ARCHITECTURE.md`.

Line numbers were checked against the working tree on 2026-12-10 and re-checked
on 2026-12-11. Function names are the stable reference.

---

## 0. Summary

| Question | Answer |
|---|---|
| Where is the token kept? | A module variable in `src/services/auth.ts`; never in browser storage |
| Is it attached to every request? | No. Only to the nine paths in `PROTECTED_PATHS` (`src/services/api.ts:72`) |
| How is a chat id sent? | `/api/chats/*` body or query, and `chat_id` in the `/api/chat` body |
| Is any owner field sent? | No. There is no `user_id`, `owner_id` or `subject` in any request type |
| Does the UI decide authorization? | No. `RequireAuth` is UX only; the API decides every request |
| Anonymous `s_` chats? | Not used by this app: the Advisor page is behind `RequireAuth` and saved-chat turns send no session id |

---

## A. File-by-file responsibilities

### `src/services/api.ts`

| Item | Line | Responsibility |
|---|---|---|
| `baseURL` | `35` | API origin from `VITE_API_BASE_URL`, else `http://localhost:8000` |
| `apiConfigurationNotice` | `48` | Warns when a deployed page still points at localhost |
| `PROTECTED_PATHS` | `72` | The nine endpoints that accept a bearer token |
| `pathOf()` | `84` | Strips origin, query and fragment for an exact path match |
| `needsAuthorization()` | `102` | True only for those exact paths |
| `ApiError` | `119` | Error with `status`, backend `code`, `retryAfterSeconds` |
| `CODE_MESSAGES` | `138` | Fallback text per backend code |
| `readCode()` | `161` | Reads the stable `code` field from an error body |
| `isRetryable()` | `175` | Retries only `408`, `425`, `429`, `5xx`; never `401`, `403`, `404`, `409` |
| `readDetail()` | `199` | Reads `detail` / `message` / `error` from the response body |
| `messageFromError()` | `231` | Backend `detail` wins over the generic text |
| `toApiError()` | `261` | Converts an axios error to `ApiError` |
| `getErrorMessage()` | `277` | The string the UI shows |
| `isAuthError()` | `283` | `401` or a token-shaped `code` |
| `isSessionScopeError()` | `294` | `session_owner_mismatch` / `session_scope_mismatch` |
| `isAuthServiceUnavailable()` | `302` | `503` authentication unavailable or misconfigured |
| `usableSessionId()` | `314` | Drops an `s_` id when a token is present |
| `attachAuthorization()` | `320` | Adds `Authorization: Bearer <token>` only for a protected path |
| `recordAuthFailure()` | `340` | On `401` → `requireSignIn()`; on scope `403` → `discardSession()` |
| `sendChatMessage()` | `422` | `POST /api/chat` with `message`, `use_web_search`, optional `session_id`, optional `chat_id` |
| `listChats()` | `447` | `GET /api/chats` |
| `openChat()` | `454` | `GET /api/chats/get?chat_id=…` |
| `createChat()` | `461` | `POST /api/chats/create` |
| `renameChat()` | `468` | `POST /api/chats/rename` with `{chat_id, title}` |
| `deleteChat()` | `475` | `POST /api/chats/delete` with `{chat_id}` |
| `clearChat()` | `482` | `POST /api/chat/clear`; skips an `s_` id when signed in |

### `src/services/chats.ts`

| Item | Line | Responsibility |
|---|---|---|
| `ChatsState` | `53` | `chats`, `activeChatId`, `activeChat`, `opening`, `sending`, `error`, `owner` |
| `ChatTransport` | `78` | The network seam; replaced in tests by `setChatTransport()` (`:106`) |
| `defaultTransport` | `91` | Saved-chat calls; `send()` passes `chatId`, never a session id |
| `emptyState()` | `110` | No owner, no chats |
| `publish()` | `129` | Replaces state and notifies subscribers |
| `resetChats()` | `193` | Drops everything for an owner change |
| account listener | `200-206` | On a subject change, resets the store *before* any fetch |
| `adoptOwner()` | `208` | Resets if the subject changed since the last call |
| `loadChats()` | `216` | No subject → `resetChats(null)`, no request |
| `openChat()` | `236` | Selects, fetches, and on failure clears the selection (`:248-260`) |
| `createChat()` | `261` | Refuses without a subject; selects the new chat |
| `renameChat()` | `290` | One chat's title, in the list and the open chat |
| `deleteChat()` | `316` | Removes one chat; closes it if it was open |
| `sendChatMessage()` | `342` | Optimistic turn, rollback on failure |

`openChat()` is the F-07 fix: before it, a failed open left `activeChatId` set
with `activeChat: null`, so the composer stayed enabled for a chat that never
loaded. It now publishes `activeChatId: null` on failure. Test:
`tests/chats.test.ts:200` `a chat that cannot be opened is not left selected`.

### `src/services/auth.ts`

| Item | Line | Responsibility |
|---|---|---|
| module docstring | `1-16` | States that no credential is written to storage |
| `AuthState` | `~100` | `status`, `subject`, `account`, `sessionEpoch`, notice fields |
| `getAccessToken()` | `163` | The raw ID token, or `null` |
| `getSessionId()` | `167` | The conversation handle (no call sites outside tests/auth) |
| `setSessionId()` | `175` | Stores the handle the backend minted |
| `discardSession()` | `180` | Clears the handle and bumps `sessionEpoch` |
| `beginSignIn()` / `beginRestore()` | `188` / `198` | UI states for sign-in and reload |
| `completeSignIn()` | `218` | Adopts the token, clears the previous session, reads display claims |
| `failSignIn()` | `244` | Clears the token, keeps the guest conversation |
| `signOut()` | `260` | Clears token, session, transcript epoch |
| `requireSignIn()` | `279` | `401` path: clears everything and asks for sign-in |

`accountFromIdToken()` (`:63`) and `subjectFromIdToken()` (`:90`) decode the
payload **without verifying it**. They exist only for display and for the local
account-isolation check. The comment at `auth.ts:58-62` says this explicitly: a
browser cannot verify a signature, and nothing decoded here is sent as proof.

### `src/hooks/useAuth.ts` and `src/hooks/useChats.ts`

Both are one-liners over `useSyncExternalStore` (`useChats.ts:5-7`). They render
the module state; they hold no authorization logic and no copy of the data.

### `src/pages/AdvisorPage.tsx`

| Item | Line | Responsibility |
|---|---|---|
| `canSend` | `98` | `Boolean(activeChatId && activeChat) && !signInRequired` |
| account effect | `116-123` | Loads chats once per verified subject |
| auto-open effect | `125-131` | Opens the newest chat once per id, guarded by `autoOpened` |
| `startChat()` | `148` | Creates a chat, closes the mobile drawer |
| `submit()` | `155` | Refuses without `canSend`; shows the turn error |
| composer form | see `disabled` props | Input, send button and suggestion buttons are disabled when `!canSend || sending` |

The auto-open ref (`autoOpened`, `:107`) is what stops a retry loop after a
failed open: the same newest id is never tried twice.

### `src/components/RequireAuth.tsx`

| Item | Line | Responsibility |
|---|---|---|
| docstring | `5-16` | States it is a convenience, not a control |
| `restoring` branch | `21-30` | Waits during a reload instead of redirecting |
| redirect | `32-40` | Sends a signed-out visitor to `/login` with the target path |

Used in `src/App.tsx:32-34` for `/analyze`, `/classify` and `/advisor` via the
`guarded()` helper (`App.tsx:21`).

### Request and response types (`src/types/api.ts`, `src/types/chat.ts`)

- `ChatRequest` (`types/api.ts:86`): `message`, `use_web_search?`,
  `session_id?`, `chat_id?`. No owner field.
- `ChatResponse` (`:97`): `response?`, links, `session_id?`, `session_scope?`,
  `history_preserved?`.
- Saved-chat types in `src/types/chat.ts`: `ChatSummaryResponse`,
  `ChatDetailResponse`, `ChatListResponse`, and the envelopes. They carry
  `chat_id`, `title`, timestamps and messages — no owner field.

The frontend never sends or expects an owner. If the backend added one, this app
would ignore it.

---

## B. The eight questions

### 1. How are tokens attached to requests?

`attachAuthorization()` (`api.ts:320`) runs in an axios request interceptor. It
first calls `needsAuthorization(config.url)` (`:102`), which compares the exact
path against `PROTECTED_PATHS` (`:72`). Only a match gets
`Authorization: Bearer <token>`. A signed-out request has the header **deleted**
rather than sent empty (`:329-331`).

Health, page assets and any future endpoint are therefore anonymous by default.
The rule is an allowlist, not "attach everywhere".

Tests: `tests/auth.test.ts:93` `the token is attached to exactly the listed
protected endpoints`; `:258` the health check never carries the token; `:249`
a signed-in request carries the token as a bearer credential.

### 2. How are saved-chat ids sent?

| Call | Location | Id travels as |
|---|---|---|
| `GET /api/chats/get` | `api.ts:454` | query `?chat_id=…` |
| `POST /api/chats/rename` | `:468` | body `{chat_id, title}` |
| `POST /api/chats/delete` | `:475` | body `{chat_id}` |
| `POST /api/chat` (turn) | `:422` | body `chat_id` |
| `POST /api/chats/create` | `:461` | nothing; the server mints the id |

The id is always the opaque string the server returned. The app never builds,
edits or guesses one. `tests/auth.test.ts:116` checks that every saved-chat call
carries the ID token; `:132` checks that a turn sends `chat_id` and no
`session_id`.

### 3. Why is no owner/user/subject field sent?

Because there is nothing to send: the server derives the owner from the token it
verifies, and the request types have no such field. Adding one would be at best
ignored and at worst misleading. `ChatsState.owner` (`chats.ts:66`) exists only
to detect an account switch inside the browser; the comment says "Never sent
anywhere".

This is also why the client cannot fix a `404`: there is no owner to change. The
id either belongs to the token's subject or it does not.

### 4. Why are chat ids and tokens not stored in browser storage?

- The token lives in a module variable (`auth.ts:140`), and `auth.ts` has no
  storage API use. A reload gets a fresh token from Google Identity Services
  (`src/services/session.ts`, started by `startSessionRestore()` in
  `src/main.tsx:8`), so nothing needs to persist.
- Chat ids and transcripts live in `chats.ts` module state. A reload fetches them
  again under the verified account.
- The only stored value is `careerbuddy.signedInBefore`, a single boolean marker
  in `src/services/sessionMarker.ts`. It says "this browser signed in before" so
  a reload can try a silent restore; it is not a credential.

Tests: `tests/chats.test.ts:376` `chat data is never written to browser storage`
(scans `chats.ts`, `api.ts`, `auth.ts` for `localStorage.`, `sessionStorage.`,
`indexedDB.`, `document.cookie`); `:386` checks the marker key, the single value
`'1'`, and that no token, subject or session value is passed to `setItem`.

### 5. How are 401, 403, 404 and 409 handled?

| Status | Where | Behaviour |
|---|---|---|
| `401` | `recordAuthFailure()` `api.ts:345-348` | `requireSignIn()`: token dropped, status `signed-out`, notice shown, chats reset. Never retried (`isRetryable`, `:187`) |
| `403` `session_owner_mismatch` / `session_scope_mismatch` | `:349-351` | `discardSession('scope-mismatch')`: the id is dropped, the transcript clears, the next turn starts fresh |
| `404` | `readDetail()` `:199`, `messageFromError()` `:231` | The backend's `detail` is shown ("That chat was not found."). `openChat` clears the selection (`chats.ts:248-260`) so the composer disables |
| `409` | same path | The backend detail ("still answering another message") is shown. `isRetryable` is false, so the POST is not replayed and no duplicate turn is appended |

Note the difference between `404` and `403`: the first is "no such object for
you" and also covers a chat deleted in another tab; the second is "this
credential/id pair is inconsistent" and always ends the session rather than
retrying.

Tests: `tests/auth.test.ts:319` (401 clears and is not retried), `:343` (401 for
an anonymous caller), `:355` (403 mismatch drops the session);
`tests/chats.test.ts:200` (failed open clears the selection).

### 6. How do sign-in and route protection work?

1. `src/main.tsx:8` calls `startSessionRestore()` before the first render. If the
   marker exists, `auth.ts:beginRestore()` sets `restoring` and Google is asked
   silently for a token.
2. `RequireAuth` renders a "Restoring your sign-in…" status while
   `status === 'restoring'` (`RequireAuth.tsx:21-30`), then redirects to
   `/login` if the state is not `signed-in` (`:32-40`), keeping the target path
   in router state.
3. `completeSignIn(token)` (`auth.ts:218`) stores the token, clears any previous
   session id, bumps `sessionEpoch`, and sets `subject` from the token payload.
4. `chats.ts:200-206` subscribes to auth changes and resets the whole chat store
   when the subject changes, before anything is fetched.
5. `signOut()` (`auth.ts:260`) and `requireSignIn()` (`:279`) clear the token,
   the session id and the transcript.

Tests: `tests/auth.test.ts:173` (return to the same page), `:183` (one shared
state, guarded pages wait), `:200` (reload restores only for a browser that
signed in before), `:268` (sign-in discards the anonymous session),
`:280` (sign-out clears everything), `:293` (switching accounts never reuses the
previous session); `tests/chats.test.ts:334` (account switch drops chats before
any fetch), `:351` (sign-out clears chats), `:366` (signed out cannot load a
list).

### 7. Why are frontend checks UX, not authorization?

Every guard here runs in code the user controls. A hidden button, a disabled
input or a `<Navigate>` can be changed in devtools, and the API can be called
directly with any HTTP client. None of it can make the server return another
account's data.

What the guards actually do: keep a signed-out visitor from filling in a form
that would be refused, keep the composer disabled when no chat is loaded, and
avoid flashing the login page during a reload. The authorization decision is made
per request in the backend from the verified token, and this app never sends
anything that could stand in for it.

The app is written to accept the server's answer, not to predict it: a `404`
from the API is shown as an error and clears the selection; a `401` drops the
token. If the server said no and the UI said yes, the server's answer is what
the user sees.

### 8. Why does this app not use anonymous `s_` sessions?

- The Advisor page is inside `guarded(...)` (`App.tsx:34`), so it only renders
  for a signed-in user.
- `ChatTransport.send()` (`chats.ts:99-107`) calls
  `chatService.sendMessage(message, false, undefined, chatId)` — the session
  argument is `undefined`, so a saved-chat turn never sends `session_id`.
- `usableSessionId()` (`api.ts:314`) drops an `s_` id whenever a token is
  present, so a stale guest id cannot travel with a token.
- `completeSignIn()` (`auth.ts:218`) clears any previous session id at sign-in.

Consequence: the F-06/F-07 cleanup did not need to add an anonymous mode. The
`session_id` field still exists in the type for the backend's stateless chat
path, but this app does not create one for saved chats.

Tests: `tests/auth.test.ts:304` (an anonymous id is never sent once a token is
present), `:268` (sign-in discards the id), `:132` (a saved-chat turn sends no
session id).

---

## C. What this app does **not** do

- It does not authorize anything. It has no policy table and no owner concept to
  compare against.
- It does not verify the token signature. It cannot; and it does not treat the
  decoded claims as proof.
- It does not hide data it received: once a response is rendered, the browser
  has that data. Protection has to happen before the response.
- It does not use Redis, the chat store, or `AUTH_MODE`. Those are backend
  concerns.
- It does not test the deployed site. All references above are to source files
  and the Node test suite.

---

## D. Verification status

Re-run on 2026-12-11, at branch `production-frontend`, commit `0442e57` (no
source change since `1b3fd98`; that commit added this document):

| Item | Status |
|---|---|
| `npm test` (Node test runner) | **45 pass, 0 fail** on 2026-12-11 |
| `npm run typecheck` (`tsc --noEmit`) | **pass** on 2026-12-11 |
| `npm run build` | **success** on 2026-12-11 |
| Browser interaction (click-through, failed open, disabled composer) | **Not performed** |
| Deployed frontend behaviour | **Not verified** — no `.vercel/project.json` in the repo and no deployment was probed |
| Backend cross-account refusal | Verified in the backend repository, not here |
| Anonymous `s_` bearer risk (backend M-01) | **Not reachable from this app** — the Advisor page is behind `RequireAuth` and saved-chat turns send no session id |

The frontend suite proves the client sends the right fields, handles the listed
statuses and does not persist credentials. It cannot prove that the deployed
backend refuses a foreign id; that is the backend document's job, and live
deployment there is still unverified too.

What the browser check would add, and why it was not done: a real two-account
session needs two live Google sign-ins and a running backend with
`AUTH_MODE=bearer`. Neither was started in this pass, so no click-through is
claimed. The unit tests cover the same branches with a transport double
(`tests/chats.test.ts`, `tests/auth.test.ts`).
