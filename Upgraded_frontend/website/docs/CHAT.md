# Chat interface (the Advisor)

The ChatGPT-style screen: a chat list on the left, one conversation on the
right, and the rules that keep the two in step.

Backend behaviour — storage, ownership, restarts, locks — is in the backend
repository: `docs/CHAT.md` and `docs/BAC.md`. This document is the UI half.

> **Status:** **CODE IMPLEMENTED · TESTED LOCALLY** (11 chat tests of 32 total,
> plus a manual browser check against a stub API). The real backend was **not** exercised from
> a browser: it needs a verified Google token, and the local origin is not
> authorised on the OAuth client.

---

## 1. Layout

```
┌─────────────────────────────────────────────────────────────────┐
│ PageShell                                                        │
│ ┌───────────────────────┐  ┌──────────────────────────────────┐  │
│ │ desktop sidebar       │  │ chat panel                       │  │
│ │ (hidden < md)         │  │  header: ☰ (mobile) title  status │  │
│ │  Chats   count        │  │          Signed in  [New chat]    │  │
│ │  [+ New chat]         │  │  notice bar (when there is one)   │  │
│ │  • chat row           │  │  messages (scrollable)            │  │
│ │  • chat row  …        │  │    you / CareerBuddy turns        │  │
│ │                       │  │  suggestions (empty chat only)    │  │
│ └───────────────────────┘  │  input + send                    │  │
│                            │  durable / volatile sentence      │  │
│                            └──────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

Files: `src/pages/AdvisorPage.tsx` (screen),
`src/components/chat/ChatSidebar.tsx` (list, row menu, drawer),
`src/services/chats.ts` (state), `src/hooks/useChats.ts` (React binding).

## 2. The chat store

`src/services/chats.ts` holds everything the sidebar and the thread need to
agree on.

| Field | Meaning |
|---|---|
| `status` | `idle` \| `loading` \| `ready` \| `error` |
| `chats` | summaries, newest first |
| `activeChatId` | the open chat |
| `activeChat` | the open chat with its messages |
| `opening` | a transcript is being fetched |
| `sending` | a turn is in flight |
| `error` | a message to show |
| `durable` | whether the backend keeps history across a restart |
| `owner` | the subject this data belongs to; never sent anywhere |

| Function | Calls | Effect |
|---|---|---|
| `loadChats()` | `GET /api/chats` | sets the list, newest first |
| `openChat(id)` | `GET /api/chats/get` | sets `activeChat` |
| `createChat()` | `POST /api/chats/create` | adds a chat and opens it |
| `renameChat(id, title)` | `POST /api/chats/rename` | updates list and open chat |
| `deleteChat(id)` | `POST /api/chats/delete` | removes one; closes it if open |
| `sendChatMessage(text)` | `POST /api/chat` | optimistic turn, then the reply |

The network lives behind a `ChatTransport` interface, replaced in tests by
`setChatTransport(...)`. That is why the store's rules can be tested with plain
Node, with no browser and no server.

## 3. One turn, in order

```
user presses Send
   │
   ├─ text trimmed; no text, no open chat, or already sending → nothing happens
   ├─ optimistic user turn added, sending = true          (appears at once)
   │
   ├─ POST /api/chat {message, chat_id}          (never retried)
   │
   ├─ 200 → assistant turn appended; title and message_count updated
   │        if the user switched chats meanwhile, the reply is NOT shown in the
   │        other chat: it belongs to the chat that sent it
   │
   ├─ 409 → "This chat is still answering another message" shown; the optimistic
   │        turn is rolled back, because nothing was stored
   │
   └─ any error → the optimistic turn is removed, `error` set, the error is
                  re-thrown so the page can show it next to the chat
```

Why the rollback: leaving the message on screen would look like the chat
contains a turn the server does not have. After a reload it would disappear.

Why chat turns are never retried: a retried POST would append the same exchange
twice. Every other route may retry; this one may not.

## 4. New chat

- The **+ New chat** button exists twice: in the sidebar and in the chat header
  (the header one also closes the mobile drawer).
- `createChat()` asks the server, which mints the id. The frontend never invents
  a chat id.
- The new chat is titled **"New chat"** until its first turn, which names it from
  the message (the backend does that, and the reply carries `title`).
- With no chats at all, the thread shows an explanation and a **Start a new
  chat** button instead of an empty box.

## 5. Sidebar, switching and the active chat

| Behaviour | Detail |
|---|---|
| Order | newest first, by `updatedAt`; the id breaks a tie, so order is stable |
| Active row | highlighted, `aria-current="true"`, cyan icon |
| Switch | a click calls `openChat(id)`; the open transcript is replaced |
| Race guard | a slow `GET` for a chat the user already left does not overwrite the one that is open |
| No re-fetch | opening the already-open chat does nothing |
| Auto-open | on first load the newest chat opens, once per account (not once per render) |
| Scroll | jumps to the newest message when the thread changes, honouring `prefers-reduced-motion` |

The page keys its "already loaded" bookkeeping on the **verified subject**, not
on the store's own owner field, because the store learns its owner from the first
fetch.

## 6. Rename and delete

Both live in the row's three-dot menu, which stays visible on touch and narrow
screens and appears on hover or keyboard focus on a desktop. Outside click or
`Escape` closes it.

**Rename** edits the title in place:

- Enter saves, `Escape` cancels, empty input cannot be saved;
- the title is capped at 80 characters in the input, and the server enforces the
  same limit;
- a success updates both the sidebar row and the open chat header;
- a failure leaves the old title and shows the error.

**Delete** asks first, in the row, naming the chat:

- one chat is removed, and only that one;
- if it was open, the thread closes and the panel shows the empty state;
- the server also clears the chat's prompt window, so a deleted conversation
  cannot come back as context.

## 7. Persistence and synchronisation with the backend

| Question | Answer |
|---|---|
| Where do the chats live? | on the server, under the verified account. The browser holds no copy |
| What happens on reload? | `loadChats()` fetches them again; the newest opens |
| What if the server keeps them in memory? | the reply says `durable: false`, and the input footer says they can be lost when the server restarts |
| What does a second device see? | the same chats, because the server is the source of truth — when durable storage is configured |
| Are messages optimistic? | the user turn is, for one request; an assistant turn appears only after it was stored |
| Can a stale tab overwrite a newer state? | no: every write is a server call, and the reply carries the authoritative counts |

The two records behind this (prompt window and saved chat) are explained in the
backend `docs/CHAT.md` §1.

## 8. Loading, errors and empty states

| Situation | What the user sees |
|---|---|
| list loading, nothing yet | "Loading chats…" |
| transcript loading | "Opening chat…" |
| no chats | "No chats yet" + a **Start a new chat** button |
| open chat with no messages | a welcome message and four suggested questions |
| turn in flight | three typing dots, `aria-label="CareerBuddy is typing"` |
| turn failed | a notice bar; the optimistic message is gone |
| 401 | "Please sign in to continue…" and the input is disabled |
| 403 scope mismatch | a new conversation starts and the id is dropped |
| backend offline | the header status reads **Offline**; the request fails with a reachable explanation |
| 409 | "This chat is still answering another message. Please wait…" |

The header also carries a small "Signed in" tag, and the footer sentence says
whether history is durable or volatile — the UI never claims more than the
server reported.

## 9. Responsive behaviour

| Width | Sidebar | How the chat list is reached |
|---|---|---|
| `md` and up (≥768 px) | a 16rem sticky column, inside the page | always visible |
| below `md` | hidden | a ☰ button opens a drawer: fixed, 18rem wide, max 85vw, with a backdrop |

The drawer:

- closes on backdrop click, on the ✕ button, or after choosing a chat;
- is removed from the tab order when closed (`tabIndex={-1}` on its close
  button, `aria-hidden` on the panel);
- contains the same `ChatSidebar`, so rename and delete work identically.

The chat panel is `70dvh` tall with a minimum of 420 px and a maximum of 660 px,
so the composer stays reachable on a phone without the page scrolling away.

## 10. Tests

```bash
cd Upgraded_frontend/website
npm test       # 11 chat tests, plus 21 auth tests (32 total)
```

| Test | Proves |
|---|---|
| `the list is newest first and belongs to the signed-in account` | ordering and ownership of the fetched list |
| `opening a chat restores its stored conversation` | a transcript comes from the server, not from memory |
| `a new chat becomes the open chat and the first turn titles it` | create + auto title |
| `a failed turn is rolled back instead of looking saved` | the optimistic turn is removed |
| `renaming updates the sidebar and the open chat` | both copies update |
| `deleting removes exactly one chat and closes it when it was open` | delete scope and the open state |
| `switching accounts drops the previous account chats before anything is fetched` | no cross-account display |
| `signing out clears every chat the browser was showing` | wipe on sign-out |
| `a signed-out browser cannot load a chat list` | no request without an owner |
| `chat data is never written to browser storage` | the no-storage rule, by source scan |
| `the one browser-storage value is a sign-in marker, not a credential` | the marker stays harmless |

A manual browser check against a stub API covered: newest-first list, auto-open,
rename, new chat titling, delete after confirm, the mobile drawer, and sign-out
clearing the screen.

## 11. Known limitations

- **No real backend was exercised from a browser.** The chat UI was checked
  against a stub that answered the same shapes.
- **No streaming.** A turn arrives whole; there is no token-by-token text.
- **No pagination.** The whole list is fetched; the server caps it at 200 chats.
- **No offline mode.** With no backend there is no chat list and no chat.
- **The 409 path is unit-tested, not seen in a browser.**
- **No search, pinning or folders.** The sidebar is a flat, newest-first list.
