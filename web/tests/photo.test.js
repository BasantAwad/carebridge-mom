// Photos for a reading or a medication: the geometry is pure and tested; storage is IndexedDB (browser only).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fitDims, MAX_EDGE, photoKey } from '../src/photo.js';

test('a phone camera photo is scaled down to the long edge', () => {
  assert.deepEqual(fitDims(4032, 3024), { width: 1280, height: 960 });
  assert.deepEqual(fitDims(3024, 4032), { width: 960, height: 1280 });
});

test('a small photo is never upscaled', () => {
  assert.deepEqual(fitDims(800, 600), { width: 800, height: 600 });
  assert.deepEqual(fitDims(MAX_EDGE, MAX_EDGE), { width: MAX_EDGE, height: MAX_EDGE });
});

test('the aspect ratio survives, and nothing collapses to zero pixels', () => {
  const { width, height } = fitDims(10, 4000);
  assert.equal(height, 1280); assert.ok(width >= 1 && width <= 4);
  assert.deepEqual(fitDims(0, 0), { width: 1, height: 1 });
  assert.deepEqual(fitDims(NaN, 'x'), { width: 1, height: 1 });
});

test('a photo is keyed by the record it belongs to', () => {
  assert.equal(photoKey('measurement', 'abc'), 'measurement:abc');
  assert.equal(photoKey('medication', 'abc'), 'medication:abc');
  assert.notEqual(photoKey('measurement', 'abc'), photoKey('medication', 'abc'));
});
