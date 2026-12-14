import assert from 'node:assert/strict'
import {createHmac} from 'node:crypto'
import {once} from 'node:events'
import {test} from 'node:test'
import {getCart, parsePreview} from './intake.mjs'
import {createApp} from './server.mjs'
import {resolveHarProducts} from './har-products.mjs'
import {matchFoodLabel} from './labels.mjs'
import {createLabelLookup} from './labels.mjs'
import {extractBlinkitLabel, matchBlinkitLabel, readBlinkitLabels} from './blinkit-labels.mjs'
import {interpretLabelScores} from './health.mjs'

const example = 'https://link.blinkit.com/bln/sample123'
const preview = `<meta content='3 items in cart' property='og:title'>
<meta property="og:description" content="Amul Taaza Toned Milk, Amul Moti Toned Milk (90 Days Shelf Life), Amul Taaza Homogenised Toned Milk">`
const stub = async () => new Response(preview, {headers: {'content-type': 'text/html'}})

test('Blinkit product pages supply the exact label and preserve the nutrition basis', async () => {
  const seo = {id: 12345, product_name: 'Example Cocoa Cup', attributes: [
    {name: 'Unit', attribute_name: 'Unit (with options)', value: '100 ml'},
    {name: 'Ingredients', value: 'Milk, cocoa'},
    {name: 'Nutrition Information', value: 'Per 100 ml: protein 3 g'}
  ]}
  const detail = {tracking: {le_meta: {custom_data: {seo}}}}
  const label = extractBlinkitLabel(detail, '12345')
  assert.equal(extractBlinkitLabel(detail, '54321'), null)
  assert.equal(matchBlinkitLabel({name: seo.product_name, variant: '500 ml'}, [label]), null)
  const urls = []
  const lookup = createLabelLookup({request: async url => {
    urls.push(url.href)
    return Response.json(detail)
  }})
  const result = await lookup({name: seo.product_name, match: {id: '12345', variant: '100 mL'}})
  assert.equal(result.label.nutrition, 'Per 100 ml: protein 3 g')
  assert.deepEqual(urls, [label.sourceUrl])
})

test('Paper Boat shorthand scores the verified formulation without guessing a pack', async () => {
  const name = 'Paper Boat Zero Sugar Mint Mojito'
  const records = await readBlinkitLabels()
  const drink = matchBlinkitLabel({name}, records)
  assert.equal(drink.pack, null)
  assert.equal(drink.id, undefined)
  assert.match(drink.ingredients, /erythritol/i)
  assert.equal(matchBlinkitLabel({name: name + ' 2 × 600 mL'}, records).id, '612519')
  assert.equal(matchBlinkitLabel({name: name + ' 300 mL'}, records), null)
  const changed = records.map(record => record.id === '612519' ? {...record, nutrition: 'Different'} : record)
  assert.equal(matchBlinkitLabel({name}, changed), null)
})

test('label matching rejects ambiguous barcodes and the wrong pack, and applies scores only to verified labels', () => {
  const line = {name: 'Test Dairy Milk', match: {variant: '500 mL'}}
  const item = {product_name: 'Test Dairy Milk', quantity: '500 ml', ingredients_text: 'Milk', code: '1234567890123'}
  const wrongPack = {...item, quantity: '1 L', code: '1234567890124'}
  assert.equal(matchFoodLabel(line, [wrongPack]), null)
  assert.equal(matchFoodLabel(line, [item, {...item, code: '1234567890125'}]), null)
  const label = matchFoodLabel(line, [item, wrongPack])
  assert.equal(label.barcode, item.code)
  const items = [0, 1, 2].map(index => ({index, score: 72, reason: 'Label evidence.'}))
  const output = [{type: 'message', content: [{type: 'output_text', text: JSON.stringify({items})}]}]
  const products = [{index: 0, name: line.name, status: 'found', label},
    {index: 1, name: 'Unmatched', status: 'missing'}, {index: 2, name: 'Example ORS', status: 'excluded'}]
  const result = interpretLabelScores({output}, products, 5)
  assert.equal(result.score, 72)
  assert.equal(result.rated, 1)
  assert.equal(result.previewCount, 5)
  assert.deepEqual(result.items.map(item => item.score), [72, null, null])
})

const whatsappEnv = {
  PUBLIC_ORIGIN: 'https://review.example',
  META_APP_SECRET: 'synthetic-secret',
  WHATSAPP_VERIFY_TOKEN: 'verify-test',
  WHATSAPP_PHONE_NUMBER_ID: '999999',
  WHATSAPP_ACCESS_TOKEN: 'test-token',
  GRAPH_API_VERSION: 'v27.0'
}
const owner = '910000000001'
const otherCustomer = '910000000002'

function sharedPreview(names, count = names.length) {
  return async () => new Response(
    '<meta property="og:title" content="' + count + ' items in cart">' +
    '<meta property="og:description" content="' + names.join(', ') + '">',
    {headers: {'content-type': 'text/html'}}
  )
}

async function waitForMessage(outbound, index, recipient) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const messages = recipient ? outbound.filter(message => message.to === recipient) : outbound
    if (messages[index]) return messages[index]
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('Expected WhatsApp reply did not arrive.')
}

function messageBody(outbound) {
  return outbound.interactive?.body?.text ?? outbound.text?.body
}

function alternativeButtons(outbound) {
  return outbound.interactive?.action?.buttons ?? []
}

function mockNutrition(fixtures) {
  const labelRequest = async url => {
    assert.equal(url.hostname, 'search.openfoodfacts.org')
    const searched = url.searchParams.get('q')
    return Response.json({hits: fixtures.flatMap(({name, pack = '100 g'}, index) =>
      name.toLowerCase() === searched ? [{
        code: String(1234567890000 + index), product_name: name, quantity: pack,
        ingredients_text: 'Oats, sugar', nutriments: {sugars_100g: 4}
      }] : []
    )})
  }
  const healthRequest = async (url, request) => {
    const payload = JSON.parse(request.body)
    assert.equal(url, 'https://openrouter.ai/api/v1/responses')
    assert.equal(payload.model, 'openai/gpt-5-mini')
    assert.equal(request.headers.authorization, 'Bearer synthetic-router-key')
    assert.equal(payload.tools, undefined)
    const {labels} = JSON.parse(payload.input)
    const items = labels.map(({index, name, ingredients}) => {
      assert.equal(ingredients, 'Oats, sugar')
      const fixture = fixtures.find(product => product.name === name)
      assert.ok(fixture, 'Only products with supplied label data reach the scorer.')
      return {index, score: fixture.score, reason: 'Label data confirmed.',
        alternativeQuery: fixture.alternativeQuery}
    })
    return Response.json({status: 'completed',
      output: [{type: 'message', content: [{type: 'output_text', text: JSON.stringify({items})}]}]})
  }
  return {labelRequest, healthRequest}
}

async function whatsappApp(t, options = {}) {
  const env = {...whatsappEnv, ...options.env}
  const outbound = []
  const server = createApp({
    ...options, env,
    graphRequest: async (_url, request) => {
      outbound.push(JSON.parse(request.body))
      return Response.json({})
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const base = 'http://127.0.0.1:' + server.address().port
  const inbound = (message, {signature} = {}) => {
    const body = JSON.stringify({entry: [{changes: [{field: 'messages', value: {
      metadata: {phone_number_id: env.WHATSAPP_PHONE_NUMBER_ID}, messages: [message]
    }}]}]})
    signature ??= 'sha256=' + createHmac('sha256', env.META_APP_SECRET).update(body).digest('hex')
    return fetch(base + '/webhook', {method: 'POST', headers: {'x-hub-signature-256': signature}, body})
  }
  return {base, inbound, outbound}
}

const healthEnv = {OPENAI_API_KEY: 'synthetic-key', OPENROUTER_API_KEY: 'synthetic-router-key'}
const cartMessage = (id, body = example) => ({id, from: owner, type: 'text', text: {body}})
const buttonReply = (id, from, buttonId) => ({id, from, type: 'interactive', interactive: {
  type: 'button_reply', button_reply: {id: buttonId, title: 'Find alternatives'}
}})

test('WhatsApp replies once with all product names, a complete grocery score, and exclusions', async t => {
  const snack = 'Example Sweet Oat Bar'
  const cereal = 'Example Oat Cereal'
  const excluded = 'Example ORS'
  const suggestions = 'Example Better Oat Bar'
  const searchCalls = []
  const {inbound, outbound} = await whatsappApp(t, {
    env: healthEnv,
    previewRequest: sharedPreview([snack, cereal, excluded]),
    ...mockNutrition([
      {name: snack, score: 30, alternativeQuery: 'lower sugar oat bar'},
      {name: cereal, score: 68},
      {name: suggestions, score: 82}
    ]),
    searchCandidates: async (query, to) => {
      searchCalls.push([query, to])
      return [{id:'555', name: suggestions, variant: '100 g', inStock:true, label:{pack:'100 g',ingredients:'Oats, sugar',nutrition:{sugars_100g:4},sourceUrl:'https://blinkit.com/prn/product/prid/555'}}]
    }
  })
  const input = cartMessage('health-complete-1')
  const callbacks = await Promise.all([inbound(input), inbound(input)])
  assert.deepEqual(callbacks.map(response => response.status), [200, 200])
  const reply = await waitForMessage(outbound, 0)
  assert.equal(reply.to, owner)
  const body = messageBody(reply)
  for (const name of [snack, cereal, excluded]) assert.ok(body.includes(name))
  assert.match(body, /cart health score:\s*49\/100/i)
  assert.match(body, /excluded from grocery scoring/i)
  assert.doesNotMatch(body, /https?:\/\//i)
  assert.equal(outbound.length, 1)
  assert.deepEqual(searchCalls, [])
  assert.equal(alternativeButtons(reply).length, 1)
  const alternativeAction = alternativeButtons(reply)[0].reply.id
  assert.match(alternativeAction, /^alternatives:[a-f0-9]{40}$/)

  const foreign = await inbound(buttonReply('health-foreign-click', otherCustomer, alternativeAction))
  assert.equal(foreign.status, 200)
  const success = await inbound(buttonReply('health-owner-click', owner, alternativeAction))
  assert.equal(success.status, 200)
  const alternative = await waitForMessage(outbound, 1, owner)
  assert.equal(alternative.to, owner)
  assert.deepEqual(searchCalls, [['lower sugar oat bar', owner]])
  assert.match(messageBody(alternative), /Example Better Oat Bar/)
  assert.match(messageBody(alternative), /projected cart score:\s*75\/100/i)
  assert.match(messageBody(alternative), /https:\/\/blinkit.com\/prn\/product\/prid\/555/)
  assert.ok(outbound.filter(message => message.to === otherCustomer).every(message =>
    !messageBody(message).includes(suggestions)))
})

test('WhatsApp omits the alternative button at exactly 50', async t => {
  const name = 'Example Oat Cereal'
  const {inbound, outbound} = await whatsappApp(t, {
    env: healthEnv, previewRequest: sharedPreview([name]),
    ...mockNutrition([{name, score: 50}])
  })
  assert.equal((await inbound(cartMessage('health-boundary-1'))).status, 200)
  const reply = await waitForMessage(outbound, 0)
  assert.match(messageBody(reply), /cart health score:\s*50\/100/i)
  assert.deepEqual(alternativeButtons(reply), [])
  assert.equal(outbound.length, 1)
})

test('WhatsApp login resumes the saved cart with browser ingredients', async t => {
  const name = 'Example Browser Snack'
  const calls = []
  const nutrition = mockNutrition([{name, score: 40}])
  const {inbound, outbound} = await whatsappApp(t, {
    env: healthEnv, previewRequest: sharedPreview([name]), ...nutrition,
    labelRequest: async () => Response.json({hits: []}),
    blinkitBrowser: {
      prepareLogin: async () => ({state: 'login_ready'}),
      startLogin: async who => {calls.push(who); return {state: 'otp_sent'}},
      submitOtp: async () => ({state: 'logged_in'}),
      addresses: async () => [{id: 'address1', label: 'Home'}],
      chooseAddress: async () => ({state: 'address_selected'}),
      labels: async (_owner, lines) => lines.map(line => ({...line, label: {
        pack: '100 g', ingredients: 'Oats, sugar', nutrition: {sugars_100g: 4},
        sourceUrl: 'https://blinkit.com/prn/product/prid/12345'
      }})),
      close: async () => {}
    }
  })
  await inbound(cartMessage('browser-cart'))
  await waitForMessage(outbound, 0)
  await inbound(buttonReply('connect', owner, 'blinkit_login'))
  assert.match(messageBody(await waitForMessage(outbound, 1)), /opening Blinkit login/)
  assert.match(messageBody(await waitForMessage(outbound, 2)), /mobile number/)
  await inbound(cartMessage('phone', '9876543210'))
  await waitForMessage(outbound, 3)
  await inbound(cartMessage('otp', '123456'))
  await waitForMessage(outbound, 4)
  await inbound(cartMessage('address', '1'))
  const scored = await waitForMessage(outbound, 6)
  assert.match(messageBody(scored), /Cart health score: 40\/100/)
  assert.equal(alternativeButtons(scored)[0].reply.id.startsWith('alternatives:'), true)
  assert.deepEqual(calls, [owner])
})

test('WhatsApp lists incomplete carts and offers Blinkit login', async t => {
  const named = 'Example Sweet Oat Bar'
  const unverified = 'Example Unknown Biscuit'
  const {inbound, outbound} = await whatsappApp(t, {
    env: healthEnv, previewRequest: sharedPreview([named, unverified], 4),
    ...mockNutrition([{name: named, score: 30}])
  })
  assert.equal((await inbound(cartMessage('health-incomplete-1'))).status, 200)
  const reply = await waitForMessage(outbound, 0)
  const body = messageBody(reply)
  assert.ok(body.includes(named))
  assert.ok(body.includes(unverified))
  assert.match(body, /cart health score:\s*unavailable/i)
  assert.doesNotMatch(body, /cart health score:\s*\d|https?:\/\//i)
  assert.equal(alternativeButtons(reply)[0].reply.id, 'blinkit_login')
  assert.equal(outbound.length, 1)
})


test('offline HAR lookup keeps original quantities and only accepts a unique exact pack', () => {
  const syntheticId = 'test-share'
  const makeEntry = (path, data) => ({
    request: {url: 'https://blinkit.com/' + path},
    response: {status: 200, content: {text: JSON.stringify(data)}}
  })
  const product = (name, unit, product_id) => ({name, unit, product_id})
  const name = 'Sample Dairy Paneer'
  const snap = makeEntry('layout/shared', {shared_cart_id: syntheticId, objects: [{data: {
    image_text_tag_snippet: {items: [{title: {text: name}, subtitle: {text: '200 g'}, quantity: 2}]}
  }}]})
  const wrongPack = product(name, '500 g', 20)
  const correctPack = product(name, '200 gm', 10)
  const conflict = product(name, '200 g', 11)
  const getLine = (...products) => resolveHarProducts({log: {entries: [
    snap, makeEntry('feed/', {products})
  ]}})[0].items[0]
  assert.equal(getLine(wrongPack).productId, null)
  assert.equal(getLine(wrongPack, correctPack).productId, '10')
  assert.equal(getLine(wrongPack, correctPack).quantity, 2)
  assert.deepEqual(getLine(correctPack, conflict).candidateIds.sort(), ['10', '11'])
})

test('preserves incomplete previews, entities, metadata counts, and unknown quantities', async () => {
  const incomplete = preview.replace('3 items', '8 items')
  const cart = await getCart(`3 items worth ₹144.\n${example}`, async () => new Response(incomplete, {headers: {'content-type': 'text/html'}}))
  assert.equal(cart.total, 144)
  assert.equal(cart.count, 8)
  assert.equal(cart.items[0].quantity, null)
  assert.equal(cart.warnings.length, 2)
  assert.deepEqual(parsePreview('<meta property="og:title" content="1 item in cart"><meta property="og:description" content="Oats, Nuts &amp; Seeds">').names, ['Oats, Nuts & Seeds'])
})

test('rejects unrelated URLs and returns an actionable error on an unavailable preview', async () => {
  await assert.rejects(getCart('https://link.blinkit.com.example.org/bln/123', stub), /Blinkit share link/)
  await assert.rejects(getCart(example, async () => new Response('missing', {status: 404})), /preview is unavailable/)
  assert.deepEqual((await getCart('2 x Amul Taaza Toned Milk\nAmul Moti Toned Milk')).items.map(item => item.quantity), [2, null])
})

test('uses HAR quantities only for the matching captured share and maps Coke from the HAR catalogue', async t => {
  const mixed = `<meta property="og:title" content="3 items in cart">
<meta property="og:description" content="Amul Moti Toned Milk (90 Days Shelf Life), Coca-Cola Zero Sugar Zero Caffeine Zero Calories Cola Soft Drink">`
  const server = createApp({env: {}, previewRequest: async url => new Response(
    url.pathname === '/bln/khequnbw' ? mixed : preview, {headers: {'content-type': 'text/html'}})})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const base = 'http://127.0.0.1:' + server.address().port
  async function review(shortId) {
    const response = await fetch(base + '/api/cart', {
      method: 'POST', body: JSON.stringify({input: 'https://link.blinkit.com/bln/' + shortId})
    })
    assert.equal(response.status, 201)
    return response.json()
  }

  const original = await review('0x7lyswt')
  assert.deepEqual(original.review.lines.map(line => [line.match.id, line.quantity, line.mappingEvidence]), [
    ['19512', 1, 'har-snapshot'], ['34778', 1, 'har-snapshot'], ['176', 1, 'har-snapshot']
  ])
  const other = await review('sample123')
  assert.equal(other.review.lines[0].match, null)
  assert.equal(other.review.lines[0].quantity, null)

  const newCart = await review('khequnbw')
  assert.deepEqual(newCart.review.lines.map(line => [line.match.id, line.match.variant, line.quantity]), [
    ['34778', '450 mL', null], ['1473680', '330 mL', null]
  ])
  assert.equal(newCart.review.lines[1].mappingEvidence, 'har-catalogue')
  assert.match(newCart.cart.warnings[1], /3 items and lists 2 product names/)
})

test('browser review and WhatsApp delivery using a signed webhook and mocked Meta transport', async t => {
  const env = {PUBLIC_ORIGIN: 'https://review.example', META_APP_SECRET: 'synthetic-secret',
    WHATSAPP_VERIFY_TOKEN: 'verify-test', WHATSAPP_PHONE_NUMBER_ID: '999999', WHATSAPP_ACCESS_TOKEN: 'test-token', GRAPH_API_VERSION: 'v27.0'}
  const outbound = []
  const server = createApp({env, previewRequest: stub, graphRequest: async (url, request) => {
    outbound.push(JSON.parse(request.body))
    return new Response('{}')
  }})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const base = 'http://127.0.0.1:' + server.address().port
  const request = (path, body) => fetch(base + path, {method: 'POST', body: JSON.stringify(body)})
  const browser = await fetch(base)
  assert.equal(browser.status, 200)
  assert.match(await browser.text(), /<html/i)
  const demo = await (await fetch(base + '/api/demo')).json()
  assert.equal(demo.cart.source, 'demo')
  const response = await request('/api/cart', {input: example})
  assert.equal(response.status, 201)
  const initial = await response.json()
  assert.equal(initial.cart.items.length, 3)
  assert.equal((await fetch(base + '/review/' + initial.id)).status, 200)
  const changed = await request('/api/cart/' + initial.id + '/review', {goal: 'party', diet: 'any', selections: {}})
  assert.equal(changed.status, 200)
  assert.equal((await changed.json()).options.goal, 'party')
  const challenge = await fetch(base + '/webhook?hub.mode=subscribe&hub.verify_token=verify-test&hub.challenge=123')
  assert.equal(await challenge.text(), '123')

  const body = JSON.stringify({entry: [{changes: [{field: 'messages', value: {
    metadata: {phone_number_id: env.WHATSAPP_PHONE_NUMBER_ID},
    messages: [cartMessage('test-message-1')]
  }}]}]})
  const signature = 'sha256=' + createHmac('sha256', env.META_APP_SECRET).update(body).digest('hex')
  const webhook = value => fetch(base + '/webhook', {method: 'POST', headers: {'x-hub-signature-256': value}, body})
  assert.equal((await webhook('bad')).status, 403)
  const deliveries = await Promise.all([webhook(signature), webhook(signature)])
  assert.deepEqual(deliveries.map(result => result.status), [200, 200])
  const reply = await waitForMessage(outbound, 0)
  assert.equal(outbound.length, 1)
  assert.match(messageBody(reply), /Amul Taaza Toned Milk/)
  assert.match(messageBody(reply), /cart health score:\s*unavailable/i)
  assert.doesNotMatch(messageBody(reply), /https?:\/\//i)
  assert.deepEqual(alternativeButtons(reply), [])
})

test('shared cart resolves the exact pack automatically after login without a pack question', async t => {
  const name = 'Example Browser Snack'
  const calls = []
  const sharedId = '7429b6b0-76f6-4f7e-b438-5635367645e0'
  let resolved = false
  const nutrition = mockNutrition([{name, score: 40}])
  const {inbound, outbound} = await whatsappApp(t, {
    env: healthEnv, previewRequest: async () => new Response('<meta property="og:title" content="1 item in cart"><meta property="og:description" content="' + name + '"><meta http-equiv="refresh" content="0;url=https://blinkit.com/?deep_link_value=' + encodeURIComponent('grofers://share-cart?shared_cart_id=' + sharedId) + '">', {headers:{'content-type':'text/html'}}), ...nutrition,
    labelRequest: async () => Response.json({hits: []}),
    blinkitBrowser: {
      prepareLogin: async () => ({state: 'login_ready'}),
      startLogin: async who => {calls.push(who); return {state: 'otp_sent'}},
      submitOtp: async () => ({state: 'logged_in'}),
      addresses: async () => [{id: 'address1', label: 'Home'}],
      chooseAddress: async () => ({state: 'address_selected'}),
      resolveCart: async (_owner, id) => { assert.equal(id, sharedId); resolved = true; return [{name, variant:'100 g',quantity:2}] },
      labels: async (_owner, lines) => { assert.equal(lines[0].variant,'100 g'); assert.equal(lines[0].quantity,2); return lines.map(line => ({...line, label: {
        pack: '100 g', ingredients: 'Oats, sugar', nutrition: {sugars_100g: 4},
        sourceUrl: 'https://blinkit.com/prn/product/prid/12345'
      }})) },
      close: async () => {}
    }
  })
  await inbound(cartMessage('browser-cart'))
  await waitForMessage(outbound, 0)
  await inbound(buttonReply('connect', owner, 'blinkit_login'))
  assert.match(messageBody(await waitForMessage(outbound, 1)), /opening Blinkit login/)
  assert.match(messageBody(await waitForMessage(outbound, 2)), /mobile number/)
  await inbound(cartMessage('phone', '9876543210'))
  await waitForMessage(outbound, 3)
  await inbound(cartMessage('otp', '123456'))
  await waitForMessage(outbound, 4)
  await inbound(cartMessage('address', '1'))
  const scored = await waitForMessage(outbound, 6)
  assert.match(messageBody(scored), /Cart health score: 40\/100/)
  assert.equal(alternativeButtons(scored)[0].reply.id.startsWith('alternatives:'), true)
  assert.deepEqual(calls, [owner])
  assert.equal(resolved, true)
  assert.ok(outbound.every(message => !/choose the pack/i.test(messageBody(message))))
})
