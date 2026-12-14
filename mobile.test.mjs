import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createMobileHandler} from './mobile-api.mjs';
import {chromium} from 'playwright-core';
import {addExactProduct} from './cart-actions.mjs';
test('mobile login, scores, three offers and idempotent user-authorized add are isolated by cookie',async()=>{
 let adds=0,shares=0,failShare=true;
 const browser={shareCart:async(_owner,products)=>{shares++;if(failShare)throw Object.assign(Error('Sharing temporarily unavailable'),{code:'share_unconfirmed'});return {nativeUrl:'https://link.blinkit.com/bln/fixture',sharedCartId:'fixture-id',items:products.map(p=>({productId:p.id,quantity:1}))};},close:async()=>{},prepareLogin:async()=>({state:'login_ready'}),startLogin:async()=>({state:'otp'}),submitOtp:async()=>({state:'logged_in'}),addresses:async()=>[{id:'a1',label:'Home',details:'Test address'}],chooseAddress:async()=>{},labels:async()=>[{name:'Test drink',variant:'250 ml'}],search:async()=>Array.from({length:5},(_,i)=>({id:String(100+i),name:'Alternative '+i,variant:'250 ml',price:'₹50',inStock:true,label:{ingredients:'Water, fruit',sourceUrl:'https://blinkit.com/prn/product/prid/'+(100+i)}})),addToCart:async(_o,p)=>{adds++;assert.equal(p.price,'₹50');return {state:'added',addedQuantity:1};}};
 const lookup=async(lines)=>({items:lines.map(x=>({...x,score:x.name==='Test drink'?20:70,reason:'Test label reason',alternativeQuery:'juice'})),score:lines[0].name==='Test drink'?20:70});
 const handler=createMobileHandler({browser,lookup,previewRequest:async()=>new Response('<meta property="og:title" content="1 item in cart"><meta property="og:description" content="Test drink">', {headers:{"content-type":"text/html"}})});
 const server=createServer(async(req,res)=>{await handler(req,res,new URL(req.url,'http://localhost'),(r,status,v)=>{r.writeHead(status,{'content-type':'application/json'});r.end(JSON.stringify(v));},async r=>{let b='';for await(const c of r)b+=c;return b;});});server.listen(0,'127.0.0.1');await once(server,'listening');const base='http://127.0.0.1:'+server.address().port+'/api/mobile/';
 let cookie;
 async function call(a,b,headers={}){const r=await fetch(base+a,{method:b?'POST':'GET',headers:{...(cookie?{cookie}:{}),...(b?{'x-cartwise-request':'1','content-type':'application/json'}:{}),...headers},body:b?JSON.stringify(b):undefined});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return {status:r.status,...await r.json()};}
 async function settle(){for(let i=0;i<40;i++){const s=await call('session');if(!s.busy)return s;await new Promise(r=>setTimeout(r,5));}throw Error('busy');}
 try{
 await call('session');assert.equal((await call('cart',{input:'https://link.blinkit.com/bln/fixture'} ,{'x-cartwise-request':'0'})).status,403);
 await call('cart',{input:'https://link.blinkit.com/bln/fixture'});assert.equal((await settle()).stage,'connect');
 await call('connect',{});assert.equal((await settle()).stage,'phone');await call('phone',{phone:'9000000000'});assert.equal((await settle()).stage,'otp');await call('otp',{otp:'000000'});assert.equal((await settle()).stage,'address');
 assert.equal((await call('address',{id:'forged'})).status,400);await call('address',{id:'a1'});assert.equal((await settle()).health.score,20);
 await call('alternatives',{});const s=await settle();assert.equal(s.alternatives.swaps[0].options.length,3);const optionId=s.alternatives.swaps[0].options[0].optionId;
 assert.equal((await call('add',{index:0,optionId:'forged',id:'999'})).status,400);
 const other=await fetch(base+'add',{method:'POST',headers:{'x-cartwise-request':'1'},body:JSON.stringify({index:0,optionId})});assert.equal(other.status,401);
 await call('add',{index:0,optionId});await settle();await call('add',{index:0,optionId});assert.equal(adds,1);assert.equal((await settle()).selected[0].state,'added');
 assert.equal((await settle()).share,null);assert.equal(shares,1);assert.match((await settle()).error,/Sharing temporarily/);
 failShare=false;await call('share-swaps',{});const shared=await settle();assert.equal(shared.share.nativeUrl,'https://link.blinkit.com/bln/fixture');assert.equal(adds,1);assert.equal(shares,2);
 await call('share-swaps',{});assert.equal(shares,2);
 await call('cart',{input:'https://link.blinkit.com/bln/fixture'});await settle();await call('alternatives',{});const next=await settle();
 await call('add',{index:0,optionId:next.alternatives.swaps[0].options[0].optionId});const automatic=await settle();assert.equal(automatic.share.nativeUrl,'https://link.blinkit.com/bln/fixture');assert.equal(shares,3);assert.equal(adds,2);
 
 }finally{server.close();}
});
test('add verifies saved address, unchanged price and exact resulting quantity without retry',async()=>{
 let mutations=0;const server=createServer((req,res)=>{if(req.url==='/v5/carts/test'){mutations++;res.setHeader('content-type','application/json');res.end(JSON.stringify({cart_data:{items:[{product_id:123,quantity:1}]}}));}else{res.setHeader('content-type','text/html');res.end(`<div id="123"><button onclick="fetch('/v5/carts/test',{method:'POST'})">ADD</button></div>`);}});server.listen(0,'127.0.0.1');await once(server,'listening');
 const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try{const page=await browser.newPage();const origin='http://127.0.0.1:'+server.address().port;await page.goto(origin);await page.evaluate(()=>localStorage.setItem('location',JSON.stringify({coords:{addressId:'a1',isDefault:false}})));const item={id:'123',name:'Test',variant:'250 ml',price:'₹50',inStock:true};const session={page,origin,confirmedAddressId:'a1',search:async()=>[item]};
 await assert.rejects(addExactProduct(session,{...item,price:'₹40'}),{code:'price_changed'});assert.equal(mutations,0);
 const result=await addExactProduct(session,item);assert.equal(result.cartQuantity,1);assert.equal(mutations,1);
 session.confirmedAddressId='wrong';await assert.rejects(addExactProduct(session,item),{code:'address_required'});assert.equal(mutations,1);
 }finally{await browser.close();server.close();}
});
