/**
 * The wire shape of a saved chat, exactly as the API sends it.
 *
 * Kept in one file so the mapping to the app's own (camelCase) types happens in
 * `src/services/chats.ts` and nowhere else. A field the backend adds is ignored
 * here rather than leaking into components.
 */

export interface ChatSummaryResponse {
  chat_id: string
  title: string
  created_at: number
  updated_at: number
  message_count: number
}

export interface ChatMessageResponse {
  role: 'user' | 'assistant'
  content: string
  created_at: number
}

export interface ChatDetailResponse extends ChatSummaryResponse {
  messages: ChatMessageResponse[]
}

export interface ChatListResponse {
  chats: ChatSummaryResponse[]
  /** False when the backend keeps history in process memory only. */
  durable: boolean
}

export interface ChatEnvelope {
  chat: ChatSummaryResponse
}

export interface ChatDetailEnvelope {
  chat: ChatDetailResponse
}

export interface ChatDeleteResponse {
  status: 'deleted'
  chat_id: string
}

/** Fields a chat turn adds when it ran inside a saved chat. */
export interface ChatTurnExtras {
  chat_id?: string
  title?: string
  stored?: boolean
  message_count?: number
}
