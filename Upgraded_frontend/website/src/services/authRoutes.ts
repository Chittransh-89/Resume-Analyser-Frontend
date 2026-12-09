/**
 * Pure route helpers for the sign-in flow.
 *
 * No React and no imports, so the redirect rule can be tested with the Node
 * test runner and used by both auth pages.
 */

/** Pages that exist only to sign in or sign up. Redirecting here would loop. */
export const AUTH_PATHS = ['/login', '/signup'] as const

/** Where a signed-in caller lands when no usable destination was requested. */
export const DEFAULT_DESTINATION = '/advisor'

export function isAuthPath(path: string): boolean {
  return (AUTH_PATHS as readonly string[]).includes(path)
}

/**
 * The in-app path to open after sign-in.
 *
 * Only a same-site absolute path is accepted: an absolute URL, a protocol
 * relative `//host` or anything that is not a string falls back to the app.
 * That stops a crafted link from using the login page as an open redirect.
 */
export function resolveAuthDestination(from: unknown, fallback: string = DEFAULT_DESTINATION): string {
  if (typeof from !== 'string') return fallback

  const value = from.trim()
  if (!value.startsWith('/') || value.startsWith('//')) return fallback

  const path = value.split(/[?#]/)[0]
  if (isAuthPath(path)) return fallback

  return value
}
