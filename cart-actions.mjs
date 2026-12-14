import {confirmsSessionAddress,readSessionLocation} from './blinkit-address-state.mjs';
const error=(code,message)=>Object.assign(new Error(message),{code});
const norm=v=>String(v??'').toLowerCase().replace(/\s+/g,'').replace(/ltr/g,'l');
function readQuantity(el){
 const qty=el.querySelector('[data-testid="cart-quantity"]');
 if(qty&&/^\d+$/.test(qty.textContent.trim()))return Number(qty.textContent);
 const plus=el.querySelector('.icon-plus'),minus=el.querySelector('.icon-minus');
 if(plus&&minus){let node=plus.parentElement;while(node&&node!==el){if(node.contains(minus)){const t=node.textContent.trim();if(/^\d+$/.test(t))return Number(t);break;}node=node.parentElement;}}
 const values=[...el.querySelectorAll('[class*="AddToCart"]')].map(n=>/^[−–-]\s*(\d+)\s*\+$/.exec(n.textContent.trim())?.[1]).filter(Boolean);
 const unique=[...new Set(values)];return unique.length===1?Number(unique[0]):null;
}
export async function addExactProduct(session, product) {
 const id=String(product.id??'');
 if(!/^\d{1,12}$/.test(id))throw error('invalid_product','This product cannot be added.');
 if(!confirmsSessionAddress(await readSessionLocation(session.page),session.confirmedAddressId))throw error('address_required','Reconnect and select your delivery address before adding.');
 const hits=await session.search(product.name);
 const actual=hits.find(x=>String(x.id)===id&&norm(x.variant)===norm(product.variant));
 if(!actual?.inStock)throw error('out_of_stock','This exact pack is no longer available. Open the product link to check Blinkit.');
 if(!actual.price||norm(actual.price)!==norm(product.price))throw error('price_changed','The price changed or could not be verified. Refresh alternatives before adding.');
 if(actual.hasVariants)throw error('ambiguous_variant','Blinkit requires a variant choice. Use the exact product link.');
 const card=session.page.locator(`div[id="${id}"]`).filter({visible:true});
 if(await card.count()!==1)throw error('cart_control_unavailable','Blinkit did not expose an unambiguous add control. Use the product link.');
 const add=card.getByText(/^ADD$/i).filter({visible:true});
 let before=0,button;
 if(await add.count()===1)button=add;
 else {
  before=await card.evaluate(readQuantity);
  if(!Number.isInteger(before))throw error('cart_quantity_unknown','The existing quantity could not be verified. Use the product link.');
  button=card.getByRole('button',{name:/^(?:\+|increase quantity)$/i});
  if(await button.count()!==1)button=card.locator('.icon-plus').locator('..');
  if(await button.count()!==1)throw error('cart_control_unavailable','The quantity control could not be verified. Use the product link.');
 }
 if(!confirmsSessionAddress(await readSessionLocation(session.page),session.confirmedAddressId))throw error('address_required','Your delivery address changed. Reconnect before adding.');
 // Observe only the response caused by the user's single add. Never retry a mutation.
 const response=session.page.waitForResponse(r=>{
  const u=new URL(r.url());return u.origin===session.origin&&/^\/v\d+\/carts(?:\/|$)/.test(u.pathname)&&['POST','PUT','PATCH'].includes(r.request().method());
 },{timeout:10000}).catch(()=>null);
 try {
  await button.click({timeout:5000});
  const reply=await response;const body=reply?.ok()?await reply.json().catch(()=>null):null;
  const item=body?.cart_data?.items?.find(x=>String(x.product_id)===id);
  let confirmed=item?.quantity===before+1;
  if(!body?.cart_data?.items){for(let attempt=0;attempt<10;attempt++){if(await card.evaluate(readQuantity)===before+1){confirmed=true;break;}await session.page.waitForTimeout(250);}}
  if(!confirmed)throw error('add_unconfirmed','Blinkit did not confirm the quantity. Check your Blinkit cart before retrying; the item may have been added.');
  session.lastCartItems=body?.cart_data?.items?.map(x=>({productId:String(x.product_id),quantity:x.quantity}));
  return {state:'added',target:'connected_web_cart',phoneSyncVerified:false,productId:id,addedQuantity:1,cartQuantity:before+1,price:actual.price};
 } catch(e) {
  throw error('add_unconfirmed',e.code==='add_unconfirmed'?e.message:'The add result is uncertain. Check your Blinkit cart before trying again.');
 }
}
