export function sharedCartIdFromHtml(html) {
  const refresh = /<meta\b[^>]*http-equiv=["']refresh["'][^>]*content=["']([^"']+)["']/i.exec(html)?.[1];
  if (!refresh) return null;
  try {
    const target = new URL(refresh.replace(/^\s*\d+\s*;\s*url=/i, '').replaceAll('&amp;', '&'));
    if (target.origin !== 'https://blinkit.com') return null;
    const deep = new URL(target.searchParams.get('deep_link_value'));
    const id = deep.searchParams.get('shared_cart_id');
    return deep.protocol === 'grofers:' && deep.hostname === 'share-cart' && /^[a-f0-9-]{36}$/i.test(id ?? '') ? id : null;
  } catch { return null; }
}
export function parseSharedCartLayout(body, expectedId) {
  if (body?.shared_cart_id !== expectedId || body.cart_status !== 'ACTIVE') return null;
  const rows = (body.objects ?? []).flatMap(o => o.data?.image_text_tag_snippet?.items ?? []);
  if (!rows.length || rows.length > 40) return null;
  const items = rows.map(row => ({name: row.title?.text, variant: row.subtitle?.text, quantity: row.quantity}));
  if (items.some(x => typeof x.name !== 'string' || !x.name.trim() || typeof x.variant !== 'string' || !x.variant.trim() || !Number.isInteger(x.quantity) || x.quantity < 1)) return null;
  return items.map(x => ({...x, evidence: 'blinkit-shared-cart'}));
}
