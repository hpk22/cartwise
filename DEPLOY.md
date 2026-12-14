# Render pilot deployment

Upload the contents of this cartwise folder into the root of a private GitHub repository. Exclude .env, node_modules, blinkit-labels, HAR captures and diagnostic logs. Keep .env.example as the empty configuration reference.

1. In Render, select New > Blueprint, connect the repository, and review render.yaml. The supplied configuration selects a paid Starter instance in Singapore. Review its current price before creating it. Use one instance because sessions are in memory.
2. Set OPENROUTER_API_KEY using Render's secret environment field. Do not commit it. The website does not require WhatsApp or ngrok credentials.
3. Deploy. Docker installs Linux Chromium and starts the Node server on Render's PORT, listening on 0.0.0.0. The health path is /healthz.
4. Open the assigned HTTPS onrender.com URL. Test a real shared cart, phone/OTP, saved address, score, swap and native cart link from a phone before inviting people. A healthy web server does not prove Blinkit accepts a cloud-hosted browser.
5. If also moving WhatsApp, configure its existing secrets plus PUBLIC_ORIGIN with this HTTPS origin and update Meta's callback to /webhook separately. The current laptop webhook remains unchanged by this deployment.

## Current operational limits

This is a small pilot, not a large-scale deployment. The adapter permits eight browser sessions, but available memory may support fewer. Watch memory and start with a few testers. Sessions expire after 30 minutes and disappear on restart/deploy. Do not enable multiple instances without shared session storage and browser-worker routing.

Render free instances sleep when idle, which interrupts the in-memory login experience; the Blueprint therefore uses paid compute. No paid service is created merely by adding these files.

Blinkit may reject datacenter IPs or require human verification. Validate from Render before launch; do not bypass verification. Chromium and browser automation must work on the host, not just the website homepage.

There is no public-user billing or AI budget enforcement yet. Use a limited-budget OpenRouter key for the pilot. Native swap sharing refuses to show links containing unrelated web-cart items. Scores are AI comparisons; description-only ingredient sources are marked as potentially incomplete.

## Local container verification

With Docker installed, run from this directory:

    docker build -t cartwise .
    docker run --rm -p 10000:10000 --env-file .env -e HOST=0.0.0.0 -e PORT=10000 -e CARTWISE_BLINKIT_HEADLESS=true -e CARTWISE_BLINKIT_CHROME_PATH=/usr/bin/chromium cartwise

Visit http://localhost:10000/healthz and then the homepage. Runtime overrides above avoid Windows paths and localhost-only settings from a local .env.
