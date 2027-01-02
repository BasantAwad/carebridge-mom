// The build stamp and the self-update button (docs/DECISIONS.md ADR-013).
// The stamp must come from the build, never from a string someone typed, and the deploy must make the new shell
// install on a phone that already has the old one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCommit, buildDate, isDevBuild } from '../src/build.js';

const read = rel => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');

test('the committed stamp is a placeholder, not a hand-typed build', () => {
  const src = read('web/src/build-info.js');
  assert.match(src, /commit: 'dev'/);
  assert.match(src, /built_at: null/);
  assert.ok(isDevBuild(), 'a local run says it is a local run');
  assert.equal(buildCommit(), 'dev');
  assert.equal(buildDate(), '—');
});

test('the deploy writes the stamp from the commit it is building', () => {
  const wf = read('.github/workflows/pages.yml');
  assert.match(wf, /GITHUB_SHA/);                       // the workflow's own commit, not a constant
  assert.match(wf, /web\/src\/build-info\.js/);         // where it lands
  assert.doesNotMatch(wf, /build-info\.js.*\d{7,40}/);  // and not from a hash written into the workflow by hand
});

test('the deploy makes the new shell install: a byte-identical sw.js is never reinstalled', () => {
  const wf = read('.github/workflows/pages.yml');
  assert.match(wf, />> web\/sw\.js/);
});

test('the stamp is cached with the shell, so a stale phone shows its own build', () => {
  const sw = read('web/sw.js');
  assert.match(sw, /'src\/build-info\.js'/);
  assert.match(sw, /'src\/build\.js'/);
});
