import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveLatestSelection } from '../selectionRequest.ts';

test('failed reverse geocoding never commits a location and reports only the current error', async () => {
  let committed = false;
  let reported = false;
  await resolveLatestSelection(
    async () => { throw new Error('network failure'); },
    () => true,
    () => { committed = true; },
    () => { reported = true; }
  );
  assert.equal(committed, false);
  assert.equal(reported, true);
});

test('a stale reverse-geocode response cannot commit after a newer selection or close', async () => {
  let current = true;
  let committed = false;
  let reported = false;
  await resolveLatestSelection(
    async () => {
      current = false;
      return { label: 'stale address' };
    },
    () => current,
    () => { committed = true; },
    () => { reported = true; }
  );
  assert.equal(committed, false);
  assert.equal(reported, false);
});
