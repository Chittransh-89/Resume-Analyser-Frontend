# Resume Analyser — Frontend

A career-intelligence workspace: it scores a resume against a real job description, reports the
skill gaps, rewrites weak bullets, and answers career questions in a chat advisor.

This repository folder contains **only the frontend**. It talks to a separate FastAPI backend
whose base URL is configurable through an environment variable.

**Technical documentation lives in [`docs/`](docs/):** start with
[`docs/README.md`](docs/README.md) for a plain-English overview and the document index.
Architecture: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Sign-in and session restore:
[`docs/AUTH.md`](docs/AUTH.md). The chat screen: [`docs/CHAT.md`](docs/CHAT.md).
Configuration and Vercel: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). Tests:
[`docs/TESTING.md`](docs/TESTING.md). Why each choice was made:
[`docs/DECISIONS.md`](docs/DECISIONS.md).

---

## Tech stack, and why each piece is here

| Layer | Choice | Why this, and not something else |
|---|---|---|
| UI library | **React 18** | The app is a set of stateful forms and result views that update in place (upload → analyse → render report). React's component model handles that directly. No framework migration was needed, so nothing was rewritten for its own sake. |
| Language | **TypeScript 5** | The backend returns a nested JSON report (`score`, `analysis`, `review`, `improvements`). Those shapes are modelled in `src/types/api.ts`, so a response field rename becomes a compile error instead of a runtime `undefined` on screen. |
| Build tool | **Vite 5** | Sub-second dev server, native ES modules, and route-level code splitting out of the box. The production build is one command with no config beyond the plugin. |
| Styling | **Tailwind CSS 3** | The design system is a small token set (canvas / surface / line / ink / cyan / violet). Tailwind keeps those tokens as the only source of colour and spacing, so pages cannot drift apart. It also strips unused CSS at build time. |
| Routing | **React Router 6** | Five distinct workspaces (`/`, `/analyze`, `/classify`, `/advisor`, `/about`) plus a 404. Each route lazy-loads its own chunk. |
| HTTP | **Axios** | Multipart file uploads, per-request timeouts, and a retry policy that inspects the response status (retry on `408 / 425 / 429 / 5xx` and network failures; chat turns are never retried, so one question can never be appended twice). One interceptor-free wrapper in `src/services/api.ts` is the only place that knows the base URL. |
| Markdown | **marked** | The chat advisor replies in Markdown. Rendered output is sanitised in `src/pages/AdvisorPage.tsx` before it reaches the DOM (scripts, event handlers and `javascript:` URLs are stripped). |

**Important:** no animation library, no 3D library, no state-management library, and no UI kit were
added. Motion is CSS transitions plus a small `requestAnimationFrame` canvas; shared state is React
context; the report renderer is hand-built. Every dependency above earns its place.

---

## Running it locally

Requirements: **Node.js 18+** and npm.

```bash
cd Upgraded_frontend/website
npm install
npm run dev
```

Open **http://localhost:5173** (Vite prints the exact URL).

In a second terminal, start the backend on **port 8000**:

```bash
cd <backend-folder>
.venv/Scripts/python.exe -m uvicorn main:app --reload --port 8000
```

> Port **11434** is the LLM provider (Ollama) that the backend uses internally. The browser must
> never be pointed at it — the app API is a different service on port 8000.

### The backend must be running

The frontend does not fake results. Without a reachable backend, the pages render fine but
Analyze, Role check and the Advisor chat show an error state, and the navbar badge reads
**"Backend offline"**.

The client expects these endpoints on `VITE_API_BASE_URL`:

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Backend status badge (`status`, `brain_loaded`) |
| `POST` | `/classify/` | Single document → type, role, confidence (`multipart`, field `file`) |
| `POST` | `/analyze/` | Resume + job description → full report (`multipart`, fields `resume`, `jd`) |
| `POST` | `/api/chat` | CareerBuddy reply (`message`, `use_web_search`, optional `session_id`); the response echoes `session_id` |
| `POST` | `/api/chat/clear` | Forgets one conversation (`session_id` in the JSON body) |

That backend lives outside this folder and is **not** modified by the frontend.

### Conversation sessions

The chat is session-scoped on the backend. The first message of a conversation is sent without a
`session_id`; the reply carries one, and every following message sends it back so earlier turns are
included in context. **Clear** posts the current id and then forgets it, so the next message begins a
new conversation instead of continuing the old one.

The id lives only in a React ref (`src/pages/AdvisorPage.tsx`). It is never written to `localStorage`
or `sessionStorage`, so a refresh or a second tab starts a fresh conversation. The backend keeps its
copy in memory and expires it after `CHAT_SESSION_TTL_SECONDS` (30 minutes idle by default); it is
not shared between serverless instances, so a conversation can be forgotten by a redeploy.

If the backend ever answers `422` for a stored id, the client drops that id and retries the turn once
without it — bounded recovery, never a retry loop.

---

## Sign-in (Google ID token)

The backend verifies Google **ID tokens** itself. This app asks Google Identity Services for one and
sends it as `Authorization: Bearer <id_token>`. There is no cookie, no session exchange and no
client secret.

| Item | Where it lives |
|---|---|
| The token | A module variable in `src/services/auth.ts`. **Memory only** — no `localStorage`, no `sessionStorage`, no cookie, so a refresh leaves nothing behind |
| The sign-in button | `src/components/GoogleSignIn.tsx`, rendered in the navbar |
| The client id | `VITE_GOOGLE_CLIENT_ID` — public configuration, compiled into the bundle |
| The auth state | `signed-out`, `signing-in`, `signed-in`, `auth-error` (`src/services/auth.ts`, read in components through `src/hooks/useAuth.ts`) |

Only these four requests carry the token (`src/services/api.ts`):

- `POST /api/chat`
- `POST /api/chat/clear`
- `POST /classify/`
- `POST /analyze/`

`GET /api/health` and every other request are sent with no credential at all. A profile object or an
email address is never treated as proof of identity; only the ID token goes to the server.

### Sessions: anonymous vs signed in

| | Id prefix | When it is dropped |
|---|---|---|
| Guest conversation | `s_…` | On sign-in, on sign-out, on **Clear** |
| Account conversation | `u_…` | On sign-out, on **Clear**, on `403 session_owner_mismatch` / `session_scope_mismatch` |

Rules the code enforces:

- Sign-in always drops the guest id and clears the visible transcript. Anonymous history is never
  carried into an account — the backend does not import it, so the UI must not suggest it does.
- An `s_` id is never sent while a token is present, and **Clear** makes no request at all in that case.
- Sign-out forgets the token, the `u_` id and the transcript, and calls
  `google.accounts.id.disableAutoSelect()` so the next sign-in cannot silently reuse the same account.
- The frontend never invents a session id and never edits its prefix; the backend mints it and
  states the scope.

### Error handling

The client branches on the backend's `code`, never on prose:

| `code` | Behaviour |
|---|---|
| `authentication_required` | Signed out, **sign-in required** banner, the composer is disabled |
| `token_expired`, `token_invalid`, `token_not_yet_valid` | Token cleared, sign-in requested, the request is never retried with that token |
| `session_owner_mismatch`, `session_scope_mismatch` | Id dropped, transcript cleared, a new conversation starts |
| `access_policy_missing` | Generic message, never retried |
| `authentication_unavailable` | Temporary message; the retry waits for `Retry-After` (at most 2 attempts) |
| `authentication_misconfigured` | Generic configuration message, never retried |

Chat turns are still never retried, so one question can never be appended twice.

---

## Configuration

Copy the example file and adjust if your backend is elsewhere:

```bash
cp .env.example .env
```

```ini
VITE_API_BASE_URL=http://localhost:8000
VITE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
```

- `VITE_API_BASE_URL` is read once, in `src/services/api.ts`. No URL is hardcoded in any component.
- Defaults to `http://localhost:8000` if the variable is missing.
- `VITE_GOOGLE_CLIENT_ID` is read once, in `src/components/GoogleSignIn.tsx`. Without it the navbar
  shows **Sign-in not configured** and the rest of the app keeps working anonymously.
- The client id is public configuration, not a secret. **No Google client secret exists in this app**
  and none should ever be added: a browser bundle cannot keep one.
- Google Cloud console needs the app origin as an **Authorized JavaScript origin**:
  `http://localhost:5173` locally, and the deployed site origin in production. No redirect URI and no
  client secret are needed for the ID-token flow.
- `.env` is gitignored; `.env.example` is committed.
- The backend must allow this app's origin in its own `CORS_ORIGINS` setting, otherwise the browser
  blocks every API call. Locally that is `http://localhost:5173`; in production it is the deployed
  frontend origin.
- `VITE_*` values are **compiled into the bundle**. Never put a secret or API key in one — the
  browser can read them. Provider keys belong on the backend.

---

## Available scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload on port 5173 |
| `npm run build` | Type-checks (`tsc --noEmit`) then builds to `dist/` |
| `npm run preview` | Serves the production build locally on port 4173 — **use this to check the real bundle** |
| `npm run typecheck` | Type check only |
| `npm run lint` | ESLint over all `.ts` / `.tsx` |
| `npm test` | Node test runner over `tests/auth.test.ts` — no browser, no network, no extra dependency |

Checking the production build locally:

```bash
npm run build
npm run preview
# → http://localhost:4173
```

---

## Routes

| Route | Page | Loaded |
|---|---|---|
| `/` | Product home, sample report preview, how it works | eager (it is the entry point) |
| `/analyze` | Upload resume + job description, render the full report | lazy chunk |
| `/classify` | Single-document type and role detection | lazy chunk |
| `/advisor` | CareerBuddy chat | lazy chunk |
| `/about` | Product, stack, data handling, limitations | lazy chunk |
| `*` | 404 | lazy chunk |

Chunks are also preloaded on nav hover/focus (`src/routes/preload.ts`), so a route change never
suspends in the middle of its transition.

---

## Project structure

```
src/
├─ components/
│  ├─ fx/            NeuralField (canvas), TiltPanel (CSS 3D), Reveal (scroll)
│  ├─ layout/        PageShell, PageHeader, PageFallback
│  ├─ report/        ReportView, KpiStrip, SkillGroups, BulletDiff, primitives
│  ├─ BackendStatus  health polling + context
│  ├─ FileDrop       drag & drop upload with validation
│  ├─ Navbar, Footer, Layout, RouteTransition, ScoreRing, icons
├─ hooks/            useReducedMotion
├─ pages/            one file per route
├─ routes/           lazy import map + preloader
├─ services/api.ts   the only place that talks HTTP
├─ services/auth.ts  the ID token and the session id — memory only
├─ hooks/            useReducedMotion, useAuth
├─ types/api.ts      response contracts
└─ index.css         design tokens and shared component classes
```

Rules the code follows: components never call Axios directly, API shapes live only in
`types/api.ts`, and every colour comes from a Tailwind token.

---

## Design system

- **Palette:** midnight navy canvas `#070B18`, surface `#0D1428`, cyan `#22D3EE` (primary action —
  always with near-black text `#061021`, never white on cyan), electric blue `#3B82F6`, restrained
  violet `#A78BFA` for secondary accents, text `#E6ECF8`.
- **Elevation:** a border plus one inset highlight. Glow appears in exactly one place, the home hero.
- **Motion:** a canvas constellation and pointer tilt on the hero, scroll reveals, and a 350 ms
  route out/in transition. Only `transform` and `opacity` animate.
- **Reduced motion:** `prefers-reduced-motion` disables the canvas loop, tilt, reveals and route
  transitions (`src/hooks/useReducedMotion.ts` plus a CSS block in `index.css`).

## Accessibility

Skip link, visible focus rings, ≥44 px touch targets, `aria-live` regions for async status, labelled
form controls, and keyboard-operable menus and uploads.

---

## Deploying

`vercel.json` is already configured:

```json
{
  "buildCommand": "npm run build",
  "outputDirectory": "dist",
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]
}
```

Set the Vercel project **Root Directory** to `Upgraded_frontend/website`. The rewrite is required:
without it, a hard refresh on `/analyze` returns 404 because routing happens client-side.

Set both variables in the Vercel project (Settings → Environment Variables), then redeploy: Vite
inlines `VITE_*` values at build time, so a change only takes effect in a new build.

| Variable | Value |
|---|---|
| `VITE_API_BASE_URL` | The deployed backend origin |
| `VITE_GOOGLE_CLIENT_ID` | The same Web client id as local |

---

## Limitations (honest ones)

- There is no saved history and no database. A refresh clears the current report; chats live in the
  tab only (the backend keeps a conversation in memory for at most 30 idle minutes). Signing in
  identifies the caller but does not store conversations.
- Signing in does not gate the app by itself: the backend decides which routes need a token
  (`AUTH_REQUIRE_FOR_CHAT`, `AUTH_REQUIRE_FOR_ANALYSIS`). The client always sends the token when it
  has one, and reacts to a refusal.
- Scanned or image-only PDFs extract poorly — text-based PDFs give the best results.
- Long analyses can take up to a minute. The loading state shows elapsed time and honest activity
  labels, not a fake percentage, because the backend streams no progress.
- The sample report on the home page is clearly labelled **Sample data**; it is never presented as a
  real result.

## Legacy

The previous single-file version of this site (`index.html`, `script.js`, `style.css`) is preserved
in [`legacy/`](./legacy) for reference. It is not used by the app and is excluded from linting.
