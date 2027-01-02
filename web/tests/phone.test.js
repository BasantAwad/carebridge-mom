// The emergency tile dials a real number or says it cannot (docs/DECISIONS.md ADR-010).
// The number itself is never committed: it comes from the CAREGIVER_PHONE deploy secret, and these tests are the
// guard that it does not creep back into a file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, extname } from 'node:path';
import { displayPhone, normalizePhone, resolvePhone, telHref } from '../src/caregiver-phone.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = rel => readFileSync(join(ROOT, rel), 'utf8');
const CONFIG = JSON.parse(read('web/config.json'));

// A mobile number in Egyptian form, either +20 1x xxxxxxxx or the local 01x xxxxxxxx. Tests may use fake ones,
// so the tests directory is skipped; everything the app actually ships is scanned.
const PHONE = /(?:\+20|0020|(?<!\d)0)1[0125]\d{8}(?!\d)/;
const SKIP = new Set(['tests', 'icons', 'node_modules']);
const TEXT = new Set(['.js', '.json', '.html', '.css', '.webmanifest', '.md', '.yml', '.yaml', '.py']);

function scan(dir, offenders) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) { scan(full, offenders); continue; }
    if (!TEXT.has(extname(name))) continue;
    const body = readFileSync(full, 'utf8');
    if (PHONE.test(body)) offenders.push(full.slice(ROOT.length));
  }
}

test('the committed config carries no phone number: the deploy writes it from a secret', () => {
  assert.equal(CONFIG.caregiver_phone, '');
  assert.ok(!PHONE.test(JSON.stringify(CONFIG)), 'the config file mentions a number');
});

test('no file the app ships carries a phone number', () => {
  const offenders = [];
  for (const d of ['web', 'shared']) scan(join(ROOT, d), offenders);
  assert.deepEqual(offenders, [], `a phone number is committed in: ${offenders.join(', ')}`);
});

test('the deploy writes the number from the secret when it is set', () => {
  const wf = read('.github/workflows/pages.yml');
  assert.match(wf, /secrets\.CAREGIVER_PHONE/);
  assert.match(wf, /web\/config\.json/);
});

test('a deploy without the secret still deploys: the number is typed on the phone', () => {
  // The secret is a convenience for whoever deploys, not a requirement: with no number the app warns on the home
  // screen and the tile opens Settings, which is safe. A deploy that cannot run at all is not.
  const wf = read('.github/workflows/pages.yml');
  assert.doesNotMatch(wf, /exit 1/);
  assert.doesNotMatch(wf, /::error::/);
  assert.match(wf, /::warning::/);       // still loud in the Actions log
});

test('with no number there is no link at all, never a dead dialer', () => {
  assert.equal(CONFIG.caregiver_phone, '');
  for (const empty of ['', '   ', null, undefined, 'abc', '12', '0', '+']) assert.equal(telHref(empty), '');
  assert.equal(resolvePhone('', ''), '');
  assert.equal(resolvePhone('junk', ''), '');
});

test('an Egyptian mobile typed locally becomes +20, so it dials abroad too', () => {
  assert.equal(normalizePhone('01000000001'), '+201000000001');
  assert.equal(normalizePhone('0100 000 0001'), '+201000000001');
  assert.equal(normalizePhone('(010) 0000-0001'), '+201000000001');
});

test('international forms', () => {
  assert.equal(normalizePhone('+201000000001'), '+201000000001');
  assert.equal(normalizePhone('+20 100 000 0001'), '+201000000001');
  assert.equal(normalizePhone('00201000000001'), '+201000000001');
});

test('the tile shows the number grouped, so it reads correctly beside Arabic text', () => {
  assert.equal(displayPhone('01000000001'), '+20 10 0000 0001');
  assert.equal(displayPhone('+201000000001'), '+20 10 0000 0001');
  assert.equal(displayPhone('+15551234567'), '+15551234567');   // not Egyptian: leave it exactly as it dials
  assert.equal(displayPhone(''), '');
});

test('her own choice on this phone wins over the shipped default', () => {
  assert.equal(resolvePhone('', '+201000000002'), '+201000000002');
  assert.equal(resolvePhone('01000000001', '+201000000002'), '+201000000001');
  assert.equal(resolvePhone('junk', '+201000000002'), '+201000000002');   // unparseable: keep the default
});
