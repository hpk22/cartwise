const key = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const idOf = value => typeof value === 'string' || typeof value === 'number' ? String(value) : null;

export class BlinkitAddressState {
  saved = [];
  selected = null;
  sequence = -1;
  observe(path, body, sequence) {
    if (/^\/v\d+\/address\/?$/.test(path) && Array.isArray(body?.addresses)) {
      this.saved = body.addresses.filter(a => idOf(a.id));
    }
    if (/^\/v\d+\/carts\/[^/]+\/?$/.test(path) && body?.cart_data
        && Object.hasOwn(body.cart_data, 'address_id') && sequence >= this.sequence) {
      this.selected = idOf(body.cart_data.address_id);
      this.sequence = sequence;
    }
  }
  resolve(row) {
    if (row.nativeId) return this.saved.some(a => idOf(a.id) === row.nativeId) ? row.nativeId : null;
    const text = key(row.details || row.fingerprint);
    const hits = this.saved.filter(a => [a.display_address, a.address_details_info?.address,
      [a.line1, a.line2].filter(Boolean).join(' ')].some(value => {
        const candidate = key(value);
        return candidate.length >= 8 && (text === candidate || key(row.fingerprint).includes(candidate));
      }));
    return hits.length === 1 ? idOf(hits[0].id) : null;
  }
  confirms(id, afterSequence) {
    return Boolean(id && this.selected === id && this.sequence > afterSequence);
  }
}

// Blinkit's persisted session location, observed in the signed-in storefront.
export function confirmsSessionAddress(location, expectedId) {
  const coords = location?.coords;
  return Boolean(expectedId && coords?.isDefault === false
    && idOf(coords.addressId) === String(expectedId));
}
export async function readSessionLocation(page) {
  return page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('location')); }
    catch { return null; }
  }).catch(() => null);
}

export function uniqueAddressSnapshots(rows, state) {
 const seen = new Set();
 return rows.filter(row => {
   const id = row.nativeId || state.resolve(row);
   const identity = id ? 'id:' + id : 'text:' + key(row.details || row.fingerprint);
   if (seen.has(identity)) return false;
   seen.add(identity); return true;
 });
}
