import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { paths } from '../../core/paths.mjs';

// Scene: a browser photo-set editor (React + three.js, no build). Compose products, set, camera and
// lights per asset; the set is saved in the asset's 3d/ folder (scene.json, one working file) and
// exported as exact numbers (Blender units: Z up, mm, degrees) for the render scripts.
// Same safety as Stage: 127.0.0.1 only, one-time login link, Host/Origin checked.
// It writes only inside an asset's 3d/ folder: scene.json, renders/<shot>-<time>.png (+ the scene that made it),
// and dropped files (.glb in 3d/, textures in 3d/textures/, .hdr in 3d/hdri/).

const UI = path.dirname(fileURLToPath(import.meta.url));
const STATIC = Object.fromEntries([['/', 'index.html'], ...['app.js', 'doc.js', 'viewport.js', 'lights.js', 'env.js', 'studio.js', 'style.css'].map((f) => [`/${f}`, f])]);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.glb': 'model/gltf-binary', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.hdr': 'application/octet-stream' };
/** Files an asset can hold beside its models: where they go and how to recognise them. */
const KINDS = {
  texture: { dir: 'textures', ext: ['.png', '.jpg', '.jpeg'], ok: (b) => b.subarray(1, 4).toString() === 'PNG' || (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff), limit: 60_000_000 },
  hdri: { dir: 'hdri', ext: ['.hdr'], ok: (b) => /^#\?(RADIANCE|RGBE)/.test(b.subarray(0, 12).toString('latin1')), limit: 300_000_000 },
};
const kindOf = (name) => Object.entries(KINDS).find(([, k]) => k.ext.some((e) => name.toLowerCase().endsWith(e)))?.[0] ?? null;
const SKIP = new Set(['node_modules', '_archive', 'archive', 'versions', '_records', 'references', 'final', 'concepts']);
const idOf = (p) => crypto.createHash('sha1').update(path.resolve(p)).digest('hex').slice(0, 12);
/** The id the scene editor uses for an asset folder (?d=<id>). */
export const deliverableId = idOf;
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const gcd = (a, b) => (b ? gcd(b, a % b) : a);

function listDir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}
const readYaml = (f) => {
  try {
    return YAML.parse(fs.readFileSync(f, 'utf8')) ?? {};
  } catch {
    return {};
  }
};

/** Every .glb under dir (depth-limited, skips hidden, archive and version folders). */
function walkGlbs(dir, depth = 8, out = []) {
  for (const e of listDir(dir)) {
    if (e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (depth > 0 && !SKIP.has(e.name)) walkGlbs(p, depth - 1, out);
    } else if (e.isFile() && e.name.toLowerCase().endsWith('.glb')) out.push(p);
  }
  return out;
}

function clientDirs(workspace) {
  const clients = path.join(workspace, 'clients');
  return listDir(clients)
    .filter((c) => c.isDirectory() && !c.name.startsWith('.') && !c.name.startsWith('_'))
    .map((c) => path.join(clients, c.name));
}

/** A product's GLBs: grouped by name without -vN; the newest version of each group. */
function productGlbs(dir) {
  const files = listDir(path.join(dir, '3d')).filter((f) => f.isFile() && f.name.toLowerCase().endsWith('.glb'));
  const ver = (n) => Number(n.match(/-v(\d+)\.glb$/i)?.[1] ?? 0);
  const fam = (n) => n.replace(/(-v\d+)?\.glb$/i, '');
  const top = new Map();
  for (const f of files) {
    const k = fam(f.name);
    if (!top.has(k) || ver(f.name) > ver(top.get(k))) top.set(k, f.name);
  }
  const mtime = (n) => fs.statSync(path.join(dir, '3d', n)).mtimeMs;
  const newest = [...top.values()].sort((a, b) => mtime(b) - mtime(a))[0];
  return files.map((f) => ({ file: path.join(dir, '3d', f.name), version: ver(f.name) || null, latest: top.get(fam(f.name)) === f.name, newest: f.name === newest }));
}

/** A product's real size from product.yaml (model_3d.size_mm), when it has numbers. */
function realSize(productDir) {
  const s = readYaml(path.join(productDir, 'product.yaml')).model_3d?.size_mm;
  return s && ['width', 'depth', 'height'].some((k) => Number.isFinite(s[k])) ? { width: s.width ?? null, depth: s.depth ?? null, height: s.height ?? null } : null;
}

function makeAsset(workspace, file, extra) {
  const rel = path.relative(workspace, file);
  return { id: idOf(file), file, name: path.basename(file, '.glb'), ref: rel.startsWith('..') ? file : rel.split(path.sep).join('/'), size: fs.statSync(file).size, autoload: false, ...extra };
}

/**
 * The GLBs the editor can load with no asset open. Product models: the newest version of each loads,
 * older ones are listed. Web exports (…/3d/web/*.glb) and files in the extra folders load too.
 */
export function discoverAssets({ workspace = paths().workspace, folders = [] } = {}) {
  const found = new Map();
  const add = (file, extra) => {
    if (!found.has(path.resolve(file))) found.set(path.resolve(file), makeAsset(workspace, path.resolve(file), extra));
  };
  for (const c of clientDirs(workspace)) {
    for (const p of listDir(path.join(c, 'products'))) {
      if (!p.isDirectory()) continue;
      for (const g of productGlbs(path.join(c, 'products', p.name))) add(g.file, { group: p.name, version: g.version, autoload: g.newest, product: true });
    }
    for (const file of walkGlbs(path.join(c, 'projects'))) {
      if (path.basename(path.dirname(file)) === 'web' && path.basename(path.dirname(path.dirname(file))) === '3d') {
        add(file, { group: path.basename(path.dirname(path.dirname(path.dirname(file)))), autoload: true });
      }
    }
  }
  for (const folder of folders) for (const file of walkGlbs(path.resolve(folder), 2)) add(file, { group: path.basename(path.dirname(file)), autoload: true });
  return [...found.values()];
}

/** Every asset folder (has a deliverable.yaml) in every project. */
export function discoverDeliverables({ workspace = paths().workspace } = {}) {
  const out = [];
  const walk = (dir, depth, ctx) => {
    for (const e of listDir(dir)) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name.startsWith('_') || SKIP.has(e.name) || e.name === '3d') continue;
      const p = path.join(dir, e.name);
      if (fs.existsSync(path.join(p, 'deliverable.yaml'))) {
        const y = readYaml(path.join(p, 'deliverable.yaml'));
        out.push({ id: idOf(p), dir: p, code: y.code || e.name.split('-')[0], name: e.name, project: ctx.project, client: ctx.client });
      } else if (depth > 0) walk(p, depth - 1, ctx);
    }
  };
  for (const c of clientDirs(workspace)) {
    for (const p of listDir(path.join(c, 'projects'))) {
      if (p.isDirectory() && !p.name.startsWith('.')) walk(path.join(c, 'projects', p.name), 2, { client: path.basename(c), project: p.name });
    }
  }
  return out.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
}

/** Product names an asset uses: deliverable.yaml messaging, else the brief's "## Product" section. */
function productTerms(dir) {
  const y = readYaml(path.join(dir, 'deliverable.yaml'));
  let text = (y.messaging || []).map((m) => m.product).find(Boolean);
  if (!text && fs.existsSync(path.join(dir, 'brief.md'))) {
    text = fs.readFileSync(path.join(dir, 'brief.md'), 'utf8').match(/##\s*Products?\s*\n+([^\n#]+)/i)?.[1];
  }
  return String(text || '')
    .split(/,|\+|&|\/|\band\b|\n/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** The frame shape of an asset: its visual's size reduced (1080×1440 -> 3:4), else 4:5. */
function assetAspect(dir) {
  const y = readYaml(path.join(dir, 'deliverable.yaml'));
  const f = (y.files || []).find((x) => x.role === 'visual' && x.width && x.height) || (y.files || []).find((x) => x.width && x.height);
  if (!f) return [4, 5];
  const g = gcd(f.width, f.height);
  const [w, h] = [f.width / g, f.height / g];
  return w <= 32 && h <= 32 ? [w, h] : [r1(f.width / f.height * 5), 5];
}
const r1 = (v) => Math.round(v * 10) / 10;

/** What an asset needs: its products' GLBs (newest load), its own 3d/ GLBs, its frame shape and saved scene. */
export function deliverableContext(d, { workspace = paths().workspace } = {}) {
  const clientDir = path.join(workspace, 'clients', d.client);
  const products = listDir(path.join(clientDir, 'products'))
    .filter((p) => p.isDirectory())
    .map((p) => ({ slug: p.name, dir: path.join(clientDir, 'products', p.name), name: readYaml(path.join(clientDir, 'products', p.name, 'product.yaml')).name || p.name }));
  const terms = productTerms(d.dir);
  const matched = [];
  const unmatched = [];
  for (const t of terms) {
    const n = norm(t);
    const p = products.find((x) => norm(x.name) === n || norm(x.slug) === n) || products.find((x) => n && (norm(x.name).includes(n) || n.includes(norm(x.name))));
    if (p && !matched.includes(p)) matched.push(p);
    else if (!p) unmatched.push(t);
  }
  const assets = [];
  const seen = new Set();
  const add = (file, extra) => {
    if (seen.has(file)) return;
    seen.add(file);
    assets.push(makeAsset(workspace, file, extra));
  };
  for (const p of matched) for (const g of productGlbs(p.dir)) add(g.file, { group: p.slug, version: g.version, autoload: g.newest, product: true, real_mm: realSize(p.dir) });
  for (const file of walkGlbs(path.join(d.dir, '3d'), 3)) add(file, { group: d.code, autoload: true });
  for (const p of products) for (const g of productGlbs(p.dir)) add(g.file, { group: p.slug, version: g.version, product: true, real_mm: realSize(p.dir) });
  const files = [];
  for (const [kind, k] of Object.entries(KINDS)) {
    for (const e of listDir(path.join(d.dir, '3d', k.dir))) {
      if (e.isFile() && kindOf(e.name) === kind) files.push(makeFile(workspace, path.join(d.dir, '3d', k.dir, e.name), kind));
    }
  }
  const sceneFile = path.join(d.dir, '3d', 'scene.json');
  let scene = null;
  try {
    scene = JSON.parse(fs.readFileSync(sceneFile, 'utf8'));
  } catch {}
  const withoutModel = matched.filter((p) => !productGlbs(p.dir).length).map((p) => p.name);
  return {
    deliverable: { id: d.id, code: d.code, name: d.name, project: d.project, aspect: assetAspect(d.dir), products: matched.map((p) => p.name), unmatched, withoutModel, folder: path.relative(workspace, path.join(d.dir, '3d')).split(path.sep).join('/') },
    assets,
    files,
    scene,
  };
}

function makeFile(workspace, file, kind) {
  const rel = path.relative(workspace, file);
  return { id: idOf(file), file, kind, name: path.basename(file), ref: rel.startsWith('..') ? file : rel.split(path.sep).join('/') };
}

/** An asset's renders, newest first. */
function listRenders(d) {
  const dir = path.join(d.dir, '3d', 'renders');
  return listDir(dir)
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.png'))
    .map((e) => ({ name: e.name, time: fs.statSync(path.join(dir, e.name)).mtimeMs, json: fs.existsSync(path.join(dir, e.name.replace(/\.png$/i, '.json'))), url: `/render/${d.id}/${encodeURIComponent(e.name)}` }))
    .sort((a, b) => b.time - a.time);
}

const safeName = (n, ext) => {
  const base = path.basename(String(n || '')).replace(/[^\w.-]+/g, '-').replace(/^[-.]+/, '');
  return base.toLowerCase().endsWith(ext) && base.length > ext.length ? base : null;
};
function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

export async function startScene({ folders = [], asset = null, port = 4323, host = '127.0.0.1', open = true, quiet = false, workspace = paths().workspace } = {}) {
  // a positional argument can be an asset code (APS025), an asset folder, or a folder of GLBs
  let current = null;
  const extra = [];
  for (const f of [asset, ...folders].filter(Boolean)) {
    const all = discoverDeliverables({ workspace });
    const abs = path.resolve(f);
    const d = all.find((x) => x.dir === abs) || all.find((x) => x.code.toLowerCase() === String(f).toLowerCase());
    if (d) current = d.id;
    else if (fs.existsSync(f) && fs.statSync(f).isDirectory()) extra.push(f);
    else throw new Error(`Not an asset code or folder: ${f}`);
  }

  const known = new Map(); // asset id -> file, filled by every listing
  const remember = (list) => {
    for (const a of list) known.set(a.id, a.file);
    return list.map(({ file, ...a }) => ({ ...a, url: a.kind ? `/file/${a.id}` : `/asset/${a.id}.glb` }));
  };
  const deliverable = (id) => discoverDeliverables({ workspace }).find((x) => x.id === id) ?? null;

  const token = crypto.randomBytes(24).toString('base64url');
  let actual = port;
  const hosts = () => [`127.0.0.1:${actual}`, `localhost:${actual}`];
  const send = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const sendFile = (res, file) => {
    if (!fs.existsSync(file)) return send(res, 404, { error: 'Not found.' });
    res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  };
  const readRaw = (req, limit) =>
    new Promise((resolve, reject) => {
      const parts = [];
      let n = 0;
      req.on('data', (c) => {
        n += c.length;
        if (n > limit) {
          reject(new Error('Too large.'));
          req.destroy();
        } else parts.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(parts)));
      req.on('error', reject);
    });
  // one cookie per port: browsers share cookies across ports, and the Workbench may run a second studio
  const cookieName = () => `ss_scene_${actual}`;
  const cookieOk = (req) => (req.headers.cookie || '').split(';').some((c) => c.trim() === `${cookieName()}=${token}`);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (!hosts().includes(req.headers.host)) return send(res, 403, { error: 'Wrong host.' });
      if (req.headers.origin && !hosts().some((h) => req.headers.origin === `http://${h}`)) return send(res, 403, { error: 'Wrong origin.' });
      if (url.pathname === '/login') {
        if (url.searchParams.get('t') !== token) return send(res, 403, { error: 'This link has expired. Run studio scene again.' });
        const want = url.searchParams.get('d');
        const d = /^[0-9a-f]{12}$/.test(want || '') ? want : current;
        res.writeHead(302, { 'set-cookie': `${cookieName()}=${token}; HttpOnly; SameSite=Strict; Path=/`, location: d ? `/?d=${d}` : '/' });
        return res.end();
      }
      if (!cookieOk(req)) {
        res.writeHead(401, { 'content-type': 'text/plain' });
        return res.end('Open the scene editor with the link printed by `studio scene`.');
      }
      const m = req.method;
      // writes need a same-origin request (browsers always send Origin on POST)
      if (m === 'POST' && !req.headers.origin) return send(res, 403, { error: 'Missing origin.' });

      if (m === 'GET' && url.pathname === '/api/deliverables') {
        return send(res, 200, { deliverables: discoverDeliverables({ workspace }).map(({ dir, ...d }) => d), current });
      }
      if (m === 'GET' && url.pathname === '/api/scene') {
        const id = url.searchParams.get('d');
        if (!id) return send(res, 200, { deliverable: null, scene: null, assets: remember(discoverAssets({ workspace, folders: extra })) });
        const d = deliverable(id);
        if (!d) return send(res, 404, { error: 'Asset not found.' });
        const ctx = deliverableContext(d, { workspace });
        return send(res, 200, { ...ctx, assets: remember(ctx.assets), files: remember(ctx.files) });
      }
      if (m === 'GET' && url.pathname === '/api/assets') {
        return send(res, 200, { assets: remember(discoverAssets({ workspace, folders: extra })) });
      }
      if (m === 'GET' && url.pathname === '/api/renders') {
        const d = deliverable(url.searchParams.get('d'));
        return d ? send(res, 200, { renders: listRenders(d) }) : send(res, 404, { error: 'Asset not found.' });
      }
      const rf = url.pathname.match(/^\/render\/([0-9a-f]{12})\/([^/]+)$/);
      if (m === 'GET' && rf) {
        const d = deliverable(rf[1]);
        const name = safeName(decodeURIComponent(rf[2]), '.png') || safeName(decodeURIComponent(rf[2]), '.json');
        return d && name ? sendFile(res, path.join(d.dir, '3d', 'renders', name)) : send(res, 404, { error: 'Not found.' });
      }
      if (m === 'POST' && ['/api/scene', '/api/render', '/api/render-scene', '/api/upload'].includes(url.pathname)) {
        const d = deliverable(url.searchParams.get('d'));
        if (!d) return send(res, 404, { error: 'Asset not found.' });
        const dir = path.join(d.dir, '3d');
        if (url.pathname === '/api/scene') {
          const body = await readRaw(req, 5_000_000);
          const j = JSON.parse(body.toString('utf8'));
          if (!j || typeof j !== 'object' || !Array.isArray(j.objects)) return send(res, 400, { error: 'Not a scene.' });
          writeAtomic(path.join(dir, 'scene.json'), JSON.stringify(j, null, 2));
          return send(res, 200, { ok: true, file: `${path.relative(workspace, dir).split(path.sep).join('/')}/scene.json` });
        }
        const rel = (f) => path.relative(workspace, f).split(path.sep).join('/');
        if (url.pathname === '/api/render') {
          const name = safeName(url.searchParams.get('name'), '.png');
          if (!name) return send(res, 400, { error: 'Bad file name.' });
          const body = await readRaw(req, 200_000_000);
          if (body.subarray(1, 4).toString() !== 'PNG') return send(res, 400, { error: 'Not a PNG.' });
          const file = path.join(dir, 'renders', name);
          writeAtomic(file, body);
          return send(res, 200, { ok: true, file: rel(file) });
        }
        if (url.pathname === '/api/render-scene') {
          const name = safeName(url.searchParams.get('name'), '.json');
          if (!name) return send(res, 400, { error: 'Bad file name.' });
          const j = JSON.parse((await readRaw(req, 5_000_000)).toString('utf8'));
          if (!j || typeof j !== 'object' || !Array.isArray(j.objects)) return send(res, 400, { error: 'Not a scene.' });
          const file = path.join(dir, 'renders', name);
          writeAtomic(file, JSON.stringify(j, null, 2));
          return send(res, 200, { ok: true, file: rel(file) });
        }
        const raw = String(url.searchParams.get('name') || '');
        const kind = kindOf(raw);
        if (kind) {
          const k = KINDS[kind];
          const name = k.ext.map((e) => safeName(raw, e)).find(Boolean);
          if (!name) return send(res, 400, { error: 'Bad file name.' });
          const body = await readRaw(req, k.limit);
          if (!k.ok(body)) return send(res, 400, { error: kind === 'hdri' ? 'Not a Radiance .hdr file.' : 'Not a PNG or JPEG image.' });
          let file = path.join(dir, k.dir, name);
          for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, k.dir, name.replace(/(\.\w+)$/, `-${i}$1`));
          writeAtomic(file, body);
          const [f] = remember([makeFile(workspace, file, kind)]);
          return send(res, 200, { ok: true, file: f });
        }
        const name = safeName(raw, '.glb');
        if (!name) return send(res, 400, { error: 'Only .glb models, PNG/JPEG textures and .hdr files can be saved to the asset.' });
        const body = await readRaw(req, 300_000_000);
        if (body.subarray(0, 4).toString() !== 'glTF') return send(res, 400, { error: 'Not a .glb file.' });
        let file = path.join(dir, name);
        for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, name.replace(/\.glb$/i, `-${i}.glb`));
        writeAtomic(file, body);
        const [a] = remember([makeAsset(workspace, file, { group: d.code, autoload: true })]);
        return send(res, 200, { ok: true, asset: a });
      }

      const g = url.pathname.match(/^\/(?:asset\/([0-9a-f]{12})\.glb|file\/([0-9a-f]{12}))$/);
      if (m === 'GET' && g) {
        g[1] ??= g[2];
        const f = known.get(g[1]);
        return f ? sendFile(res, f) : send(res, 404, { error: 'Not found.' });
      }
      const name = STATIC[url.pathname];
      if (m !== 'GET' || !name) return send(res, 404, { error: 'Not found.' });
      return sendFile(res, path.join(UI, name));
    } catch (err) {
      send(res, 400, { error: err.message });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  actual = server.address().port;
  const link = `http://127.0.0.1:${actual}/login?t=${token}`;
  if (!quiet) {
    const d = current && deliverable(current);
    console.log(`Scene editor: ${link}\n${d ? `Asset ${d.code}: the set is saved to ${path.relative(process.cwd(), path.join(d.dir, '3d', 'scene.json'))}` : 'Pick an asset in the editor to save its set.'}\nKeep this window open. Ctrl+C to stop.`);
  }
  if (open) {
    const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
    try {
      spawn(opener, [link], { stdio: 'ignore', detached: true, shell: process.platform === 'win32' }).unref();
    } catch {}
  }
  // a link straight to one asset's studio (the Workbench's "3D Studio" button)
  const urlFor = (dir) => `${link}&d=${idOf(dir)}`;
  return { server, port: actual, link, token, current, urlFor, close: () => new Promise((r) => server.close(r)) };
}
