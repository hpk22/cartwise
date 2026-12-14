import {test} from 'node:test';
import assert from 'node:assert/strict';
import {confirmsSavedAddress} from './address-confirmation.mjs';
const home = {label:'Home',details:'AB12+9XY, Lake Road, Example City',fingerprint:'first'};
const other = {label:'Home',details:'PQ45+8ZZ, Lake Road, Example City',fingerprint:'second'};
test('shortened address matches independently of the ETA and punctuation', () => {
  assert.equal(confirmsSavedAddress(home,[home,other],['Delivery in 16 minutes','Home - AB12+9XY, Lake Rd, E...']),true);
});
test('shared Home labels, common locality, or another saved address do not confirm selection', () => {
  for (const shown of ['Home','Home - Lake Road, Example City','Home - PQ45+8ZZ, Lake Rd'])
    assert.equal(confirmsSavedAddress(home,[home,other],[shown]),false);
});
