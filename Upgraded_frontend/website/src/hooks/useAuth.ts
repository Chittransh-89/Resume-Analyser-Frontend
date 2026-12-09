import { useSyncExternalStore } from 'react'
import { getAuthState, subscribeAuth, type AuthState } from '../services/auth'

/** Subscribe a component to the in-memory auth state. */
export function useAuth(): AuthState {
  return useSyncExternalStore(subscribeAuth, getAuthState, getAuthState)
}
