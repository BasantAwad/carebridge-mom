import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
// Guard: every module in src/ must be precached, or the app breaks offline (a past class of bug).
test('service worker SHELL lists every src module', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  for (const f of readdirSync(new URL('../src/', import.meta.url)).filter(f => f.endsWith('.js'))) assert.ok(sw.includes(`'src/${f}'`), `sw.js SHELL missing src/${f}`);
});
// Guard: DOM-touching modules are not imported by tests, so a syntax slip would only show in the browser. Parse every module.
test('every src module parses', () => {
  for (const f of readdirSync(new URL('../src/', import.meta.url)).filter(f => f.endsWith('.js')))
    execFileSync(process.execPath, ['--check', new URL(`../src/${f}`, import.meta.url).pathname]);
});
