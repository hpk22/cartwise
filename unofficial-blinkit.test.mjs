import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createUnofficialBlinkit } from './unofficial-blinkit.mjs';

const milk = { id: '176', name: 'Taaza Milk', variant: '1 L', url: null, inStock: true };
const label = { id: '176', name: 'Taaza Milk', pack: '1000 mL', ingredients: 'Toned milk',
  nutrition: 'Energy 58 kcal per 100 mL', sourceUrl: 'https://blinkit.com/prn/product/prid/176' };

function fixture(options = {}) {
  let opened = 0;
  const app = createUnofficialBlinkit({
    now: options.now,
    open: async () => ({
      close: async () => {},
      openSession: async () => {
        opened++;
        const suffix = opened;
        return {
          async startLogin() { return { state: 'otp_sent', expiresIn: 300 }; },
          async submitOtp(value) { return { state: value === '1234' ? 'logged_in' : 'otp_rejected' }; },
          async addresses() { return [{ id: 'address-' + suffix, label: 'Home', details: 'Test ' + suffix }]; },
          async chooseAddress(id) {
            assert.equal(id, 'address-' + suffix);
            return { state: 'address_selected', id };
          },
          async search() { return options.hits ?? [milk]; },
          async productLabel() { return options.label ?? label; },
          close: async () => {},
        };
      },
    }),
  });
  return { ...app, count: () => opened };
}

test('lookup follows sign in and requires independently chosen delivery contexts', async () => {
  const adapter = fixture();
  try {
    await assert.rejects(adapter.search('owner-a', 'Milk'), { code: 'login_required' });
    await adapter.startLogin('owner-a', '+91 9876543210');
    assert.equal((await adapter.submitOtp('owner-a', '0000')).state, 'otp_rejected');
    assert.equal((await adapter.submitOtp('owner-a', '1234')).state, 'logged_in');
    await assert.rejects(adapter.search('owner-a', 'Milk'), { code: 'address_required' });
    const [first] = await adapter.addresses('owner-a');
    await adapter.chooseAddress('owner-a', first.id);
    assert.deepEqual(await adapter.search('owner-a', 'Milk'), [{ ...milk, label, url: label.sourceUrl }]);
    await adapter.startLogin('owner-b', '9876543210');
    await adapter.submitOtp('owner-b', '1234');
    const [second] = await adapter.addresses('owner-b');
    assert.notEqual(first.id, second.id);
    await assert.rejects(adapter.search('owner-b', 'Milk'), { code: 'address_required' });
    assert.equal(adapter.count(), 2);
  } finally { await adapter.close(); }
});

test('OTP limits stop repeated incorrect attempts, and disconnect closes that owner only', async () => {
  const adapter = fixture();
  try {
    await assert.rejects(adapter.startLogin('owner-a', '1234'), { code: 'phone_format' });
    await adapter.startLogin('owner-a', '9876543210');
    await adapter.startLogin('owner-b', '9876543210');
    for (let i = 0; i < 4; i++) await adapter.submitOtp('owner-a', '0000');
    await assert.rejects(adapter.submitOtp('owner-a', '1234'), { code: 'otp_attempt_limit' });
    await adapter.close('owner-a');
    await assert.rejects(adapter.submitOtp('owner-a', '1234'), { code: 'login_required' });
    assert.equal((await adapter.submitOtp('owner-b', '1234')).state, 'logged_in');
  } finally { await adapter.close(); }
});

test('labels apply only by exact product identity and preserve all unresolved lines', async () => {
  const adapter = fixture({
    hits: [milk, { ...milk, id: '177', variant: '500 mL' }],
  });
  try {
    const owner = 'owner-a';
    await adapter.startLogin(owner, '9876543210');
    await adapter.submitOtp(owner, '1234');
    const [home] = await adapter.addresses(owner);
    await adapter.chooseAddress(owner, home.id);
    const byPack = { name: 'Taaza Milk 1 L', quantity: 3 };
    const noPack = { name: 'Taaza Milk' };
    const wrongId = { name: 'Taaza Milk', variant: '1 L', productId: '199' };
    const unknown = { name: 'Something else' };
    assert.deepEqual(await adapter.labels(owner, [byPack, noPack, wrongId, unknown]), [
      { ...byPack, productId: '176', variant: '1000 mL', label }, { ...noPack, candidates: [
        { id: '176', name: 'Taaza Milk', variant: '1 L' },
        { id: '177', name: 'Taaza Milk', variant: '500 mL' },
      ] }, wrongId, unknown,
    ]);
  } finally { await adapter.close(); }
});

test('a single known offering can resolve a name-only preview, with pack uncertainty preserved', async () => {
  for (const hasVariants of [true, false]) {
    const adapter = fixture({ hits: [{ ...milk, hasVariants }] });
    try {
      const owner = 'owner-a';
      await adapter.startLogin(owner, '9876543210');
      await adapter.submitOtp(owner, '1234');
      const [home] = await adapter.addresses(owner);
      await adapter.chooseAddress(owner, home.id);
      const [line] = await adapter.labels(owner, [{ name: 'Taaza Milk' }]);
      assert.equal(Boolean(line.label), !hasVariants);
      assert.equal(Boolean(line.candidates), hasVariants);
    } finally { await adapter.close(); }
  }
});

