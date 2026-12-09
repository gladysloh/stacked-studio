import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { tempStudio } from './helpers.mjs';

let t;
beforeEach(() => (t = tempStudio()));
afterEach(() => t.cleanup());

const A = 'AIzaPersonalKey0000000001';
const B = 'AIzaWorkKey00000000000002';

test('named keys: switch without pasting; an older labelled key is kept when a new one is set', async () => {
  const keys = await import('../core/keys.mjs');
  // an existing labelled key saved before named keys existed: only the active slot and its label
  keys.setKey('gemini', A, { label: 'personal' });
  keys.setKey('gemini', B, { label: 'work' });
  assert.equal(keys.getKey('gemini').key, B);
  assert.equal(keys.getKey('gemini').label, 'work');
  assert.deepEqual(keys.namedKeys('gemini').map((n) => [n.label, n.active]), [['personal', false], ['work', true]]);

  keys.useKey('gemini', 'personal');
  assert.equal(keys.getKey('gemini').key, A);
  assert.equal(keys.getKey('gemini').label, 'personal');
  keys.useKey('gemini', 'work');
  assert.equal(keys.getKey('gemini').key, B);

  assert.throws(() => keys.useKey('gemini', 'team'), /no Gemini key named "team".*personal, work/);
  // any label is kept for display; switching uses its short form
  keys.setKey('gemini', A, { label: 'Team key' });
  keys.useKey('gemini', 'work');
  keys.useKey('gemini', 'team-key');
  assert.equal(keys.getKey('gemini').label, 'Team key');
  keys.useKey('gemini', 'work');
  keys.removeKey('gemini', 'Team key');

  keys.removeKey('gemini', 'personal');
  assert.deepEqual(keys.namedKeys('gemini').map((n) => n.label), ['work']);
  assert.equal(keys.getKey('gemini').key, B);
});

test('a key saved under a label before this change is adopted on the first switch', async () => {
  const keys = await import('../core/keys.mjs');
  const { readJson, writeJsonAtomic } = await import('../core/fsutil.mjs');
  const { paths } = await import('../core/paths.mjs');
  keys.setKey('gemini', A, { label: 'personal' });
  // simulate the old layout: no named copy recorded
  const cfg = readJson(paths().userConfig, {});
  delete cfg.named_keys;
  writeJsonAtomic(paths().userConfig, cfg);
  keys.setKey('gemini', B, { label: 'work' });
  keys.useKey('gemini', 'personal');
  assert.equal(keys.getKey('gemini').key, A);
});
