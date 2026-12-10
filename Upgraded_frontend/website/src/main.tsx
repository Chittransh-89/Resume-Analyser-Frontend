import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { startSessionRestore } from './services/session.ts'

// Before the first render: a reload of a protected page must wait for the
// silent token request instead of redirecting to the login page on the way to
// a session that is about to exist. Nothing is stored; this only sets the
// initial state and starts the request.
startSessionRestore()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
