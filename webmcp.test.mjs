import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAvailabilitySearch, WebMcpUnavailableError } from './webmcp.mjs';

const shopperToken = 'private paired tester credential';
const environment = {
  CARTWISE_WEBMCP_PORT: '9226',
  CARTWISE_WEBMCP_TARGET_ID: 'A'.repeat(32),
  CARTWISE_WEBMCP_SHOPPER_TOKEN: shopperToken,
};
const session = { tier: 'ordering', login: { kind: 'logged_in' }, addressId: 'test address' };
const withCards = cards => ({ ok: true, session, result: { cards } });

function setup(responses) {
  const commands = [];
  let closed = 0;
  const search = createAvailabilitySearch({
    environment,
    connect: async binding => {
      assert.equal(binding.port, 9226);
      assert.equal(binding.target, 'A'.repeat(32));
      return {
        async call(name, input) {
          commands.push({ name, input });
          return responses.shift();
        },
        close() { closed++; },
      };
    },
  });
  return { search, commands, connectionsClosed: () => closed };
}

test('live search is gated to the specific paired tester before connecting', async () => {
  const { search, commands } = setup([]);
  await assert.rejects(search('milk'), WebMcpUnavailableError);
  await assert.rejects(search('milk', { shopperToken: 'wrong token' }), WebMcpUnavailableError);
  assert.deepEqual(commands, []);
});

test('only committed Blinkit sessions can search and only retained in-stock variants are returned', async () => {
  const { search, commands, connectionsClosed } = setup([
    { ok: true, session },
    withCards([
      { name: ' Milk carton ', unit: ' 1 L ', inStock: true, handle: 'opaque' },
      { name: 'Milk pouch', unit: '500 mL', inStock: false },
    ]),
  ]);
  assert.deepEqual(await search(' milk ', { shopperToken }), [{ name: 'Milk carton', variant: '1 L' }]);
  assert.deepEqual(commands, [
    { name: 'get_session', input: {} },
    { name: 'search_products', input: { query: 'milk', limit: 12 } },
  ]);
  assert.equal(connectionsClosed(), 1);
});

test('anonymous and indicative locations are rejected before invoking product search', async () => {
  for (const rejected of [{ ...session, tier: 'exploring' }, { ...session, login: { kind: 'anonymous' } }]) {
    const { search, commands, connectionsClosed } = setup([{ ok: true, session: rejected }]);
    await assert.rejects(search('milk', { shopperToken }), /confirm your delivery address/);
    assert.equal(commands.length, 1);
    assert.equal(connectionsClosed(), 1);
  }
});

test('a changed delivery address or missing stock marks never passes as live availability', async () => {
  const card = { name: 'Milk', unit: '1 L', inStock: true };
  const changed = { ...withCards([card]), session: { ...session, addressId: 'other' } };
  const { search } = setup([{ ok: true, session }, changed]);
  await assert.rejects(search('milk', { shopperToken }), /confirmed Blinkit address/);
  const { search: missing } = setup([{ ok: true, session }, withCards([{ name: 'Milk' }])]);
  await assert.rejects(missing('milk', { shopperToken }), /verifiable stock/);
});

test('an explicit out-of-stock result produces an empty candidate list', async () => {
  const { search } = setup([{ ok: true, session }, withCards([
    { name: 'Milk', unit: '1 L', inStock: false },
  ])]);
  assert.deepEqual(await search('milk', { shopperToken }), []);
});

test('simultaneous paired requests do not overlap calls in the same tab', async () => {
  const outOfStock = withCards([{ name: 'Milk', unit: '1 L', inStock: false }]);
  const { search, commands } = setup([
    { ok: true, session }, outOfStock, { ok: true, session }, outOfStock,
  ]);
  await Promise.all([search('milk', { shopperToken }), search('tofu', { shopperToken })]);
  assert.deepEqual(commands.map(command => command.name), [
    'get_session', 'search_products', 'get_session', 'search_products',
  ]);
});
