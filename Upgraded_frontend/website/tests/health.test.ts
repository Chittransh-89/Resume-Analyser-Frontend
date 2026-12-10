/**
 * The backend badge's rule: two answers, no in-between.
 *
 * The old rule returned "Starting up" while `brain_loaded` was false and "Not
 * ready" for a shape it did not recognise, so a working backend could show a
 * warning and then flip to red. These tests pin the current contract: this API's
 * own payload with `status: "online"` is online, everything else is offline.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { interpretHealth } from '../src/services/health.ts'

const online = {
  status: 'online',
  name: 'CareerBuddy AI',
  brain_loaded: false,
  provider_configured: true,
  provider_reachable: null,
}

test('a backend that answers with its own shape is online', () => {
  assert.equal(interpretHealth(online), 'online')
})

test('a model that has not loaded yet does not make the backend offline', () => {
  // `brain_loaded` false describes a warm-up, not an outage: the API answers.
  assert.equal(interpretHealth({ ...online, brain_loaded: false }), 'online')
  assert.equal(interpretHealth({ ...online, brain_loaded: true }), 'online')
})

test('anything that is not this backend is offline', () => {
  assert.equal(interpretHealth(null), 'offline')
  assert.equal(interpretHealth('ok'), 'offline')
  assert.equal(interpretHealth({}), 'offline')
  // Another service on the same port: no `name`, or a different status.
  assert.equal(interpretHealth({ status: 'online' }), 'offline')
  assert.equal(interpretHealth({ name: '   ', status: 'online' }), 'offline')
  assert.equal(interpretHealth({ ...online, status: 'starting' }), 'offline')
  assert.equal(interpretHealth({ ...online, status: 'online', name: 42 }), 'offline')
})
