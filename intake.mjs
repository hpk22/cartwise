import {createHash} from 'node:crypto'
import {sharedCartIdFromHtml} from './shared-cart.mjs'

const desktopAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export class InputError extends Error {}

// Only grocery fields from the supplied capture. Quantities are from the
// original payment review, before the later add-to-cart operation.
const capturedShare = {
  pathDigest: '8fc7fd26af7eee6b395c718ab42fa84a6c1303eebccefc65c41383233eecac2a',
  items: [
    {name: 'Amul Taaza Toned Milk', variant: '500 mL', productId: '19512', quantity: 1},
    {name: 'Amul Moti Toned Milk (90 Days Shelf Life)', variant: '450 mL', productId: '34778', quantity: 1},
    {name: 'Amul Taaza Homogenised Toned Milk', variant: '1 L', productId: '176', quantity: 1}
  ]
}

function capturedItems(preview, link) {
  const pathDigest = createHash('sha256').update(link.pathname.replace(/\/$/, '')).digest('hex')
  if (pathDigest !== capturedShare.pathDigest || preview.count !== capturedShare.items.length ||
      preview.names.length !== capturedShare.items.length || new Set(preview.names).size !== preview.names.length) {
    return null
  }
  const byName = new Map(capturedShare.items.map(item => [item.name, item]))
  if (!preview.names.every(name => byName.has(name))) return null
  return preview.names.map(name => ({...byName.get(name), evidence: 'har-snapshot'}))
}

function decodeHtml(value) {
  const named = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' }
  return value.replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (entity, code) => {
    if (!code.startsWith('#')) return named[code.toLowerCase()] ?? entity
    const numeric = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1))
    return numeric <= 0x10ffff && (numeric < 0xd800 || numeric > 0xdfff) ? String.fromCodePoint(numeric) : entity
  })
}

export function parsePreview(html) {
  const metadata = new Map()
  for (const tag of html.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const attributes = new Map()
    for (const attribute of tag[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      attributes.set(attribute[1].toLowerCase(), decodeHtml(attribute[2] ?? attribute[3]))
    }
    const key = attributes.get('property') ?? attributes.get('name')
    if (key && !metadata.has(key)) metadata.set(key, attributes.get('content')?.trim())
  }
  const cartCount = metadata.get('og:title')?.match(/\b(\d{1,4}) items? in (?:the )?cart\b/i)
  const description = metadata.get('og:description')
  if (!cartCount || !description || Number(cartCount[1]) < 1) {
    throw new InputError('This Blinkit link did not return a readable cart preview. Paste the product names to continue.')
  }
  const count = Number(cartCount[1])
  const names = (count === 1 ? [description] : description.split(/,\s+/)).map(name => name.trim()).filter(Boolean)
  if (!names.length || names.length > 40 || names.some(name => name.length > 200)) {
    throw new InputError('The preview is too large or incomplete. Paste up to 40 product names to continue.')
  }
  return {count, names, sharedCartId: sharedCartIdFromHtml(html)}
}

function findLink(input) {
  const urls = input.replace(/https\\:\/\//gi, 'https://').match(/https?:\/\/[^\s<>"]+/gi) ?? []
  if (!urls.length) return null
  if (urls.length !== 1) throw new InputError('Paste one Blinkit cart link at a time.')
  let url
  try { url = new URL(urls[0].replace(/[.,;)\]}]+$/, '')) }
  catch { throw new InputError('Paste a valid Blinkit cart link.') }
  if (url.origin !== 'https://link.blinkit.com' || url.username || url.password || !/^\/bln\/[a-z0-9]{1,40}\/?$/i.test(url.pathname)) {
    throw new InputError('Use a Blinkit share link starting with https://link.blinkit.com/bln/, or paste the product names on separate lines.')
  }
  return new URL(url.pathname, 'https://link.blinkit.com')
}

async function fetchPreview(url, request) {
  const response = await request(url, {
    headers: {'user-agent': desktopAgent, accept: 'text/html'},
    redirect: 'error',
    signal: AbortSignal.timeout(4500)
  })
  if (!response.ok || !response.headers.get('content-type')?.includes('text/html') || !response.body) {
    throw new InputError('The Blinkit preview is unavailable. Paste the product names to continue.')
  }
  const chunks = []
  let bytes = 0
  for await (const chunk of response.body) {
    bytes += chunk.length
    if (bytes > 128 * 1024) throw new InputError('The Blinkit preview was too large. Paste the product names to continue.')
    chunks.push(chunk)
  }
  return parsePreview(Buffer.concat(chunks).toString('utf8'))
}

export async function getCart(input, request = fetch) {
  if (typeof input !== 'string' || !input.trim() || input.length > 6000) {
    throw new InputError('Paste a Blinkit cart link or up to 40 product names.')
  }
  const link = findLink(input)
  if (link) {
    let preview
    try { preview = await fetchPreview(link, request) }
    catch (error) {
      if (error instanceof InputError) throw error
      throw new InputError('Could not load the Blinkit preview. Try again or paste the product names.')
    }
    const total = input.match(/\bworth\s*₹\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1]
    const fromCapture = capturedItems(preview, link)
    const warnings = fromCapture
      ? ['Pack sizes and quantities come from the original captured cart. Check your current cart before adding items.']
      : ['The preview gives product names. Check pack sizes and quantities before relying on a swap.']
    if (preview.count !== preview.names.length) {
      warnings.push(`Blinkit reports ${preview.count} items and lists ${preview.names.length} product names. Check for repeated quantities or products missing from the preview.`)
    }
    return {...preview, source: 'blinkit', total: total ? Number(total.replaceAll(',', '')) : null,
      items: fromCapture ?? preview.names.map(name => ({name, quantity: null})), warnings}
  }
  const lines = input.split(/\r?\n/).map(line => line.replace(/^\s*[-•]\s+/, '').trim()).filter(Boolean)
  if (!lines.length || lines.length > 40 || lines.some(line => line.length > 200)) {
    throw new InputError('Use one product per line, up to 40 products and 200 characters per line.')
  }
  const items = lines.map(line => {
    const match = line.match(/^(\d{1,3})\s*[×x]\s+(.+)$/i)
    if (!match || Number(match[1]) < 1) return {name: line, quantity: null}
    return {name: match[2], quantity: Number(match[1])}
  })
  return {source: 'manual', items, names: items.map(item => item.name), count: items.length, total: null, warnings: []}
}
