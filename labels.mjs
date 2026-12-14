import {readBlinkitLabels, matchBlinkitLabel, importRecords} from './blinkit-labels.mjs'

const searchUrl = 'https://search.openfoodfacts.org/search'
const fields = ['code', 'product_name', 'product_name_en', 'brands', 'quantity', 'product_quantity',
  'product_quantity_unit', 'countries', 'countries_tags', 'ingredients_text', 'ingredients_text_en', 'nutriments'].join(',')
const nutrientKeys = ['energy-kcal_100g', 'proteins_100g', 'sugars_100g', 'added-sugars_100g',
  'fiber_100g', 'saturated-fat_100g', 'sodium_100g', 'salt_100g']

function normalizedName(name) {
  return String(name ?? '').normalize('NFKC').toLowerCase()
    .replace(/\b\d+(?:\.\d+)?\s*(?:kg|g|gm|ml|l|ltr|litres?)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ').trim()
}

function packKey(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[×*]/g, 'x').replace(/\s+/g, '')
    .replace(/(\d+(?:\.\d+)?)(litres?|liters?|ltr|l|kg|gms?)$/i,
      (_whole, amount, unit) => unit.startsWith('l') ? Number(amount) * 1000 + 'ml'
        : unit === 'kg' ? Number(amount) * 1000 + 'g' : Number(amount) + 'g')
}

export function matchFoodLabel(line, results) {
  const names = [line.name, line.match?.name].map(normalizedName).filter(Boolean)
  const variant = line.variant ?? line.match?.variant ?? line.name.match(/\b\d+(?:\.\d+)?\s*(?:kg|g|gm|ml|l|ltr|litres?)\s*$/i)?.[0]
  const candidates = new Map()
  for (const result of results) {
    const product = result._source ?? result
    const barcode = String(product.code ?? '')
    if (!/^\d{8,14}$/.test(barcode)) continue
    const labels = [product.product_name_en, product.product_name].map(normalizedName).filter(Boolean)
    const brands = (Array.isArray(product.brands) ? product.brands : [product.brands])
      .map(brand => normalizedName(String(brand ?? '').replace(/^[a-z]{2}:/i, ''))).filter(Boolean)
    const nameMatches = labels.some(label => names.includes(label) || brands.some(brand =>
      !label.startsWith(brand + ' ') && names.includes(brand + ' ' + label)))
    if (!nameMatches) continue
    const pack = packKey(product.quantity) && /[a-z]/i.test(product.quantity)
      ? String(product.quantity) : product.product_quantity && product.product_quantity_unit
        ? product.product_quantity + ' ' + product.product_quantity_unit : null
    if (variant && (!pack || packKey(pack) !== packKey(variant))) continue
    candidates.set(barcode, {product, pack})
  }
  if (candidates.size !== 1) return null
  const [[barcode, {product, pack}]] = candidates
  const ingredients = (product.ingredients_text_en || product.ingredients_text || '').trim().slice(0, 1800)
  if (!ingredients) return null
  const nutrition = Object.fromEntries(nutrientKeys.flatMap(key => {
    const value = product.nutriments?.[key]
    return Number.isFinite(value) && value >= 0 ? [[key, value]] : []
  }))
  return {barcode, pack, ingredients, nutrition, sourceUrl: 'https://world.openfoodfacts.org/product/' + barcode}
}

export function createLabelLookup({request = fetch} = {}) {
  const cache = new Map()
  const pageCache = new Map()
  async function productPage(id) {
    const url = new URL('https://blinkit.com/prn/product/prid/' + id)
    const response = await request(url, {redirect: 'error', signal: AbortSignal.timeout(6500)})
    if (!response.ok) return []
    const records = importRecords(await response.text())
    return records.filter(record => record.id === id)
  }
  return async line => {
    if (/\b(?:ors|oral rehydration)\b/i.test(line.name)) return {status: 'excluded'}
    const blinkit = matchBlinkitLabel(line, await readBlinkitLabels())
    if (blinkit) return {status: 'found', label: blinkit}
    const id = String(line.productId ?? line.match?.id ?? '')
    if (/^\d{1,12}$/.test(id)) {
      let entry = pageCache.get(id)
      if (!entry || entry.expires <= Date.now()) {
        if (pageCache.size >= 400) pageCache.delete(pageCache.keys().next().value)
        entry = {expires: Date.now() + 300000, records: productPage(id).catch(() => [])}
        pageCache.set(id, entry)
      }
      const label = matchBlinkitLabel(line, await entry.records)
      if (label) return {status: 'found', label}
    }
    const query = normalizedName(line.match?.name ?? line.name)
    if (!query) return {status: 'missing'}
    const url = new URL(searchUrl)
    url.search = new URLSearchParams({q: query.slice(0, 180), page_size: '24', fields})
    const cacheKey = url.href
    const load = async () => {
      const r = await request(url, {headers: {'user-agent': 'Cartwise/0.1 (nutrition label prototype)'},
        signal: AbortSignal.timeout(6500)})
      if (!r.ok) throw Error('Ingredient data API returned ' + r.status)
      const data = await r.json()
      if (!Array.isArray(data.hits)) throw Error('Ingredient data API response was incomplete.')
      return data.hits
    }
    try {
      const cached = cache.get(cacheKey)
      let products
      if (cached && cached.expires > Date.now()) products = await cached.products
      else {
        if (cache.size >= 400) cache.delete(cache.keys().next().value)
        const pending = load()
        cache.set(cacheKey, {expires: Date.now() + 6 * 60 * 60 * 1000, products: pending})
        products = await pending
      }
      const label = matchFoodLabel(line, products)
      return label ? {status: 'found', label} : {status: 'missing'}
    } catch {
      cache.delete(cacheKey)
      return {status: 'source-unavailable'}
    }
  }
}
