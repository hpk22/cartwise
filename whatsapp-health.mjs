import {foodFamily,exclusionReason,priceComparison,compareNutrition} from './swap-policy.mjs';
export function healthLines(health) {
  const lines = ['Cart health score: ' + (health.score === null ? 'unavailable.' : health.score + '/100'),
    ...(health.score !== null ? ['Average of the scored grocery items; each item counts equally.'] : []), ''];
  for (const item of health.items) {
    lines.push('• ' + item.name + (item.variant ? ' · ' + item.variant : '') +
      (item.excluded ? ' (excluded from grocery scoring)' : ' — ' + (item.score === null ? 'not scored' : item.score + '/100')));
    lines.push(item.reason);
  }
  if (health.score === null) lines.push('A complete cart score needs a verified ingredient label for every grocery item. Unresolved SKUs are not guessed.');
  lines.push('Label-based shopping comparison, not a medical rating.');
  return lines;
}
export const hasLowItems = health => health?.items?.some(item => Number.isInteger(item.score) && item.score < 50);
export function blinkitProductUrl(card) {
  const id = String(card.id ?? card.productId ?? '');
  if (/^\d{1,12}$/.test(id)) return 'https://blinkit.com/prn/product/prid/' + id;
  try { const u = new URL(card.url ?? card.sourceUrl); return u.origin === 'https://blinkit.com' && /\/prid\/\d{1,12}\/?$/.test(u.pathname) ? u.origin + u.pathname : null; } catch { return null; }
}
export function packDimension(pack) {
  if (/\b(?:ml|ltr|litres?|liters?|l)\b/i.test(pack ?? '')) return 'volume';
  if (/\b(?:g|gm|gms|kg)\b/i.test(pack ?? '')) return 'mass';
  return null;
}
export async function findHealthierSwaps(health, search, lookup, {limit = 1} = {}) {
  const swaps = [], unavailable = [], scores = health.items.map(item => item.score);
  const cached = new Map();
  for (const [index, item] of health.items.entries()) {
    if (item.excluded || exclusionReason(item) || !Number.isInteger(item.score) || item.score >= 50) continue;
    const family = foodFamily(item.name);
    const query = family?.queries[0] || item.alternativeQuery || item.name;
    const dimension = packDimension(item.variant);
    const cacheKey = query + '/' + dimension;
    try {
      let evaluated = cached.get(cacheKey);
      if (!evaluated) {
        const queries = [...new Set([...(family?.queries ?? []), query, query.replace(/100%|\b(?:no added sugar|without added sugar|unsweetened|low sugar|lower sugar)\b/gi, '').trim()])].filter(Boolean);
        let candidates = [];
        for (const text of queries) {
          const cards = await search(text);
          candidates = [...new Map([...candidates, ...cards.filter(card => card.inStock === true && card.name && card.variant && blinkitProductUrl(card)
            && (!dimension || packDimension(card.variant) === dimension)
            && !exclusionReason(card) && (!family || foodFamily(card.name)?.id === family.id)
            && card.label?.ingredients && card.label.sourceUrl?.startsWith('https://blinkit.com/')).slice(0, 5)].map(c=>[c.id,c])).values()].slice(0,8);
          if (candidates.length >= 3 || !family) break;
        }
        if (!candidates.length) { unavailable.push(item.name); continue; }
        const result = await lookup(candidates.map((card, index) => ({...card, index})), candidates.length);
        evaluated = result.items.map((score, i) => ({...score, id: candidates[i].id, nutrition: candidates[i].label.nutrition ?? score.nutrition, price: candidates[i].price ?? null, url: blinkitProductUrl(candidates[i])}));
        cached.set(cacheKey, evaluated);
      }
      const options = [...new Map(evaluated.map(option => [option.url,option])).values()].filter(option => Number.isInteger(option.score) && option.score > item.score && option.name !== item.name)
        .map(option => ({...option,comparison:compareNutrition(item,option),priceComparison:priceComparison(item,option)}))
        .sort((a,b) => b.comparison.improvements.length-a.comparison.improvements.length || a.comparison.tradeoffs.length-b.comparison.tradeoffs.length || b.score-a.score).slice(0, Math.min(3, limit));
      const best = options[0];
      if (!best) { unavailable.push(item.name); continue; }
      scores[index] = best.score;
      swaps.push({index, original:item, replacement:best, options});
    } catch (error) {
      if (error.code === 'login_required') throw error;
      unavailable.push(item.name);
    }
  }
  const rated = scores.filter(Number.isInteger);
  return {swaps, unavailable, projected: health.score !== null && rated.length ? Math.round(rated.reduce((a,b)=>a+b,0)/rated.length) : null};
}
export function swapLines(result, original) {
  const lines = [];
  for (const {original:item, replacement} of result.swaps) {
    lines.push('• ' + item.name + ' → ' + replacement.name + ' · ' + replacement.variant,
      item.score + '/100 → ' + replacement.score + '/100',
      'Original: ' + item.reason, 'Swap: ' + replacement.reason,
      'View on Blinkit: ' + replacement.url, '');
  }
  if (result.projected !== null && result.swaps.length) lines.push('Projected cart score: ' + result.projected + '/100 (from ' + original.score + '/100).');
  if (result.unavailable.length) lines.push('No verified, higher-scoring in-stock swap found for: ' + result.unavailable.join('; ') + '.');
  if (!result.swaps.length && !result.unavailable.length) lines.push('No items below 50 need a swap.');
  if (result.swaps.length) lines.push('These links open the exact products. Pack sizes differ; check the quantity you need. Adding them does not remove the original items. Availability can change.');
  return lines;
}
