import {validateSharedCart} from './cart-share.mjs';
import {randomBytes} from 'node:crypto';
import {getCart,InputError} from './intake.mjs';
import {findHealthierSwaps} from './whatsapp-health.mjs';
const ttl=30*60*1000;
const problem=(status,message)=>Object.assign(new Error(message),{status});
export function createMobileHandler({browser,lookup,previewRequest=fetch,now=Date.now}) {
 const sessions=new Map(), bundles=new Map();
 function view(s){return {stage:s.stage,busy:s.busy,error:s.error??null,cart:s.cart?{items:s.cart.items,count:s.cart.count}:null,
  addresses:s.addresses??[],locations:s.locations??[],address:s.address??null,health:s.health??null,alternatives:s.alternatives??null,selected:s.selected??{},share:s.share??null};}
 function job(s,stage,work){s.busy=true;s.error=null;s.stage=stage;s.work=Promise.resolve().then(work).catch(e=>{s.error=e.status||e.code||e instanceof InputError?e.message:'This step could not finish. Please try again.';s.stage=e.code==='location_required'?'location':e.code==='browser_verification'?'connect':s.recover??'connect';}).finally(()=>{s.busy=false;});}
 async function shareSelections(s){
  const products=Object.entries(s.selected).filter(([,v])=>v.state==='added').map(([index,v])=>s.alternatives?.swaps.find(g=>g.index===Number(index))?.options.find(o=>o.optionId===v.optionId)).filter(Boolean);
  if(!products.length)throw problem(409,'Select and add at least one swap first.');
  s.share=null;
  const result=await browser.shareCart(s.owner,products);
  if(!result?.nativeUrl)throw problem(502,'Blinkit did not return a verified cart link. Retry creating the link; your items will not be added again.');
  // Validate again at the API boundary before exposing any link to the client.
  const verified=validateSharedCart({items:result.items?.map(x=>({product_id:x.productId,quantity:x.quantity})),shared_cart_id:result.sharedCartId,deferred_deeplink:result.nativeUrl},products);
  s.share={nativeUrl:verified.nativeUrl,itemCount:products.length};
 }
 async function score(s){
  if(!lookup)throw problem(503,'Scoring is not configured yet.');
  let cart=s.cart;
  if(cart.sharedCartId){const items=await browser.resolveCart(s.owner,cart.sharedCartId,cart.items[0]?.name);if(items)cart={...cart,items,count:items.length};}
  const lines=await browser.labels(s.owner,cart.items.map((item,index)=>({...item,index,exactPackRequired:true})));
  s.cart=cart;s.health=await lookup(lines.map(x=>({...x,requireBlinkitLabel:true})),cart.count);s.stage='review';
 }
 return async function mobile(request,response,url,send,readBody){
  if(!url.pathname.startsWith('/api/mobile/'))return false;
  const method=request.method;
  const bundleId=/^\/api\/mobile\/bundle\/([a-f0-9]{48})$/.exec(url.pathname)?.[1];
  for(const [id,b] of bundles)if(b.expires<now())bundles.delete(id);
  if(method==='GET'&&bundleId){const b=bundles.get(bundleId);send(response,b?200:404,b??{error:'This swaps link expired. Create a new one from your review.'});return true;}

  if(!['GET','POST'].includes(method)){send(response,405,{error:'Method not allowed.'});return true;}
  if(method==='POST'&&request.headers['x-cartwise-request']!=='1'){send(response,403,{error:'Open this action in Cartwise.'});return true;}
  // Custom request header + no CORS prevents cross-site writes; opaque HttpOnly cookie binds the account.
  for(const [key,value] of sessions){if(value.expires<now()&&!value.busy){sessions.delete(key);void browser.close(value.owner).catch(()=>{});}}
  let token=/\bcartwise_mobile=([a-f0-9]{48})\b/.exec(request.headers.cookie??'')?.[1];
  let s=sessions.get(token);
  if(!s){
   if(url.pathname!=='/api/mobile/session'){send(response,401,{error:'Your session expired. Reload this page and reconnect.'});return true;}
   if(sessions.size>=100){send(response,503,{error:'Cartwise is busy. Please try again shortly.'});return true;}
   token=randomBytes(24).toString('hex');s={owner:'web:'+token,stage:'start',busy:false,expires:now()+ttl,selected:{}};sessions.set(token,s);
   const secure=request.socket.encrypted||request.headers['x-forwarded-proto']==='https';
   response.setHeader('set-cookie',`cartwise_mobile=${token}; Path=/api/mobile; HttpOnly; SameSite=Strict; Max-Age=1800${secure?'; Secure':''}`);
  }
  s.expires=now()+ttl;
  try {
   if(method==='GET'&&url.pathname==='/api/mobile/session'){send(response,200,view(s));return true;}
   if(method!=='POST')throw problem(404,'Action not found.');
   const body=JSON.parse((await readBody(request)).toString());
   const action=url.pathname.slice('/api/mobile/'.length);
   if(action==='add'){
    if(s.stage!=='review'||!s.address)throw problem(409,'Connect Blinkit and select your address first.');
    const group=s.alternatives?.swaps.find(x=>x.index===body.index);
    const option=group?.options.find(x=>x.optionId===body.optionId);
    if(!option)throw problem(400,'Refresh the alternatives and choose a listed product.');
    const existing=s.selected[body.index];
    if(existing){if(existing.optionId!==body.optionId)throw problem(409,'A choice has already been added or is being checked for this item.');send(response,200,view(s));return true;}
    if(s.busy)throw problem(409,'Please wait for the current action to finish.');
    if(!option.price)throw problem(409,'Price unavailable. Open the product link to add it in Blinkit.');
    s.share=null;s.selected[body.index]={optionId:option.optionId,state:'adding',name:option.name};
    s.recover='review';job(s,'review',async()=>{
     try {const result=await browser.addToCart(s.owner,option);s.selected[body.index]={optionId:option.optionId,state:'added',name:option.name,result};}
     catch(e){s.selected[body.index]={optionId:option.optionId,state:'unconfirmed',name:option.name,message:e.code?e.message:'Check your Blinkit cart; the add could not be confirmed.'};throw e;}
     await shareSelections(s);
    });
   } else {
    if(s.busy)throw problem(409,'Please wait for the current action to finish.');
    if(action==='share-swaps'){
     if(s.share){send(response,200,view(s));return true;}
     s.recover='review';job(s,'review',()=>shareSelections(s));
    } else if(action==='cart'){
     s.recover='start';job(s,'loading',async()=>{s.cart=await getCart(body.input,previewRequest);s.health=null;s.alternatives=null;s.selected={};s.share=null;s.stage=s.address?'review':'connect';if(s.address){s.recover='review';await score(s);}});
    } else if(action==='connect'){
     if(!s.cart)throw problem(409,'Paste a cart first.');s.recover='connect';
     job(s,'connecting',async()=>{try{const result=await browser.prepareLogin(s.owner);s.stage=result.state==='logged_in'?'address':'phone';if(s.stage==='address')s.addresses=await browser.addresses(s.owner);}catch(e){if(e.code==='location_required'){s.stage='location';return;}throw e;}});
    } else if(action==='location'){
     if(s.stage!=='location')throw problem(409,'Location search is not needed now.');s.recover='location';job(s,'location',async()=>{s.locations=await browser.findLocations(s.owner,body.query);});
    } else if(action==='location-choice'){
     if(s.stage!=='location'||!Number.isInteger(body.index)||!s.locations?.[body.index])throw problem(400,'Choose a listed area.');s.recover='location';job(s,'connecting',async()=>{await browser.selectLocation(s.owner,body.index);const result=await browser.prepareLogin(s.owner);s.stage=result.state==='logged_in'?'address':'phone';if(s.stage==='address')s.addresses=await browser.addresses(s.owner);});
    } else if(action==='phone'){
     if(s.stage!=='phone')throw problem(409,'Start Blinkit connection first.');s.recover='phone';job(s,'sending-code',async()=>{const result=await browser.startLogin(s.owner,body.phone);if(result.state==='logged_in'){s.addresses=await browser.addresses(s.owner);s.stage='address';}else s.stage='otp';});
    } else if(action==='otp'){
     if(s.stage!=='otp')throw problem(409,'Request an SMS code first.');s.recover='otp';job(s,'verifying',async()=>{const result=await browser.submitOtp(s.owner,body.otp);if(result.state!=='logged_in')throw problem(400,'That code was not accepted. Try again.');s.addresses=await browser.addresses(s.owner);s.stage='address';});
    } else if(action==='address'){
     if(s.stage!=='address')throw problem(409,'Connect to view saved addresses first.');const address=s.addresses?.find(x=>x.id===body.id);if(!address)throw problem(400,'Choose a listed address.');s.recover='address';job(s,'scoring',async()=>{await browser.chooseAddress(s.owner,address.id);s.address={label:address.label,details:address.details};s.addresses=[];s.recover='review';await score(s);});
    } else if(action==='review'){
     if(!s.address||!s.cart)throw problem(409,'Select your address first.');s.recover='review';job(s,'scoring',()=>score(s));
    } else if(action==='alternatives'){
     if(!s.health||!s.address)throw problem(409,'Review the cart first.');
     if(Object.keys(s.selected).length)throw problem(409,'Start a new review to look for more swaps after adding.');
     s.recover='review';job(s,'finding-swaps',async()=>{s.alternatives=await findHealthierSwaps(s.health,q=>browser.search(s.owner,q,{includeLabels:true}),lookup,{limit:3});for(const group of s.alternatives.swaps){for(const option of group.options)option.optionId=randomBytes(12).toString('hex');}s.stage='review';});
    } else if(action==='disconnect'){
     await browser.close(s.owner);sessions.delete(token);response.setHeader('set-cookie','cartwise_mobile=; Path=/api/mobile; HttpOnly; SameSite=Strict; Max-Age=0');send(response,200,{stage:'start',busy:false});return true;
    } else throw problem(404,'Action not found.');
   }
   send(response,202,view(s));
  } catch(e){send(response,e.status??400,{error:e.status?e.message:'The request could not be processed.'});}
  return true;
 };
}
