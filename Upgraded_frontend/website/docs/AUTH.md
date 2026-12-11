# Authentication and session

How a person signs in with Google, how the app stays signed in across a reload
without storing a credential, and what happens when the server refuses.

The server side — token verification and access rules — is in the backend
repository: `docs/AUTH.md` and `docs/BAC.md`. This document is the browser half.

> **Status:** **CODE IMPLEMENTED · TESTED LOCALLY** (Node tests, no browser).
> A reload now restores the token saved for the tab
> (`src/services/sessionTokenStore.ts`); Google's silent prompt is only the
> fallback. Real Google sign-in and a real browser reload were **not** observed
> here: the local origin is not an authorised JavaScript origin on the current
> OAuth client, so `accounts.google.com/gsi/button` answers 403.

---

## 1. The pieces

| File | Responsibility |
|---|---|
| `src/services/google.ts` | loads `https://accounts.google.com/gsi/client` once; runs the sign-in prompt; disables auto-select |
| `src/services/auth.ts` | holds the ID token **in memory**; the auth status; the account for display; the session epoch |
| `src/services/session.ts` | on boot: adopt the saved token, else ask Google silently |
| `src/services/sessionTokenStore.ts` | saves the ID token for **this tab only**, with an expiry check |
| `src/services/sessionMarker.ts` | one boolean in `localStorage`: "this browser signed in before" |
| `src/services/authRoutes.ts` | pure redirect rules, no imports |
| `src/hooks/useAuth.ts` | `useSyncExternalStore` binding |
| `src/components/GoogleSignIn.tsx` | the sign-in button on the auth pages |
| `src/components/RequireAuth.tsx` | the client-side guard |
| `src/components/AccountMenu.tsx` | profile, sign-out, and the "Log in / Sign up" links |

## 2. Why Google Identity Services, and why the token is never stored

The backend verifies a Google **ID token** sent as `Authorization: Bearer`. The
frontend's job is to obtain that token and keep it out of harm's way.

| Option | Why it was not used |
|---|---|
| email + password | needs a password store, reset email and breach handling; the backend has no database |
| a token in `localStorage` | any injected script can read it, and it outlives the visit and is shared by every tab |
| a token in a cookie | the two Vercel domains are different sites, so the cookie is third-party and blocked in some browsers; it also brings CSRF |
| **GIS ID token in `sessionStorage`** | chosen for reload: one tab, cleared when the tab closes, no cross-site cookie |
| a cookie set by the backend | different registrable domains; SameSite blocks it; it brings CSRF |
| **GIS ID token in memory** | no shared domain, no server session, no secret in the bundle, nothing at rest |

One detail from Google Cloud: this app needs an **OAuth client id** only. There
is no client secret in a browser app, and this repository has none.

## 3. Sign-in flow

```
/login or /signup
   │
   ├─ GoogleSignIn renders the GIS button (client = VITE_GOOGLE_CLIENT_ID)
   │
   ▼  user taps, chooses an account
GIS callback: response.credential  ── an ID token (JWT)
   │
   ▼
completeSignIn(token)              src/services/auth.ts
   ├─ stash the token in a module variable (memory only)
   ├─ read name / email / picture **for display only**
   ├─ read `sub` to label which account this browser shows
   ├─ sessionEpoch++ and sessionResetReason = 'sign-in'  → drop any conversation
   └─ status = 'signed-in'
   │
   ▼
navigate(resolveAuthDestination(from))    → /advisor by default
```

Points worth stating:

- **The claims are not verified in the browser.** A browser cannot verify a
  signature, and this one does not try. Everything that matters is decided by the
  backend from the same token, so a tampered payload could only change what this
  browser shows itself.
- **Only an `https:` picture URL reaches an `<img src>`.**
- **The `sub` is never sent as an identity claim.** It exists so the app can drop
  one account's visible data when a different account signs in.
- **The anonymous session id is dropped on sign-in.** The server never imports
  anonymous history, and it says so (`history_preserved: false`).

## 4. Auth state machine

`src/services/auth.ts` has one field, `status`:

| Status | Meaning | What the UI does |
|---|---|---|
| `signed-out` | no token | guard redirects to `/login`; navbar shows Log in / Sign up |
| `restoring` | a reload was detected; a silent token request is in flight | guard and navbar show "Restoring sign-in…" and wait |
| `signing-in` | the Google prompt is open | the button shows progress |
| `signed-in` | a token is held | protected pages render |
| `auth-error` | the token could not be obtained | the auth page shows the message |

Other fields: `notice` (a neutral sentence, e.g. "your sign-in expired"),
`error` (only in `auth-error`), `signInRequired` (the server refused a request
for a missing credential), `sessionEpoch`, `sessionResetReason`, `account`,
`subject`.

## 5. Session restore after a reload

```
page load
   │
   ▼
startSessionRestore()
   ├─ already signed in?                 → nothing to do
   ├─ a usable token saved for this tab?  → status: 'signed-in' at once
   ├─ no client id, or no marker?         → finishRestore()
   └─ else (Google fallback):
        beginRestore()                    → status: 'restoring'
        GIS initialize({auto_select: true}) + prompt()
           ├─ credential arrives           → completeSignIn(token)
           ├─ not displayed/skipped        → finishRestore()
           └─ 8000 ms timeout              → finishRestore()
```

The first path is the normal one. The token is saved in `sessionStorage` under
`careerbuddy.idToken` on every successful sign-in, and it is adopted before the
first render. The server still decides: the next request carries the token and a
401 calls `requireSignIn`, which deletes both copies. An expired or unreadable
saved token is deleted on boot and never sent.

The second path is only a fallback, because Google answers silently only under
conditions the app cannot control: an active Google session, consent, no One Tap
cooldown, and FedCM allowing the automatic flow.

| Rule | Reason |
|---|---|
| The saved token is tried first | it is the only reliable path; no UI and no wait |
| Only one key holds a token | one value to review and to clear |
| Expired or unreadable means deleted | a token the server will refuse must not be sent |
| Sign-out, a failed sign-in and every 401 clear it | a refused credential never survives |
| The session id is not saved | a reload starts a new conversation; saved chats come from the server |
| The marker is still written on sign-in | it lets the Google fallback ask only for a returning browser |

A reload keeps the user signed in. It does **not** promise that a token stays
valid: after expiry, or when the server refuses it, the user signs in again.

## 6. Protected routes

```tsx
// src/App.tsx
const guarded = (node) => deferred(<RequireAuth>{node}</RequireAuth>)
```

`RequireAuth`:

1. `status === 'restoring'` → render a quiet "Restoring your sign-in…" line.
2. `status !== 'signed-in'` → `<Navigate to="/login" replace state={{from}} />`.
3. else → render the page.

It is a **convenience, not a control**. The API refuses the request whatever the
browser does. Its job is to keep a signed-out person from filling in a form that
could not be submitted, and to send them back afterwards.

### Redirect safety

`src/services/authRoutes.ts` decides where to land:

- only a **same-site absolute path** is accepted (`/advisor`);
- an absolute URL, a protocol-relative `//host`, a non-string, or anything
  starting without `/` falls back to `/advisor`;
- `/login` and `/signup` are never a destination, which would loop.

## 7. Sign-out

```
AccountMenu → "Sign out" → confirm
   ├─ disableGoogleAutoSelect()   no silent reuse of the same account
   ├─ clearSignedInBefore()       the next reload must not ask for a token
   ├─ signOut()                   token = null, epoch++, account = null
   └─ navigate('/login', {replace: true})
```

Signing out clears the token, the profile, the chats shown on screen and the
marker. It **never deletes the account's saved chats**: they live on the server,
and they come back on the next sign-in.

## 8. When the server refuses

`src/services/api.ts` reacts before the error reaches a page:

| Response | Action |
|---|---|
| `401` | drop the token, `requireSignIn(message)` → status `signed-out`, `signInRequired = true`; **not retried** |
| `403 session_owner_mismatch` / `session_scope_mismatch` | drop the session id, `discardSession('scope-mismatch')` → a new conversation starts |
| `403 access_policy_missing` | not retried: the deployment cannot change its mind |
| `503 authentication_unavailable` / `authentication_misconfigured` | not retried; the page shows an outage sentence |
| `429` / `5xx` | retried twice with backoff, except a chat turn |

The message a user sees is the server's `detail` when it is safe, else a fixed
sentence chosen by `code` (`CODE_MESSAGES`). The UI branches on `code`, never on
prose.

## 9. What is guaranteed about browser storage

| Value | Where | Why |
|---|---|---|
| ID token | memory, plus **this tab's `sessionStorage`** | a reload must keep the session, and the copy dies with the tab |
| session id (`u_…`) | memory only (inside `auth.ts`) | it is a bearer handle until the server checks it |
| chat list and messages | not stored; fetched from the API | the server is the only copy |
| `careerbuddy.signedInBefore` | `localStorage`, value `"1"` | so a reload may ask Google silently; grants nothing, identifies nobody |
| Google script | browser HTTP cache | a library, not a secret |

`tests/chats.test.ts` asserts the first three by scanning the sources, and
asserts the marker is the only stored value.

## 10. Tests

```bash
cd Upgraded_frontend/website
npm test        # node --test tests/auth.test.ts tests/auth-account.test.ts tests/chats.test.ts
```

| File | Tests | Covers |
|---|---|---|
| `tests/auth.test.ts` | 13 | header attached to exactly the protected paths, no credential when signed out, health never carries it, sign-in discards an anonymous id, sign-out clears everything, account switch never reuses an id, 401 and 403 handling, no retry on a misconfiguration, multipart still works |
| `tests/auth-account.test.ts` | 8 | profile from claims, non-https picture dropped, unreadable payload, sign-out and expiry clear the profile, redirect safety, auth paths, no browser storage |

## 11. Known limitations

- **No live Google sign-in was tested.** The current OAuth client does not
  authorise the local origin, so the button request returns 403. Configure the
  origin (see [DEPLOYMENT.md](DEPLOYMENT.md)).
- **No server-side revocation.** An ID token is valid for about an hour, and
  there is no logout-all.
- **A saved token is readable by script on this origin.** A token in memory was
  already readable while the tab was open; the saved copy only survives a reload
  in that same tab. It is still short-lived, audience-bound and verified by the
  server on every request.
- **The Google fallback still depends on Google.** A blocked script, a blocked
  third-party context or a declined prompt means a manual sign-in — but only
  when there is no saved token.
- **Sign-up is the same Google flow as sign-in.** There is no password, no email
  verification step and no profile record in this app.
- **The 401 path is tested with a stubbed adapter**, not against a real backend.
