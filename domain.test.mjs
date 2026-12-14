import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewCart, sampleItems } from './domain.mjs';

test('preview names preserve unknown quantities and require a choice for ambiguous products', () => {
  const result = reviewCart(sampleItems);
  assert.equal(result.lines[0].match, null);
  assert.equal(result.lines[0].candidates.length, 3);
  assert.equal(result.lines[0].quantity, null);
  assert.equal(result.lines[1].match.nutrition, null);
  assert.equal(result.lines[2].match.id, '176');
  assert.deepEqual(result.coverage, { rated: 1, total: 3, matched: 2 });
});

test('matching recognises an exact pack, rejects unrelated choices and preserves quantities', () => {
  const withUnit = reviewCart([{ name: 'Amul Taaza Toned Milk 1 litre', quantity: 2 }]);
  assert.equal(withUnit.lines[0].match.id, '561270');
  assert.equal(withUnit.lines[0].quantity, 2);
  assert.equal(reviewCart(sampleItems, { selections: { 0: 19512 } }).lines[0].match.id, '19512');
  assert.equal(reviewCart(sampleItems, { selections: { 0: 176 } }).lines[0].match, null);
  assert.equal(reviewCart([{ name: 'Amul Taaza Toned Milk', variant: '2 L' }]).lines[0].match, null);
});

test('source-based proposals compare matching measures and fixture proposals are labelled', () => {
  const protein = reviewCart(sampleItems);
  assert.equal(protein.swaps[0].to.id, '735586');
  assert.equal(protein.swaps[0].evidence, 'source');
  assert.equal(protein.swaps[0].to.availability, 'unverified');
  assert.equal(reviewCart(sampleItems, { goal: 'weight' }).swaps.length, 0);
  const demo = reviewCart(sampleItems, { goal: 'weight', demo: true });
  assert.equal(demo.swaps[0].to.id, '177181');
  assert.equal(demo.swaps[0].evidence, 'illustrative');
  assert.equal(reviewCart(sampleItems, { diet: 'vegan' }).swaps.length, 0);
});

test('empty or unfamiliar input receives no score and no guessed product', () => {
  const review = reviewCart(['Replacement screen', '', null]);
  assert.equal(review.score, null);
  assert.deepEqual(review.coverage, { rated: 0, total: 1, matched: 0 });
  assert.deepEqual(review.swaps, []);
});

test('party mode identifies missing categories and accepts a balanced category mix', () => {
  const milk = reviewCart(sampleItems, { goal: 'party' });
  assert.deepEqual(milk.missingPartyCategories, ['Snacks', 'Something fresh']);
  assert.equal(milk.partySuggestions.length, 2);
  const mix = reviewCart([
    'Amul Taaza Homogenised Toned Milk',
    "Lay's India's Magic Masala Potato Chips",
    'Royal Gala Apple (4 pieces)',
  ], { goal: 'party' });
  assert.equal(mix.score, 100);
  assert.deepEqual(mix.missingPartyCategories, []);
});
