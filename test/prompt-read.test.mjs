import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fakeServer, pngFile, tempStudio } from './helpers.mjs';

let t;
let srv;
beforeEach(() => (t = tempStudio()));
afterEach(async () => {
  await srv?.close();
  srv = null;
  delete process.env.STACKED_GEMINI_BASE;
  t.cleanup();
});

test('prompt_from_image: test provider, offline, recorded in _records/prompt_reads.jsonl', async () => {
  const { runOp } = await import('../core/ops.mjs');
  const r = await runOp('prompt_from_image', { images: [{ path: pngFile(t.dir, 'a.png') }], project: 'p1', provider: 'test' });
  assert.equal(r.provider, 'test');
  assert.equal(r.cost_usd, 0);
  assert.match(r.text, /^Test prompt for 1 image/);
  const { listPromptReads } = await import('../core/prompt-read.mjs');
  const reads = listPromptReads({ project: 'p1' });
  assert.equal(reads.length, 1);
  assert.equal(reads[0].id, r.id);
  assert.match(reads[0].instruction, /Do not describe or quote any text printed on the product/);
});

test('gemini text: image inline, notes as [Image n], thoughts dropped, cost from tokens, spend logged', async () => {
  srv = await fakeServer(() => ({
    json: {
      candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }, { text: 'A bottle dunked in a turquoise sea.' }] } }],
      usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200, thoughtsTokenCount: 800 },
    },
  }));
  process.env.STACKED_GEMINI_BASE = srv.url;
  process.env.GEMINI_API_KEY = 'test-key-123456';
  const { runOp } = await import('../core/ops.mjs');
  const { spendSummary } = await import('../core/spend.mjs');
  const r = await runOp('prompt_from_image', { images: [{ path: pngFile(t.dir, 'a.png'), note: 'the shot to recreate' }], instruction: 'Write a prompt.', project: 'p1', provider: 'gemini' });
  assert.equal(r.text, 'A bottle dunked in a turquoise sea.');
  assert.equal(r.model, 'gemini-3.1-pro-preview');
  // 1000 in × $2/M + (200 + 800) out × $12/M
  assert.equal(r.cost_usd, 0.014);
  const call = srv.calls[0];
  assert.match(call.url, /gemini-3\.1-pro-preview:generateContent$/);
  assert.equal(call.headers['x-goog-api-key'], 'test-key-123456');
  const parts = call.body.contents[0].parts;
  assert.ok(parts[0].inlineData);
  assert.equal(parts.at(-1).text, '[Image 1]: the shot to recreate\n\nWrite a prompt.');
  assert.equal(call.body.generationConfig, undefined);
  assert.equal(Number(spendSummary().today.toFixed(3)), 0.014);
});

test('gemini text: an unknown model fails before any call', async () => {
  srv = await fakeServer(() => ({ json: {} }));
  process.env.STACKED_GEMINI_BASE = srv.url;
  process.env.GEMINI_API_KEY = 'test-key-123456';
  const { runOp } = await import('../core/ops.mjs');
  await assert.rejects(runOp('prompt_from_image', { images: [{ path: pngFile(t.dir, 'a.png') }], project: 'p1', provider: 'gemini', model: 'nope' }), /Unknown Gemini text model/);
  assert.equal(srv.calls.length, 0);
});
