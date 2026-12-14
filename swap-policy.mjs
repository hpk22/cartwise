// Product families are matching rules, not brand endorsements or fixed SKU mappings.
export const families = [
 {id:'hot-chocolate',match:/\b(?:hot chocolate|drinking chocolate)\b/i,queries:['hot chocolate','drinking chocolate']},
 {id:'bread',match:/\bbread\b/i,reject:/\b(?:crumbs|garlic|cake|breadsticks)\b/i,queries:['whole wheat bread','whole grain bread','bread']},
 {id:'chocolate',match:/\bchocolate\b/i,reject:/\b(?:powder|syrup|spread|ice cream|biscuit|cookie|cake)\b/i,queries:['dark chocolate','chocolate']},
 {id:'yogurt',match:/\b(?:yogurt|yoghurt|curd)\b/i,queries:['plain yogurt','curd']},
 {id:'breakfast-cereal',match:/\b(?:muesli|granola|corn flakes|breakfast cereal)\b/i,queries:['muesli','breakfast cereal']},
 {id:'biscuits',match:/\b(?:biscuits?|cookies?)\b/i,queries:['whole wheat biscuits','biscuits']},
 {id:'chips',match:/\b(?:chips|mad angles|nachos|crisps)\b/i,queries:['baked chips','chips']},
 {id:'juice',match:/\b(?:juice|fruit drink|mango drink)\b/i,queries:['fruit juice']},
 {id:'milk',match:/\bmilk\b/i,reject:/\b(?:chocolate|powder|condensed|shake)\b/i,queries:['milk']},
];
export function foodFamily(name){return families.find(f=>f.match.test(name)&&!f.reject?.test(name))??null;}
export function exclusionReason(line){
 const text=[line.name,line.category,line.label?.category].filter(Boolean).join(' ');
 if(/\b(?:ors|oral rehydration)\b/i.test(text))return 'Oral rehydration products are outside grocery health scoring.';
 if(/\b(?:shampoo|conditioner|detergent|dishwash|toothpaste|toothbrush|soap|sanitizer|sanitiser|disinfectant|floor cleaner|toilet cleaner|face wash|body wash|diapers?|sanitary pads?|tissues?|paper towels?|garbage bags?|batteries|light bulbs?|notebook|stationery|pet food|dog food|cat food|sunscreen|lipstick|cosmetics?|medicine|tablets?|capsules?)\b/i.test(text))return 'Non-food and medicinal products are excluded from food scoring and swaps.';
 return null;
}
export function packAmount(pack){const m=String(pack??'').toLowerCase().match(/^\s*(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|ml|l|ltr)\s*$/);if(!m)return null;return {amount:Number(m[1]||1)*Number(m[2])*(/^(kg|l|ltr)$/.test(m[3])?1000:1),unit:/^(kg|g|gm|gms)$/.test(m[3])?'g':'ml'};}
export function priceNumber(price){const m=String(price??'').match(/^\s*₹?\s*([\d,]+(?:\.\d+)?)\s*$/);return m?Number(m[1].replaceAll(',','')):null;}
export function priceComparison(original,swap){const a=priceNumber(original.price),b=priceNumber(swap.price),pa=packAmount(original.variant),pb=packAmount(swap.variant);if(a===null||b===null)return null;return {original:a,replacement:b,packDifference:Math.round((b-a)*100)/100,...(pa&&pb&&pa.unit===pb.unit?{unit:pa.unit,originalPer100:Math.round(a/pa.amount*10000)/100,replacementPer100:Math.round(b/pb.amount*10000)/100}: {})};}
export function nutritionMetrics(text){
 if(typeof text!=='string')return {};
 const result={};
 const patterns={addedSugar:'added sugars?',sugar:'total sugars?',saturatedFat:'saturated fat',sodium:'sodium',protein:'protein',fibre:'(?:dietary )?(?:fibre|fiber)'};
 for(const [key,label] of Object.entries(patterns)){const m=text.match(new RegExp('(?:^|[\\n;])\\s*'+label+'\\s+per\\s*100\\s*(g|ml)\\s*[:=-]?\\s*(\\d+(?:\\.\\d+)?)\\s*(mg|g)\\b','i'));if(m)result[key]={value:Number(m[2])*(key==='sodium'?(m[3].toLowerCase()==='g'?1000:1):(m[3].toLowerCase()==='mg'?.001:1)),basis:m[1].toLowerCase(),unit:key==='sodium'?'mg':'g'};}
 return result;
}
export function compareNutrition(original,swap){const a=nutritionMetrics(original.nutrition),b=nutritionMetrics(swap.nutrition);const improvements=[],tradeoffs=[];const names={addedSugar:'added sugar',sugar:'total sugar',saturatedFat:'saturated fat',sodium:'sodium',protein:'protein',fibre:'fibre'};
 for(const k of Object.keys(a)){if(!b[k]||a[k].basis!==b[k].basis||a[k].value===b[k].value)continue;const beneficial=['protein','fibre'].includes(k)?b[k].value>a[k].value:b[k].value<a[k].value;const phrase=`${names[k]}: ${a[k].value} → ${b[k].value} ${a[k].unit} per 100 ${a[k].basis}`;(beneficial?improvements:tradeoffs).push(phrase);}
 return {improvements,tradeoffs};
}
