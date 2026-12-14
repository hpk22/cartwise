import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createBlinkitLogin} from './blinkit-login.mjs'

test('a location prerequisite asks in WhatsApp and resumes phone entry after selection', async () => {
  const sent = []
  const selected = []
  const login = createBlinkitLogin({
    prepareLogin: async () => {
      if (selected.length) return {state: 'login_ready'}
      throw Object.assign(new Error('location'), {code: 'location_required'})
    },
    startLogin: async () => {throw Object.assign(new Error('location'), {code: 'location_required'})},
    findLocations: async (_owner, query) => {
      assert.equal(query, 'Test area')
      return ['Test area, Test city']
    },
    selectLocation: async (owner, index) => selected.push([owner, index]),
    close: async () => {}
  }, async (_owner, text) => sent.push(text), async () => {})
  await login.begin('owner')
  assert.match(sent.at(-1), /PIN code/)
  await login.handle('owner', 'Test area')
  assert.match(sent.at(-1), /1. Test area/)
  await login.handle('owner', '2')
  assert.deepEqual(selected, [])
  await login.handle('owner', '1')
  assert.deepEqual(selected, [['owner', 0]])
  assert.match(sent.at(-1), /mobile number/)
})

test('login isolates senders, checks OTP, selects an address and resumes once', async () => {
  const sent = []
  const resumed = []
  const chosen = []
  const login = createBlinkitLogin({
    prepareLogin: async () => ({state: 'login_ready'}),
    startLogin: async () => ({state: 'otp_sent'}),
    submitOtp: async (_owner, code) => ({state: code === '123456' ? 'logged_in' : 'otp_rejected'}),
    addresses: async () => [{id: 'home-1', label: 'Home', details: 'Test address'}],
    chooseAddress: async (owner, id) => { chosen.push([owner, id]); return {state: 'address_selected'} },
    close: async () => {}
  }, async (owner, text) => sent.push([owner, text]), async owner => resumed.push(owner))
  await login.begin('alice')
  assert.equal(await login.handle('bob', '123456'), false)
  await login.handle('alice', '9876543210')
  await login.handle('alice', '000000')
  assert.equal(login.ready('alice'), false)
  await login.handle('alice', '123456')
  await login.handle('alice', '2')
  assert.deepEqual(chosen, [])
  await login.handle('alice', '1')
  assert.deepEqual(chosen, [['alice', 'home-1']])
  assert.deepEqual(resumed, ['alice'])
  assert.equal(login.ready('alice'), true)
  assert.ok(sent.every(([owner, text]) => owner === 'alice' && !/123456|9876543210/.test(text)))
  await login.handle('alice', 'CANCEL')
  assert.equal(login.ready('alice'), false)
})
