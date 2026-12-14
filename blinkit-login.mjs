export function createBlinkitLogin(browser, send, resume) {
  const sessions = new Map()
  async function prepare(owner, session) {
    session.stage = 'preparing'
    try {
      const result = await browser.prepareLogin(owner)
      if (result.state === 'logged_in') return showAddresses(owner, session)
      if (result.state !== 'login_ready') throw Error('Location not confirmed')
      session.stage = 'phone'
      return send(owner, 'Blinkit is ready for login. Reply with your 10-digit Indian mobile number. Blinkit will send an SMS code. Reply CANCEL to stop.')
    } catch (error) {
      if (error.code === 'location_required') {
        session.stage = 'location'
        return send(owner, 'Blinkit is requiring an initial area before it will open login. Reply with your area and city or PIN code. After OTP, you will choose your saved delivery address.')
      }
      session.stage = 'prepare_retry'
      return send(owner, (error.name === 'BlinkitBrowserError' ? error.message : 'Blinkit could not prepare login.') + ' Reply RETRY or CANCEL.')
    }
  }
  async function showAddresses(owner, session) {
    session.addresses = await browser.addresses(owner)
    session.stage = 'address'
    if (!session.addresses.length) {
      return send(owner, 'Add a saved delivery address in Blinkit, then reply ADDRESS.')
    }
    return send(owner, ['Choose your Blinkit delivery address. Reply with its number.',
      ...session.addresses.map((address, index) => (index + 1) + '. ' + address.label + ' ' + (address.details ?? ''))].join('\n'))
  }
  return {
    ready(owner) { return sessions.get(owner)?.stage === 'ready' },
    async begin(owner) {
      const session = {stage: 'preparing', expires: Date.now() + 15 * 60 * 1000}
      sessions.set(owner, session)
      await send(owner, 'I’m opening Blinkit login. Your saved delivery address will be selected after OTP.')
      return prepare(owner, session)
    },
    async handle(owner, text) {
      const session = sessions.get(owner)
      if (!session) return false
      if (session.expires < Date.now() || /^cancel$/i.test(text)) {
        sessions.delete(owner)
        await browser.close(owner)
        await send(owner, 'Blinkit login ended. Send your cart again to reconnect.')
        return true
      }
      if (session.stage === 'ready') return false
      try {
        if (session.stage === 'prepare_retry') {
          await prepare(owner, session)
        } else if (session.stage === 'location') {
          session.locations = await browser.findLocations(owner, text)
          if (!session.locations.length) {
            await send(owner, 'No locations found. Try your area name and city.')
          } else {
            session.stage = 'location_choice'
            await send(owner, ['Choose your area. Reply with its number.',
              ...session.locations.map((label, index) => (index + 1) + '. ' + label)].join('\n'))
          }
        } else if (session.stage === 'location_choice') {
          const index = Number(text) - 1
          if (!/^\d+$/.test(text) || !session.locations[index]) {
            await send(owner, 'Choose a location number from the list.')
            return true
          }
          await browser.selectLocation(owner, index)
          await prepare(owner, session)
        } else if (session.stage === 'phone') {
          const phone = text.replace(/[\s+-]/g, '').replace(/^91(?=\d{10}$)/, '')
          if (!/^[6-9]\d{9}$/.test(phone)) {
            await send(owner, 'Enter your 10-digit Indian Blinkit mobile number.')
            return true
          }
          const result = await browser.startLogin(owner, phone)
          if (result.state === 'logged_in') await showAddresses(owner, session)
          else if (result.state === 'otp_sent') {
            session.stage = 'otp'
            await send(owner, 'Blinkit sent an SMS code. Reply with the code to finish signing in.')
          } else throw Error('Login did not start.')
        } else if (session.stage === 'otp') {
          if (!/^\d{4,6}$/.test(text)) {
            await send(owner, 'Reply with the SMS verification code or CANCEL.')
            return true
          }
          const result = await browser.submitOtp(owner, text)
          if (result.state === 'logged_in') await showAddresses(owner, session)
          else await send(owner, 'Blinkit could not verify that code. Try again or reply CANCEL.')
        } else if (session.stage === 'address') {
          if (/^address$/i.test(text)) await showAddresses(owner, session)
          else {
            const address = session.addresses[Number(text) - 1]
            if (!/^\d+$/.test(text) || !address) {
              await send(owner, 'Reply with a number from your delivery address list.')
              return true
            }
            const result = await browser.chooseAddress(owner, address.id)
            if (result.state !== 'address_selected') throw Error('Address was not confirmed.')
            session.stage = 'ready'
            session.expires = Date.now() + 24 * 60 * 60 * 1000
            session.addresses = []
            await send(owner, 'Blinkit is connected. I’m checking your cart’s labels at the selected address.')
            await resume(owner)
          }
        }
      } catch (error) {
        if (error.code === 'location_results_changed') {
          session.stage = 'location'
          await send(owner, error.message)
          return true
        }
        if (error.code === 'location_unconfirmed') {
          await send(owner, error.message)
          return true
        }
        if (error.code === 'location_required') {
          session.stage = 'location'
          await send(owner, error.directLoginBlocked ? error.message : 'Blinkit needs your delivery area before login. Reply with your area and city or PIN code.')
          return true
        }
        await send(owner, error.name === 'BlinkitBrowserError' ? error.message : 'Blinkit could not complete this step. Try again or reply CANCEL.')
      }
      return true
    }
  }
}
