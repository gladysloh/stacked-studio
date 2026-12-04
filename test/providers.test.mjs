import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makePng } from '../core/png.mjs';
import { fakeServer, pngFile, tempStudio } from './helpers.mjs';

let t;
let srv;
beforeEach(() => (t = tempStudio()));
afterEach(async () => {
  await srv?.close();
  srv = null;
  delete process.env.STACKED_GEMINI_BASE;
  delete process.env.STACKED_FAL_BASE;
  t.cleanup();
});

const png = makePng(16, 20, () => [10, 200, 10]);
const geminiOk = () => ({ json: { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png.toString('base64') } }] } }] } });

test('gemini: key in header, references inline, cost recorded, spend logged per key', async () => {
  srv = await fakeServer(geminiOk);
  process.env.STACKED_GEMINI_BASE = srv.url;
  process.env.GEMINI_API_KEY = 'test-key-123456';
  const { makeImage } = await import('../core/generate.mjs');
  const { spendSummary } = await import('../core/spend.mjs');
  const g = await makeImage({ prompt: 'jar', n: 2, inputs: [{ path: pngFile(t.dir, 'p.png'), role: 'product' }] });
  assert.equal(g.provider, 'gemini');
  assert.equal(g.model, 'gemini-3.1-flash-image');
  assert.equal(g.outputs.length, 2);
  assert.equal(g.cost_usd, 0.134);
  assert.equal(srv.calls.length, 2);
  assert.equal(srv.calls[0].headers['x-goog-api-key'], 'test-key-123456');
  const parts = srv.calls[0].body.contents[0].parts;
  assert.ok(parts[0].inlineData);
  assert.match(parts.at(-1).text, /No added text/);
  const s = spendSummary();
  assert.equal(Number(s.today.toFixed(3)), 0.134);
  assert.equal(Object.keys(s.by_key)[0].startsWith('gemini:'), true);
});

test('gemini: a failure is recorded as a failed version, with a plain message', async () => {
  srv = await fakeServer(() => ({ status: 429, json: { error: { message: 'Quota exceeded, limit: 0' } } }));
  process.env.STACKED_GEMINI_BASE = srv.url;
  process.env.GEMINI_API_KEY = 'test-key-123456';
  const { makeImage } = await import('../core/generate.mjs');
  const { listGenerations } = await import('../core/records.mjs');
  await assert.rejects(makeImage({ prompt: 'x' }), /no quota/);
  const [g] = listGenerations();
  assert.equal(g.status, 'failed');
  assert.equal(g.outputs.length, 0);
});

test('daily cap stops a run before any call', async () => {
  srv = await fakeServer(geminiOk);
  process.env.STACKED_GEMINI_BASE = srv.url;
  process.env.GEMINI_API_KEY = 'test-key-123456';
  const { setUserSetting } = await import('../core/config.mjs');
  setUserSetting('daily_cap_usd', 0.1);
  const { makeImage } = await import('../core/generate.mjs');
  await assert.rejects(makeImage({ prompt: 'x', n: 2 }), (e) => /today's limit/.test(e.message) && /daily_cap_usd/.test(e.fix));
  assert.equal(srv.calls.length, 0);
});

test('fal: text-to-image and edit endpoints, results downloaded', async () => {
  srv = await fakeServer((req) => {
    if (req.url.startsWith('/files/')) return { raw: png };
    return { json: { images: [{ url: `${srv.url}/files/1.png` }] } };
  });
  process.env.STACKED_FAL_BASE = srv.url;
  process.env.FAL_KEY = 'fal-key-123456';
  const { makeImage } = await import('../core/generate.mjs');
  const a = await makeImage({ prompt: 'jar', provider: 'fal' });
  assert.equal(a.provider, 'fal');
  assert.equal(srv.calls[0].url, '/fal-ai/nano-banana');
  assert.equal(srv.calls[0].headers.authorization, 'Key fal-key-123456');
  const b = await makeImage({ mode: 'edit', parent: a.id, prompt: 'warmer' });
  assert.equal(b.provider, 'fal');
  const editCall = srv.calls.find((c) => c.url === '/fal-ai/nano-banana/edit');
  assert.ok(editCall.body.image_urls[0].startsWith('data:image/png;base64,'));
});

test('fal Seedream: pixel image_size instead of aspect_ratio, tier prices, size limits', async () => {
  srv = await fakeServer((req) => {
    if (req.url.startsWith('/files/')) return { raw: png };
    return { json: { images: [{ url: `${srv.url}/files/1.png` }] } };
  });
  process.env.STACKED_FAL_BASE = srv.url;
  process.env.FAL_KEY = 'fal-key-123456';
  const fal = await import('../core/providers/fal.mjs');
  srv.calls.at = function () { const api = this.filter((c) => !c.url.startsWith('/files/')); return api[api.length - 1]; };
  const pro = await fal.image({ key: 'k', prompt: 'jar', model: 'seedream-5-pro', size: '2K', aspect: '4:5', references: [{ mime: 'image/png', data: png }, { mime: 'image/png', data: png }] });
  const call = srv.calls.at(-1);
  assert.equal(call.url, '/bytedance/seedream/v5/pro/edit');
  assert.equal(call.body.aspect_ratio, undefined);
  const { width, height } = call.body.image_size;
  assert.ok(width % 16 === 0 && height % 16 === 0 && width * height <= 2048 * 2048);
  assert.equal(Math.round((width / height) * 100), 80);
  assert.equal(pro.cost_usd, 0.1395);
  const lite = await fal.image({ key: 'k', prompt: 'jar', model: 'seedream-5-lite', size: '1K', aspect: '9:16' });
  assert.equal(srv.calls.at(-1).url, '/bytedance/seedream/v5/lite/text-to-image');
  assert.ok(srv.calls.at(-1).body.image_size.width * srv.calls.at(-1).body.image_size.height >= 2560 * 1440);
  assert.equal(lite.cost_usd, 0.035);
  assert.equal(srv.calls.at(-1).body.output_format, 'png');
  await fal.image({ key: 'k', prompt: 'jar', model: 'seedream-4.5', size: '4K', aspect: '4:5' });
  assert.ok(Math.max(srv.calls.at(-1).body.image_size.width, srv.calls.at(-1).body.image_size.height) <= 4096);
  assert.equal(srv.calls.at(-1).body.output_format, undefined);
  await assert.rejects(fal.image({ key: 'k', prompt: 'jar', model: 'seedream-5-pro', size: '4K' }), /makes 1K, 2K/);
  assert.equal(fal.estimate({ model: 'seedream-5-pro', size: '1K', n: 2 }), 0.135);
});

test('BytePlus Seedream: direct call, pixel size, references as data URIs, no watermark', async () => {
  srv = await fakeServer(() => ({ json: { data: [{ b64_json: png.toString('base64'), size: '1856x2304' }] } }));
  process.env.STACKED_BYTEPLUS_BASE = srv.url;
  process.env.ARK_API_KEY = 'ark-key-123456';
  const { makeImage } = await import('../core/generate.mjs');
  const a = await makeImage({ prompt: 'jar', provider: 'byteplus', size: '2K', aspect: '4:5', n: 2 });
  assert.equal(a.provider, 'byteplus');
  assert.equal(a.outputs.length, 2);
  const call = srv.calls[0];
  assert.equal(call.url, '/api/v3/images/generations');
  assert.equal(call.headers.authorization, 'Bearer ark-key-123456');
  assert.equal(call.body.model, 'dola-seedream-5-5-261028');
  assert.equal(call.body.watermark, false);
  assert.equal(call.body.response_format, 'b64_json');
  const [w, h] = call.body.size.split('x').map(Number);
  assert.ok(w * h <= 2048 * 2048 && Math.round((w / h) * 100) === 80);
  const b = await makeImage({ mode: 'edit', parent: a.id, prompt: 'warmer' });
  assert.equal(b.provider, 'byteplus');
  assert.ok(String(srv.calls.at(-1).body.image).startsWith('data:image/png;base64,'));
});

test('asking for a provider without its key gives the fix', async () => {
  const { makeImage } = await import('../core/generate.mjs');
  await assert.rejects(makeImage({ prompt: 'x', provider: 'gemini' }), (e) => /No Gemini key/.test(e.message) && /keys set gemini/.test(e.fix));
});

test('keys: saved to the file store, fingerprint only in config, never the key', async () => {
  const keys = await import('../core/keys.mjs');
  const fs = await import('node:fs');
  const { paths } = await import('../core/paths.mjs');
  keys.setKey('fal', 'abcdefgh12345', { label: 'team: tester' });
  const k = keys.getKey('fal');
  assert.equal(k.key, 'abcdefgh12345');
  assert.equal(k.label, 'team: tester');
  assert.ok(!fs.readFileSync(paths().userConfig, 'utf8').includes('abcdefgh12345'));
  assert.equal((fs.statSync(paths().secrets).mode & 0o777).toString(8), '600');
  keys.setSecret('google-oauth', JSON.stringify({ refresh_token: 'x"y' }));
  assert.equal(JSON.parse(keys.getSecret('google-oauth')).refresh_token, 'x"y');
  keys.removeKey('fal');
  assert.equal(keys.getKey('fal'), null);
});
