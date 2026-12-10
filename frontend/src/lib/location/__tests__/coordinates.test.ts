import assert from 'node:assert/strict';
import test from 'node:test';
import { coordinateFromLatLon, isValidCoordinate } from '../coordinates.ts';

test('coordinates remain latitude then longitude and support valid world bounds', () => {
  assert.deepEqual(coordinateFromLatLon(17.385, 78.4867), { latitude: 17.385, longitude: 78.4867 });
  assert.equal(isValidCoordinate({ latitude: 17.385, longitude: 78.4867 }), true);
  assert.equal(isValidCoordinate({ latitude: 78.4867, longitude: 17.385 }), true);
  assert.equal(isValidCoordinate({ latitude: -90, longitude: -180 }), true);
  assert.equal(isValidCoordinate({ latitude: 90, longitude: 180 }), true);
});

test('rejects malformed and out-of-range coordinates', () => {
  assert.equal(isValidCoordinate({ latitude: 91, longitude: 0 }), false);
  assert.equal(isValidCoordinate({ latitude: 0, longitude: 181 }), false);
  assert.equal(isValidCoordinate({ latitude: Number.NaN, longitude: 0 }), false);
  assert.equal(isValidCoordinate({ latitude: 0, longitude: Number.POSITIVE_INFINITY }), false);
  assert.equal(isValidCoordinate(null), false);
});
