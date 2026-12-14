const failure=message=>Object.assign(new Error(message),{code:'share_unconfirmed'});
export function validateSharedCart(data, products) {
 const expected=new Map();
 for(const p of products){const id=String(p.id);if(!/^\d+$/.test(id))throw failure('The selected product ID is unavailable.');expected.set(id,(expected.get(id)??0)+1);}
 if(!expected.size||!Array.isArray(data?.items)||data.items.length!==expected.size||new Set(data.items.map(x=>String(x.product_id))).size!==expected.size||data.items.some(x=>expected.get(String(x.product_id))!==x.quantity))
  throw failure('Blinkit’s cart includes different items or quantities from your selected swaps. No link was shown and no existing items were removed.');
 if(!/^https:\/\/link\.blinkit\.com\/bln\/[a-z0-9]+$/i.test(data.deferred_deeplink??'')||typeof data.shared_cart_id!=='string'||!data.shared_cart_id)
  throw failure('Blinkit did not return a valid cart link. Retry creating the link; your items will not be added again.');
 return {nativeUrl:data.deferred_deeplink,sharedCartId:data.shared_cart_id,items:data.items.map(x=>({productId:String(x.product_id),quantity:x.quantity}))};
}
export async function shareConfirmedCart(session, products) {
 const page=session.page;
 try {
  const share=page.getByText('Share',{exact:true}).filter({visible:true}).first();
  if(!await share.isVisible())await page.locator('[class*="CartButton__Button"]').filter({visible:true}).first().click({timeout:8000});
  await share.waitFor({state:'visible',timeout:12000});
  const response=page.waitForResponse(r=>{const u=new URL(r.url());return u.origin===session.origin&&u.pathname==='/v1/assist/cart/share'&&r.request().method()==='POST';},{timeout:15000}).catch(()=>null);
  await share.click({timeout:5000});
  const reply=await response;
  if(!reply?.ok())throw failure('Blinkit could not create the cart link. Retry creating the link; your items will not be added again.');
  const result=validateSharedCart((await reply.json())?.data,products);
  session.lastCartItems=result.items;
  return result;
 } catch(e) {if(e.code==='share_unconfirmed')throw e;throw failure('The Blinkit cart link could not be verified. Retry creating the link; your items will not be added again.');}
}
