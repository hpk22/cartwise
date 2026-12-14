import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {chromium} from 'playwright-core';
import {shareConfirmedCart} from './cart-share.mjs';
import {addExactProduct} from './cart-actions.mjs';
test('native Share response validates selected cart after page-only add and rejects extras',async()=>{
 let shares=0,extra=false;
 const server=createServer((req,res)=>{if(req.url==='/v1/assist/cart/share'){shares++;res.setHeader('content-type','application/json');res.end(JSON.stringify({data:{deferred_deeplink:'https://link.blinkit.com/bln/nativefixture',shared_cart_id:'fixture-id',items:[{product_id:123,quantity:1},...(extra?[{product_id:999,quantity:1}]:[])]}}));return;}
 res.setHeader('content-type','text/html');res.end(`<div id="123"><button onclick="this.parentElement.innerHTML='<div><span class=icon-minus></span>1<span class=icon-plus></span></div>'">ADD</button></div><button class="CartButton__Button" onclick="document.querySelector('#drawer').hidden=false">1 item</button><section id="drawer" hidden><button onclick="fetch('/v1/assist/cart/share',{method:'POST'})">Share</button></section>`);});
 server.listen(0,'127.0.0.1');await once(server,'listening');const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try{const page=await browser.newPage();const origin='http://127.0.0.1:'+server.address().port;await page.goto(origin);await page.evaluate(()=>localStorage.setItem('location',JSON.stringify({coords:{addressId:'a1',isDefault:false}})));const product={id:'123',name:'Test chips',variant:'54 g',price:'32',inStock:true};const session={page,origin,confirmedAddressId:'a1',search:async()=>[product]};
 assert.equal((await addExactProduct(session,product)).cartQuantity,1);
 const result=await shareConfirmedCart(session,[product]);assert.equal(result.nativeUrl,'https://link.blinkit.com/bln/nativefixture');assert.equal(shares,1);
 extra=true;await assert.rejects(shareConfirmedCart(session,[product]),{code:'share_unconfirmed'});assert.equal(shares,2);
 }finally{await browser.close();server.close();}
});
