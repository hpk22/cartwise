import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sharedCartIdFromHtml,parseSharedCartLayout} from './shared-cart.mjs';
import {healthLines,hasLowItems,findHealthierSwaps,swapLines} from './whatsapp-health.mjs';
const id='7429b6b0-76f6-4f7e-b438-5635367645e0';
test('shared layout supplies packs and quantities without name guessing',()=>{
 const html='<meta http-equiv="refresh" content="0;url=https://blinkit.com/?deep_link_value='+encodeURIComponent('grofers://share-cart?shared_cart_id='+id)+'&amp;short_id=abc">';
 assert.equal(sharedCartIdFromHtml(html),id);
 assert.equal(sharedCartIdFromHtml(html.replace('https://blinkit.com','https://example.org')),null);
 const body={shared_cart_id:id,cart_status:'ACTIVE',objects:[{data:{image_text_tag_snippet:{items:[{title:{text:'Drink'},subtitle:{text:'600 ml'},quantity:2}]}}}]};
 assert.deepEqual(parseSharedCartLayout(body,id),[{name:'Drink',variant:'600 ml',quantity:2,evidence:'blinkit-shared-cart'}]);
 assert.equal(parseSharedCartLayout(body,'other'),null);
 assert.equal(parseSharedCartLayout({...body,cart_status:'EXPIRED'},id),null);
});
test('per-item swaps remain available when the average is at least 50, and reject missing labels or stock',async()=>{
 const health={score:60,items:[{name:'Sweet drink',score:25,reason:'High added sugar.',alternativeQuery:'juice'},{name:'Other',score:95,reason:'Fibre.'}]};
 assert.equal(hasLowItems(health),true);
 assert.match(healthLines(health).join('\n'),/Sweet drink — 25\/100\nHigh added sugar/);
 const search=async()=>[
  {id:'1',name:'No label',variant:'200 ml',inStock:true},
  {id:'2',name:'Out of stock',variant:'200 ml',inStock:false,label:{ingredients:'fruit',sourceUrl:'https://blinkit.com/prn/product/prid/2'}},
  {id:'3',name:'Juice',variant:'200 ml',inStock:true,label:{ingredients:'fruit',sourceUrl:'https://blinkit.com/prn/product/prid/3'}}];
 const result=await findHealthierSwaps(health,search,async lines=>{assert.deepEqual(lines.map(x=>x.id),['3']);return {items:[{name:'Juice',variant:'200 ml',score:65,reason:'Less added sugar.'}]}});
 assert.equal(result.swaps.length,1);assert.equal(result.projected,80);
 assert.match(swapLines(result,health).join('\n'),/https:\/\/blinkit.com\/prn\/product\/prid\/3/);
 assert.match(swapLines(result,health).join('\n'),/25\/100 → 65\/100/);
});
import {nutritionEvidence} from './health.mjs';
test('nutrition values without a serving basis never reach the scorer',()=>{
 assert.equal(nutritionEvidence('Energy 63 kcal Added sugars 13.3 g').nutrition,null);
 assert.equal(nutritionEvidence('(Per 100 ml) Added sugars 0 g').nutritionBasisKnown,true);
 assert.equal(nutritionEvidence({sugars_100g:12}).nutritionBasisKnown,true);
});
