# Cartwise

Mobile website for reviewing a shared Blinkit grocery cart using product ingredients and nutrition, then finding locally available alternatives.

## Flow

Paste a Blinkit cart link, connect with phone and OTP, choose a saved delivery address, and review item scores plus an average cart score. For items below 50, view up to three comparable alternatives with prices and label comparisons. Selecting a swap adds one pack to the connected web cart and requests a native Blinkit cart link. A link is only shown when its SKU IDs and quantities exactly match all selected swaps; unrelated cart items are never silently removed. Checkout remains in Blinkit.

## Run locally

Requires Node.js 22+ and Google Chrome.

    npm ci
    npm start

Copy .env.example to .env and set OPENROUTER_API_KEY. The default website is http://127.0.0.1:8787. Docker supplies Linux Chromium automatically. Optional WhatsApp configuration is listed in .env.example; it is not required for the website.

## Deploy

See [DEPLOY.md](DEPLOY.md). The Render Blueprint uses Docker, a single paid Starter instance, and the /healthz endpoint. Review pricing before creating the service. Put secrets in Render environment variables, never in GitHub.

## Data and limitations

- Each shopper receives an isolated browser context. Searches require the shopper's confirmed saved delivery address.
- Exact product identity and pack are checked before scoring. Missing evidence remains unscored. Structured nutrition preserves its stated serving basis.
- Ingredients may come from the exact product's written Blinkit description when the ingredient attribute is absent; the website marks that source as potentially incomplete.
- Scores are AI shopping comparisons, not medical ratings. A higher price or an unfamiliar additive name alone does not establish health benefits or harm.
- Sessions are in memory, expire after 30 idle minutes, and are lost on restart. The adapter caps concurrent browser sessions at eight; actual capacity depends on host memory. This is a small pilot, not a large-scale service.
- Blinkit can require human verification or restrict cloud-hosted browsers. Test login, address selection, scoring and native sharing on the deployed host before inviting users.
- Web and phone app carts may not synchronize. Native cart links provide the phone handoff, subject to Blinkit's stock and price checks.

## Development

    npm test

Browser fixture tests currently expect installed Chrome; some use its Windows installation path. No API keys are needed for the automated fixture tests. Live scoring requires a configured provider key.

Browser-flow reference: [hereisSwapnil/blinkit-mcp](https://github.com/hereisSwapnil/blinkit-mcp). Cartwise is not affiliated with Blinkit.
