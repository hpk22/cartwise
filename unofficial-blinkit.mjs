import {exclusionReason} from './swap-policy.mjs';
import {shareConfirmedCart} from './cart-share.mjs';
import {addExactProduct} from './cart-actions.mjs';
import { parseSharedCartLayout } from './shared-cart.mjs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { extractBlinkitLabel, nutritionFromAttributes } from './blinkit-labels.mjs';
import { BlinkitAddressState, confirmsSessionAddress, readSessionLocation, uniqueAddressSnapshots } from './blinkit-address-state.mjs';

// Browser-flow reference: hereisSwapnil/blinkit-mcp (MIT).
// Each verified chat owner receives an isolated Playwright browser context.
const storefront = 'https://blinkit.com';
const locationRows = '[class*="LocationSearchList__LocationListContainer"], [class*="LocationSearchBox__LocationItemContainer"]';
const addressRows = '[class*="AddressList__AddressItemWrapper"], [class*="AddressListItem__AddressItemWrapper"], [data-testid="saved-address"]';
const addressHeader = '[class*="LocationBar__Container"], [class*="LocationBar__Title"], [class*="LocationBar__Subtitle"], [class*="LocationBar__Address"], [data-testid="delivery-location"]';
const otpFields = 'input[autocomplete="one-time-code"], input[data-test-id="otp-input"], input[name*="otp" i], input[id*="otp" i], [class*="Otp"] input[maxlength="1"]';
const numericId = /^\d{1,12}$/;
const unitPattern = /\b((?:\d+\s*[x×]\s*)?\d+(?:\.\d+)?\s*(?:ml|ltr|lit(?:er|re)s?|kg|gms?|g|l|pcs?|pieces?))\b/i;
const defaultTimeout = 7_000;
const otpTimeout = 5 * 60_000;
const sessionTtl = 30 * 60_000;
const sendCooldown = 45_000;
const maxOwners = 8;

export class BlinkitBrowserError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BlinkitBrowserError';
    this.code = code;
  }
}

const fail = (code, message) => new BlinkitBrowserError(code, message);
const retryLogin = () => fail('login_required', 'Start Blinkit login again to connect a fresh session.');
const key = input => String(input ?? '').normalize('NFKC').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const tidy = value => String(value ?? '').replace(/\s+/g, ' ').trim();

function packKey(value) {
  return tidy(value).toLowerCase().replace(/[×*]/g, 'x').replace(/\s+/g, '')
    .replace(/(\d+(?:\.\d+)?)(litres?|liters?|ltr|l|kg|gms?|pieces?|pcs?)$/i,
      (_full, count, unit) => unit.startsWith('l') ? Number(count) * 1000 + 'ml'
        : unit === 'kg' ? Number(count) * 1000 + 'g'
          : unit.startsWith('p') ? Number(count) + 'pcs' : Number(count) + 'g');
}

function identity(line) {
  const name = line.match?.name ?? line.name;
  const suffix = typeof name === 'string' && new RegExp('\\s+\\(?(' + unitPattern.source + ')\\)?$', 'i').exec(name);
  const rawId = String(line.productId ?? line.match?.id ?? line.id ?? '');
  return {
    id: numericId.test(rawId) ? rawId : null,
    name: tidy(suffix ? name.slice(0, suffix.index) : name),
    pack: line.variant ?? line.match?.variant ?? line.pack ?? (suffix && suffix[1]) ?? '',
  };
}

function sameIdentity(expected, candidate) {
  const actual = identity({ name: candidate.name, variant: candidate.pack ?? candidate.variant, id: candidate.id });
  return (!expected.id || expected.id === actual.id)
    && Boolean(expected.name) && key(expected.name) === key(actual.name)
    && (!expected.pack || packKey(expected.pack) === packKey(actual.pack));
}

async function firstVisible(locators) {
  for (const locator of locators) {
    const visible = locator.filter({ visible: true }).first();
    if (await visible.isVisible()) return visible;
  }
  return null;
}

async function until(read, timeout = defaultTimeout) {
  const end = Date.now() + timeout;
  do {
    const found = await read();
    if (found) return found;
    await delay(160);
  } while (Date.now() <= end);
  return null;
}

async function ensureSite(page, origin) {
  if (new URL(page.url()).origin !== origin) throw fail('site_unavailable', 'Blinkit did not open the expected storefront.');
  if (/just a moment|attention required|access denied|error page|verification/i.test(await page.title())
      || await page.getByText(/^(?:access denied|sorry,? you have been blocked!?)$/i).first().isVisible()
      || await page.locator('#challenge-running, #challenge-form, iframe[src*="challenges.cloudflare.com"]').first().isVisible()) {
    throw fail('browser_verification', 'Blinkit has blocked or requested verification for this connection. Login cannot continue until Blinkit allows access. Your cart has been kept; this is not a delivery-area error.');
  }
}

async function openPage(page, pathname, origin) {
  const response = await page.goto(new URL(pathname, origin).href, { waitUntil: 'domcontentloaded', timeout: 14_000 });
  await ensureSite(page, origin);
  if (response && response.status() >= 400) throw fail('site_unavailable', 'Blinkit did not load the requested page.');
}

function loginMarkers(page) {
  return [
    page.getByText(/^My Account$/i),
    page.locator('[class*="ProfileButton__Container"]').filter({ hasText: /^ *Account *$/i }),
    page.locator('[data-testid="profile-account"], [class*="ProfileMenu__Container"]'),
  ];
}

async function signedIn(page) {
  if (await firstVisible(loginMarkers(page))) return true;
  return page.evaluate(() => {
    try { return Boolean(JSON.parse(localStorage.getItem('auth') || '{}').accessToken); }
    catch { return false; }
  });
}

function otpInput(page) {
  return page.locator(otpFields).filter({ visible: true });
}

async function otpPrompt(page) {
  if (await otpInput(page).count()) return true;
  return Boolean(await firstVisible([
    page.getByText(/^Enter (?:the |your )?(?:OTP|verification code|[46].?digit code)[.!]?$/i),
    page.getByText(/^We've sent (?:an |a )?(?:OTP|code)/i),
  ]));
}

async function authProblem(page) {
  const alert = await firstVisible([
    page.getByText(/(?:invalid|incorrect|expired) (?:OTP|verification code|code)|(?:OTP|code) (?:is )?(?:invalid|incorrect|expired)|too many attempts|try again later/i),
  ]);
  return Boolean(alert);
}

async function openPlaywright({ environment, origin }) {
  // Initial browsing coordinates only. Product lookup still requires a saved address.
  const geolocation = {
    latitude: Number(environment.CARTWISE_BLINKIT_INITIAL_LATITUDE ?? 28.6279),
    longitude: Number(environment.CARTWISE_BLINKIT_INITIAL_LONGITUDE ?? 77.3649),
  };
  if (!Number.isFinite(geolocation.latitude) || Math.abs(geolocation.latitude) > 90
      || !Number.isFinite(geolocation.longitude) || Math.abs(geolocation.longitude) > 180)
    throw fail('location_configuration', 'The initial Blinkit browsing coordinates are invalid.');
  const { chromium } = await import('playwright-core').catch(() => {
    throw fail('browser_missing', 'The Blinkit browser adapter needs the installed Playwright dependency.');
  });
  const browser = await chromium.launch({
    headless: environment.CARTWISE_BLINKIT_HEADLESS !== 'false',
    ...(environment.CARTWISE_BLINKIT_CHROME_PATH ? { executablePath: environment.CARTWISE_BLINKIT_CHROME_PATH }
      : { channel: environment.CARTWISE_BLINKIT_BROWSER_CHANNEL || 'chrome' }),
  }).catch(() => {
    throw fail('browser_missing', 'The Blinkit browser adapter could not start Chrome.');
  });
  return {
    close: () => browser.close(),
    isConnected: () => browser.isConnected(),
    async openSession() {
      const context = await browser.newContext({ acceptDownloads: false, geolocation });
      try {
        await context.grantPermissions(['geolocation'], {origin});
        const page = await context.newPage();
        page.setDefaultTimeout(defaultTimeout);
        try {
          await openPage(page, '/', origin);
        } catch (error) {
          if (error.code !== 'browser_verification') throw error;
        }
        return new BlinkitSession(context, page, origin, environment.CARTWISE_BLINKIT_INITIAL_AREA ?? (origin === storefront ? 'Sector 62, Noida' : ''));
      } catch (error) {
        await context.close().catch(() => {});
        throw error;
      }
    },
  };
}

export class BlinkitSession {
  constructor(context, page, origin, initialArea = '') {
    this.initialArea = initialArea;
    this.context = context;
    this.page = page;
    this.origin = origin;
    this.addressChoices = new Map();
    this.addressState = new BlinkitAddressState();
    this.addressRequestSequence = 0;
    const sequences = new WeakMap();
    page.on('request', async request => {
      sequences.set(request, ++this.addressRequestSequence);
      const url = new URL(request.url());
      if (url.origin === this.origin && url.pathname === '/v1/layout/search') {
        const headers = await request.allHeaders().catch(() => ({}));
        this.readHeaders = Object.fromEntries(Object.entries(headers).filter(([key]) =>
          ['access_token','auth_key','app_client','app_version','device_id','lat','lon','platform','rn_bundle_version','session_uuid','web_app_version'].includes(key)));
      }
    });
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.origin !== this.origin || !response.ok()
          || !/^\/v\d+\/(?:address\/?|carts\/[^/]+\/?)$/.test(url.pathname)) return;
      const sequence = sequences.get(response.request()) ?? -1;
      void response.json().then(body => this.addressState.observe(url.pathname, body, sequence)).catch(() => {});
    });
  }

  close() { return this.context.close(); }
  isClosed() { return this.page.isClosed(); }

  async findLocations(query) {
    this.phase = 'searching_location';
    await ensureSite(this.page, this.origin);
    const input = this.page.locator('input[name="select-locality"]').first();
    await input.fill('');
    await input.fill(query);
    const rows = this.page.locator(locationRows).filter({visible: true});
    // Autocomplete updates asynchronously; don't send the previous query's rows.
    await delay(800);
    let previous = '', stableSince = Date.now();
    const choices = await until(async () => {
      const labels = (await rows.allTextContents()).map(tidy).filter(Boolean);
      const signature = JSON.stringify(labels);
      if (signature !== previous) { previous = signature; stableSince = Date.now(); }
      return labels.length && Date.now() - stableSince >= 600 ? labels : null;
    });
    this.locationChoices = [...new Set(choices ?? [])].slice(0, 8);
    return this.locationChoices;
  }

  async selectLocation(index) {
    this.phase = 'selecting_location';
    const expected = this.locationChoices?.[index];
    if (!expected) throw fail('location_results_changed', 'Choose a location from a fresh list. Reply with your area and city again.');
    const rows = this.page.locator(locationRows).filter({visible: true});
    const labels = (await rows.allTextContents()).map(tidy);
    const currentIndex = labels.indexOf(expected);
    if (currentIndex < 0) throw fail('location_results_changed', 'Blinkit changed the location results. Reply with your area and city again for a fresh list.');
    const row = rows.nth(currentIndex);
    await row.click();
    const closed = await until(async () => !(await this.page.locator('input[name="select-locality"]').first().isVisible()), 15_000);
    if (!closed) throw fail('location_unconfirmed', 'Blinkit has not confirmed that area. Reply with its number to retry, or CANCEL to stop.');
    this.locationChoices = [];
  }

  async #prepareInitialLocation() {
    await ensureSite(this.page, this.origin);
    if (!(await this.page.locator('input[name="select-locality"]').first().isVisible())) return;
    if (!this.initialLocationAttempts) {
      const detect = await firstVisible([
        this.page.getByRole('button', {name: /^(?:detect|use) (?:my |current |my current )?location$/i}),
      ]);
      if (detect) {
        this.initialLocationAttempts = 1;
        this.phase = 'setting_initial_browsing_location';
        await detect.click();
        let hiddenSince = null;
        const confirmed = await until(async () => {
          await ensureSite(this.page, this.origin);
          if (await this.page.locator('input[name="select-locality"]').first().isVisible()) { hiddenSince = null; return false; }
          hiddenSince ??= Date.now();
          return Date.now() - hiddenSince >= 800;
        }, 8_000);
        console.info('Blinkit initial location attempt', {attempt: 1, confirmed: Boolean(confirmed)});
        if (confirmed) return;
      }
    }
    // Initial browsing area only: never commits a delivery address or permits product lookup.
    if (this.initialArea && !this.initialAreaAttempted) {
      this.initialAreaAttempted = true;
      await ensureSite(this.page, this.origin);
      try {
        const choices = await this.findLocations(this.initialArea);
        if (choices.length) await this.selectLocation(0);
      } catch (error) {
        await ensureSite(this.page, this.origin);
        if (error.code === 'browser_verification') throw error;
        // Leave the normal area chooser available when autocomplete cannot confirm a result.
      }
    }
  }

  async startLogin(phone) {
    this.phase = 'opening_login';
    await ensureSite(this.page, this.origin);
    if (await signedIn(this.page)) return { state: 'logged_in' };
    await this.#prepareInitialLocation();
    if (await otpPrompt(this.page)) {
      throw fail('login_pending', 'A Blinkit code is already pending. Enter that code or reconnect to request another.');
    }
    const phoneInput = () => firstVisible([
      this.page.locator('input[type="tel"], input[autocomplete="tel"], input[name="mobile"]'),
      this.page.getByPlaceholder(/(?:mobile|phone)\s*(?:number)?/i),
      this.page.locator('[class*="Login"] input[inputmode="numeric"], [role="dialog"] input[inputmode="numeric"]'),
    ]);
    if (!(await phoneInput())) {
      this.phase = 'waiting_for_login_control';
      const login = await until(async () => {
        await this.#prepareInitialLocation();
        this.phase = 'waiting_for_login_control';
        await ensureSite(this.page, this.origin);
        const candidate = await firstVisible([
        this.page.getByRole('button', { name: /^log ?in$/i }),
        this.page.locator('[class*="ProfileButton__Container"]').filter({ hasText: /^\s*log ?in\s*$/i }),
        this.page.getByText(/^log ?in$/i),
        ]);
        if (!candidate) return null;
        try { await candidate.click({trial: true, timeout: 500}); return candidate; }
        catch (error) { if (error.name === 'TimeoutError') return null; throw error; }
      }, 15_000);
      if (!login) {
        if (await this.page.locator('input[name="select-locality"]').first().isVisible()) {
          const error = fail('location_required', 'Blinkit is blocking direct login until an initial area is selected. Reply with your area and city or PIN code. Your saved address will be selected after OTP.');
          error.directLoginBlocked = true;
          throw error;
        }
        throw fail('login_unavailable', 'Blinkit did not show its sign-in form in this browser.');
      }
      this.phase = 'opening_phone_form';
      await login.click({timeout: 15_000});
    }
    this.phase = 'waiting_for_phone_form';
    const input = await until(phoneInput, 15_000);
    if (!input) {
      await ensureSite(this.page, this.origin);
      if (await this.page.locator('input[name="select-locality"]').first().isVisible())
        throw fail('location_required', 'Choose your delivery area before continuing to login.');
      throw fail('login_unavailable', 'Blinkit did not show its phone number field.');
    }
    if (phone === undefined) return {state: 'login_ready'};
    this.phase = 'entering_phone';
    await input.fill(phone);
    const submit = await firstVisible([
      this.page.getByRole('button', { name: /^(?:Get OTP|Send OTP|Continue|Next)$/i }),
      this.page.locator('[class*="Login"] button, [role="dialog"] button').filter({ hasText: /^(?:Get OTP|Send OTP|Continue|Next)$/i }),
    ]);
    this.phase = 'requesting_code';
    if (submit) await submit.click();
    else await input.press('Enter');
    this.phase = 'waiting_for_code_confirmation';
    const state = await until(async () => await otpPrompt(this.page) ? 'otp_sent'
      : await authProblem(this.page) ? 'blocked' : null);
    if (state !== 'otp_sent') {
      await ensureSite(this.page, this.origin);
      throw fail('otp_unconfirmed', 'Blinkit did not confirm it sent a code. Wait before requesting another.');
    }
    return { state, expiresIn: otpTimeout / 1000 };
  }

  async submitOtp(code) {
    this.phase = 'submitting_otp';
    await ensureSite(this.page, this.origin);
    if (await signedIn(this.page)) return {state: 'logged_in'};
    try {
      return await this.#submitOtpForm(code);
    } catch (error) {
      if (error.name !== 'TimeoutError') throw error;
      this.phase = 'checking_otp_completion';
      // Blinkit can remove the inputs after automatic OTP submission while a
      // fill/click/Enter action is still waiting on that now-detached control.
      if (await until(() => signedIn(this.page), 5_000)) return {state: 'logged_in'};
      throw error;
    }
  }

  async #submitOtpForm(code) {
    await ensureSite(this.page, this.origin);
    const active = await until(async () => {
      const fields = otpInput(this.page);
      if (await fields.count()) return fields;
      const modalFields = this.page.locator('[role="dialog"] input[maxlength="1"], [class*="Verification"] input[maxlength="1"]').filter({ visible: true });
      return await modalFields.count() ? modalFields : null;
    });
    if (!active) throw retryLogin();
    const count = await active.count();
    if (count > 1 && count !== code.length) throw fail('otp_format', 'Enter every digit in the code Blinkit sent.');
    if (count === 1) await active.first().fill(code);
    else {
      for (const [index, digit] of [...code].entries()) await active.nth(index).fill(digit);
    }

    this.phase = 'waiting_for_otp_auto_submit';
    if (await until(() => signedIn(this.page), 1200)) return { state: 'logged_in' };
    const verify = await firstVisible([this.page.getByRole('button', { name: /^(?:Verify(?: OTP| code)?|Submit|Continue)$/i })]);
    if (verify && await verify.isEnabled()) await verify.click();
    else if (await active.last().isVisible()) await active.last().press('Enter');
    this.phase = 'waiting_for_login_confirmation';
    const state = await until(async () => await signedIn(this.page) ? 'logged_in'
      : await authProblem(this.page) ? 'otp_rejected' : null, 10_000);
    if (state) return { state };
    await ensureSite(this.page, this.origin);
    if (await otpPrompt(this.page)) return { state: 'otp_rejected' };
    throw fail('login_unavailable', 'Blinkit did not confirm this account was signed in.');
  }

  async #openAddresses() {
    this.phase = 'opening_saved_addresses';
    await ensureSite(this.page, this.origin);
    if (!(await signedIn(this.page))) throw retryLogin();
    const rows = this.page.locator(addressRows).filter({ visible: true });
    if (!await rows.count()) {
      const location = await firstVisible([
        this.page.getByRole('button', { name: /^(?:Change|Select) (?:delivery )?(?:address|location)$/i }),
        this.page.locator(addressHeader),
      ]);
      if (location) await location.click();
      const picker = location && await until(async () => await rows.count() || await firstVisible([
        this.page.getByText(/^No saved addresses|^Add new address$/i),
      ]), 2_500);
      if (!picker) {
        const close = await firstVisible([
          this.page.getByRole('button', { name: /^close$/i }),
          this.page.locator('[class*="Modal"] button[aria-label="close" i]'),
        ]);
        if (close) await close.click();
        const cart = await firstVisible([
          this.page.locator('[class*="CartButton__Button"], [class*="CartButton__Container"]').filter({ hasText: /cart/i }),
          this.page.getByRole('button', { name: /^(?:my |view )?cart$/i }),
        ]);
        if (!cart) throw fail('address_unavailable', 'Blinkit did not expose its delivery address picker.');
        await cart.click();
        const change = await until(() => firstVisible([
          this.page.locator('[class*="ListStrip__ActionContainer"]').filter({ hasText: /^\s*Change\s*$/i }),
          this.page.getByRole('button', { name: /^Change address$/i }),
        ]));
        if (!change) throw fail('address_unavailable', 'Blinkit could not open saved addresses.');
        await change.click();
        await until(async () => await rows.count() || await firstVisible([
          this.page.getByText(/^No saved addresses|^Add new address$/i),
        ]));
      }
    }
    return rows;
  }

  async #readAddresses(rows) {
    return rows.evaluateAll(elements => elements.map((element, index) => ({
      index,
      nativeId: element.getAttribute('data-address-id'),
      label: element.querySelector('[class*="AddressLabel"],[data-testid="address-label"]')?.textContent?.trim() || 'Saved address ' + (index + 1),
      details: Array.from(element.querySelectorAll('[class*="AddressDetails"],[data-testid="address-details"]')).at(-1)?.textContent?.trim()
        || element.innerText.replace(/\b(?:edit|delete|remove)\b/gi, '').replace(/\s+/g, ' ').trim(),
      fingerprint: element.innerText.replace(/\s+/g, ' ').trim(),
    })));
  }

  async addresses() {
    const snapshots = await this.#readAddresses(await this.#openAddresses());
    await until(() => this.addressState.saved.length > 0, 2_000);
    this.addressChoices.clear();
    return uniqueAddressSnapshots(snapshots, this.addressState).slice(0, 40).map(snapshot => {
      const id = randomUUID();
      this.addressChoices.set(id, {...snapshot, blinkitId: this.addressState.resolve(snapshot)});
      return { id, label: snapshot.label, details: snapshot.details };
    });
  }

  async chooseAddress(id) {
    this.phase = 'selecting_saved_address';
    const selected = this.addressChoices.get(id);
    if (!selected) throw fail('address_choice_expired', 'Refresh the saved address list and choose an address again.');
    const rows = await this.#openAddresses();
    const candidates = await this.#readAddresses(rows);
    const current = candidates.find(address =>
      address.fingerprint === selected.fingerprint);
    if (!current) throw fail('address_choice_expired', 'Blinkit’s saved address list changed. Refresh the list and try again.');
    const blinkitId = selected.blinkitId ?? this.addressState.resolve(current);
    if (!blinkitId) throw fail('address_id_unavailable', 'Blinkit did not expose an unambiguous ID for this saved address. Reply ADDRESS to refresh the list.');
    const beforeSelection = this.addressRequestSequence;
    await rows.nth(current.index).click();
    this.phase = 'confirming_saved_address';
    const committed = await until(async () => {
      if (await rows.count()) return false;
      return this.addressState.confirms(blinkitId, beforeSelection)
        || confirmsSessionAddress(await readSessionLocation(this.page), blinkitId);
    }, 15_000);
    if (!committed) {
      await ensureSite(this.page, this.origin);
      throw fail('address_unconfirmed', 'Blinkit has not confirmed the selected address ID in its session or cart response yet. Product lookup is paused. Reply ADDRESS to refresh your saved addresses.');
    }
    this.addressChoices.clear();
    this.confirmedAddressId = blinkitId;
    return { state: 'address_selected', id, blinkitAddressId: blinkitId, label: current.label };
  }

  async readSharedCart(sharedId, seedName) {
    if (!/^[a-f0-9-]{36}$/i.test(sharedId ?? '')) return null;
    if (!this.readHeaders) await this.search(seedName);
    if (!this.readHeaders) return null;
    const body = await this.page.evaluate(async ({id, headers}) => {
      const response = await fetch('/layout/assist_waiting_for_payment?cart_type=product&shared_cart_id=' + encodeURIComponent(id),
        {headers, credentials: 'same-origin', signal: AbortSignal.timeout(10000)});
      return response.ok ? response.json().catch(() => null) : null;
    }, {id: sharedId, headers: this.readHeaders}).catch(() => null);
    return parseSharedCartLayout(body, sharedId);
  }

  async search(query) {
    await openPage(this.page, '/s/?q=' + encodeURIComponent(query), this.origin);
    if (!(await signedIn(this.page))) throw retryLogin();
    const productCards = this.page.locator(
      '[data-testid="product-card"], div[role="button"][id], a[href*="/prid/"]'
    ).filter({ visible: true, hasText: /₹|out of stock|sold out/i });
    const ready = await until(async () => await productCards.count()
      || await firstVisible([this.page.getByText(/^(?:No results found|No products found)/i)]));
    if (!ready) throw fail('catalogue_unavailable', 'Blinkit did not show products for the confirmed address.');
    const raw = await productCards.evaluateAll((cards, unitSource) => cards.slice(0, 65).flatMap(card => {
      const lines = (card.innerText || '').split('\n').map(word => word.trim()).filter(Boolean);
      const add = card.querySelector('[class*="AddToCart"], button, [role="button"]');
      const stockText = lines.join(' ');
      const outOfStock = /out of stock|sold out|currently unavailable/i.test(stockText);
      const quantityControl = card.querySelector('[data-testid="cart-quantity"]');
      const increment = card.querySelector('.icon-plus');
      const decrement = card.querySelector('.icon-minus');
      const hasQuantity = Boolean(quantityControl && /^\d+$/.test(quantityControl.textContent.trim()) && Number(quantityControl.textContent.trim()) > 0)
        || Boolean(increment && decrement && lines.some(line => /^\d+$/.test(line) && Number(line) > 0));
      const includesAdd = Boolean(add && /^(?:add|\+)$/i.test((add.innerText || '').trim())) || lines.some(line => /^ADD$/i.test(line)) || hasQuantity;
      if (!includesAdd && !outOfStock) return [];
      const name = card.querySelector('[class*="ProductTitle"], [class*="line-clamp-2"], [data-testid="product-name"]')?.textContent?.trim()
        || lines.find(line => /[a-z]{3}/i.test(line) && !/min$|^add$|out of stock|sold out|% off/i.test(line));
      const variant = card.querySelector('[class*="ProductVariant"], [class*="ProductUnit"], [data-testid="product-unit"]')?.textContent?.trim()
        || lines.map(line => line.match(new RegExp('^' + unitSource + '$', 'i'))?.[1]).find(Boolean);
      const href = card.matches('a[href*="/prid/"]') ? card.getAttribute('href')
        : card.querySelector('a[href*="/prid/"]')?.getAttribute('href');
      return [{ name, variant, href, cardId: card.id, price: lines.find(line => /^₹\s*\d/.test(line)),
        hasVariants: /\b[2-9]\d*\s+options?\b/i.test(stockText),
        inStock: includesAdd && !outOfStock }];
    }), unitPattern.source);
    const unique = new Map();
    for (const card of raw) {
      if (!card.name || !card.variant) continue;
      const url = card.href ? new URL(card.href, this.origin) : null;
      const id = url?.origin === this.origin && /\/prid\/(\d{1,12})\/?$/.exec(url.pathname)?.[1];
      const legacyCardId = numericId.test(card.cardId) ? card.cardId : null;
      const product = { id: id || legacyCardId, name: tidy(card.name), variant: tidy(card.variant),
        url: id ? this.origin + url.pathname : null, price: card.price ?? null, inStock: card.inStock,
        hasVariants: card.hasVariants };
      const productKey = [product.id ?? '', key(product.name), packKey(product.variant)].join('/');
      if (!unique.has(productKey)) unique.set(productKey, product);
    }
    if (!unique.size && !(await firstVisible([this.page.getByText(/^(?:No results found|No products found)/i)]))) {
      throw fail('catalogue_unavailable', 'Blinkit did not provide enough information to match exact product variants.');
    }
    return [...unique.values()].slice(0, 16);
  }

  async productLabel(product) {
    const id = String(product.id ?? '');
    if (!numericId.test(id)) return null;
    const detail = await this.context.newPage();
    detail.setDefaultTimeout(defaultTimeout);
    try {
      await openPage(detail, '/prn/product/prid/' + id, this.origin);
      const raw = await detail.evaluate(() => {
        const entry = window.grofers?.PRELOADED_STATE?.ui?.pdp?.bffPdp?.bffData
          ?.tracking?.le_meta?.custom_data?.seo;
        if (!entry || !Array.isArray(entry.attributes)) return null;
        const allowed = new Set(['unit', 'ingredients', 'nutrition information']);
        const attributes = entry.attributes.filter(field =>
          [field?.name, field?.attribute_name].some(name => allowed.has(name?.toLowerCase().trim()) || /(?:protein|carbohydrate|sugar|fat|cholesterol|sodium|salt|energy|fibre|fiber).*per\s*100\s*(?:g|ml)|serv(?:e|ing) size|nutritional/i.test(name ?? '')))
          .map(({name, attribute_name, value}) => ({ name, attribute_name, value }));
        return { id: entry.id, product_name: entry.product_name, attributes };
      });
      const structured = raw && extractBlinkitLabel({ tracking: { le_meta: { custom_data: { seo: raw } } } }, id);
      if (structured) return structured;
      // Some exact SKUs put ingredients in the PDP description, not in attributes.
      // Bind this fallback to the structured product ID and pack; never use similar products.
      if(String(raw?.id)===id){
        const pack=raw.attributes.find(a=>a.name?.trim().toLowerCase()==='unit')?.value?.trim();
        const ingredients=await detail.evaluate(()=>{
          const root=document.querySelector('[class*="PdpSeoContainerstyles__ContentContainer"]');
          if(!root)return '';
          const headings=[...root.querySelectorAll('h2,h3,h4')].filter(n=>n.textContent.trim().toLowerCase()==='ingredients');
          if(headings.length!==1)return '';
          const parts=[];
          for(let n=headings[0].nextElementSibling;n;n=n.nextElementSibling){
            const text=n.innerText?.trim();
            if(!text)continue;
            if(/^H[1-6]$/.test(n.tagName))break;
            if(!['P','UL','OL'].includes(n.tagName)||n.querySelector('a'))return '';
            parts.push(text);
          }
          return parts.join('; ').slice(0,6000);
        });
        if(raw.product_name&&pack&&ingredients)return {id,name:raw.product_name,pack,ingredients,
          nutrition:nutritionFromAttributes(raw.attributes),ingredientSource:'product-description',
          sourceNote:'Ingredients from Blinkit product description, not a verified package label. The list may be incomplete.',
          sourceUrl:'https://blinkit.com/prn/product/prid/'+id};
      }

      const more = await firstVisible([detail.getByText(/^View more details$/i)]);
      if (more) await more.click().catch(() => {});
      const productData = await detail.evaluate(() => {
        const field = expected => {
          const labels = [...document.querySelectorAll('dt, h3, h4, th, div, span')]
            .filter(node => !node.children.length && node.textContent.trim().toLowerCase() === expected);
          return labels.map(node => node.nextElementSibling?.innerText || node.parentElement?.nextElementSibling?.innerText)
            .map(text => text?.trim()).find(Boolean) ?? '';
        };
        const name = document.querySelector('[class*="ProductName"], [data-testid="product-name"]')?.textContent?.trim()
          || field('product name');
        return { name, pack: field('unit'), ingredients: field('ingredients'),
          nutrition: [...new Set([...document.querySelectorAll('dt, h3, h4, th, div, span')].filter(n => !n.children.length).map(n => n.textContent.trim()).filter(t => /^(?:(?:protein|total carbohydrate|total sugar|added sugar|total fat|saturated fat|trans fat|cholesterol|sodium|salt|energy|fibre|fiber) per 100 (?:g|ml)|serv(?:e|ing) size|nutrition(?:al)? information)$/i.test(t)))].map(title => title + ': ' + field(title.toLowerCase())).join('\n') };
      });
      return productData.name && productData.pack && productData.ingredients ? {
        ...productData, id, sourceUrl: 'https://blinkit.com/prn/product/prid/' + id,
      } : null;
    } finally {
      await detail.close().catch(() => {});
    }
  }
}

export function createUnofficialBlinkit({ environment = process.env, open = openPlaywright,
  origin = storefront, now = Date.now } = {}) {
  const owners = new Map();
  const requests = new Map();
  let browserPromise;

  function checkOwner(owner) {
    if (typeof owner !== 'string' || !owner.trim() || owner.length > 128) {
      throw fail('invalid_owner', 'Connect a verified chat before using Blinkit.');
    }
  }

  function scheduleExpiry(owner, record) {
    clearTimeout(record.timer);
    record.timer = setTimeout(() => void close(owner).catch(() => {}), sessionTtl);
    record.timer.unref();
  }

  async function getBackend() {
    if (!browserPromise) {
      browserPromise = Promise.resolve().then(() => open({ environment, origin }))
        .catch(error => { browserPromise = undefined; throw error; });
    }
    const current = browserPromise;
    const backend = await current;
    if (backend.isConnected?.() === false) {
      if (browserPromise === current) browserPromise = undefined;
      return getBackend();
    }
    return backend;
  }

  function queue(owner, action, create = false) {
    checkOwner(owner);
    let record = owners.get(owner);
    if (!record && !create) return Promise.reject(retryLogin());
    if (!record) {
      if (owners.size >= maxOwners) return Promise.reject(fail('browser_busy', 'The Blinkit browser is busy. Try again shortly.'));
      record = { session: null, state: 'signed_out', selected: null, complete: Promise.resolve() };
      owners.set(owner, record);
    }
    if (record.closing) return Promise.reject(retryLogin());
    scheduleExpiry(owner, record);
    const pending = record.complete.then(async () => {
      if (owners.get(owner) !== record) throw retryLogin();
      record.session ??= await (await getBackend()).openSession();
      return action(record);
    }).catch(async error => {
      const page = record.session?.page;
      const inputs = page && !page.isClosed() ? await page.locator('input').evaluateAll(nodes =>
        nodes.map(node => ({type: node.type, name: node.name, placeholder: node.placeholder,
          visible: Boolean(node.getClientRects().length)}))).catch(() => []) : [];
      console.warn('Blinkit browser step failed', {code: error.code ?? null, type: error.name,
        phase: record.session?.phase ?? 'opening_browser', inputs});
      if ((!record.session || record.session.isClosed?.()) && owners.get(owner) === record) {
        clearTimeout(record.timer);
        owners.delete(owner);
      }
      if (error instanceof BlinkitBrowserError) throw error;
      if (error.name === 'TimeoutError') {
        throw fail('browser_timeout', 'Blinkit took too long to respond. Keep its browser window open and retry this step. If a location or verification prompt is visible there, complete it first.');
      }
      throw fail('browser_unavailable', 'The Blinkit browser could not finish this step. Try again from your account.');
    });
    record.complete = pending.catch(() => {});
    return pending;
  }

  function needAccount(record) {
    if (record.state !== 'logged_in') throw retryLogin();
  }

  function needAddress(record) {
    needAccount(record);
    if (!record.selected) throw fail('address_required', 'Choose the delivery address in Blinkit before checking product availability.');
  }

  function startLogin(owner, input) {
    const phone = String(input ?? '').replace(/[\s()-]+/g, '').replace(/^\+?91(?=\d{10}$)/, '');
    if (!/^[6-9]\d{9}$/.test(phone)) return Promise.reject(fail('phone_format', 'Enter the 10-digit Indian mobile number for your Blinkit account.'));
    return queue(owner, async record => {
      if (record.state === 'logged_in') return { state: 'logged_in' };
      if (record.state === 'otp_sent' && now() < record.otpExpiry) {
        return { state: 'otp_sent', expiresIn: Math.ceil((record.otpExpiry - now()) / 1000) };
      }
      for (const [usedOwner, time] of requests) {
        if (now() - time >= sendCooldown) requests.delete(usedOwner);
      }
      if (requests.has(owner)) throw fail('otp_cooldown', 'Wait a moment before requesting another Blinkit code.');
      if (record.state === 'otp_sent') {
        await record.session.close();
        record.session = await (await getBackend()).openSession();
      }
      requests.set(owner, now());
      let result;
      try {
        result = await record.session.startLogin(phone);
      } catch (error) {
        if (['browser_verification', 'location_required', 'login_unavailable'].includes(error.code)) requests.delete(owner);
        throw error;
      }
      record.state = result.state;
      record.otpExpiry = now() + otpTimeout;
      record.attempts = 0;
      return result;
    }, true);
  }

  function submitOtp(owner, input) {
    const code = String(input ?? '').trim();
    if (!/^\d{4,6}$/.test(code)) return Promise.reject(fail('otp_format', 'Enter the Blinkit code as digits.'));
    return queue(owner, async record => {
      if (record.state === 'logged_in') return { state: 'logged_in' };
      if (record.state !== 'otp_sent' || now() >= record.otpExpiry) throw retryLogin();
      if (record.attempts >= 4) throw fail('otp_attempt_limit', 'This Blinkit code has reached its attempt limit. Reconnect to start again.');
      record.attempts++;
      const response = await record.session.submitOtp(code);
      if (response.state === 'logged_in') {
        record.state = 'logged_in';
        record.otpExpiry = 0;
      }
      return response;
    });
  }

  const addresses = owner => queue(owner, record => {
    needAccount(record);
    return record.session.addresses();
  });

  const chooseAddress = (owner, id) => queue(owner, async record => {
    needAccount(record);
    record.selected = null;
    const response = await record.session.chooseAddress(id);
    if (response.state === 'address_selected') record.selected = id;
    return response;
  });

  async function getLabel(session, product) {
    const identityKey = identity(product);
    if (!identityKey.id) return null;
    const label = await session.productLabel(identityKey).catch(() => null);
    return label?.ingredients && sameIdentity(identityKey, label) ? label : null;
  }

  function search(owner, input, { includeLabels = true } = {}) {
    const query = tidy(input);
    if (!query || query.length > 160) return Promise.reject(fail('invalid_query', 'Enter a product name with 1 to 160 characters.'));
    return queue(owner, async record => {
      needAddress(record);
      const found = await record.session.search(query);
      if (!includeLabels) return found;
      const labels = await Promise.all(found.slice(0, 5).map(product => getLabel(record.session, product)));
      return found.map((product, index) => labels[index]
        ? { ...product, url: product.url ?? labels[index].sourceUrl, label: labels[index] } : product);
    });
  }

  function labels(owner, lines) {
    if (!Array.isArray(lines)) return Promise.reject(fail('invalid_cart', 'Provide the parsed cart lines for Blinkit verification.'));
    return queue(owner, async record => {
      needAddress(record);
      const result = [...lines];
      const deadline = now() + 35_000;
      for (let index = 0; index < result.length && index < 20 && now() < deadline; index++) {
        const line = result[index];
        if (!line || line.label || exclusionReason(line)) continue;
        const expected = identity(line);
        if (!expected.name || line.exactPackRequired && !expected.id && !expected.pack) continue;
        if (expected.id) {
          const label = await getLabel(record.session, expected);
          if (label) result[index] = { ...line, productId: label.id ?? expected.id, variant: label.pack, label };
          continue;
        }
        const hits = (await record.session.search(expected.name).catch(() => [])).filter(candidate =>
          candidate.id && sameIdentity(expected, candidate));
        const exact = new Map(hits.map(hit => [hit.id + '/' + packKey(hit.variant), hit]));
        if (exact.size !== 1 || !expected.pack && [...exact.values()].some(hit => hit.hasVariants)) {
          if (exact.size) result[index] = { ...line, candidates: [...exact.values()].map(({ id, name, variant }) => ({ id, name, variant })) };
          continue;
        }
        const label = await getLabel(record.session, exact.values().next().value);
        if (label) result[index] = { ...line, productId: exact.values().next().value.id, variant: label.pack, ...(exact.values().next().value.price ? {price:exact.values().next().value.price}:{}), label };
      }
      return result;
    });
  }

  async function close(owner) {
    if (owner === undefined) {
      await Promise.all([...owners.keys()].map(close));
      const browser = await browserPromise?.catch(() => {});
      browserPromise = undefined;
      await browser?.close();
      return;
    }
    const record = owners.get(owner);
    if (!record) return;
    record.closing = true;
    clearTimeout(record.timer);
    await record.complete;
    await record.session?.close().catch(() => {});
    if (owners.get(owner) === record) owners.delete(owner);
  }

  const shareCart = (owner,products) => queue(owner,async record => { needAddress(record); return shareConfirmedCart(record.session,products); });

  const addToCart = (owner, product) => queue(owner, async record => {
    needAddress(record);
    try { return await addExactProduct(record.session, product); }
    catch (e) { if (e.code) throw new BlinkitBrowserError(e.code, e.message); throw e; }
  });

  const resolveCart = (owner, sharedId, seedName) => queue(owner, async record => {
    needAddress(record);
    return record.session.readSharedCart?.(sharedId, seedName) ?? null;
  });

  const prepareLogin = owner => queue(owner, async record => {
    const result = await record.session.startLogin();
    if (result.state === 'logged_in') record.state = 'logged_in';
    return result;
  }, true);
  const findLocations = (owner, query) => queue(owner, record => record.session.findLocations(tidy(query).slice(0, 160)));
  const selectLocation = (owner, index) => queue(owner, record => record.session.selectLocation(index));
  return { shareCart, addToCart, resolveCart, prepareLogin, startLogin, submitOtp, addresses, chooseAddress, search, labels, close, findLocations, selectLocation };
}

export const { startLogin, submitOtp, addresses, chooseAddress, search, labels, close } = createUnofficialBlinkit();
