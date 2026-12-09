import { lazy, Suspense } from 'react'
import type { ReactNode } from 'react'
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom'
import Layout from './components/Layout'
import HomePage from './pages/HomePage'
import PageFallback from './components/layout/PageFallback'
import RequireAuth from './components/RequireAuth'
import { pageImports } from './routes/preload'

const AnalyzePage = lazy(pageImports.analyze)
const ClassifyPage = lazy(pageImports.classify)
const AdvisorPage = lazy(pageImports.advisor)
const AboutPage = lazy(pageImports.about)
const LoginPage = lazy(pageImports.login)
const SignUpPage = lazy(pageImports.signup)
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'))

const deferred = (node: ReactNode) => <Suspense fallback={<PageFallback />}>{node}</Suspense>

/** A page that needs a verified caller. The API enforces it; this is the UX. */
const guarded = (node: ReactNode) => deferred(<RequireAuth>{node}</RequireAuth>)

function App() {
  return (
    <Router>
      <Routes>
        {/* Outside Layout: the auth pages must not offer a second sign-in control. */}
        <Route path="/login" element={deferred(<LoginPage />)} />
        <Route path="/signup" element={deferred(<SignUpPage />)} />

        <Route path="/" element={<Layout />}>
          <Route index element={<HomePage />} />
          <Route path="analyze" element={guarded(<AnalyzePage />)} />
          <Route path="classify" element={guarded(<ClassifyPage />)} />
          <Route path="advisor" element={guarded(<AdvisorPage />)} />
          <Route path="about" element={deferred(<AboutPage />)} />
          <Route path="*" element={deferred(<NotFoundPage />)} />
        </Route>
      </Routes>
    </Router>
  )
}

export default App
