const milk = (source, nutrition, demoNutrition = nutrition) => ({
  category: 'Milk',
  role: 'Drinks',
  diet: 'vegetarian',
  allergens: ['milk'],
  availability: 'unverified',
  source,
  nutrition,
  demoNutrition,
});

const values = (basis, protein, kcal, addedSugar = null) => ({
  basis, protein, kcal, addedSugar,
});

const taazaFresh = 'https://www.bigbasket.com/pd/40090894/amul-taaza-500-ml-pouch/';
const taazaLarge = 'https://www.bigbasket.com/pd/40114416/amul-taaza-milk-1-l-pouch/';
const taazaUht = 'https://dudhsagardairy.coop/dairy/products/amul-taaza-uht-milk/';
const amulMoti = 'https://shop.amul.com/en/product/amul-moti-long-life-milk-450-ml-or-pack-of-24';
const countryDelight = 'https://countrydelight.in/products/milk-coconut-water';
const tonedMilkExample = values('100 mL', 3, 58.2, 0);
const chipsUrl = 'https://blinkit.com/prn/x/prid/432779';
const appleUrl = 'https://blinkit.com/prn/royal-gala-apple-sebu/prid/311059';
const coconutUrl = 'https://blinkit.com/prn/raw-pressery-coconut-water-pack-of-6-6-x-200-ml/prid/498202';
const capturedListingIds = new Set(['176', '19512', '34778', '1473680']);

export const catalogue = [
  {
    id: '19512', name: 'Amul Taaza Toned Milk', variant: '500 mL',
    url: 'https://blinkit.com/prn/amul-taaza-toned-milk-500-ml/prid/19512',
    ...milk(taazaFresh, values('100 g', 3, 57.8, 0), tonedMilkExample),
  },
  {
    id: '561270', name: 'Amul Taaza Toned Milk', variant: '1 L',
    url: 'https://blinkit.com/prn/amul-taaza-toned-fresh-milk/prid/561270',
    ...milk(taazaLarge, values('100 g', 3, 57.8, 0), tonedMilkExample),
  },
  {
    id: 'unknown-taaza-200', name: 'Amul Taaza Toned Milk', variant: '200 mL',
    url: null,
    ...milk(null, null, tonedMilkExample),
  },
  {
    id: '34778', name: 'Amul Moti Toned Milk (90 Days Shelf Life)', variant: '450 mL',
    aliases: ['Amul Moti Toned Milk', 'Amul Moti Long-Life Milk'],
    url: 'https://blinkit.com/prn/amul-moti-toned-milk-90-days-shelf-life/prid/34778',
    ...milk(amulMoti, null, tonedMilkExample),
  },
  {
    id: '176', name: 'Amul Taaza Homogenised Toned Milk', variant: '1 L',
    aliases: ['Amul Taaza Homogenized Toned Milk'],
    url: 'https://blinkit.com/prn/product/prid/176',
    ...milk(taazaUht, tonedMilkExample),
  },
  {
    id: '1473680', name: 'Coca-Cola Zero Sugar Zero Caffeine Zero Calories Cola Soft Drink', variant: '330 mL',
    url: 'https://blinkit.com/prn/x/prid/1473680',
    source: null, category: 'Soft drinks', role: 'Drinks', diet: 'unknown',
    availability: 'unverified', allergens: null, nutrition: null, demoNutrition: null,
  },
  {
    id: '735586', name: 'Country Delight 25 g High Protein Milk', variant: '450 mL',
    url: 'https://blinkit.com/prn/x/prid/735586',
    ...milk(countryDelight, values('100 mL', 25 / 4.5, null), values('100 mL', 25 / 4.5, 65)),
  },
  {
    id: '177181', name: "Amul Slim 'n' Trim Skimmed Milk", variant: '1 L',
    aliases: ["Amul Slim 'n' Trim Skimmed Milk (Zero Cholesterol)"],
    url: 'https://blinkit.com/prn/amul-slim-n-trim-skimmed-zero-cholesterol-milk/prid/177181',
    ...milk(null, null, values('100 mL', 3.2, 35, 0)),
  },
  {
    id: '432779', name: "Lay's India's Magic Masala Potato Chips", variant: '80 g',
    url: chipsUrl, source: chipsUrl, category: 'Crunchy snacks', role: 'Snacks',
    diet: 'vegetarian', availability: 'unverified', allergens: null,
    nutrition: values('100 g', 6.9, 546, 0.7),
  },
  {
    id: '707041', name: 'Bonvie Himalayan Pink Salt Flavoured Makhana', variant: '80 g',
    aliases: ['Bonvie Himalayan Pink Salt Makhana'],
    url: 'https://blinkit.com/prn/bonvie-himalayan-pink-salt-flavoured-makhana/prid/707041',
    source: 'https://bonviesnacks.com/collections/makhana/products/makhana-himalayan-salt',
    category: 'Crunchy snacks', role: 'Snacks', diet: 'vegetarian',
    availability: 'unverified', allergens: null, nutrition: null, demoNutrition: null,
  },
  {
    id: '311059', name: 'Royal Gala Apple', variant: '4 pieces',
    url: appleUrl, source: appleUrl, category: 'Fruit', role: 'Something fresh',
    diet: 'vegan', availability: 'unverified', allergens: null,
    nutrition: null, demoNutrition: null,
  },
  {
    id: '498202', name: 'Raw Pressery Coconut Water - Pack of 6', variant: '6 × 200 mL',
    url: coconutUrl, source: coconutUrl, category: 'Coconut water', role: 'Drinks',
    diet: 'vegan', availability: 'unverified', allergens: null,
    nutrition: values('100 g', 0, 25, 0),
  },
];

export const sampleItems = [
  { name: 'Amul Taaza Toned Milk' },
  { name: 'Amul Moti Toned Milk (90 Days Shelf Life)' },
  { name: 'Amul Taaza Homogenised Toned Milk' },
];

export const goals = [
  { id: 'protein', label: 'More protein', description: 'Compare protein on the same nutrition-label basis.' },
  { id: 'weight', label: 'Weight loss', description: 'Compare lower-energy versions of similar groceries.' },
  { id: 'party', label: 'Party mode', description: 'Check the variety of food and drinks for your group.' },
];

const partyRoles = ['Drinks', 'Snacks', 'Something fresh'];
const limit = 60;
const allowedDiets = new Set(['any', 'vegetarian', 'vegan']);

function normalize(label) {
  return label.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function variantKey(label) {
  const key = normalize(label.replace(/×/g, 'x')).replace(/\s/g, '');
  return key.replace(/^1(?:ltr|litre|liter|l)$/, '1000ml');
}

function candidatesFor(item) {
  const name = normalize(item.name);
  const requestedVariant = typeof item.variant === 'string' ? variantKey(item.variant) : null;
  return catalogue.filter(product => {
    const names = [product.name, ...(product.aliases ?? [])].map(normalize);
    const unit = variantKey(product.variant);
    return names.some(productName => name === productName
      || (name.startsWith(productName + ' ')
        && variantKey(name.slice(productName.length)) === unit)
      || name === productName + ' ' + normalize(product.variant))
      && (!requestedVariant || requestedVariant === unit);
  });
}

function publicProduct(product, demo) {
  if (!product) return null;
  const { aliases, demoNutrition, ...record } = product;
  const nutrition = demo ? demoNutrition ?? product.nutrition : product.nutrition;
  const isFixture = Boolean(demo && nutrition && nutrition !== product.nutrition);
  return {
    ...record,
    nutrition,
    nutritionEvidence: nutrition ? (isFixture ? 'illustrative' : 'source') : 'missing',
  };
}

function compactNumber(number) {
  return Number(number.toFixed(1));
}

function normalizeLine(item, index, selections, demo) {
  const input = typeof item === 'string' ? { name: item } : item;
  const name = typeof input?.name === 'string' ? input.name.trim().slice(0, 200) : '';
  const hasCapture = input?.evidence === 'har-snapshot';
  const candidates = candidatesFor({ name, variant: input?.variant })
    .filter(product => !hasCapture || product.id === input.productId);
  const selection = selections?.[index];
  const selected = typeof selection === 'string' || typeof selection === 'number'
    ? candidates.find(candidate => candidate.id === String(selection))
    : undefined;
  const match = selected ?? (candidates.length === 1 ? candidates[0] : null);
  const quantity = Number.isSafeInteger(input?.quantity) && input.quantity > 0
    ? input.quantity : null;
  const reason = match ? (match.nutrition || (demo && match.demoNutrition)
    ? 'Catalogue match'
    : 'Nutrition not verified for this product')
    : candidates.length ? 'Confirm the pack size' : 'No confident catalogue match';
  return {
    index, name, quantity, match: publicProduct(match, demo),
    ...(hasCapture ? {productId: input.productId, variant: input.variant} : {}),
    candidates: candidates.map(candidate => publicProduct(candidate, demo)),
    mappingEvidence: hasCapture && match ? 'har-snapshot' : capturedListingIds.has(match?.id) ? 'har-catalogue' : null,
    reason,
  };
}

function canCompare(from, to, metric) {
  return from.nutrition?.basis === to.nutrition?.basis
    && Number.isFinite(from.nutrition?.[metric]) && Number.isFinite(to.nutrition?.[metric]);
}

function respectsDiet(product, diet) {
  return diet === 'any' || product.diet === 'vegan' || product.diet === diet;
}

function findSwaps(lines, goal, diet, demo) {
  if (goal === 'party') return [];
  const metric = goal === 'weight' ? 'kcal' : 'protein';
  const direction = metric === 'kcal' ? -1 : 1;
  const products = catalogue.map(product => publicProduct(product, demo));
  return lines.flatMap(line => {
    const from = line.match;
    if (!from) return [];
    const options = products
      .filter(to => to.id !== from.id && to.url && to.category === from.category
        && respectsDiet(to, diet) && canCompare(from, to, metric))
      .map(to => ({ to, difference: direction * (to.nutrition[metric] - from.nutrition[metric]) }))
      .filter(option => option.difference >= (metric === 'kcal' ? 5 : 0.5))
      .sort((first, second) => second.difference - first.difference);
    const best = options[0];
    if (!best) return [];
    const delta = compactNumber(best.difference);
    const units = metric === 'kcal' ? 'kcal fewer' : 'g more protein';
    const evidence = from.nutritionEvidence === 'illustrative'
      || best.to.nutritionEvidence === 'illustrative' ? 'illustrative' : 'source';
    return [{
      lineIndex: line.index, from, to: best.to, evidence,
      reason: delta + ' ' + units + ' per ' + from.nutrition.basis + '.',
    }];
  }).slice(0, 3);
}

function rating(goal, lines) {
  if (goal === 'party') {
    const recognized = lines.filter(line => partyRoles.includes(line.match?.role));
    const covered = new Set(recognized.map(line => line.match.role));
    const missing = partyRoles.filter(role => !covered.has(role));
    return { rated: recognized.length, score: recognized.length
      ? Math.round(100 * covered.size / partyRoles.length) : null, missing };
  }
  const metric = goal === 'weight' ? 'kcal' : 'protein';
  const eligible = lines.filter(line => line.match?.category === 'Milk'
    && Number.isFinite(line.match.nutrition?.[metric]));
  // A narrow milk comparison heuristic, with equal weight per recognized line.
  const clamp = value => Math.max(0, Math.min(100, value));
  const points = eligible.map(line => {
    const value = line.match.nutrition[metric];
    return clamp(metric === 'kcal' ? (85 - value) * 100 / 55 : value * 100 / 6);
  });
  return { rated: points.length, score: points.length
    ? Math.round(points.reduce((sum, value) => sum + value, 0) / points.length) : null };
}

function reviewSummary(goal, checked, count) {
  if (goal === 'party') {
    if (!checked.rated) return 'No party categories could be verified from these product names.';
    if (!checked.missing.length) return 'The matched items cover drinks, snacks and something fresh.';
    return 'Consider adding ' + checked.missing.map(role => role.toLowerCase()).join(' and ') + '.';
  }
  if (!checked.rated) return 'There is too little verified nutrition data to rate this basket.';
  return checked.rated + ' of ' + count
    + ' cart lines scored. The rating compares milk choices against your selected goal.';
}

export function reviewCart(items, { goal = 'protein', diet = 'any', selections = {}, demo = false } = {}) {
  const selectedGoal = goals.find(option => option.id === goal) ?? goals[0];
  const selectedDiet = allowedDiets.has(diet) ? diet : 'any';
  const lines = (Array.isArray(items) ? items : []).slice(0, limit)
    .map((item, index) => normalizeLine(item, index, selections, demo))
    .filter(line => line.name);
  const checked = rating(selectedGoal.id, lines);
  return {
    goal: selectedGoal,
    score: checked.score,
    coverage: {
      rated: checked.rated,
      total: lines.length,
      matched: lines.filter(line => line.match).length,
    },
    lines,
    swaps: findSwaps(lines, selectedGoal.id, selectedDiet, demo),
    summary: reviewSummary(selectedGoal.id, checked, lines.length),
    missingPartyCategories: checked.missing ?? [],
    partySuggestions: (checked.missing ?? []).map(role => {
      const match = catalogue.find(product => product.role === role
        && product.url && respectsDiet(product, selectedDiet));
      return { role, product: publicProduct(match, false) };
    }),
    demo: Boolean(demo),
  };
}

