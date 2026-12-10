# Configuration and deployment

The two build-time variables, the Vercel settings, the Google Cloud setup, and
how to check that a deployment is correct.

> **Nothing here was deployed as part of this work.** No Vercel variable was
> changed, and no production build was published.

---

## 1. Environment variables

Both are **public configuration** compiled into the bundle. Neither is a secret,
and there is no client secret anywhere in this app.

| Variable | Example | Meaning |
|---|---|---|
| `VITE_API_BASE_URL` | `https://resume-backend-rho-nine.vercel.app` (the value the deployed frontend actually uses, read from its bundle on 2026-12-11) | base URL of the FastAPI backend. Default when unset: `http://localhost:8000` |
| `VITE_GOOGLE_CLIENT_ID` | `9343…apps.googleusercontent.com` | the OAuth **Web** client id used by Google Identity Services |

Rules:

- A `VITE_` variable is embedded in the JavaScript at build time. Changing one
  needs a **new build**, not just a restart.
- Do not put a secret in a `VITE_` variable. It would be readable by anyone.
- `.env` is git-ignored; only [`.env.example`](../.env.example) is tracked.
- `VITE_API_BASE_URL` points at the **API**, never at the model provider. Port
  11434 is the provider; port 8000 is the API.

## 2. Local setup

```bash
cd Upgraded_frontend/website
npm install
cp .env.example .env     # then edit the two values if needed
npm run dev              # http://localhost:5173
```

The backend must run separately:

```bash
cd <backend-folder>
.venv/Scripts/python.exe -m uvicorn main:app --reload --port 8000
```

If the backend is not reachable, the pages render but Analyze, Role check and
the Advisor show an error, and the navbar badge reads **Backend offline**.

## 3. Build and Vercel

`vercel.json`:

```json
{
  "buildCommand": "npm run build",
  "outputDirectory": "dist",
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]
}
```

| Setting | Value |
|---|---|
| Framework preset | Vite |
| Root directory | `Upgraded_frontend/website` |
| Build command | `npm run build` (`tsc --noEmit && vite build`) |
| Output | `dist` |
| Rewrite | every path → `index.html`, so a reload of `/advisor` works |

The rewrite matters: this is a client-side router. Without it, `/advisor` would
ask the host for a file that does not exist and return 404.

`npm run build` also runs the type check, so a type error fails the deployment
instead of shipping.

## 4. Google Cloud setup

The sign-in button comes from Google, and Google checks the origin it is loaded
on.

1. In Google Cloud console → APIs & Services → Credentials, create (or open) an
   **OAuth client ID** of type **Web application**.
2. Add an **Authorized JavaScript origin** for every origin the app is served
   from:
   - `http://localhost:5173` (local Vite)
   - `http://127.0.0.1:5173` (if you open the app that way)
   - the deployed origin, for example `https://<project>.vercel.app`
3. Copy the client id into `VITE_GOOGLE_CLIENT_ID`, locally and in Vercel.
4. In the backend deployment, set `AUTH_AUDIENCE` to the **same** client id, so
   the server accepts only tokens minted for this app.

A mismatch shows up as a **403** from the Google script (`gsi/button`) and as a
401 or 503 from the backend. That exact state has been observed here: the local
origin is not authorised on the current client, so real sign-in could not be
tested in a browser.

## 5. Deployment checklist

| Step | Expected |
|---|---|
| Build | `npm run build` exits 0 |
| Host loads the app | `/` renders, no console errors |
| Assets | one `index-*.js`, lazy chunks per page, Tailwind CSS |
| Backend URL | `GET <VITE_API_BASE_URL>/api/health` answers JSON. The deployed pair is `resume-analyser-frontend-nine.vercel.app` → `resume-backend-rho-nine.vercel.app`, verified `200` on 2026-12-11 |
| Navbar badge | reads **Online — ready** |
| Sign-in | the Google button appears and returns a token (needs an authorised origin) |
| Protected route | `/advisor` renders while signed in |
| Reload on `/advisor` | shows "Restoring your sign-in…", then the page or the login screen |
| Saved chats | the list loads (`GET /api/chats` answers 200, not 401/403) |
| Sign-out | returns to `/login`; the chat list clears; the marker is gone from `localStorage` |

If `/api/chats` answers **401**, the backend has `AUTH_MODE=off`. The frontend is
correct; the backend deployment is not configured. See the backend
`docs/BAC.md` §15.2.

## 6. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| "Cannot reach the backend at …" | wrong `VITE_API_BASE_URL`, backend asleep, or CORS refused | check the URL, wake the backend, check `CORS_ORIGINS` on the backend |
| a red bar says the API address "only exists on the machine that built it" | the deployed bundle still points at `localhost`, because `VITE_API_BASE_URL` was not set in the hosting settings | set it to the public API URL in the hosting settings, then redeploy |
| "The backend returned an HTML page instead of JSON" | a host is serving a 404 page for the API path | check the base URL |
| navbar badge stays **Offline** | health request failing | open `/api/health` directly |
| sign-in button does not appear | missing `VITE_GOOGLE_CLIENT_ID`, or the origin is not authorised | set the variable, add the origin, rebuild |
| 403 from `accounts.google.com/gsi/button` | origin not authorised on the OAuth client | add it in Google Cloud console |
| signed in, but every chat call is 401 | backend `AUTH_MODE=off`, or `AUTH_AUDIENCE` differs from the client id | fix the backend variables |
| chats vanish after the backend restarts | backend uses the memory store | set the Upstash variables on the backend |
| page 404 on reload | host rewrite missing | apply `vercel.json` |
| old code after a variable change | `VITE_*` is baked in at build | redeploy |

## 7. What this project does not do

- No server, no database, no proxy: it is static files plus two HTTPS calls.
- No SSR, so no Node runtime is needed at request time.
- No secret in the bundle, and no Vercel environment variable was modified for
  this work.
