import {readFile, readdir, mkdir, rename, writeFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'

const directory = new URL('./blinkit-labels/', import.meta.url)
const validId = /^\d{1,12}$/
const key = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const unit = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/×/g, 'x').replace(/\s/g, '')

export function nutritionFromAttributes(attributes) {
  const rows = attributes.filter(a => [a?.name,a?.attribute_name].some(n => /(?:nutrition|nutritional|(?:protein|carbohydrate|sugar|fat|cholesterol|sodium|salt|energy|fibre|fiber).*per\s*100\s*(?:g|ml)|serv(?:e|ing) size)/i.test(n ?? '')));
  return rows.filter(a => typeof a.value === 'string' && a.value.trim()).map(a => (/^(?:nutrition|nutritional) information$/i.test(a.name || a.attribute_name) ? '' : (a.name || a.attribute_name) + ': ') + a.value.trim()).join('\n');
}

export function extractBlinkitLabel(data, expectedId) {
  const detail = data?.ui?.pdp?.bffPdp?.bffData ?? data
  const seo = detail?.tracking?.le_meta?.custom_data?.seo
  const id = String(seo?.id ?? '')
  if (!validId.test(id) || (expectedId && id !== String(expectedId)) || !Array.isArray(seo.attributes)) return null
  const field = name => {
    const entry = seo.attributes.find(attribute => [attribute?.name, attribute?.attribute_name].some(value => key(value) === name))
    return typeof entry?.value === 'string' ? entry.value.trim() : ''
  }
  const name = seo.product_name
  const pack = field('unit')
  const ingredients = field('ingredients')
  if (typeof name !== 'string' || !name.trim() || !pack || !ingredients) return null
  return {id, name: name.trim(), pack, ingredients, nutrition: nutritionFromAttributes(seo.attributes),
    sourceUrl: 'https://blinkit.com/prn/product/prid/' + id}
}

export function matchBlinkitLabel(line, records) {
  const id = line.productId ?? line.match?.id
  const suffix = /\s+\(?((?:\d+\s*[×x]\s*)?\d+(?:\.\d+)?\s*(?:ml|kg|g|l))\)?$/i.exec(line.name)
  const pack = line.variant ?? line.match?.variant ?? suffix?.[1]
  const names = [line.name, line.match?.name]
  if (suffix && unit(suffix[1]) === unit(pack)) names.push(line.name.slice(0, suffix.index))
  const candidates = records.filter(record =>
    (!id || record.id === String(id)) && (!pack || unit(pack) === unit(record.pack)) &&
    names.some(name => name && (key(name) === key(record.name) || key(name) === key(record.formulationAlias))))
  const [first] = candidates
  if (candidates.length === 1 && (id || pack || !first.formulationAlias)) return first
  if (!first?.formulationAlias || id || pack || candidates.length < 2) return null
  const sameFormulation = candidates.every(record => record.formulationAlias === first.formulationAlias &&
    record.ingredients === first.ingredients && record.nutrition === first.nutrition)
  if (!sameFormulation) return null
  return {pack: null, ingredients: first.ingredients, nutrition: first.nutrition, sourceUrl: first.sourceUrl}
}

export async function readBlinkitLabels() {
  const files = await readdir(directory).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  return Promise.all(files.filter(file => /^\d{1,12}\.json$/.test(file)).map(async file =>
    JSON.parse(await readFile(new URL(file, directory), 'utf8'))))
}

export function importRecords(text) {
  const state = /window\.grofers\.PRELOADED_STATE\s*=\s*([^\r\n]+?);\s*(?:\r?\n|<\/script>)/.exec(text)
  const input = JSON.parse(state?.[1] ?? text.replace(/^\uFEFF/, ''))
  if (!Array.isArray(input?.log?.entries)) return [extractBlinkitLabel(input)].filter(Boolean)
  const labels = []
  for (const entry of input.log.entries) {
    const path = /^https:\/\/blinkit\.com\/v1\/layout\/product\/(\d+)(?:[?#]|$)/.exec(entry.request?.url)
    const content = entry.response?.content
    if (!path || entry.response.status !== 200 || !content?.text) continue
    try {
      const body = content.encoding === 'base64' ? Buffer.from(content.text, 'base64').toString('utf8') : content.text
      const label = extractBlinkitLabel(JSON.parse(body), path[1])
      if (label) labels.push(label)
    } catch { continue }
  }
  return labels
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const labels = importRecords(await readFile(process.argv[2], 'utf8'))
    if (!labels.length) throw Error()
    await mkdir(directory, {recursive: true})
    for (const label of labels) {
      const temporary = new URL(randomUUID() + '.tmp', directory)
      await writeFile(temporary, JSON.stringify(label, null, 2) + '\n')
      await rename(temporary, new URL(label.id + '.json', directory))
    }
    console.log('Imported Blinkit labels:', labels.length)
  } catch {
    console.error('No import completed successfully. Supply a saved Blinkit product page, product-layout JSON or HAR containing product details.')
    process.exitCode = 1
  }
}
