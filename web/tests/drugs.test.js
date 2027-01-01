import test from 'node:test';
import assert from 'node:assert/strict';
import { searchUrl, altUrl } from '../src/drugs.js';
test('search/alternatives URLs are encoded', () => {
  assert.equal(searchUrl('  cosim & x '), '/v1/drugs/search?q=cosim%20%26%20x&limit=6');
  assert.equal(altUrl('A+B', 'AMARYL 3 MG'), '/v1/drugs/alternatives?scientific_name=A%2BB&exclude=AMARYL%203%20MG');
  assert.ok(altUrl('X').endsWith('exclude='));
});
