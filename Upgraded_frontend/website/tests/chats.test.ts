/**
 * The chat store's rules, without a browser and without a network.
 *
 * `setChatTransport` swaps the API for a fake that returns fixed shapes, so
 * these tests are about the rules a user feels: newest first, one chat per
 * conversation, a rename that survives, a delete that removes exactly one chat,
 * and an account switch that leaves nothing of the previous account on screen.
 */

import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  createChat,
  deleteChat,
  getChatsState,
  loadChats,
  openChat,
  renameChat,
  resetChatsForTests,
  sendChatMessage,
  setChatTransport,
  type ChatTransport,
} from '../src/services/chats.ts'
import { completeSignIn, resetAuthState, signOut } from '../src/services/auth.ts'
import { SESSION_MARKER_KEY } from '../src/services/sessionMarker.ts'

function fakeIdToken(claims: Record<string, unknown>): string {
  const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${segment({ alg: 'RS256', typ: 'JWT' })}.${segment(claims)}.not-a-real-signature`
}

const signInAs = (subject: string) =>
  completeSignIn(fakeIdToken({ sub: subject, name: subject, email: `${subject}@example.com` }))

interface FakeChat {
  chat_id: string
  title: string
  created_at: number
  updated_at: number
  message_count: number
  messages: { role: 'user' | 'assistant'; content: string; created_at: number }[]
}

/** An in-memory stand-in for the API, with the same shapes and one owner. */
function makeTransport(seed: FakeChat[] = []) {
  const chats = new Map(seed.map((chat) => [chat.chat_id, { ...chat }]))
  const calls: string[] = []
  let counter = 0

  const summary = (chat: FakeChat) => ({
    chat_id: chat.chat_id,
    title: chat.title,
    created_at: chat.created_at,
    updated_at: chat.updated_at,
    message_count: chat.messages.length,
  })

  const transport: ChatTransport = {
    async list() {
      calls.push('list')
      return {
        chats: [...chats.values()]
          .sort((left, right) => right.updated_at - left.updated_at)
          .map(summary),
        durable: true,
      }
    },
    async open(chatId) {
      calls.push(`open:${chatId}`)
      const chat = chats.get(chatId)
      if (!chat) throw new Error('not found')
      return { chat: { ...summary(chat), messages: [...chat.messages] } }
    },
    async create() {
      calls.push('create')
      counter += 1
      const chat: FakeChat = {
        chat_id: `c_new${counter}`,
        title: 'New chat',
        created_at: 1000 + counter,
        updated_at: 1000 + counter,
        message_count: 0,
        messages: [],
      }
      chats.set(chat.chat_id, chat)
      return { chat: { ...summary(chat), messages: [] } }
    },
    async rename(chatId, title) {
      calls.push(`rename:${chatId}`)
      const chat = chats.get(chatId)
      if (!chat) throw new Error('not found')
      chat.title = title
      return { chat: summary(chat) }
    },
    async remove(chatId) {
      calls.push(`remove:${chatId}`)
      chats.delete(chatId)
    },
    async send(chatId, message) {
      calls.push(`send:${chatId}`)
      const chat = chats.get(chatId)
      if (!chat) throw new Error('not found')
      if (chat.title === 'New chat') chat.title = message.slice(0, 60)
      chat.messages.push({ role: 'user', content: message, created_at: 2000 })
      chat.messages.push({ role: 'assistant', content: `answer to ${message}`, created_at: 2001 })
      return { response: `answer to ${message}`, title: chat.title, messageCount: chat.messages.length }
    },
  }

  return { transport, calls, chats }
}

const seeded = (): FakeChat[] => [
  {
    chat_id: 'c_old',
    title: 'Old chat',
    created_at: 100,
    updated_at: 100,
    message_count: 2,
    messages: [
      { role: 'user', content: 'old question', created_at: 100 },
      { role: 'assistant', content: 'old answer', created_at: 101 },
    ],
  },
  {
    chat_id: 'c_recent',
    title: 'Recent chat',
    created_at: 200,
    updated_at: 200,
    message_count: 2,
    messages: [
      { role: 'user', content: 'recent question', created_at: 200 },
      { role: 'assistant', content: 'recent answer', created_at: 201 },
    ],
  },
]

beforeEach(() => {
  resetAuthState()
  resetChatsForTests()
  setChatTransport(null)
})

test('the list is newest first and belongs to the signed-in account', async () => {
  signInAs('user-a')
  setChatTransport(makeTransport(seeded()).transport)

  await loadChats()

  const state = getChatsState()
  assert.equal(state.status, 'ready')
  assert.deepEqual(
    state.chats.map((chat) => chat.chatId),
    ['c_recent', 'c_old'],
  )
  assert.equal(state.owner, 'user-a')
  assert.equal(state.durable, true)
  // Server seconds became app milliseconds.
  assert.equal(state.chats[0].updatedAt, 200_000)
})

test('opening a chat restores its stored conversation', async () => {
  signInAs('user-a')
  setChatTransport(makeTransport(seeded()).transport)
  await loadChats()

  await openChat('c_old')

  const state = getChatsState()
  assert.equal(state.activeChatId, 'c_old')
  assert.equal(state.activeChat?.title, 'Old chat')
  assert.deepEqual(
    state.activeChat?.messages.map((message) => message.content),
    ['old question', 'old answer'],
  )
  assert.equal(state.activeChat?.messages[0].role, 'user')
})

test('a successful open selects exactly the opened chat', async () => {
  signInAs('user-a')
  setChatTransport(makeTransport(seeded()).transport)
  await loadChats()

  await openChat('c_recent')
  assert.equal(getChatsState().activeChatId, 'c_recent')
  assert.equal(getChatsState().opening, false)
  assert.equal(getChatsState().error, null)

  await openChat('c_old')
  const state = getChatsState()
  assert.equal(state.activeChatId, 'c_old')
  assert.deepEqual(
    state.activeChat?.messages.map((message) => message.content),
    ['old question', 'old answer'],
  )
})

test('a chat that cannot be opened is not left selected', async () => {
  signInAs('user-a')
  const fake = makeTransport(seeded())
  setChatTransport(fake.transport)
  await loadChats()
  await openChat('c_old')
  assert.equal(getChatsState().activeChatId, 'c_old')

  fake.transport.open = async () => {
    throw new Error('That chat was not found.')
  }

  await openChat('c_missing')

  const state = getChatsState()
  // No invalid selection, no half-open transcript, and no endless spinner.
  assert.equal(state.activeChatId, null)
  assert.equal(state.activeChat, null)
  assert.equal(state.opening, false)
  assert.match(String(state.error), /not found/i)
  // A failed open is not a delete: the list is unchanged.
  assert.deepEqual(
    state.chats.map((chat) => chat.chatId),
    ['c_recent', 'c_old'],
  )
})

test('a new chat becomes the open chat and the first turn titles it', async () => {
  signInAs('user-a')
  const fake = makeTransport(seeded())
  setChatTransport(fake.transport)
  await loadChats()

  const id = await createChat()
  assert.equal(id, 'c_new1')
  assert.equal(getChatsState().activeChatId, 'c_new1')
  assert.equal(getChatsState().activeChat?.messages.length, 0)
  // Latest chats first: the new chat heads the list.
  assert.equal(getChatsState().chats[0].chatId, 'c_new1')

  await sendChatMessage('How do I learn Rust?')

  const state = getChatsState()
  assert.equal(state.activeChat?.title, 'How do I learn Rust?')
  assert.deepEqual(
    state.activeChat?.messages.map((message) => message.role),
    ['user', 'assistant'],
  )
  assert.equal(state.sending, false)
})

test('a new chat with no signed-in account says so instead of doing nothing', async () => {
  // No sign-in: the store has no owner, so the request could only be refused.
  // Publishing an error is what stops the button from looking dead.
  const fake = makeTransport(seeded())
  setChatTransport(fake.transport)

  const id = await createChat()

  assert.equal(id, null)
  assert.match(String(getChatsState().error), /sign-in has ended/i)
  assert.equal(getChatsState().activeChatId, null)
})

test('a failed turn is rolled back instead of looking saved', async () => {
  signInAs('user-a')
  const fake = makeTransport(seeded())
  setChatTransport(fake.transport)
  await loadChats()
  await openChat('c_old')

  const workingSend = fake.transport.send
  fake.transport.send = async () => {
    throw new Error('The backend returned 503.')
  }

  try {
    await sendChatMessage('will not be stored')
    assert.fail('the failure should reach the page')
  } catch (error) {
    assert.match(String((error as Error).message), /503/)
  } finally {
    fake.transport.send = workingSend
  }

  const state = getChatsState()
  assert.equal(state.sending, false)
  assert.match(String(state.error), /503/)
  // The optimistic message is gone: it was never stored.
  assert.deepEqual(
    state.activeChat?.messages.map((message) => message.content),
    ['old question', 'old answer'],
  )
})

test('renaming updates the sidebar and the open chat', async () => {
  signInAs('user-a')
  setChatTransport(makeTransport(seeded()).transport)
  await loadChats()
  await openChat('c_recent')

  const ok = await renameChat('c_recent', 'Career switch plan')
  assert.equal(ok, true)

  const state = getChatsState()
  assert.equal(state.activeChat?.title, 'Career switch plan')
  assert.equal(
    state.chats.find((chat) => chat.chatId === 'c_recent')?.title,
    'Career switch plan',
  )
  // A blank title is refused before any request is made.
  assert.equal(await renameChat('c_recent', '   '), false)
})

test('deleting removes exactly one chat and closes it when it was open', async () => {
  signInAs('user-a')
  const fake = makeTransport(seeded())
  setChatTransport(fake.transport)
  await loadChats()
  await openChat('c_recent')

  assert.equal(await deleteChat('c_recent'), true)

  const state = getChatsState()
  assert.deepEqual(
    state.chats.map((chat) => chat.chatId),
    ['c_old'],
  )
  assert.equal(state.activeChatId, null)
  assert.equal(state.activeChat, null)
  // The other chat was never touched.
  assert.equal(fake.chats.has('c_old'), true)
})

test('switching accounts drops the previous account chats before anything is fetched', async () => {
  signInAs('user-a')
  setChatTransport(makeTransport(seeded()).transport)
  await loadChats()
  await openChat('c_recent')
  assert.equal(getChatsState().chats.length, 2)

  // A different Google account signs in on the same browser.
  signInAs('user-b')

  const state = getChatsState()
  assert.equal(state.owner, 'user-b')
  assert.deepEqual(state.chats, [])
  assert.equal(state.activeChatId, null)
  assert.equal(state.activeChat, null)
})

test('signing out clears every chat the browser was showing', async () => {
  signInAs('user-a')
  setChatTransport(makeTransport(seeded()).transport)
  await loadChats()
  await openChat('c_old')

  signOut()

  const state = getChatsState()
  assert.deepEqual(state.chats, [])
  assert.equal(state.activeChatId, null)
  assert.equal(state.activeChat, null)
  assert.equal(state.owner, null)
})

test('a signed-out browser cannot load a chat list', async () => {
  const fake = makeTransport(seeded())
  setChatTransport(fake.transport)

  await loadChats()

  assert.deepEqual(getChatsState().chats, [])
  assert.deepEqual(fake.calls, [])
})

test('chat data is never written to browser storage', () => {
  // Structural: the chat store and the API client must not use storage at all.
  for (const file of ['../src/services/chats.ts', '../src/services/api.ts', '../src/services/auth.ts']) {
    const source = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8')
    for (const api of ['localStorage.', 'sessionStorage.', 'indexedDB.', 'document.cookie']) {
      assert.equal(source.includes(api), false, `${file} must not use ${api}`)
    }
  }
})

test('the one browser-storage value is a sign-in marker, not a credential', () => {
  const source = readFileSync(
    fileURLToPath(new URL('../src/services/sessionMarker.ts', import.meta.url)),
    'utf8',
  )

  // Exactly one key, and exactly one value.
  assert.equal(SESSION_MARKER_KEY, 'careerbuddy.signedInBefore')
  assert.equal(source.includes("setItem(MARKER_KEY, '1')"), true)
  // No token, no id, no identity is ever passed to setItem.
  assert.equal(/setItem\([^)]*token/i.test(source), false)
  assert.equal(/setItem\([^)]*subject/i.test(source), false)
  assert.equal(/setItem\([^)]*session/i.test(source), false)
})
