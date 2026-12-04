// BytePlus ModelArk: ByteDance's Seedream image models, called directly over plain HTTPS
// (POST /api/v3/images/generations, "Authorization: Bearer <key>"). Model ids and prices change
// often: they live in this table only. Prices are estimates per image and only feed the daily cap —
// BytePlus's own billing is the real number.

import { pixelSize } from './fal.mjs';

export const id = 'byteplus';
export const label = 'BytePlus (Seedream)';
export const keyService = 'byteplus';
export const kinds = ['image'];

export const MODELS = {
  'seedream-5.5': { label: 'Seedream 5.5 (BytePlus)', model: 'dola-seedream-5-5-261028', price: 0.04, refs: 10 },
};
export const DEFAULT_MODEL = 'seedream-5.5';
export const SIZES = ['1K', '2K', '4K'];
const AREA = { '1K': 1024 * 1024, '2K': 2048 * 2048, '4K': 4096 * 4096 };
export const ASPECTS = ['1:1', '4:5', '5:4', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9', '21:9'];

const base = () => process.env.STACKED_BYTEPLUS_BASE || 'https://ark.ap-southeast.bytepluses.com';
const dataUri = (r) => `data:${r.mime};base64,${r.data.toString('base64')}`;

export const estimate = ({ model = DEFAULT_MODEL, n = 1 }) => (MODELS[model]?.price ?? 0.05) * n;

async function generateOnce(key, body) {
  let res;
  try {
    res = await fetch(`${base()}/api/v3/images/generations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(240_000),
    });
  } catch (err) {
    throw new Error(`Couldn't reach BytePlus (${err.name === 'TimeoutError' ? 'timed out' : 'network error'}).`);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    const msg = json.error?.message ?? JSON.stringify(json).slice(0, 200);
    if (res.status === 401 || res.status === 403) throw new Error('BytePlus refused the key. Check it with: studio keys set byteplus');
    if (res.status === 402 || /balance|arrear|quota|insufficient/i.test(msg)) throw new Error('BytePlus says the account has no credit or quota left, so nothing was made.');
    throw new Error(`BytePlus error ${res.status}: ${msg}`);
  }
  const item = json.data?.[0];
  if (!item?.b64_json) throw new Error('BytePlus returned no image.');
  return { data: Buffer.from(item.b64_json, 'base64'), mime: 'image/png' };
}

export async function image({ key, prompt, n = 1, model = DEFAULT_MODEL, size = '1K', aspect = '4:5', references = [] }) {
  const m = MODELS[model];
  if (!m) throw new Error(`Unknown BytePlus model "${model}". Use one of: ${Object.keys(MODELS).join(', ')}.`);
  if (!SIZES.includes(size)) throw new Error(`Size must be one of ${SIZES.join(', ')}.`);
  if (!ASPECTS.includes(aspect)) throw new Error(`Format must be one of ${ASPECTS.join(', ')}.`);
  if (references.length > m.refs) throw new Error(`${m.label} takes up to ${m.refs} reference images.`);
  const { width, height } = pixelSize(aspect, AREA[size]);
  const body = {
    model: m.model,
    prompt,
    size: `${width}x${height}`,
    response_format: 'b64_json',
    output_format: 'png',
    watermark: false, // true stamps "AI generated" on the image
    sequential_image_generation: 'disabled',
  };
  if (references.length) body.image = references.length === 1 ? dataUri(references[0]) : references.map(dataUri);
  // One image per request, so n images run side by side and one failure doesn't lose the rest.
  const results = await Promise.allSettled(Array.from({ length: n }, () => generateOnce(key, body)));
  const images = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  const failures = results.filter((r) => r.status === 'rejected').map((r) => r.reason.message);
  if (!images.length) {
    const err = new Error(failures[0]);
    err.failures = failures;
    throw err;
  }
  return { images, failures, cost_usd: Number((m.price * images.length).toFixed(4)) };
}
