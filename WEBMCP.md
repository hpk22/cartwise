# Blinkit WebMCP stock pilot

Blinkit exposes [shopping tools in its own web page](https://blinkit.com/llms.txt). Cartwise can call the documented `get_session` and `search_products` tools in a dedicated local Chrome tab. Blinkit must report a signed-in session with a committed delivery address and return explicit in-stock flags. Product names and exact units are the only fields Cartwise receives from the lookup.

This pilot supports one paired WhatsApp tester. The tester should run the browser and the backend on their own machine, sign in directly on Blinkit, and choose the delivery address they want to use. The tab contains the tester's signed-in session, so the browser's debugger must remain loopback-only. Keep the dedicated profile and its debug port private. Other WhatsApp senders continue using the normal review flow.

## Setup on Windows

1. Open PowerShell in the shared project workspace. Start a separate Chrome profile in a visible window for the tester.

   ```powershell
   $pilotChrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
   $pilotProfile = Join-Path (Get-Location) 'work/cartwise-pilot-chrome'
   & $pilotChrome "--user-data-dir=$pilotProfile" '--remote-debugging-address=127.0.0.1' '--remote-debugging-port=9226' 'https://blinkit.com/'
   ```

2. In the pilot Chrome window, enable `chrome://flags/#enable-webmcp-testing` if required by the installed Chrome version. Relaunch if Chrome requests it. Chrome's [WebMCP setup guide](https://developer.chrome.com/docs/ai/webmcp) describes browser requirements. Complete any verification directly in Chrome, then sign in and confirm a saved delivery address on Blinkit.
3. Identify your Blinkit tab ID from the loopback debugging endpoint. Recheck it when you close and reopen the tab.

   ```powershell
   Invoke-RestMethod 'http://127.0.0.1:9226/json/list' |
       Where-Object { $_.type -eq 'page' -and $_.url -like 'https://blinkit.com/*' } |
       Select-Object id, url
   ```

4. In the Cartwise backend's private environment, set `CARTWISE_WEBMCP_PORT=9226`, `CARTWISE_WEBMCP_TARGET_ID` to that tab ID, and `CARTWISE_WEBMCP_TESTER_WA_ID` to the tester's WhatsApp sender ID. Set `CARTWISE_WEBMCP_SHOPPER_TOKEN` to a newly generated private random value of at least 24 characters. Restart Cartwise. The backend supplies this token only after matching a verified WhatsApp webhook sender to the configured tester. Keep the token out of links, chat messages, QR codes, and screenshots.
5. Tap the alternatives button on a cart scoring below 50 using the paired WhatsApp sender. A successful response reflects stock for the confirmed address in the paired tab at the time of that search. If the check fails, the bot reports the unavailable stock check. Close the dedicated Chrome profile at the end of the pilot.

## Verification

`node --test webmcp.test.mjs` checks pairing, location gating, stock validation, address changes, and serialized tool calls. The adapter also passed a Chrome 158 smoke test against a local page that registered synthetic WebMCP tools. At the live Blinkit storefront, a separate signed-out headless probe reached Blinkit's browser verification screen before the page registered shopping tools. A tester can use the visible browser to complete verification and sign in to test live stock. The module leaves checkout, cart edits, and address changes in Blinkit.
