// fal.ai: hosted image models (including Nano Banana), upscalers and video models, over plain HTTPS.
// Endpoint ids and prices change often: they live in this table only. Prices are estimates per output
// (checked November 2026) and only feed the daily cap — fal's own billing is the real number.

export const id = 'fal';
export const label = 'fal.ai';
export const keyService = 'fal';
export const kinds = ['image', 'upscale'];

export const MODELS = {
  'nano-banana': { label: 'Nano Banana (fal)', text: 'fal-ai/nano-banana', edit: 'fal-ai/nano-banana/edit', price: 0.039, refs: 10 },
  'nano-banana-pro': { label: 'Nano Banana Pro (fal)', text: 'fal-ai/nano-banana-pro', edit: 'fal-ai/nano-banana-pro/edit', price: 0.15, refs: 14 },
  // ByteDance Seedream: sized in pixels (image_size), not by aspect_ratio. `sizes` maps the studio's
  // 1K/2K/4K to a pixel area; Lite and 4.5 have no 1K (their minimum is about 2560x1440), so 1K
  // becomes 2K at the same price. Pro charges per size tier and per extra reference image.
  'seedream-5-pro': { label: 'Seedream 5.0 Pro (fal)', family: 'seedream', text: 'bytedance/seedream/v5/pro/text-to-image', edit: 'bytedance/seedream/v5/pro/edit', refs: 10, png: true,
    sizes: { '1K': 1536 * 1536, '2K': 2048 * 2048 }, prices: { '1K': 0.0675, '2K': 0.135 }, perExtraRef: 0.0045 },
  'seedream-5-lite': { label: 'Seedream 5.0 Lite (fal)', family: 'seedream', text: 'bytedance/seedream/v5/lite/text-to-image', edit: 'bytedance/seedream/v5/lite/edit', refs: 10, png: true,
    sizes: { '1K': 2048 * 2048, '2K': 2048 * 2048, '4K': 4096 * 4096 }, price: 0.035 },
  'seedream-4.5': { label: 'Seedream 4.5 (fal)', family: 'seedream', text: 'fal-ai/bytedance/seedream/v4.5/text-to-image', edit: 'fal-ai/bytedance/seedream/v4.5/edit', refs: 10,
    sizes: { '1K': 2048 * 2048, '2K': 2048 * 2048, '4K': 4096 * 4096 }, price: 0.04 },
};
export const DEFAULT_MODEL = 'nano-banana';
export const UPSCALERS = {
  clarity: { label: 'Clarity upscaler', endpoint: 'fal-ai/clarity-upscaler', price: 0.03 },
};
export const ASPECTS = ['1:1', '4:5', '5:4', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9', '21:9'];

const base = () => process.env.STACKED_FAL_BASE || 'https://fal.run';
const dataUri = (r) => `data:${r.mime};base64,${r.data.toString('base64')}`;

async function call(key, endpoint, body, timeout = 180_000) {
  let res;
  try {
    res = await fetch(`${base()}/${endpoint}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Key ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (err) {
    throw new Error(`Couldn't reach fal.ai (${err.name === 'TimeoutError' ? 'timed out' : 'network error'}).`);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = typeof json.detail === 'string' ? json.detail : JSON.stringify(json.detail ?? json).slice(0, 200);
    if (res.status === 401 || res.status === 403) throw new Error('fal.ai refused the key. Check it with: studio keys set fal');
    if (res.status === 402 || /balance|credit/i.test(msg)) throw new Error('fal.ai says the account has no credit left, so nothing was made. Top up at https://fal.ai/dashboard/billing.');
    throw new Error(`fal.ai error ${res.status}: ${msg}`);
  }
  return json;
}

async function download(url) {
  if (url.startsWith('data:')) {
    const [, mime, b64] = url.match(/^data:([^;]+);base64,(.*)$/) ?? [];
    return { data: Buffer.from(b64, 'base64'), mime };
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Couldn't download the result from fal.ai (${res.status}).`);
  return { data: Buffer.from(await res.arrayBuffer()), mime: (res.headers.get('content-type') || 'image/png').split(';')[0] };
}

const unitPrice = (m, size = '1K') => m.prices?.[size] ?? m.prices?.['2K'] ?? m.price ?? 0.05;
export const estimate = ({ model = DEFAULT_MODEL, size, n = 1 }) => unitPrice(MODELS[model] ?? {}, size) * n;

/** Pixel width/height for an aspect at a target area: multiples of 16, rounded down, longest side at most 4096. */
export function pixelSize(aspect, area) {
  const [w, h] = aspect.split(':').map(Number);
  let width = Math.sqrt((area * w) / h);
  let height = width * (h / w);
  const over = Math.max(width, height) / 4096;
  if (over > 1) { width /= over; height /= over; }
  return { width: Math.floor(width / 16) * 16, height: Math.floor(height / 16) * 16 };
}

export async function image({ key, prompt, n = 1, model = DEFAULT_MODEL, size = '1K', aspect = '4:5', references = [] }) {
  const m = MODELS[model];
  if (!m) throw new Error(`Unknown fal model "${model}". Use one of: ${Object.keys(MODELS).join(', ')}.`);
  if (references.length > m.refs) throw new Error(`${m.label} takes up to ${m.refs} reference images.`);
  if (!ASPECTS.includes(aspect)) throw new Error(`Format must be one of ${ASPECTS.join(', ')}.`);
  let body;
  let unit = unitPrice(m, size);
  if (m.family === 'seedream') {
    if (!m.sizes[size]) throw new Error(`${m.label} makes ${Object.keys(m.sizes).join(', ')} images, not ${size}.`);
    body = { prompt, num_images: n, image_size: pixelSize(aspect, m.sizes[size]) };
    if (m.png) body.output_format = 'png';
    if (m.perExtraRef && references.length > 1) unit += m.perExtraRef * (references.length - 1);
  } else {
    body = { prompt, num_images: n, aspect_ratio: aspect, output_format: 'png' };
  }
  const endpoint = references.length ? m.edit : m.text;
  if (references.length) body.image_urls = references.map(dataUri);
  const json = await call(key, endpoint, body);
  const images = await Promise.all((json.images ?? []).map((i) => download(i.url)));
  if (!images.length) throw new Error('fal.ai returned no image.');
  return { images, failures: [], cost_usd: Number((unit * images.length).toFixed(4)) };
}

export async function upscale({ key, source, factor = 2, model = 'clarity' }) {
  const u = UPSCALERS[model];
  if (!u) throw new Error(`Unknown upscaler "${model}".`);
  const json = await call(key, u.endpoint, { image_url: dataUri(source), upscale_factor: factor });
  const url = json.image?.url ?? json.images?.[0]?.url;
  if (!url) throw new Error('fal.ai returned no image.');
  return { images: [await download(url)], failures: [], cost_usd: u.price };
}
