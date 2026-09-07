import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validate } from '../scripts/schema.mjs';
const data = JSON.parse(await readFile(new URL('../data/research.json', import.meta.url), 'utf8'));
test('published notebook has valid references and metadata', () => assert.deepEqual(validate(data), []));
test('import rejects executable source URLs and escaping file paths', () => {
  const altered = structuredClone(data);
  altered.cards[0].sources.push({ title: 'bad', url: 'javascript:alert(1)' });
  altered.reports[0].file = '../private.md';
  assert.ok(validate(altered).some(e => e.includes('http(s)')));
  assert.ok(validate(altered).some(e => e.includes('Markdown')));
});
test('import rejects malformed arrays, duplicate IDs and dangling references', () => {
  const altered = structuredClone(data);
  altered.cards.push(structuredClone(altered.cards[0]));
  altered.cards[0].related.push('missing-record');
  altered.reports = {};
  const errors = validate(altered);
  assert.ok(errors.some(e => e.includes('고유한')));
  assert.ok(errors.some(e => e.includes('missing-record')));
  assert.ok(errors.some(e => e.includes('reports')));
});
