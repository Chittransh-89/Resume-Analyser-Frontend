import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { startSessionRestore } from './services/session.ts'

// Before the first render: adopt the token saved for this tab, or wait for
// Google's silent fallback, instead of redirecting to the login page on the way
// to a session that is about to exist. The saved token is verified by the API
// on the first request; a 401 signs the user out.
startSessionRestore()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
