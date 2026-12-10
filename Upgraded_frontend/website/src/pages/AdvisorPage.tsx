import { useEffect, useMemo, useRef, useState } from 'react'
import { marked } from 'marked'
import PageShell from '../components/layout/PageShell'
import ChatSidebar, { ChatSidebarDrawer } from '../components/chat/ChatSidebar'
import { useBackendStatus } from '../components/BackendStatus'
import { useAuth } from '../hooks/useAuth'
import { useChats } from '../hooks/useChats'
import { getErrorMessage } from '../services/api'
import {
  createChat,
  loadChats,
  openChat,
  sendChatMessage,
  type ChatTurn,
} from '../services/chats'
import { Chat, Menu, Plus, Send } from '../components/icons'

/**
 * The Advisor: a chat list on the left, one conversation on the right.
 *
 * The list and the transcript come from the API, under the verified account, so
 * a reload shows the same chats and the sidebar order is the same. Nothing is
 * kept in browser storage.
 *
 * The page never starts as an empty chat box: it opens the newest chat, and when
 * there is no chat at all it explains how to start one.
 */

const SUGGESTIONS = [
  'How do I become a frontend developer?',
  'Give me an AI/ML career roadmap',
  'What skills are required for a backend role?',
  'Free resources to learn Python',
]

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function sanitizeHtml(html: string) {
  if (typeof window === 'undefined') return ''

  const documentNode = new DOMParser().parseFromString(html, 'text/html')

  documentNode
    .querySelectorAll(
      'script, style, iframe, object, embed, link, meta, base, form, input, textarea, select, button, img, picture, svg, video, audio, source',
    )
    .forEach((node) => node.remove())

  documentNode.body.querySelectorAll('*').forEach((element) => {
    Array.from(element.attributes).forEach((attribute) => {
      const name = attribute.name.toLowerCase()
      const value = attribute.value.trim().toLowerCase()

      if (name.startsWith('on') || name === 'style') {
        element.removeAttribute(attribute.name)
      }

      if (
        (name === 'href' || name === 'src' || name === 'xlink:href') &&
        (value.startsWith('javascript:') || value.startsWith('data:text/html'))
      ) {
        element.removeAttribute(attribute.name)
      }
    })

    if (element.tagName === 'A') {
      element.setAttribute('target', '_blank')
      element.setAttribute('rel', 'noopener noreferrer')
    }
  })

  return documentNode.body.innerHTML
}

function MessageBody({ text }: { text: string }) {
  const html = useMemo(() => {
    try {
      return sanitizeHtml(marked.parse(text, { async: false }) as string)
    } catch {
      return escapeHtml(text)
    }
  }, [text])

  return <div className="chat-prose" dangerouslySetInnerHTML={{ __html: html }} />
}

const timeOf = (value: number) =>
  value > 0 ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''

const AdvisorPage = () => {
  const { status: authStatus, notice, signInRequired, subject } = useAuth()
  const { chats, activeChat, activeChatId, status, opening, sending, error, durable } =
    useChats()

  // Sendable only when the open conversation is loaded. A failed open clears
  // the selection, so this stays false instead of enabling a box for a chat
  // that is not there.
  const canSend = Boolean(activeChatId && activeChat) && !signInRequired

  const [input, setInput] = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [turnError, setTurnError] = useState('')
  const [creating, setCreating] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  // The newest chat is opened once per account, not once per render.
  const loadedFor = useRef<string | null>(null)
  const autoOpened = useRef<string | null>(null)
  const { status: backendStatus } = useBackendStatus()

  // A new account's list is fetched; the store drops the previous account's
  // chats before it asks for anything, so nothing of the last account is shown.
  // The verified subject is the trigger, not the store's own bookkeeping: the
  // store learns the owner from the first fetch.
  useEffect(() => {
    if (!subject || loadedFor.current === subject) return
    loadedFor.current = subject
    autoOpened.current = null
    setTurnError('')
    void loadChats()
  }, [subject])

  // Open the most recent chat, so the page never starts on an empty box.
  useEffect(() => {
    if (status !== 'ready' || activeChatId || chats.length === 0) return
    const newest = chats[0].chatId
    if (autoOpened.current === newest) return
    autoOpened.current = newest
    void openChat(newest)
  }, [status, chats, activeChatId])

  useEffect(() => {
    const container = scrollRef.current
    if (!container) return
    if (!activeChat || activeChat.messages.length === 0) return

    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    container.scrollTo({
      top: container.scrollHeight,
      behavior: reduceMotion ? 'auto' : 'smooth',
    })
  }, [activeChat])

  const startChat = async () => {
    setCreating(true)
    setTurnError('')
    const id = await createChat()
    setCreating(false)
    if (id) setDrawerOpen(false)
  }

  const submit = async (text: string) => {
    const content = text.trim()
    if (!content || !canSend || sending) return

    setInput('')
    setTurnError('')
    try {
      await sendChatMessage(content)
    } catch (reason) {
      // The message was rolled back in the store: nothing is stored, and the
      // notice below says why.
      setTurnError(getErrorMessage(reason))
    }
  }

  // The same two answers as the navbar badge: the backend either answers or it
  // does not. No "starting up" state that can quietly turn into "offline".
  const statusTone =
    backendStatus === 'online'
      ? 'bg-good'
      : backendStatus === 'checking'
        ? 'bg-muted-2'
        : 'bg-bad'

  const statusText =
    backendStatus === 'online'
      ? 'Online'
      : backendStatus === 'checking'
        ? 'Checking…'
        : 'Offline'

  const messages: ChatTurn[] = activeChat?.messages ?? []
  const title = activeChat?.title ?? 'CareerBuddy'
  const noticeText = signInRequired
    ? notice || 'Sign in to continue with this conversation.'
    : turnError || error

  return (
    <PageShell>
      <div className="flex gap-5">
        {/* Desktop sidebar */}
        <aside className="hidden w-64 shrink-0 md:block">
          <div className="panel sticky top-20 flex h-[calc(70dvh-1rem)] min-h-[420px] max-h-[660px] flex-col p-3">
            <ChatSidebar />
          </div>
        </aside>

        {/* Mobile drawer */}
        <ChatSidebarDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />

        <div className="min-w-0 flex-1">
          <div className="panel flex h-[70dvh] min-h-[420px] max-h-[660px] flex-col overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-line px-3 py-2.5 sm:px-4">
              <div className="flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  className="btn btn-quiet -ml-1 min-h-0 p-1.5 md:hidden"
                  onClick={() => setDrawerOpen(true)}
                  aria-label="Open chat list"
                >
                  <Menu size={20} />
                </button>
                <span
                  className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full bg-cyan/10 text-cyan sm:flex"
                  aria-hidden="true"
                >
                  <Chat size={16} />
                </span>
                <div className="min-w-0">
                  <h1 className="truncate text-sm font-semibold text-ink" title={title}>
                    {title}
                  </h1>
                  <p className="flex items-center gap-1.5 text-xs text-muted">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${statusTone}`}
                      aria-hidden="true"
                    />
                    {statusText}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {authStatus === 'signed-in' && (
                  <span className="tag tag-cyan hidden sm:inline-flex">Signed in</span>
                )}
                <button
                  type="button"
                  className="btn btn-secondary min-h-[34px] px-2.5 py-1 text-xs"
                  onClick={() => void startChat()}
                  disabled={creating}
                >
                  <Plus size={14} />
                  New chat
                </button>
              </div>
            </div>

            {noticeText && (
              <div
                className="border-b border-warn/30 bg-warn/10 px-4 py-2 text-xs text-warn"
                role="status"
              >
                {noticeText}
              </div>
            )}

            <div
              ref={scrollRef}
              className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4"
              aria-live="polite"
              aria-relevant="additions"
            >
              {chats.length === 0 && status !== 'loading' && (
                <div className="rounded-card border border-line bg-surface-2 p-5 text-center">
                  <p className="text-sm font-semibold text-ink">No chats yet</p>
                  <p className="mx-auto mt-1 max-w-sm text-xs text-muted">
                    Every chat keeps its own conversation. Start one for a career path, a
                    learning roadmap or a role you are applying for.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary mx-auto mt-3 gap-1.5 px-3.5 py-2 text-sm"
                    onClick={() => void startChat()}
                    disabled={creating}
                  >
                    <Plus size={16} />
                    Start a new chat
                  </button>
                </div>
              )}

              {status === 'loading' && chats.length === 0 && (
                <p className="text-xs text-muted" role="status">
                  Loading your chats…
                </p>
              )}

              {opening && !activeChat && (
                <p className="text-xs text-muted" role="status">
                  Opening chat…
                </p>
              )}

              {activeChat && messages.length === 0 && (
                <div className="flex gap-2.5">
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-cyan/10 text-cyan"
                    aria-hidden="true"
                  >
                    <Chat size={14} />
                  </span>
                  <div className="min-w-0 max-w-[85%] rounded-card border border-line bg-surface-2 px-3.5 py-2.5">
                    <p className="mb-1 text-xs font-semibold text-ink">CareerBuddy</p>
                    <MessageBody
                      text={
                        "I'm **CareerBuddy**, your career advisor.\n\nAsk me about career paths, learning roadmaps, the skills a role needs, or interview preparation. This chat keeps its own conversation."
                      }
                    />
                  </div>
                </div>
              )}

              {messages.map((message) => {
                const isUser = message.role === 'user'
                return (
                  <div
                    key={message.id}
                    className={`flex gap-2.5 ${isUser ? 'flex-row-reverse' : ''}`}
                  >
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${
                        isUser ? 'bg-surface-3 text-ink' : 'bg-cyan/10 text-cyan'
                      }`}
                      aria-hidden="true"
                    >
                      {isUser ? 'You' : <Chat size={14} />}
                    </span>

                    <div
                      className={`min-w-0 max-w-[85%] rounded-card border px-3.5 py-2.5 ${
                        isUser
                          ? 'border-cyan/40 bg-cyan text-[#061021]'
                          : 'border-line bg-surface-2 text-ink-soft'
                      }`}
                    >
                      {!isUser && (
                        <p className="mb-1 text-xs font-semibold text-ink">CareerBuddy</p>
                      )}

                      {isUser ? (
                        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                          {message.content}
                        </p>
                      ) : (
                        <MessageBody text={message.content} />
                      )}

                      <p
                        className={`mt-1.5 stat-value text-[10px] ${
                          isUser ? 'text-[#061021]/60' : 'text-muted-2'
                        }`}
                      >
                        {timeOf(message.createdAt)}
                      </p>
                    </div>
                  </div>
                )
              })}

              {sending && (
                <div className="flex gap-2.5" role="status" aria-label="CareerBuddy is typing">
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-cyan/10 text-cyan"
                    aria-hidden="true"
                  >
                    <Chat size={14} />
                  </span>
                  <div className="flex items-center gap-1 rounded-card border border-line bg-surface-2 px-4 py-3">
                    <span className="typing-dot h-1.5 w-1.5 rounded-full bg-muted" />
                    <span className="typing-dot h-1.5 w-1.5 rounded-full bg-muted" />
                    <span className="typing-dot h-1.5 w-1.5 rounded-full bg-muted" />
                  </div>
                </div>
              )}
            </div>

            {activeChat && messages.length === 0 && !sending && (
              <div className="border-t border-line px-4 py-3">
                <p className="meta-label">Try asking</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      className="tag text-left transition-colors hover:border-cyan/40 hover:text-cyan"
                      onClick={() => void submit(suggestion)}
                      disabled={!canSend || sending}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form
              className="border-t border-line p-3 sm:p-4"
              onSubmit={(event) => {
                event.preventDefault()
                void submit(input)
              }}
            >
              <div className="flex items-end gap-2">
                <label htmlFor="chat-input" className="sr-only">
                  Message CareerBuddy
                </label>
                <input
                  id="chat-input"
                  type="text"
                  className="field min-h-[44px] flex-1"
                  placeholder={
                    activeChatId ? 'Ask about careers, skills, or roadmaps…' : 'Start a new chat first'
                  }
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  disabled={!canSend || sending}
                  autoComplete="off"
                />
                <button
                  type="submit"
                  className="btn btn-primary h-11 w-11 shrink-0 p-0"
                  disabled={!input.trim() || !canSend || sending}
                  aria-label="Send message"
                >
                  <Send size={18} />
                </button>
              </div>
              <p className="mt-2 text-[11px] text-muted">
                {durable
                  ? 'Chats are saved to your account. Each chat keeps its own conversation.'
                  : 'Chats are saved on this server for now, but it keeps them in memory only — they can be lost when it restarts.'}
              </p>
            </form>
          </div>
        </div>
      </div>
    </PageShell>
  )
}

export default AdvisorPage
