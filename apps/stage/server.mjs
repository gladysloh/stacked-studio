import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasCookie, hostOriginError, openInBrowser, readJson, sendFile as sendFileBase, sendJson } from '../shared/http.mjs';
import { BLENDER_SCRIPTS, blenderPath, runBlender } from '../../core/blender.mjs';
import { DIRS } from '../../core/layout.mjs';
import { ensureDir } from '../../core/workspace.mjs';

// Stage: a browser view of a Blender scene (three.js) to pick the angle and move products and props.
// Same safety as the Workbench: 127.0.0.1 only, one-time login link, Host/Origin checked.
// Moves come back in Blender's own terms (location, rotation_deg, scale, lens_mm) and are rendered
// by py/blender/render.py into a copy: the scene .blend is never changed.

const UI = path.dirname(fileURLToPath(import.meta.url));
const STATIC = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.glb': 'model/gltf-binary', '.json': 'application/json' };

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** Paths Stage writes, all next to the scene in a stage/ folder. */
export function stagePaths(blend) {
  const dir = path.join(path.dirname(blend), DIRS.stage);
  const base = path.basename(blend, '.blend');
  return { dir, base, glb: path.join(dir, `${base}.glb`), json: path.join(dir, `${base}.json`), layout: path.join(dir, `${base}-layout.json`), saved: path.join(path.dirname(blend), `${base}-stage.blend`) };
}

/** Exports the scene for the browser (glb + json). */
export function exportStage(blend) {
  const p = stagePaths(blend);
  ensureDir(p.dir);
  const r = runBlender('export_stage.py', { glb: p.glb, json: p.json }, { blend, timeout: 600000 });
  if (!r.ok) throw new Error(r.error || 'Export failed.');
  return p;
}

/** Renders the scene with the moves applied into a copy (async, so the page stays responsive). */
function renderMoves(blend, scene, moves, { preview = true } = {}) {
  const p = stagePaths(blend);
  const [w, h] = scene.resolution;
  const g = gcd(w, h);
  const n = fs.readdirSync(p.dir).filter((f) => f.startsWith(`${p.base}-render-`)).length + 1;
  const out = path.join(p.dir, `${p.base}-render-${String(n).padStart(2, '0')}${preview ? '-preview' : ''}.png`);
  const args = { out, aspect: `${w / g}:${h / g}`, long_edge: Math.max(w, h), preview, moves, save_blend: p.saved };
  return new Promise((resolve, reject) => {
    const child = spawn(blenderPath(), ['-b', blend, '--python', path.join(BLENDER_SCRIPTS, 'render.py'), '--', JSON.stringify(args)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    child.stdout.on('data', (c) => (log += c));
    child.stderr.on('data', (c) => (log += c));
    child.on('close', () => {
      const line = log.split('\n').reverse().find((l) => l.startsWith('RESULT:'));
      if (!line) return reject(new Error(`Render gave no result: ${log.slice(-400)}`));
      const r = JSON.parse(line.slice(7));
      return r.ok ? resolve({ ...r, file: path.basename(out) }) : reject(new Error(r.error));
    });
  });
}

export async function startStage({ blend, port = 4322, host = '127.0.0.1', open = true, quiet = false } = {}) {
  if (!blend || !fs.existsSync(blend)) throw new Error('Usage: studio stage <scene.blend>');
  blend = path.resolve(blend);
  if (!blenderPath()) throw new Error('Blender not found. Install it, or: studio config blender_path <path>');
  if (!quiet) console.log('Preparing the scene for the browser…');
  const p = exportStage(blend);
  const scene = JSON.parse(fs.readFileSync(p.json, 'utf8'));

  const token = crypto.randomBytes(24).toString('base64url');
  let actual = port;
  const send = sendJson;
  const sendFile = (res, file) => sendFileBase(res, file, TYPES);
  const readBody = (req) => readJson(req);
  const cookieOk = (req) => hasCookie(req, 'ss_stage', token);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const bad = hostOriginError(req, actual);
      if (bad) return send(res, 403, { error: bad });
      if (url.pathname === '/login') {
        if (url.searchParams.get('t') !== token) return send(res, 403, { error: 'This link has expired. Run studio stage again.' });
        res.writeHead(302, { 'set-cookie': `ss_stage=${token}; HttpOnly; SameSite=Strict; Path=/`, location: '/' });
        return res.end();
      }
      if (!cookieOk(req)) {
        res.writeHead(401, { 'content-type': 'text/plain' });
        return res.end('Open Stage with the link printed by `studio stage`.');
      }
      const m = req.method;
      if (m === 'GET' && url.pathname === '/api/scene') {
        const layout = fs.existsSync(p.layout) ? JSON.parse(fs.readFileSync(p.layout, 'utf8')) : null;
        return send(res, 200, { ...scene, name: path.basename(blend), layout });
      }
      if (m === 'GET' && url.pathname === '/scene.glb') return sendFile(res, p.glb);
      if (m === 'POST' && url.pathname === '/api/layout') {
        const b = await readBody(req);
        fs.writeFileSync(p.layout, JSON.stringify({ saved: new Date().toISOString(), moves: b.moves ?? {} }, null, 2));
        return send(res, 200, { ok: true, file: path.basename(p.layout) });
      }
      if (m === 'POST' && url.pathname === '/api/render') {
        const b = await readBody(req);
        fs.writeFileSync(p.layout, JSON.stringify({ saved: new Date().toISOString(), moves: b.moves ?? {} }, null, 2));
        return send(res, 200, await renderMoves(blend, scene, b.moves ?? {}, { preview: b.preview !== false }));
      }
      const out = url.pathname.match(/^\/out\/([\w.-]+\.png)$/);
      if (m === 'GET' && out) return sendFile(res, path.join(p.dir, out[1]));
      const name = STATIC[url.pathname];
      if (!name) return send(res, 404, { error: 'Not found.' });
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
  if (!quiet) console.log(`Stage: ${link}\nLayouts and renders go to ${path.relative(process.cwd(), p.dir) || p.dir}\nKeep this window open. Ctrl+C to stop.`);
  if (open) openInBrowser(link);
  return { server, port: actual, link, token, paths: p, close: () => new Promise((r) => server.close(r)) };
}
