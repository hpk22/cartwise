import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {createUnofficialBlinkit} from './unofficial-blinkit.mjs'

test('location popup arriving after page load is handled before login', async () => {
  const server = createServer((_request, response) => {
    response.setHeader('content-type','text/html')
    response.end(`<title>Delayed location fixture</title><button id="login" disabled>Login</button><script>
      const login = document.querySelector('#login');
      setTimeout(() => {
        const panel = document.createElement('div');
        panel.innerHTML = '<input name="select-locality"><button>Detect my location</button>';
        document.body.append(panel);
        panel.querySelector('button').onclick = () => navigator.geolocation.getCurrentPosition(() => { panel.remove(); login.disabled = false; });
      }, 800);
      login.onclick = () => document.body.innerHTML = '<input type="tel">';
    </script>`)
  })
  server.listen(0,'127.0.0.1'); await once(server,'listening')
  const adapter = createUnofficialBlinkit({origin:`http://127.0.0.1:${server.address().port}`,environment:{CARTWISE_BLINKIT_HEADLESS:'true'}})
  try { assert.equal((await adapter.prepareLogin('late-location')).state,'login_ready') }
  finally {await adapter.close();server.close()}
})

test('automatic OTP submission removes the form and still reaches saved addresses', async () => {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html')
    response.end(`<title>Auto OTP fixture</title><input type="tel"><button>Get OTP</button><script>
      document.querySelector('button').onclick = () => {
        document.body.innerHTML = '<input autocomplete="one-time-code">';
        document.querySelector('input').oninput = () => {
          document.body.innerHTML = '<p>Signing in</p>';
          setTimeout(() => document.body.innerHTML = '<span data-testid="profile-account">My Account</span><div data-testid="saved-address"><span data-testid="address-label">Home</span><span data-testid="address-details">Park Avenue</span></div>', 250);
        };
      };
      </script>`)
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const adapter = createUnofficialBlinkit({origin:`http://127.0.0.1:${server.address().port}`, environment:{CARTWISE_BLINKIT_HEADLESS:'true'}})
  try {
    assert.equal((await adapter.prepareLogin('auto-otp')).state, 'login_ready')
    assert.equal((await adapter.startLogin('auto-otp', '9876543210')).state, 'otp_sent')
    assert.equal((await adapter.submitOtp('auto-otp', '1234')).state, 'logged_in')
    assert.equal((await adapter.addresses('auto-otp'))[0].label, 'Home')
  } finally {await adapter.close(); server.close()}
})

test('saved address is confirmed by response ID despite unrelated header text', async () => {
  const server = createServer((_request, response) => {
    if (_request.url === '/v4/address') return response.end(JSON.stringify({addresses:[{id:'home-id',display_address:'Home Flat 12 Building Blue Park Avenue Test City'}]}));
    if (_request.url === '/v5/carts/test') return response.end(JSON.stringify({cart_data:{address_id:'home-id'}}));
    response.setHeader('content-type', 'text/html')
    response.end(`<title>Saved address fixture</title><span data-testid="profile-account">My Account</span>
      <div class="LocationBar__Title">Delivery in 10 minutes</div><div class="LocationBar__Address">Old locality</div>
      <div data-testid="saved-address">Home Flat 12 Building Blue Park Avenue Test City</div>
      <script>setTimeout(() => fetch('/v4/address'), 700); document.querySelector('[data-testid="saved-address"]').onclick = () => {
        fetch('/v5/carts/test'); document.querySelector('[data-testid="saved-address"]').remove();
        document.querySelector('.LocationBar__Address').textContent = 'Unrelated truncated header';
      };</script>`)
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const adapter = createUnofficialBlinkit({origin:`http://127.0.0.1:${server.address().port}`, environment:{CARTWISE_BLINKIT_HEADLESS:'true'}})
  try {
    assert.equal((await adapter.prepareLogin('saved')).state, 'logged_in')
    const [address] = await adapter.addresses('saved')
    assert.match(address.details, /Park Avenue/)
    assert.equal((await adapter.chooseAddress('saved', address.id)).state, 'address_selected')
  } finally { await adapter.close(); server.close() }
})

test('saved address is confirmed by session ID without a cart response', async () => {
  const server = createServer((_request, response) => {
    if (_request.url === '/v4/address') return response.end(JSON.stringify({addresses:[{id:'home-id',display_address:'Home Flat 12 Building Blue Park Avenue Test City'}]}));
    if (_request.url === '/v5/carts/test') return response.end(JSON.stringify({cart_data:{address_id:'home-id'}}));
    response.setHeader('content-type', 'text/html')
    response.end(`<title>Saved address fixture</title><span data-testid="profile-account">My Account</span>
      <div class="LocationBar__Title">Delivery in 10 minutes</div><div class="LocationBar__Address">Old locality</div>
      <div data-testid="saved-address">Home Flat 12 Building Blue Park Avenue Test City</div>
      <script>setTimeout(() => fetch('/v4/address'), 700); document.querySelector('[data-testid="saved-address"]').onclick = () => {
        localStorage.setItem('location',JSON.stringify({coords:{addressId:'home-id',isDefault:false}})); document.querySelector('[data-testid="saved-address"]').remove();
        document.querySelector('.LocationBar__Address').textContent = 'Unrelated truncated header';
      };</script>`)
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const adapter = createUnofficialBlinkit({origin:`http://127.0.0.1:${server.address().port}`, environment:{CARTWISE_BLINKIT_HEADLESS:'true'}})
  try {
    assert.equal((await adapter.prepareLogin('saved')).state, 'logged_in')
    const [address] = await adapter.addresses('saved')
    assert.match(address.details, /Park Avenue/)
    assert.equal((await adapter.chooseAddress('saved', address.id)).state, 'address_selected')
  } finally { await adapter.close(); server.close() }
})

test('direct login reaches OTP without selecting an initial location', async () => {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html')
    response.end(`<title>Direct login fixture</title><input name="select-locality"><button disabled>Login</button>
      <script>
      {
        const login = document.querySelector('button');
        setTimeout(() => login.disabled = false, 1000);
        login.onclick = () => {
          document.body.innerHTML = '<input type="tel"><button>Get OTP</button>';
          document.querySelector('button').onclick = () => {
            if (document.querySelector('input').value !== '9876543210') return;
            document.body.innerHTML = '<input autocomplete="one-time-code">';
          };
        };
      };
      </script>`)
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const adapter = createUnofficialBlinkit({origin:`http://127.0.0.1:${server.address().port}`, environment:{CARTWISE_BLINKIT_HEADLESS:'true'}})
  try {
    assert.equal((await adapter.prepareLogin('automatic')).state, 'login_ready')
    assert.equal((await adapter.startLogin('automatic', '9876543210')).state, 'otp_sent')
  } finally { await adapter.close(); server.close() }
})

test('location autocomplete settles, follows exact choice after reorder and opens login', async () => {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html')
    response.end(`<title>Location fixture</title><input name="select-locality"><button id="current">Detect my location</button><div id="results"></div>
      <script>
      document.querySelector('#current').onclick = () => { document.querySelector('#current').textContent = 'Location unavailable'; };
      const input = document.querySelector('input'), results = document.querySelector('#results');
      function render(names) {
        results.replaceChildren();
        for (const name of names) {
          const row = document.createElement('div'); row.className = 'LocationSearchList__LocationListContainer'; row.textContent = name;
          row.onclick = () => {
            if (name !== 'Area A') return;
            document.body.innerHTML = '<button>Login</button>';
            document.querySelector('button').onclick = () => {
              document.body.innerHTML = '<input type="tel"><button>Get OTP</button>';
              document.querySelector('button').onclick = () => document.body.innerHTML = '<input autocomplete="one-time-code">';
            };
          }; results.append(row);
        }
      }
      input.oninput = () => { render(['Old result']); setTimeout(() => render(['Area A', 'Area B']), 300); setTimeout(() => render(['Area B', 'Area A']), 1900); };
      </script>`)
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  // Use the real adapter and browser against a controlled storefront.
  const adapter = createUnofficialBlinkit({origin:`http://127.0.0.1:${server.address().port}`, environment:{CARTWISE_BLINKIT_HEADLESS:'true'}})
  try {
    await assert.rejects(adapter.startLogin('test', '9876543210'), {code:'location_required'})
    assert.deepEqual(await adapter.findLocations('test', 'Area'), ['Area A', 'Area B'])
    await new Promise(resolve => setTimeout(resolve, 900))
    await adapter.selectLocation('test', 0)
    assert.equal((await adapter.startLogin('test', '9876543210')).state, 'otp_sent')
  } finally { await adapter.close(); server.close() }
})

test('failed detection falls back to configured initial area without committing a saved address', async () => {
 const server=createServer((_req,res)=>{res.setHeader('content-type','text/html');res.end(`<title>Storefront fixture</title><input name="select-locality"><button>Detect my location</button><div id="results"></div><script>
 document.querySelector('input').oninput=e=>{if(e.target.value!=='Test initial area')return;const row=document.createElement('div');row.className='LocationSearchList__LocationListContainer';row.textContent='Test initial area';row.onclick=()=>{document.body.innerHTML='<button>Login</button>';document.querySelector('button').onclick=()=>document.body.innerHTML='<input type="tel">';};document.querySelector('#results').replaceChildren(row);};</script>`);});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const adapter=createUnofficialBlinkit({origin:`http://127.0.0.1:${server.address().port}`,environment:{CARTWISE_BLINKIT_HEADLESS:'true',CARTWISE_BLINKIT_INITIAL_AREA:'Test initial area'}});
 try{assert.equal((await adapter.prepareLogin('fallback')).state,'login_ready');await assert.rejects(adapter.search('fallback','milk'),{code:'login_required'});}finally{await adapter.close();server.close();}
});
test('access-denied body with normal storefront title is reported as verification, not location', async()=>{
 const server=createServer((_req,res)=>{res.setHeader('content-type','text/html');res.end('<title>Groceries delivered</title><h1>access denied</h1><h2>sorry, you have been blocked!</h2>');});server.listen(0,'127.0.0.1');await once(server,'listening');
 const adapter=createUnofficialBlinkit({origin:`http://127.0.0.1:${server.address().port}`,environment:{CARTWISE_BLINKIT_HEADLESS:'true'}});
 try{await assert.rejects(adapter.prepareLogin('blocked'),{code:'browser_verification'});}finally{await adapter.close();server.close();}
});
