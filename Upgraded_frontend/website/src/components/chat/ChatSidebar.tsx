import { useEffect, useRef, useState } from 'react'
import { useChats } from '../../hooks/useChats'
import {
  createChat,
  deleteChat,
  openChat,
  renameChat,
  type ChatSummary,
} from '../../services/chats'
import { Chat, Dots, Pencil, Plus, Trash, X } from '../icons'

/**
 * The chat list, and the three-dot menu on each row.
 *
 * Behaviour worth stating:
 * * Latest chat first — the server sorts and the store re-sorts, so the order
 *   is the same after a reload.
 * * The open chat is highlighted and marked `aria-current`.
 * * The three-dot button is always visible on a touch screen and on a narrow
 *   viewport, where there is no hover to rely on, and appears on hover or
 *   keyboard focus on a desktop.
 * * Rename edits in place; delete asks first, in the row, and removes exactly
 *   one chat.
 */

interface ChatSidebarProps {
  /** Called after a chat is chosen, so a mobile drawer can close itself. */
  onSelected?: () => void
  className?: string
}

const rowClass = (active: boolean) =>
  `group relative flex w-full items-center gap-2 rounded-lg py-2 pl-2.5 pr-1.5 text-sm transition-colors ${
    active ? 'bg-surface-2 text-ink' : 'text-ink-soft hover:bg-surface-2/70 hover:text-ink'
  }`

const ChatRow = ({
  chat,
  active,
  onSelected,
}: {
  chat: ChatSummary
  active: boolean
  onSelected?: () => void
}) => {
  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [draft, setDraft] = useState(chat.title)
  const [busy, setBusy] = useState(false)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Close the menu on an outside click or Escape, so it never blocks the page.
  useEffect(() => {
    if (!menuOpen) return

    const onPointerDown = (event: MouseEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }

    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  useEffect(() => {
    if (renaming) inputRef.current?.focus()
  }, [renaming])

  const startRename = () => {
    setDraft(chat.title)
    setRenaming(true)
    setConfirming(false)
    setMenuOpen(false)
  }

  const saveRename = async () => {
    const next = draft.trim()
    if (!next || next === chat.title) {
      setRenaming(false)
      return
    }
    setBusy(true)
    const ok = await renameChat(chat.chatId, next)
    setBusy(false)
    if (ok) setRenaming(false)
  }

  const remove = async () => {
    setBusy(true)
    const ok = await deleteChat(chat.chatId)
    setBusy(false)
    if (ok) {
      setMenuOpen(false)
    }
    setConfirming(false)
  }

  if (renaming) {
    return (
      <div className="rounded-lg bg-surface-2 p-1.5" ref={wrapperRef}>
        <label className="sr-only" htmlFor={`rename-${chat.chatId}`}>
          Chat name
        </label>
        <input
          id={`rename-${chat.chatId}`}
          ref={inputRef}
          className="field h-9 w-full text-sm"
          value={draft}
          maxLength={80}
          disabled={busy}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              void saveRename()
            }
            if (event.key === 'Escape') {
              event.preventDefault()
              setRenaming(false)
            }
          }}
        />
        <div className="mt-1.5 flex items-center gap-1.5">
          <button
            type="button"
            className="btn btn-primary min-h-[32px] flex-1 px-2 py-1 text-xs"
            onClick={() => void saveRename()}
            disabled={busy || !draft.trim()}
          >
            Save
          </button>
          <button
            type="button"
            className="btn btn-quiet min-h-[32px] px-2 py-1 text-xs"
            onClick={() => setRenaming(false)}
            disabled={busy}
          >
            Cancel
          </button>
        </div>
      </div>
    )
  }

  return (
    <div ref={wrapperRef} className="relative">
      <div className={rowClass(active)}>
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          onClick={() => {
            void openChat(chat.chatId)
            onSelected?.()
          }}
          aria-current={active ? 'true' : undefined}
          title={chat.title}
        >
          <Chat size={14} className={active ? 'text-cyan' : 'text-muted'} />
          <span className="min-w-0 flex-1 truncate">{chat.title}</span>
        </button>

        <button
          type="button"
          className={`shrink-0 rounded-md p-1.5 text-muted transition-opacity hover:bg-surface-3 hover:text-ink md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 ${
            menuOpen ? 'md:opacity-100' : ''
          }`}
          aria-label={`Options for ${chat.title}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => {
            setMenuOpen((open) => !open)
            setConfirming(false)
          }}
        >
          <Dots size={16} />
        </button>
      </div>

      {menuOpen && (
        <div
          role="menu"
          aria-label={`Options for ${chat.title}`}
          className="absolute right-1 top-full z-20 mt-1 w-44 overflow-hidden rounded-lg border border-line bg-surface shadow-panel"
        >
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink-soft hover:bg-surface-2 hover:text-ink"
            onClick={startRename}
          >
            <Pencil size={14} />
            Rename
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-bad hover:bg-bad/10"
            onClick={() => setConfirming(true)}
          >
            <Trash size={14} />
            Delete
          </button>
        </div>
      )}

      {confirming && (
        <div
          role="group"
          aria-label={`Delete ${chat.title}?`}
          className="absolute right-1 top-full z-20 mt-1 w-56 rounded-lg border border-bad/40 bg-surface p-3 shadow-panel"
        >
          <p className="text-xs text-ink-soft">
            Delete <span className="font-semibold text-ink">“{chat.title}”</span>? Its messages
            are removed for good.
          </p>
          <div className="mt-2 flex items-center gap-1.5">
            <button
              type="button"
              className="btn min-h-[32px] flex-1 border border-bad/50 bg-bad/15 px-2 py-1 text-xs text-bad hover:bg-bad/25"
              onClick={() => void remove()}
              disabled={busy}
            >
              {busy ? 'Deleting…' : 'Delete'}
            </button>
            <button
              type="button"
              className="btn btn-quiet min-h-[32px] px-2 py-1 text-xs"
              onClick={() => setConfirming(false)}
              disabled={busy}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

const ChatSidebar = ({ onSelected, className = '' }: ChatSidebarProps) => {
  const { chats, activeChatId, status, error } = useChats()
  const [creating, setCreating] = useState(false)

  const startChat = async () => {
    setCreating(true)
    const id = await createChat()
    setCreating(false)
    if (id) onSelected?.()
  }

  return (
    <div className={`flex h-full min-h-0 flex-col ${className}`}>
      <div className="flex items-center justify-between gap-2 px-1 pb-2">
        <p className="meta-label">Chats</p>
        <span className="text-[11px] text-muted-2">{chats.length}</span>
      </div>

      <button
        type="button"
        className="btn btn-primary mb-2 w-full justify-center gap-1.5 py-2 text-sm"
        onClick={() => void startChat()}
        disabled={creating}
      >
        <Plus size={16} />
        {creating ? 'Creating…' : 'New chat'}
      </button>

      {error && (
        <p
          className="mb-2 rounded-lg border border-bad/30 bg-bad/10 px-2.5 py-2 text-[11px] text-bad"
          role="alert"
        >
          {error}
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
        {status === 'loading' && chats.length === 0 && (
          <p className="px-1 py-2 text-xs text-muted" role="status">
            Loading chats…
          </p>
        )}

        {status !== 'loading' && chats.length === 0 && (
          <p className="px-1 py-2 text-xs text-muted">
            No chats yet. Start one to ask about a career path, a roadmap or a role.
          </p>
        )}

        <div className="space-y-0.5">
          {chats.map((chat) => (
            <ChatRow
              key={chat.chatId}
              chat={chat}
              active={chat.chatId === activeChatId}
              onSelected={onSelected}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

export default ChatSidebar

/** The drawer shell used on a narrow screen. */
export const ChatSidebarDrawer = ({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) => (
  <>
    {open && (
      <div
        className="fixed inset-0 z-30 bg-black/50 md:hidden"
        onClick={onClose}
        aria-hidden="true"
      />
    )}
    <div
      className={`fixed inset-y-0 left-0 z-40 w-72 max-w-[85vw] border-r border-line bg-canvas p-3 transition-transform duration-200 md:hidden ${
        open ? 'translate-x-0' : '-translate-x-full'
      }`}
      aria-hidden={!open}
    >
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-semibold text-ink">Your chats</p>
        <button
          type="button"
          className="btn btn-quiet min-h-0 p-1.5"
          onClick={onClose}
          aria-label="Close chat list"
          tabIndex={open ? 0 : -1}
        >
          <X size={18} />
        </button>
      </div>
      <ChatSidebar onSelected={onClose} className="h-[calc(100%-2.5rem)]" />
    </div>
  </>
)
