# Frontend architecture

How the React app is put together: folders, entry point, routing, state, the
network layer and the visual system.

Authentication detail is in [AUTH.md](AUTH.md); the chat screen is in
[CHAT.md](CHAT.md).

---

## 1. Folder structure

```
Upgraded_frontend/website/
├── index.html                 the single HTML page
├── vite.config.ts             Vite + React plugin
├── tsconfig.json              strict TypeScript
├── tailwind.config.js         design tokens (canvas, surface, ink, cyan, violet…)
├── .env.example               the two variables, with comments
├── vercel.json                build command, output dir, SPA rewrite
├── docs/                      this documentation
├── tests/                     node --test suites (no browser, no network)
├── legacy/                    the old single-file page, kept for reference
└── src/
    ├── main.tsx               entry point: restore the session, then render
    ├── App.tsx                routes, lazy loading, guards
    ├── index.css              tokens, component classes (.panel, .btn, .field)
    ├── routes/preload.ts      route chunks, warmed on hover/focus
    ├── hooks/                 useAuth, useChats, useReducedMotion
    ├── services/              state and network — no React inside
    │   ├── api.ts             one axios client, retries, errors, every endpoint
    │   ├── auth.ts            the ID token, the account, the auth status
    │   ├── authRoutes.ts      pure redirect rules (testable, no imports)
    │   ├── google.ts          GIS script, sign-in prompt, auto-select control
    │   ├── session.ts         silent restore on boot
    │   ├── sessionMarker.ts   one boolean in localStorage, and nothing else
    │   └── chats.ts           chat list, open chat, turns, rename, delete
    ├── types/                 api.ts, chat.ts, google.d.ts
    ├── components/            layout, report, chat, auth, fx
    └── pages/                 Home, Analyze, Classify, Advisor, About, Login, SignUp, NotFound
```

**The rule that keeps this readable:** `services/` never imports React, and
components never call axios. A component reads a hook or calls a store function.

## 2. Entry point and first paint

```ts
// src/main.tsx
startSessionRestore()        // decides "restoring" before the first render
createRoot(...).render(<App />)
```

Why the order matters: on a reload of `/advisor`, the token is gone from memory.
If the app rendered first, `RequireAuth` would see "signed out" and redirect to
`/login` — then the silent token would arrive and the user would be bounced back.
Starting the restore first makes the first render say **"Restoring your
sign-in…"** instead.

`startSessionRestore()` never blocks the render: it sets the state and starts the
request. It returns at once when there is no client id, or when this browser has
never signed in.

## 3. Routing

| Path | Component | Access | Chunk |
|---|---|---|---|
| `/` | `HomePage` | public | eager (first paint) |
| `/analyze` | `AnalyzePage` | **signed in** | lazy |
| `/classify` | `ClassifyPage` | **signed in** | lazy |
| `/advisor` | `AdvisorPage` | **signed in** | lazy |
| `/about` | `AboutPage` | public | lazy |
| `/login` | `LoginPage` | public, outside `Layout` | lazy |
| `/signup` | `SignUpPage` | public, outside `Layout` | lazy |
| `*` | `NotFoundPage` | public | lazy |

`/login` and `/signup` sit **outside** `Layout` on purpose: the navbar carries
its own "Log in / Sign up" controls, and two sign-in buttons on one screen is a
worse choice than a focused page.

`src/routes/preload.ts` warms a route's chunk when the user hovers or focuses a
link, so a click does not suspend mid-transition. It is fire-and-forget: a
failure just means the normal lazy load happens.

## 4. State model

There is no state library. There are three small stores and two hooks.

```
src/services/auth.ts     ── useAuth()  ──▶  navbar, account menu, guards, pages
src/services/chats.ts    ── useChats() ──▶  sidebar, Advisor page
src/components/BackendStatus.tsx ── useBackendStatus() ──▶ navbar badge, Advisor status
```

Each store is a module variable plus a listener set. React subscribes with
`useSyncExternalStore`, so a change anywhere re-renders exactly the components
that read it.

| Store | Owns | Does **not** own |
|---|---|---|
| `auth.ts` | the ID token, the auth status, the account for display, the session epoch | any profile fetch, any credential at rest |
| `chats.ts` | the chat list, the open chat, `sending` / `opening` flags, the error text, `durable` | the token, the route, the scroll position |
| component state | input text, drawer open, per-row menu | anything shared between pages |

`chats.ts` listens to `auth.ts`. When the signed-in subject changes, it clears
its whole state **before** any fetch, so one account's chats can never appear
under another account's name. The server enforces the same rule; this is the
display half.

### The session epoch

`auth.ts` keeps `sessionEpoch`, a counter that increments on every event that
must drop the conversation: sign-in, sign-out, a 401, a session-scope 403, a
manual reset. The Adviser page and the chat store react to it, so no transcript
survives an account boundary.

## 5. The network layer

`src/services/api.ts` is one `ApiService` class around one axios instance.

| Piece | Behaviour |
|---|---|
| base URL | `VITE_API_BASE_URL`, else `http://localhost:8000`, trailing slash removed |
| auth header | attached **by path** (`PROTECTED_PATHS`), never to every request; health stays anonymous |
| no token | the `Authorization` header is deleted, not sent empty |
| retries | 2 by default, on `408 / 425 / 429 / 5xx` and network failures |
| never retried | a chat turn (a retried POST would store the exchange twice), a 401, a 403, `authentication_misconfigured`, `access_policy_missing` |
| backoff | `Retry-After` from the server, capped at 20 s in the browser |
| errors | `ApiError` with `status`, `code`, `retryAfterSeconds`, plus a human message |
| 401 | `requireSignIn(...)` — the token is dropped and the UI asks for a sign-in |
| 403 scope mismatch | `discardSession('scope-mismatch')` — the id is dropped, a new conversation starts |

Timeouts are per route: health 8 s, chats 15 s, chat turn 90 s, classify 120 s,
analyze 150 s. The backend's own limits are documented in the backend repository
(`docs/RATE_LIMITING.md`).

### Request flow

```
caller (page or store)
   │
   ▼
apiService.sendChatMessage(...)
   │  request interceptor: attachAuthorization (by path)
   ▼
axios ──POST /api/chat──▶ backend
   │
   │  200 → data returned to the store
   │  401 → requireSignIn(), error thrown, not retried
   │  403 scope → discardSession(), error thrown
   │  429/5xx → one retry loop (except chat turns)
   ▼
ApiError with a safe message
```

## 6. Two page flows

### `/analyze`

```
two files → FileDrop validation → analyzeResume() → 90–150 s wait
   → report: KpiStrip, SkillGroups, BulletDiff, ReportView
```

The response is typed in `src/types/api.ts`, so a renamed field becomes a
compile error instead of `undefined` on screen.

### `/advisor`

```
mount → RequireAuth (signed in)
  → loadChats()            GET /api/chats
  → openChat(newest)       GET /api/chats/get
  → submit(text)           optimistic user turn
                           POST /api/chat {message, chat_id}
                           reply appended, or the optimistic turn is rolled back
```

The full sequence, including the 409 case and the rollback, is in [CHAT.md](CHAT.md).

## 7. Rendering and style

- **Tailwind with tokens.** Colours and spacing come from `tailwind.config.js`
  and `index.css`. Pages do not invent values, so they cannot drift apart.
- **Motion** is CSS transitions plus a small `requestAnimationFrame` canvas.
  `useReducedMotion` and `prefers-reduced-motion` are respected, including the
  chat auto-scroll.
- **Markdown** from the model is rendered by `marked` and then sanitised in
  `AdvisorPage.tsx`: scripts, styles, frames, forms, media and every `on*`
  attribute are removed, `javascript:` and `data:text/html` URLs are dropped, and
  links get `target="_blank"` with `rel="noopener noreferrer"`.
- **Accessibility:** `aria-current` on the open chat, `role="status"` for loading
  and typing, `aria-expanded` on the row menu, labelled icon buttons, visible
  focus, and a drawer that removes itself from the tab order when closed.

## 8. File reference

| Concern | File |
|---|---|
| routes, guards, lazy chunks | `src/App.tsx`, `src/routes/preload.ts` |
| boot and session restore | `src/main.tsx`, `src/services/session.ts` |
| token, auth state, sign-in/out | `src/services/auth.ts`, `src/hooks/useAuth.ts` |
| Google script and silent prompt | `src/services/google.ts` |
| browser marker | `src/services/sessionMarker.ts` |
| redirect safety | `src/services/authRoutes.ts` |
| route guard | `src/components/RequireAuth.tsx` |
| navbar account area | `src/components/AccountMenu.tsx`, `src/components/GoogleSignIn.tsx` |
| network, retries, error text | `src/services/api.ts`, `src/types/api.ts` |
| chat state | `src/services/chats.ts`, `src/hooks/useChats.ts`, `src/types/chat.ts` |
| chat screen | `src/pages/AdvisorPage.tsx` |
| chat list, rename, delete, drawer | `src/components/chat/ChatSidebar.tsx` |
| backend badge | `src/components/BackendStatus.tsx` |
