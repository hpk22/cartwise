import {readFile, stat} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'

function json(text) {
  try { return JSON.parse(text) } catch { return null }
}

function blinkitEntry(entry) {
  try { return new URL(entry.request.url).hostname === 'blinkit.com' }
  catch { return false }
}

function responseData(entry) {
  const content = entry.response?.content
  if (entry.response?.status !== 200 || typeof content?.text !== 'string') return null
  return json(content.encoding === 'base64' ? Buffer.from(content.text, 'base64').toString('utf8') : content.text)
}

function nameKey(name) {
  return typeof name === 'string' ? name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() : ''
}

function packKey(pack) {
  if (typeof pack !== 'string') return ''
  const parts = [...pack.normalize('NFKC').toLowerCase().matchAll(
    /(?:\b(\d+)\s*[x×]\s*)?\b(\d+(?:\.\d+)?)\s*(ml|litres?|liters?|ltr|l|kg|gms?|grams?|g|pieces?|pcs?|units?|pack)\b/g)]
  if (parts.length !== 1) return ''
  const [, multiple, amount, unit] = parts[0]
  const [scale, base] = /^(l|ltr|lit)/.test(unit) ? [1000, 'ml']
    : unit === 'kg' ? [1000, 'g'] : /^g/.test(unit) ? [1, 'g']
      : unit === 'ml' ? [1, 'ml'] : [1, 'count']
  return (multiple && Number(multiple) !== 1 ? Number(multiple) + 'x' : '') + Number(amount) * scale + base
}

function itemKey(name, pack) {
  const unit = packKey(pack)
  const label = nameKey(name)
  return label && unit ? label + '|' + unit : ''
}

function recordCandidate(index, record) {
  const key = itemKey(record.name ?? record.group_name, record.unit)
  const id = String(record.product_id ?? record.default_product_id ?? '')
  if (!key || !/^\d{1,12}$/.test(id)) return
  if (!index.has(key)) index.set(key, new Set())
  index.get(key).add(id)
}

function indexCatalogue(index, root) {
  const pending = [root]
  while (pending.length) {
    const node = pending.pop()
    if (!node || typeof node !== 'object') continue
    if (!Array.isArray(node)) recordCandidate(index, node)
    for (const child of Object.values(node)) if (child && typeof child === 'object') pending.push(child)
  }
}

function snapshotRows(layout) {
  if (!Array.isArray(layout.objects)) return []
  return layout.objects.flatMap(object => {
    const rows = object?.data?.image_text_tag_snippet?.items
    if (!Array.isArray(rows)) return []
    return rows.flatMap(row => {
      const title = row?.title?.text
      const name = typeof title === 'string' ? title.trim() : ''
      if (!name || name.length > 200) return []
      const subtitle = row?.subtitle?.text
      const unit = typeof subtitle === 'string' && subtitle.length <= 64 && packKey(subtitle) ? subtitle : null
      return [{name, unit, quantity: Number.isSafeInteger(row.quantity) && row.quantity > 0 ? row.quantity : null}]
    })
  })
}

export function resolveHarProducts(har) {
  const entries = har?.log?.entries
  if (!Array.isArray(entries)) throw new Error('Invalid HAR export.')
  const snapshots = new Map()
  const linked = new Map()
  const catalogue = new Map()
  for (const entry of entries) {
    if (!blinkitEntry(entry)) continue
    const data = responseData(entry)
    if (!data) continue
    if (typeof data.shared_cart_id === 'string' && Array.isArray(data.objects)) {
      const rows = snapshotRows(data)
      if (rows.length) snapshots.set(data.shared_cart_id, rows)
    }
    const items = data.cart_data?.items
    if (Array.isArray(items)) {
      const id = json(entry.request.postData?.text)?.shared_cart_id
      if (typeof id === 'string') {
        if (!linked.has(id)) linked.set(id, new Map())
        for (const item of items) if (item && typeof item === 'object') recordCandidate(linked.get(id), item)
      }
    }
    if (!data.shared_cart_id && !Array.isArray(items)) indexCatalogue(catalogue, data)
  }

  return [...snapshots].map(([id, rows]) => ({
    items: rows.map(row => {
      const key = itemKey(row.name, row.unit)
      const linkedIds = linked.get(id)?.get(key)
      const candidates = linkedIds?.size ? linkedIds : catalogue.get(key)
      const exact = candidates?.size === 1
      return {...row, productId: exact ? [...candidates][0] : null,
        evidence: exact ? (linkedIds?.size ? 'linked cart response' : 'catalogue response') : 'unresolved',
        ...(candidates?.size > 1 ? {candidateIds: [...candidates]} : {})}
    })
  }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const path = process.argv[2]
    if (!path) throw new Error('Usage: node har-products.mjs <export.har>')
    if ((await stat(path)).size > 200 * 1024 * 1024) throw new Error('Use a HAR smaller than 200 MB.')
    const input = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
    const snapshots = resolveHarProducts(input)
    console.log(JSON.stringify({snapshots}, null, 2))
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'The file is not valid HAR JSON.' : 'Could not read the HAR or extract cart rows.')
    process.exitCode = 1
  }
}
