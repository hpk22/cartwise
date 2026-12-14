import { timingSafeEqual } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const storefront = 'https://blinkit.com';
const connectionTimeout = 3_000;
const toolTimeout = 6_000;

export class WebMcpUnavailableError extends Error {
  constructor(message, cause) {
    super(message, { cause });
    this.name = 'WebMcpUnavailableError';
  }
}

function unavailable(message, cause) {
  return new WebMcpUnavailableError(message, cause);
}

function verifyPairing(environment, shopperToken) {
  const expected = environment.CARTWISE_WEBMCP_SHOPPER_TOKEN;
  if (typeof expected !== 'string' || expected.length < 24 || typeof shopperToken !== 'string') {
    throw unavailable('Live stock is available only for a paired Blinkit tester.');
  }
  const left = Buffer.from(expected);
  const right = Buffer.from(shopperToken);
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    throw unavailable('Live stock is available only for a paired Blinkit tester.');
  }
  const port = Number(environment.CARTWISE_WEBMCP_PORT);
  const target = environment.CARTWISE_WEBMCP_TARGET_ID;
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[a-fA-F0-9]{32}$/.test(target ?? '')) {
    throw unavailable('The paired local Blinkit browser tab is not configured.');
  }
  return { port, target };
}

class BrowserTools {
  #socket;
  #events = new EventEmitter();
  #replies = new Map();
  #sequence = 0;
  #state = 'connecting';
  #tools = new Map();
  #outcomes = new Map();
  #frame;

  constructor(url) {
    this.#socket = new WebSocket(url);
    this.#socket.addEventListener('open', () => {
      this.#state = 'open';
      this.#events.emit('change');
    });
    this.#socket.addEventListener('message', ({ data }) => {
      try {
        this.#receive(JSON.parse(data));
      } catch {
        this.close();
      }
    });
    this.#socket.addEventListener('close', () => this.close());
    this.#socket.addEventListener('error', () => this.close());
  }

  #receive(packet) {
    if (typeof packet.id === 'number') {
      this.#replies.set(packet.id, packet);
    } else if (packet.method === 'WebMCP.toolsAdded') {
      for (const tool of packet.params.tools) {
        this.#tools.set(tool.frameId + '/' + tool.name, tool);
      }
    } else if (packet.method === 'WebMCP.toolsRemoved') {
      for (const tool of packet.params.tools) {
        const key = tool.frameId + '/' + tool.name;
        if (!tool.toolId || this.#tools.get(key)?.toolId === tool.toolId) this.#tools.delete(key);
      }
    } else if (packet.method === 'WebMCP.toolResponded' && this.#outcomes.size < 20) {
      this.#outcomes.set(packet.params.invocationId, packet.params);
    }
    this.#events.emit('change');
  }

  async #wait(read, timeout, message) {
    const signal = AbortSignal.timeout(timeout);
    try {
      while (this.#state !== 'closed') {
        const value = read();
        if (value !== undefined) return value;
        await once(this.#events, 'change', { signal });
      }
    } catch (error) {
      throw unavailable(message, error);
    }
    throw unavailable(message);
  }

  async #command(method, params = {}) {
    const id = ++this.#sequence;
    this.#socket.send(JSON.stringify({ id, method, params }));
    const packet = await this.#wait(() => this.#replies.get(id), connectionTimeout, 'Blinkit browser did not respond.');
    this.#replies.delete(id);
    if (packet.error) throw unavailable('Chrome could not run the requested Blinkit browser operation.');
    return packet.result;
  }

  async start() {
    await this.#wait(() => this.#state === 'open' ? true : undefined, connectionTimeout, 'Could not reach the paired Blinkit tab.');
    const page = await this.#command('Page.getFrameTree');
    const frame = page?.frameTree?.frame;
    if (frame?.securityOrigin !== storefront || typeof frame.id !== 'string') {
      throw unavailable('The paired tab is outside the Blinkit storefront.');
    }
    this.#frame = frame.id;
    await this.#command('WebMCP.enable');
  }

  async call(name, input) {
    const key = this.#frame + '/' + name;
    const tool = await this.#wait(() => this.#tools.get(key), toolTimeout, 'Blinkit did not register its shopping tools in this tab.');
    if (tool.annotations?.consequential === true || tool.annotations?.readOnly === false) {
      throw unavailable('The Blinkit tool is unavailable for read-only stock lookup.');
    }
    const selector = tool.toolId ? { toolId: tool.toolId } : { toolName: tool.name };
    const result = await this.#command('WebMCP.invokeTool', { frameId: this.#frame, ...selector, input });
    if (typeof result?.invocationId !== 'string') throw unavailable('Blinkit did not start the stock check.');
    let response;
    try {
      response = await this.#wait(() => this.#outcomes.get(result.invocationId), toolTimeout, 'Blinkit did not finish the stock check.');
    } catch (error) {
      if (this.#state === 'open') {
        await this.#command('WebMCP.cancelInvocation', { invocationId: result.invocationId }).catch(() => {});
      }
      throw error;
    }
    this.#outcomes.delete(result.invocationId);
    if (response.status !== 'Completed') throw unavailable('Blinkit could not finish the stock check.');
    return decode(response.output);
  }

  close() {
    if (this.#state === 'closed') return;
    this.#state = 'closed';
    this.#events.emit('change');
    this.#socket.close();
  }
}

function decode(output) {
  let value = output;
  for (let depth = 0; depth < 3; depth++) {
    if (typeof value === 'string') {
      try { value = JSON.parse(value); }
      catch { throw unavailable('Blinkit returned an unreadable stock response.'); }
    } else if (value?.content?.length === 1 && value.content[0]?.type === 'text') {
      value = value.content[0].text;
    } else {
      return value;
    }
  }
  throw unavailable('Blinkit returned an unreadable stock response.');
}

function committed(response) {
  const kind = response?.session?.login?.kind;
  return response?.ok === true && response.session?.tier === 'ordering'
    && typeof kind === 'string' && kind.length > 0 && kind !== 'anonymous';
}

function addressKey(session) {
  return session.addressId ?? session.address_id ?? session.location?.addressId
    ?? session.deliveryAddress?.id ?? session.address?.id ?? null;
}

function verifiedCards(result) {
  const cards = Array.isArray(result) ? result : result?.cards ?? result?.products ?? result?.items;
  if (!Array.isArray(cards) || cards.some(card => typeof card?.inStock !== 'boolean')) {
    throw unavailable('Blinkit did not return verifiable stock information.');
  }
  const available = cards.filter(card => card.inStock);
  if (available.some(card => typeof card.name !== 'string' || !card.name.trim()
    || typeof card.unit !== 'string' || !card.unit.trim())) {
    throw unavailable('Blinkit did not identify the in-stock product variants.');
  }
  return available.map(card => ({
    name: card.name.trim().slice(0, 200),
    variant: card.unit.trim().slice(0, 80),
  }));
}

async function callReadOnly(browser, name, input) {
  let response = await browser.call(name, input);
  const wait = response?.error?.retryAfterMs ?? response?.retryAfterMs;
  if (response?.error?.code === 'rate_limited' && Number.isInteger(wait) && wait >= 0 && wait <= 2_000) {
    await delay(wait);
    response = await browser.call(name, input);
  }
  return response;
}

async function connectBrowser({ port, target }) {
  const origin = 'http://127.0.0.1:' + port;
  const response = await fetch(origin + '/json/list', { redirect: 'error', signal: AbortSignal.timeout(connectionTimeout) });
  if (!response.ok) throw unavailable('Chrome did not list the paired Blinkit tab.');
  const tabs = await response.json();
  const tab = Array.isArray(tabs) && tabs.find(item => item.id === target && item.type === 'page');
  const debugPath = '/devtools/page/' + target;
  const expectedSocket = 'ws://127.0.0.1:' + port + debugPath;
  if (!tab?.url || new URL(tab.url).origin !== storefront || tab.webSocketDebuggerUrl !== expectedSocket) {
    throw unavailable('The paired tab is unavailable or is no longer on Blinkit.');
  }
  const browser = new BrowserTools(expectedSocket);
  try {
    await browser.start();
    return browser;
  } catch (error) {
    browser.close();
    throw error;
  }
}

export function createAvailabilitySearch({ environment = process.env, connect = connectBrowser } = {}) {
  let sequence = Promise.resolve();
  return async function searchAlternatives(query, { shopperToken } = {}) {
    const binding = verifyPairing(environment, shopperToken);
    if (typeof query !== 'string' || !query.trim() || query.trim().length > 120) {
      throw unavailable('Enter a product name of 1 to 120 characters to check stock.');
    }
    const run = sequence.then(async () => {
      let browser;
      try {
        browser = await connect(binding);
        const before = await callReadOnly(browser, 'get_session', {});
        if (!committed(before)) throw unavailable('Choose and confirm your delivery address in the paired Blinkit tab first.');
        const result = await callReadOnly(browser, 'search_products', { query: query.trim(), limit: 12 });
        if (!committed(result) || addressKey(result.session) !== addressKey(before.session)) {
          throw unavailable('Stock could not be verified for the confirmed Blinkit address.');
        }
        return verifiedCards(result.result);
      } catch (error) {
        if (error instanceof WebMcpUnavailableError) throw error;
        throw unavailable('Could not reach the paired Blinkit browser for stock verification.', error);
      } finally {
        browser?.close();
      }
    });
    sequence = run.catch(() => {});
    return run;
  };
}

export const searchAlternatives = createAvailabilitySearch();
