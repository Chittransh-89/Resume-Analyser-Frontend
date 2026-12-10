# CareerBuddy frontend — documentation

Start here. This page is written for two readers: the project owner, who needs to
know what each part does and why, and a developer, who needs file paths,
contracts and commands.

---

## 1. What this app is, in plain English

CareerBuddy has five pages:

| Page | Path | What it does |
|---|---|---|
| Home | `/` | explains the product, links to the tools |
| Analyze | `/analyze` | uploads a resume and a job description, shows a score and a report |
| Role check | `/classify` | uploads one PDF and says what kind of document it is |
| Advisor | `/advisor` | a chat with the career assistant, with a list of saved chats |
| About | `/about` | what the project is, and its limits |

Three pages need a sign-in: Analyze, Role check and Advisor. Home and About are
open to everyone.

The app is **only the browser half**. It has no database and no server of its
own. Everything that matters — document scoring, the model calls, the saved
chats, the identity check — happens in a separate backend repository
(`New_Resume_analyser_backend`). This app sends requests and shows the answers.

### The three ideas behind it

1. **The sign-in credential is never written down.** The Google ID token lives in
   a JavaScript variable. A page reload gets a new one from Google, silently.
   Nothing in `localStorage` is a credential.
2. **The chats live on the server, under your account.** The browser holds no
   copy. A second device sees the same chats, and the server decides who may read
   them.
3. **One module owns one kind of state.** `services/auth.ts` owns the token,
   `services/chats.ts` owns the chat list and the open chat, `services/api.ts`
   owns every network call. Components read them through two small hooks.

## 2. How the two repositories talk

```
 ┌───────────────────────────┐        HTTPS + JSON        ┌────────────────────────────┐
 │  Browser                  │  ───────────────────────▶  │  FastAPI backend           │
 │  React app (this repo)    │                            │  (New_Resume_analyser_     │
 │                           │  ◀───────────────────────  │   backend)                 │
 │  • in-memory ID token     │  200 / 401 / 403 / 404 …   │  • verifies the ID token   │
 │  • chat list and thread   │                            │  • owns the chats          │
 └───────────────────────────┘                            │  • calls the LLM           │
          │                                               └────────────────────────────┘
          │       Google Identity Services (script + ID token)         │
          ▼                                                            ▼
 ┌───────────────────┐                                    ┌────────────────────────┐
 │ accounts.google.com│                                   │  model provider        │
 └───────────────────┘                                    └────────────────────────┘
```

The browser talks to two services and no more:

| Service | Why | What it gets |
|---|---|---|
| the backend on `VITE_API_BASE_URL` | every result and every saved chat | JSON, and `Authorization: Bearer <ID token>` on protected paths |
| `accounts.google.com/gsi/client` | to sign in and to restore a session | the OAuth client id; it returns an ID token |

The browser never calls the model provider. Port 11434 is the backend's model
connection; port 8000 is the backend.

### The endpoints this app uses

| Method | Path | Auth header | Purpose |
|---|---|---|---|
| GET | `/api/health` | no | the navbar "Online / Offline" badge |
| POST | `/classify/` | yes | one PDF → document type |
| POST | `/analyze/` | yes | two PDFs → score, report, rewrites |
| POST | `/api/chat` | yes | one chat turn (with `chat_id` for a saved chat) |
| POST | `/api/chat/clear` | yes | forget a conversation's prompt window |
| GET | `/api/chats` | yes | the chat list, newest first |
| GET | `/api/chats/get?chat_id=` | yes | one chat with its messages |
| POST | `/api/chats/create` | yes | a new empty chat |
| POST | `/api/chats/rename` | yes | change a chat title |
| POST | `/api/chats/delete` | yes | delete one chat |

The full contract, with bodies and status codes, is in the backend repository:
`api/endpoints.md`, `api/errors.md`, `docs/BAC.md`.

## 3. The documents

| Document | Read it when you want to… |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | see the folder structure, the routing, the state model and the request path |
| [AUTH.md](AUTH.md) | understand Google sign-in, session restore, protected routes and sign-out |
| [CHAT.md](CHAT.md) | understand the Advisor, the sidebar, chat switching, rename and delete |
| [DEPLOYMENT.md](DEPLOYMENT.md) | configure the environment variables and deploy to Vercel |
| [TESTING.md](TESTING.md) | run the tests, and see what they prove and what they do not |
| [DECISIONS.md](DECISIONS.md) | know why a choice was made, and what it cost |

## 4. Five-minute orientation for a developer

```bash
cd Upgraded_frontend/website
npm install
cp .env.example .env        # then set the two variables if they are not set
npm run dev                 # http://localhost:5173
```

1. `src/main.tsx` starts the session restore, then renders `App`.
2. `src/App.tsx` declares the routes. `/analyze`, `/classify` and `/advisor` are
   wrapped in `RequireAuth`.
3. `src/services/api.ts` is the only file that knows the base URL and the retry
   policy.
4. `src/services/auth.ts` holds the token; `src/services/chats.ts` holds the
   chat list; `src/hooks/useAuth.ts` and `src/hooks/useChats.ts` expose them to
   React with `useSyncExternalStore`.
5. `src/pages/AdvisorPage.tsx` is the chat screen. The sidebar is
   `src/components/chat/ChatSidebar.tsx`.

Useful commands:

```bash
npm run dev        # dev server
npm run typecheck  # tsc --noEmit
npm run lint       # eslint
npm run build      # typecheck + production build
npm test           # node --test, 32 tests
```
