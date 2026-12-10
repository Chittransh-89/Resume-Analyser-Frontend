/**
 * The chat list and the open conversation.
 *
 * One module holds this state, like `src/services/auth.ts` holds the token, so
 * the sidebar and the thread cannot disagree about which chat is open. React
 * reads it through `src/hooks/useChats.ts`.
 *
 * What is stored where
 * --------------------
 * Nothing is stored in the browser. The list, the titles and the messages come
 * from the API, which keeps them under the verified account. A reload asks for
 * them again. That is the difference between this and a browser-local copy: the
 * transcript is not a localStorage blob that a second device cannot see.
 *
 * Account isolation
 * -----------------
 * The store remembers which subject its data belongs to. When the signed-in
 * subject changes — a different account signs in, or the user signs out — the
 * whole store is cleared *before* anything is fetched, so one account's chats
 * can never appear under another account's name. The server enforces the same
 * rule; this is the display half of it.
 *
 * Testability
 * -----------
 * The network lives behind `ChatTransport`, which `setChatTransport` replaces
 * in tests. That keeps the store's rules (ordering, titles, isolation) testable
 * with the plain Node test runner.
 */

import { chatHistoryService, chatService, getErrorMessage } from './api.ts'
import { getAuthState, subscribeAuth } from './auth.ts'
import type {
  ChatDetailResponse,
  ChatListResponse,
  ChatSummaryResponse,
} from '../types/chat.ts'

export interface ChatSummary {
  chatId: string
  title: string
  createdAt: number
  updatedAt: number
  messageCount: number
}

export interface ChatTurn {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: number
}

export interface ChatDetail extends ChatSummary {
  messages: ChatTurn[]
}

export type ChatsStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface ChatsState {
  readonly status: ChatsStatus
  /** Newest first. Always this account's chats, never a mix. */
  readonly chats: ChatSummary[]
  readonly activeChatId: string | null
  readonly activeChat: ChatDetail | null
  /** True while the open chat's transcript is being fetched. */
  readonly opening: boolean
  /** True while a turn is in flight for the open chat. */
  readonly sending: boolean
  readonly error: string | null
  /** False when the backend keeps history in process memory only. */
  readonly durable: boolean
  /** The account this data belongs to. Never sent anywhere. */
  readonly owner: string | null
}

export interface ChatTransport {
  list(): Promise<ChatListResponse>
  open(chatId: string): Promise<{ chat: ChatDetailResponse }>
  create(): Promise<{ chat: ChatDetailResponse }>
  rename(chatId: string, title: string): Promise<{ chat: ChatSummaryResponse }>
  remove(chatId: string): Promise<void>
  send(
    chatId: string,
    message: string,
  ): Promise<{ response: string; title?: string; messageCount?: number }>
}

const defaultTransport: ChatTransport = {
  list: () => chatHistoryService.list(),
  open: (chatId) => chatHistoryService.open(chatId),
  create: () => chatHistoryService.create(),
  rename: (chatId, title) => chatHistoryService.rename(chatId, title),
  remove: (chatId) => chatHistoryService.remove(chatId).then(() => undefined),
  send: async (chatId, message) => {
    const reply = await chatService.sendMessage(message, false, undefined, chatId)
    return {
      response: typeof reply.response === 'string' ? reply.response : '',
      title: typeof reply.title === 'string' ? reply.title : undefined,
      messageCount: typeof reply.message_count === 'number' ? reply.message_count : undefined,
    }
  },
}

let transport: ChatTransport = defaultTransport

export function setChatTransport(next: ChatTransport | null): void {
  transport = next ?? defaultTransport
}

function emptyState(owner: string | null): ChatsState {
  return {
    status: 'idle',
    chats: [],
    activeChatId: null,
    activeChat: null,
    opening: false,
    sending: false,
    error: null,
    durable: false,
    owner,
  }
}

let state: ChatsState = emptyState(null)
let messageCounter = 0

const listeners = new Set<() => void>()

function publish(patch: Partial<ChatsState>): void {
  state = { ...state, ...patch }
  for (const listener of listeners) listener()
}

export function subscribeChats(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getChatsState(): ChatsState {
  return state
}

function nextMessageId(): string {
  messageCounter += 1
  return `turn-${messageCounter}`
}

/**
 * The API sends epoch seconds; this app works in milliseconds, like `Date`.
 * One conversion, here, so a locally stamped update and a server stamp sort
 * against each other instead of mixing units.
 */
function toSummary(raw: ChatSummaryResponse): ChatSummary {
  return {
    chatId: raw.chat_id,
    title: raw.title,
    createdAt: (Number(raw.created_at) || 0) * 1000,
    updatedAt: (Number(raw.updated_at) || 0) * 1000,
    messageCount: Number(raw.message_count) || 0,
  }
}

function toDetail(raw: ChatDetailResponse): ChatDetail {
  const summary = toSummary(raw)
  return {
    ...summary,
    messages: (raw.messages ?? []).map((message) => ({
      id: nextMessageId(),
      role: message.role === 'user' ? 'user' : 'assistant',
      content: typeof message.content === 'string' ? message.content : '',
      createdAt: (Number(message.created_at) || 0) * 1000,
    })),
  }
}

/** Newest first, with the id as the tie-break so ordering is stable. */
function sorted(chats: ChatSummary[]): ChatSummary[] {
  return [...chats].sort((left, right) => {
    if (right.updatedAt !== left.updatedAt) return right.updatedAt - left.updatedAt
    return left.chatId.localeCompare(right.chatId)
  })
}

/**
 * Drop everything when the account changes.
 *
 * Called on sign-out, on sign-in and before the first fetch of a new account.
 * The server would refuse another account's chats anyway; clearing here means
 * the browser never even shows a frame of them.
 */
export function resetChats(owner: string | null = getAuthState().subject): void {
  state = emptyState(owner)
  for (const listener of listeners) listener()
}

// One subscription for the whole app: the subject on the token is the owner of
// everything this store holds.
let owner = getAuthState().subject
subscribeAuth(() => {
  const subject = getAuthState().subject
  if (subject === owner) return
  owner = subject
  resetChats(subject)
})

function adoptOwner(): string | null {
  const subject = getAuthState().subject
  if (subject !== state.owner) {
    resetChats(subject)
  }
  return subject
}

export async function loadChats(): Promise<void> {
  if (!adoptOwner()) {
    resetChats(null)
    return
  }

  publish({ status: 'loading', error: null })
  try {
    const data = await transport.list()
    publish({
      status: 'ready',
      chats: sorted((data.chats ?? []).map(toSummary)),
      durable: Boolean(data.durable),
      error: null,
    })
  } catch (error) {
    publish({ status: 'error', error: getErrorMessage(error) })
  }
}

export async function openChat(chatId: string): Promise<void> {
  if (!adoptOwner()) return
  if (state.activeChatId === chatId && state.activeChat) return

  publish({ activeChatId: chatId, activeChat: null, opening: true, error: null })
  try {
    const data = await transport.open(chatId)
    // A slower reply for a chat the user already left must not overwrite the
    // one that is open now.
    if (state.activeChatId !== chatId) return
    publish({ activeChat: toDetail(data.chat), opening: false, error: null })
  } catch (error) {
    // A chat that could not be opened is not selected. Keeping the id here
    // would leave the composer enabled for a conversation that never loaded.
    if (state.activeChatId === chatId) {
      publish({
        activeChatId: null,
        activeChat: null,
        opening: false,
        error: getErrorMessage(error),
      })
    }
  }
}

export async function createChat(): Promise<string | null> {
  if (!adoptOwner()) {
    // Without a verified subject the request could only be refused, and doing
    // nothing at all made the button look broken. Say why instead.
    publish({
      status: 'error',
      error: 'Your sign-in has ended, so a new chat cannot be saved. Sign in again.',
    })
    return null
  }

  try {
    const data = await transport.create()
    const chat = toDetail(data.chat)
    publish({
      status: 'ready',
      chats: sorted([chat, ...state.chats.filter((item) => item.chatId !== chat.chatId)]),
      activeChatId: chat.chatId,
      activeChat: chat,
      opening: false,
      error: null,
    })
    return chat.chatId
  } catch (error) {
    publish({ error: getErrorMessage(error) })
    return null
  }
}

export async function renameChat(chatId: string, title: string): Promise<boolean> {
  const next = title.trim()
  if (!next) return false

  try {
    const data = await transport.rename(chatId, next)
    const summary = toSummary(data.chat)
    publish({
      chats: sorted(
        state.chats.map((item) =>
          item.chatId === chatId ? { ...item, title: summary.title } : item,
        ),
      ),
      activeChat:
        state.activeChat && state.activeChat.chatId === chatId
          ? { ...state.activeChat, title: summary.title }
          : state.activeChat,
      error: null,
    })
    return true
  } catch (error) {
    publish({ error: getErrorMessage(error) })
    return false
  }
}

export async function deleteChat(chatId: string): Promise<boolean> {
  try {
    await transport.remove(chatId)
    const remaining = state.chats.filter((item) => item.chatId !== chatId)
    const wasActive = state.activeChatId === chatId
    publish({
      chats: remaining,
      activeChatId: wasActive ? null : state.activeChatId,
      activeChat: wasActive ? null : state.activeChat,
      opening: wasActive ? false : state.opening,
      error: null,
    })
    return true
  } catch (error) {
    publish({ error: getErrorMessage(error) })
    return false
  }
}

/**
 * One turn in the open chat.
 *
 * The user's message appears immediately; the reply replaces nothing. A failed
 * turn is thrown to the page, which shows it against the open chat — the store
 * never pretends an unsent message was sent.
 */
export async function sendChatMessage(
  text: string,
): Promise<{ title?: string }> {
  const content = text.trim()
  const chatId = state.activeChatId
  if (!content || !chatId || state.sending) return {}

  const now = Date.now()
  const optimistic: ChatTurn = {
    id: nextMessageId(),
    role: 'user',
    content,
    createdAt: now,
  }

  publish({
    sending: true,
    error: null,
    activeChat: state.activeChat
      ? {
          ...state.activeChat,
          messages: [...state.activeChat.messages, optimistic],
          messageCount: state.activeChat.messageCount + 1,
          updatedAt: now,
        }
      : state.activeChat,
  })

  try {
    const reply = await transport.send(chatId, content)

    // The user may have switched chats while the answer was generated. The
    // reply still belongs to ``chatId``, so it is only shown when that chat is
    // the one on screen.
    const isOpen = state.activeChatId === chatId
    const assistant: ChatTurn = {
      id: nextMessageId(),
      role: 'assistant',
      content: reply.response,
      createdAt: Date.now(),
    }

    publish({
      sending: false,
      chats: sorted(
        state.chats.map((item) =>
          item.chatId === chatId
            ? {
                ...item,
                title: reply.title ?? item.title,
                updatedAt: Date.now(),
                messageCount: reply.messageCount ?? item.messageCount + 2,
              }
            : item,
        ),
      ),
      activeChat:
        isOpen && state.activeChat
          ? {
              ...state.activeChat,
              title: reply.title ?? state.activeChat.title,
              updatedAt: Date.now(),
              messages: [...state.activeChat.messages, assistant],
              messageCount: reply.messageCount ?? state.activeChat.messageCount + 1,
            }
          : state.activeChat,
    })

    return { title: reply.title }
  } catch (error) {
    // Roll the optimistic message back: it was never stored, and leaving it
    // would look like the chat contains a turn the server does not have.
    publish({
      sending: false,
      error: getErrorMessage(error),
      activeChat: state.activeChat
        ? {
            ...state.activeChat,
            messages: state.activeChat.messages.filter((item) => item.id !== optimistic.id),
            messageCount: Math.max(0, state.activeChat.messageCount - 1),
          }
        : state.activeChat,
    })
    throw error
  }
}

/** Test helper: the state a fresh page load has. */
export function resetChatsForTests(): void {
  transport = defaultTransport
  state = emptyState(null)
  owner = null
}
