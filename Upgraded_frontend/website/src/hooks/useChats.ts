import { useSyncExternalStore } from 'react'
import { getChatsState, subscribeChats, type ChatsState } from '../services/chats.ts'

/** Subscribe a component to the chat-history store. */
export function useChats(): ChatsState {
  return useSyncExternalStore(subscribeChats, getChatsState, getChatsState)
}
