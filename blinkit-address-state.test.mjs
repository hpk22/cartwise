import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BlinkitAddressState, confirmsSessionAddress} from './blinkit-address-state.mjs';
test('only a new matching server address ID confirms selection', () => {
  const s = new BlinkitAddressState();
  s.observe('/v4/address',{addresses:[{id:123,display_address:'12 Park Avenue'}]},1);
  assert.equal(s.resolve({details:'12 Park Avenue',fingerprint:'Home 12 Park Avenue'}),'123');
  s.observe('/v5/carts/1',{cart_data:{address_id:123}},2);
  assert.equal(s.confirms('123',2),false);
  s.observe('/v5/carts/1',{cart_data:{address_id:456}},3);
  assert.equal(s.confirms('123',2),false);
  s.observe('/v5/carts/1',{cart_data:{address_id:123}},4);
  assert.equal(s.confirms('123',2),true);
  s.observe('/v5/carts/1',{cart_data:{address_id:456}},3);
  assert.equal(s.confirms('123',2),true);
  s.observe('/v5/carts/1',{cart_data:{address_id:null}},5);
  assert.equal(s.confirms('123',2),false);
});
test('ambiguous saved rows and arbitrary JSON cannot confirm an address', () => {
  const s=new BlinkitAddressState();
  s.observe('/v4/address',{addresses:[{id:1,display_address:'12 Park Avenue'},{id:2,display_address:'12 Park Avenue'}]},1);
  assert.equal(s.resolve({details:'12 Park Avenue'}),null);
  s.observe('/other',{cart_data:{address_id:1}},2);
  assert.equal(s.confirms('1',0),false);
});

test('session confirmation requires the chosen ID and a non-default location', () => {
  assert.equal(confirmsSessionAddress({coords:{addressId:123,isDefault:false}},'123'),true);
  assert.equal(confirmsSessionAddress({coords:{addressId:456,isDefault:false}},'123'),false);
  assert.equal(confirmsSessionAddress({coords:{addressId:123,isDefault:true}},'123'),false);
  assert.equal(confirmsSessionAddress({coords:{addressId:123}},'123'),false);
  assert.equal(confirmsSessionAddress(null,'123'),false);
});
