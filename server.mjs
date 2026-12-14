import {createMobileHandler} from './mobile-api.mjs'
import {healthLines, hasLowItems, findHealthierSwaps, swapLines} from './whatsapp-health.mjs'
import {createServer} from 'node:http'
import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {getCart, InputError} from './intake.mjs'
import {goals, reviewCart, sampleItems} from './domain.mjs'
import {createHealthLookup} from './health.mjs'
import {searchAlternatives} from './webmcp.mjs'
import {createUnofficialBlinkit} from './unofficial-blinkit.mjs'
import {createBlinkitLogin} from './blinkit-login.mjs'

const day = 24 * 60 * 60 * 1000
const sessionPath = /^\/(?:api\/cart|review)\/([a-f0-9]{40})(\/review)?$/
const assetTypes = new Map([['/', 'text/html'], ['/index.html', 'text/html'], ['/styles.css', 'text/css'], ['/app.js', 'text/javascript']])

function send(response, status, body, type = 'application/json') {
  response.writeHead(status, {
    'content-type': type + '; charset=utf-8', 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com"
  })
  response.end(type === 'application/json' ? JSON.stringify(body) : body)
}

async function readBody(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 128 * 1024) throw new InputError('Request is too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function parseBody(body) {
  try { return JSON.parse(body) }
  catch { throw new InputError('Invalid request payload.') }
}

function same(value, expected) {
  const left = Buffer.from(value ?? '')
  const right = Buffer.from(expected ?? '')
  return left.length === right.length && timingSafeEqual(left, right)
}

function reviewOptions(body) {
  const {goal = 'protein', diet = 'any', selections = {}} = body ?? {}
  if (!goals.some(item => item.id === goal) || !['any', 'vegetarian', 'vegan'].includes(diet)) {
    throw new InputError('Choose a supported shopping goal and diet.')
  }
  if (!selections || typeof selections !== 'object' || Array.isArray(selections)) throw new InputError('Invalid pack selection.')
  const entries = Object.entries(selections)
  if (entries.length > 40 || entries.some(([index, id]) => !/^\d{1,2}$/.test(index) || typeof id !== 'string' || id.length > 80)) {
    throw new InputError('Invalid pack selection.')
  }
  return {goal, diet, selections}
}

function configFrom(env) {
  const config = {
    origin: env.PUBLIC_ORIGIN, token: env.WHATSAPP_ACCESS_TOKEN, secret: env.META_APP_SECRET,
    verify: env.WHATSAPP_VERIFY_TOKEN, phoneId: env.WHATSAPP_PHONE_NUMBER_ID, version: env.GRAPH_API_VERSION
  }
  const validOrigin = config.origin && (() => {
    try {
      const url = new URL(config.origin)
      return url.protocol === 'https:' && url.origin === config.origin
    } catch { return false }
  })()
  config.active = Boolean(validOrigin && config.token && config.secret && config.verify &&
    /^\d+$/.test(config.phoneId ?? '') && /^v\d+\.\d+$/.test(config.version ?? ''))
  return config
}

export function createApp({env = process.env, previewRequest = fetch, graphRequest = fetch,
  healthRequest = fetch, labelRequest = fetch, searchCandidates, blinkitBrowser} = {}) {
  const config = configFrom(env)
  const sessions = new Map()
  const events = new Map()
  const conversations = new Map()
  const lookup = env.OPENROUTER_API_KEY
    ? createHealthLookup({key: env.OPENROUTER_API_KEY, provider: 'openrouter',
      model: env.OPENROUTER_HEALTH_MODEL, request: healthRequest, labelRequest})
    : env.OPENAI_API_KEY
      ? createHealthLookup({key: env.OPENAI_API_KEY, model: env.OPENAI_HEALTH_MODEL, request: healthRequest, labelRequest})
      : null
  let activeLookups = 0
  const browser = blinkitBrowser ?? createUnofficialBlinkit()
  const mobile = createMobileHandler({browser, lookup, previewRequest})
  const pendingCarts = new Map()
  const pendingAlternatives = new Map()
  const login = createBlinkitLogin(browser, sendWhatsApp, async owner => {
    const alternative = pendingAlternatives.get(owner)
    if (alternative) {
      pendingAlternatives.delete(owner)
      return showAlternatives(alternative, owner)
    }
    const input = pendingCarts.get(owner)
    if (input) await reply({from: owner, text: {body: input}})
  })
  const search = searchCandidates ?? ((query, to) => {
    if (login.ready(to)) return browser.search(to, query, {includeLabels: true})
      .then(cards => cards.filter(card => card.inStock === true))
    if (!env.CARTWISE_WEBMCP_TESTER_WA_ID || to !== env.CARTWISE_WEBMCP_TESTER_WA_ID) throw Error('unpaired shopper')
    return searchAlternatives(query, {shopperToken: env.CARTWISE_WEBMCP_SHOPPER_TOKEN})
  })

  function prune() {
    const now = Date.now()
    for (const [id, value] of sessions) if (value.expires <= now) sessions.delete(id)
    for (const [id, value] of events) if (value.expires <= now) events.delete(id)
  }

  function makeSession(cart) {
    if (sessions.size >= 1500) throw new InputError('The review service is busy. Please try again later.')
    const id = randomBytes(20).toString('hex')
    const session = {id, cart, options: reviewOptions(), expires: Date.now() + day}
    sessions.set(id, session)
    return session
  }

  function present(session) {
    const {id, cart, options} = session
    return {id, cart, options, health: session.health ?? null,
      review: reviewCart(cart.items, {...options, demo: cart.source === 'demo'})}
  }

  async function sendWhatsApp(to, text, buttonId) {
    const content = buttonId ? {type: 'interactive', interactive: {type: 'button', body: {text},
      action: {buttons: [{type: 'reply', reply: {id: buttonId,
        title: buttonId === 'blinkit_login' ? 'Connect Blinkit' : 'Show healthier swaps'}}]}}}
      : {type: 'text', text: {body: text, preview_url: false}}
    const gateway = await graphRequest(`https://graph.facebook.com/${config.version}/${config.phoneId}/messages`, {
      method: 'POST',
      headers: {authorization: `Bearer ${config.token}`, 'content-type': 'application/json'},
      signal: AbortSignal.timeout(5500),
      body: JSON.stringify({messaging_product: 'whatsapp', to, ...content})
    })
    if (!gateway.ok) {
      const failure = await gateway.json().catch(() => null)
      console.warn('WhatsApp reply rejected', {http: gateway.status, code: Number(failure?.error?.code) || undefined})
      throw new Error('WhatsApp delivery failed.')
    }
    console.info('WhatsApp reply accepted by Meta.')
  }

  async function sendLines(to, lines, buttonId) {
    const chunks = []
    let chunk = ''
    for (const line of lines) {
      if (chunk.length + line.length + 1 > (buttonId ? 1024 : 4096)) {
        chunks.push(chunk)
        chunk = ''
      }
      chunk += (chunk ? '\n' : '') + line
    }
    chunks.push(chunk)
    for (const [index, text] of chunks.entries()) {
      await sendWhatsApp(to, text, index === chunks.length - 1 ? buttonId : undefined)
    }
  }

  async function showAlternatives(session, to) {
    const original = session.health
    if (!hasLowItems(original)) return sendWhatsApp(to, 'No scored items below 50 need a swap.');
    if (!searchCandidates && !login.ready(to)) {
      pendingAlternatives.set(to, session);
      return login.begin(to);
    }
    try {
      const result = await findHealthierSwaps(original, query => search(query, to), lookup);
      session.swaps = result;
      return sendLines(to, swapLines(result, original));
    } catch (error) {
      if (error.code === 'login_required') { pendingAlternatives.set(to, session); return login.begin(to); }
      return sendWhatsApp(to, 'I could not verify healthier swaps at your selected address. Try again shortly.');
    }
  }

  async function reply(message) {
    const to = message.from
    const button = message.interactive?.button_reply?.id
    if (button === 'blinkit_login') return login.begin(to)
    if (typeof button === 'string') {
      const id = /^alternatives:([a-f0-9]{40})$/.exec(button)?.[1]
      const session = sessions.get(id)
      if (!session || session.owner !== to || session.expires <= Date.now()) {
        return sendWhatsApp(to, 'This cart has expired or is unavailable. Send your cart again.')
      }
      return showAlternatives(session, to)
    }
    const input = message.text?.body?.trim()
    if (input && await login.handle(to, input)) return
    if (!input || /^(hi|hello|hey|help|start)[! .]*$/i.test(input)) {
      return sendWhatsApp(to, 'Send your Blinkit cart or paste the product names, one per line.')
    }
    let cart
    try { cart = await getCart(input, previewRequest) }
    catch (error) {
      if (!(error instanceof InputError)) throw error
      return sendWhatsApp(to, error.message)
    }
    const session = makeSession(cart)
    pendingCarts.set(to, input)
    session.owner = to
    const names = cart.items.map(item => '• ' + item.name)
    if (!lookup || activeLookups >= 3) {
      return sendLines(to, ['Cart health score: unavailable. Please try again later.', ...names])
    }
    activeLookups++
    try {
      if (login.ready(to) && cart.sharedCartId && browser.resolveCart) {
        const exactItems = await browser.resolveCart(to, cart.sharedCartId, cart.items[0]?.name);
        if (exactItems) { cart.items = exactItems; cart.names = exactItems.map(item => item.name); cart.count = exactItems.length; }
      }
      let lines = cart.items.map((item, index) => ({...item, index, exactPackRequired: cart.source === 'blinkit'}));
      if (login.ready(to)) lines = (await browser.labels(to, lines)).map(line => ({...line, requireBlinkitLabel: true}));
      session.resolvedItems = lines;
      session.health = await lookup(lines, cart.count)
    } catch (error) {
      if (error.code === 'login_required') return await login.begin(to)
      console.warn('Cart scoring failed', {type: error.name})
      return await sendLines(to, ['Cart health score: unavailable. Please try again later.', ...names])
    } finally {
      activeLookups--
    }
    const health = session.health
    console.info('Cart score result', {score: health.score, rated: health.rated, listed: cart.items.length, reported: cart.count})
    const lines = healthLines(health);
    if (cart.count !== cart.items.length) lines.push('The share preview is incomplete; the full cart average is unavailable.');
    const action = health.score === null && !login.ready(to) ? 'blinkit_login'
      : hasLowItems(health) ? 'alternatives:' + session.id : undefined;
    return sendLines(to, lines, action)
  }

  function handleMessage(message) {
    if (!message || typeof message.id !== 'string' || message.id.length > 250 || !/^\d{6,20}$/.test(message.from ?? '')) return
    if (events.has(message.id)) return events.get(message.id).work
    if (events.size >= 10000) throw new Error('Message queue is full.')
    const previous = conversations.get(message.from) ?? Promise.resolve()
    const work = previous.catch(() => {}).then(() => reply(message)).catch(error => {
      events.delete(message.id)
      throw error
    })
    conversations.set(message.from, work)
    void work.finally(() => {
      if (conversations.get(message.from) === work) conversations.delete(message.from)
    }).catch(() => {})
    events.set(message.id, {work, expires: Date.now() + 7 * day})
    return work
  }

  async function serve(request, response) {
    const url = new URL(request.url, 'http://localhost')
    if (request.method === 'GET' && url.pathname === '/healthz') return send(response, 200, {status:'ok'})
    const {pathname, searchParams} = url
    const {method} = request
    prune()
    if (await mobile(request, response, url, send, readBody)) return
    if (pathname === '/api/demo' && method === 'GET') {
      const items = sampleItems.map(item => ({...item, quantity: item.quantity ?? null}))
      const session = makeSession({names: items.map(item => item.name), items, source: 'demo', count: items.length,
        total: 144, warnings: ['Sample cart. Any sample nutrition figures are illustrative.']})
      return send(response, 200, present(session))
    }
    if (pathname === '/api/cart' && method === 'POST') {
      const body = parseBody(await readBody(request))
      return send(response, 201, present(makeSession(await getCart(body?.input, previewRequest))))
    }
    const route = pathname.match(sessionPath)
    if (route && pathname.startsWith('/api/')) {
      const session = sessions.get(route[1])
      if (!session) return send(response, 404, {error: 'This review has expired or is unavailable. Start a new review.'})
      if (method === 'GET' && !route[2]) return send(response, 200, present(session))
      if (method === 'POST' && route[2]) {
        session.options = reviewOptions(parseBody(await readBody(request)))
        return send(response, 200, present(session))
      }
    }
    if (pathname === '/webhook' && method === 'GET') {
      const valid = config.verify && searchParams.get('hub.mode') === 'subscribe' &&
        same(searchParams.get('hub.verify_token'), config.verify)
      return send(response, valid ? 200 : 403, valid ? searchParams.get('hub.challenge') ?? '' : 'Forbidden', 'text/plain')
    }
    if (pathname === '/webhook' && method === 'POST') {
      if (!config.active) return send(response, 503, {error: 'WhatsApp is not configured.'})
      const body = await readBody(request)
      const signature = 'sha256=' + createHmac('sha256', config.secret).update(body).digest('hex')
      if (!same(request.headers['x-hub-signature-256'], signature)) return send(response, 403, {error: 'Invalid webhook signature.'})
      const payload = parseBody(body)
      const tasks = []
      for (const entry of payload?.entry ?? []) {
        for (const change of entry.changes ?? []) {
          if (change.field !== 'messages' || change.value?.metadata?.phone_number_id !== config.phoneId) continue
          if (change.value.messages?.length) console.info('WhatsApp inbound messages:', change.value.messages.length)
          for (const status of change.value.statuses ?? []) {
            if (['sent', 'delivered', 'read', 'failed'].includes(status.status)) {
              console.info('WhatsApp delivery status', {status: status.status,
                codes: (status.errors ?? []).map(error => Number(error.code)).filter(Number.isInteger)})
            }
          }
          for (const message of change.value.messages ?? []) tasks.push(handleMessage(message))
        }
      }
      void Promise.allSettled(tasks).then(results => {
        if (results.some(result => result.status === 'rejected')) console.warn('A WhatsApp reply failed.')
      })
      return send(response, 200, {received: true})
    }
    const assetPath = route && pathname.startsWith('/review/') && !route[2] ? '/' : pathname
    if (method === 'GET' && assetTypes.has(assetPath)) {
      const name = assetPath === '/' ? 'index.html' : assetPath.slice(1)
      const asset = await readFile(new URL('./public/' + name, import.meta.url))
      return send(response, 200, asset, assetTypes.get(assetPath))
    }
    return send(response, 404, {error: 'Page not found.'})
  }

  return createServer((request, response) => {
    serve(request, response).catch(error => {
      if (error instanceof InputError) return send(response, 400, {error: error.message})
      console.error('Cartwise request failed:', error.name)
      if (!response.headersSent) send(response, 502, {error: 'Something went wrong. Please try again.'})
    })
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 8787)
  const host = process.env.HOST ?? '127.0.0.1'
  createApp().listen(port, host, () => console.log(`Cartwise is listening on http://${host}:${port}`))
}
