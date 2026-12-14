import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nutritionFromAttributes,extractBlinkitLabel} from './blinkit-labels.mjs';
import {uniqueAddressSnapshots} from './blinkit-address-state.mjs';
import {foodFamily,exclusionReason,priceComparison,compareNutrition} from './swap-policy.mjs';
import {validateSharedCart} from './cart-share.mjs';
import {createHealthLookup} from './health.mjs';
test('separate per-100g product fields preserve sugar and serving size for scoring',()=>{
 const attributes=[{name:'Unit',value:'200 g'},{name:'Ingredients',value:'Sugar, cocoa'},{name:'Protein Per 100 g',value:'6.7 g'},{name:'Added Sugar Per 100 g',value:'69.9 g'},{name:'Serve Size',value:'20 g'}];
 const label=extractBlinkitLabel({tracking:{le_meta:{custom_data:{seo:{id:123,product_name:'Test hot chocolate',attributes}}}}},'123');
 assert.match(label.nutrition,/Added Sugar Per 100 g: 69.9 g/);assert.match(label.nutrition,/Serve Size: 20 g/);
 const comparison=compareNutrition(label,{nutrition:'Added Sugar Per 100 g: 20 g\nProtein Per 100 g: 10 g'});assert.equal(comparison.improvements.length,2);
 assert.equal(compareNutrition(label,{nutrition:'Added Sugar Per 100 ml: 0 g'}).improvements.length,0);
});
test('duplicate address renderings collapse by ID but distinct saved IDs remain',()=>{
 const rows=[{nativeId:'1',details:'A'},{nativeId:'1',details:'A'},{nativeId:'2',details:'A'},{details:'B, Street'},{details:'B Street'}];
 assert.equal(uniqueAddressSnapshots(rows,{resolve:()=>null}).length,3);
});
test('same-use families reject baking cocoa and price comparison adjusts pack sizes',()=>{
 assert.equal(foodFamily('Cadbury hot chocolate').id,'hot-chocolate');assert.equal(foodFamily('Unsweetened baking cocoa'),null);
 assert.equal(foodFamily('Whole wheat bread').id,'bread');assert.equal(foodFamily('Garlic bread'),null);
 assert.deepEqual(priceComparison({price:'₹40',variant:'400 g'},{price:'₹60',variant:'300 g'}),{original:40,replacement:60,packDifference:20,unit:'g',originalPer100:10,replacementPer100:20});
 assert.equal(priceComparison({variant:'400 g'},{price:'₹60',variant:'300 g'}),null);
 assert.ok(exclusionReason({name:'Dishwash gel'}));assert.equal(exclusionReason({name:'Milk chocolate'}),null);
});
test('non-food labels never go to the scoring model',async()=>{
 let calls=0;const lookup=createHealthLookup({key:'fixture',request:async()=>{calls++;throw Error('must not be called');}});
 const result=await lookup([{index:0,name:'Shampoo',label:{ingredients:'Surfactants',pack:'200 ml'}}],1);assert.equal(calls,0);assert.equal(result.items[0].excluded,true);assert.equal(result.score,null);
});
test('native cart links require exact selected IDs and quantities',()=>{
 const data={deferred_deeplink:'https://link.blinkit.com/bln/test',shared_cart_id:'id',items:[{product_id:123,quantity:1}]};
 assert.equal(validateSharedCart(data,[{id:'123'}]).nativeUrl,data.deferred_deeplink);
 assert.throws(()=>validateSharedCart({...data,items:[...data.items,{product_id:999,quantity:1}]},[{id:'123'}]),{code:'share_unconfirmed'});
 assert.throws(()=>validateSharedCart(data,[{id:'123'},{id:'123'}]),{code:'share_unconfirmed'});
 assert.equal(validateSharedCart({...data,items:[{product_id:123,quantity:2}]},[{id:'123'},{id:'123'}]).items[0].quantity,2);
 assert.throws(()=>validateSharedCart({...data,deferred_deeplink:'https://example.com'},[{id:'123'}]),{code:'share_unconfirmed'});
});
