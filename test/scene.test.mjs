import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { deliverableId, discoverAssets, startScene } from '../apps/scene/server.mjs';

let ws;
let extra;
let app;
const glb = (p) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, 'glTF');
};

before(async () => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'scene-ws-'));
  extra = fs.mkdtempSync(path.join(os.tmpdir(), 'scene-extra-'));
  const prod = path.join(ws, 'clients/acme/products');
  glb(path.join(prod, 'bottle/3d/bottle-v2.glb'));
  glb(path.join(prod, 'bottle/3d/bottle-v10.glb'));
  glb(path.join(prod, 'jar/3d/jar.glb'));
  glb(path.join(ws, 'clients/acme/projects/spring/A01-hero/3d/web/tube.glb'));
  glb(path.join(ws, 'clients/acme/projects/spring/A01-hero/3d/_archive/old.glb'));
  glb(path.join(ws, 'clients/acme/projects/spring/A01-hero/3d/loose.glb'));
  glb(path.join(extra, 'prop.glb'));
  fs.writeFileSync(path.join(ws, 'clients/acme/projects/spring/A01-hero/deliverable.yaml'), 'code: A01\n');
  app = await startScene({ workspace: ws, folders: [extra], port: 0, open: false, quiet: true });
});
after(async () => {
  await app.close();
  fs.rmSync(ws, { recursive: true, force: true });
  fs.rmSync(extra, { recursive: true, force: true });
});

test('discovery: highest version per product loads, web exports and extra folders load, archives skipped', () => {
  const a = discoverAssets({ workspace: ws, folders: [extra] });
  const by = Object.fromEntries(a.map((x) => [x.name, x]));
  assert.equal(by['bottle-v10'].autoload, true);
  assert.equal(by['bottle-v2'].autoload, false);
  assert.equal(by.jar.autoload, true);
  assert.equal(by.tube.autoload, true);
  assert.equal(by.tube.ref, 'clients/acme/projects/spring/A01-hero/3d/web/tube.glb');
  assert.equal(by.prop.autoload, true);
  assert.equal(by.old, undefined);
  assert.equal(by.loose, undefined);
});

test('server: login, asset list, files by id only, host and origin checks', async () => {
  const base = `http://127.0.0.1:${app.port}`;
  assert.equal((await fetch(`${base}/api/assets`)).status, 401);
  const login = await fetch(`${base}/login?t=${app.token}`, { redirect: 'manual' });
  assert.equal(login.status, 302);
  const cookie = `ss_scene_${app.port}=${app.token}`;
  const list = await (await fetch(`${base}/api/assets`, { headers: { cookie } })).json();
  assert.ok(list.assets.length >= 5);
  assert.ok(list.assets.every((x) => !('file' in x)));
  const one = list.assets[0];
  const r = await fetch(base + one.url, { headers: { cookie } });
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'glTF');
  assert.equal((await fetch(`${base}/asset/000000000000.glb`, { headers: { cookie } })).status, 404);
  assert.equal((await fetch(`${base}/asset/../../etc/passwd`, { headers: { cookie } })).status, 404);
  assert.equal((await fetch(`${base}/api/assets`, { headers: { cookie, origin: 'http://evil.test' } })).status, 403);
  assert.equal((await fetch(`${base}/api/assets`, { method: 'POST', headers: { cookie } })).status, 403); // POST needs an Origin
  assert.equal((await fetch(base + '/', { headers: { cookie } })).status, 200);
});

test('3D Studio: ?d= login link, renders with their scene, textures and HDRIs checked by content', async () => {
  const base = `http://127.0.0.1:${app.port}`;
  const dir = path.join(ws, 'clients/acme/projects/spring/A01-hero');
  const id = deliverableId(dir);
  // the Workbench link opens one asset's studio
  const link = new URL(app.urlFor(dir));
  assert.equal(link.searchParams.get('d'), id);
  const login = await fetch(`${base}/login?t=${app.token}&d=${id}`, { redirect: 'manual' });
  assert.equal(login.headers.get('location'), `/?d=${id}`);
  const h = { cookie: `ss_scene_${app.port}=${app.token}`, origin: base };
  const post = (url, body, type = 'application/octet-stream') => fetch(base + url, { method: 'POST', headers: { ...h, 'content-type': type }, body });
  const png = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n\x1a\n'), Buffer.alloc(20)]);

  // render: the PNG and the scene that made it, side by side in 3d/renders/
  let r = await (await post(`/api/render?d=${id}&name=hero-20260101-120000.png`, png)).json();
  assert.equal(r.ok, true);
  assert.ok(fs.existsSync(path.join(dir, '3d/renders/hero-20260101-120000.png')));
  r = await (await post(`/api/render-scene?d=${id}&name=hero-20260101-120000.json`, JSON.stringify({ version: 3, objects: [] }), 'application/json')).json();
  assert.equal(r.ok, true);
  assert.equal((await post(`/api/render?d=${id}&name=x.png`, 'not a png')).status, 400);
  assert.equal((await post(`/api/render-scene?d=${id}&name=x.json`, '{"nope":1}', 'application/json')).status, 400);
  assert.equal((await post(`/api/render?d=${id}&name=../../escape.png`, png)).status, 200);
  assert.ok(!fs.existsSync(path.join(ws, 'escape.png')), 'names are flattened into renders/');
  const list = await (await fetch(`${base}/api/renders?d=${id}`, { headers: h })).json();
  const hero = list.renders.find((x) => x.name === 'hero-20260101-120000.png');
  assert.equal(hero.json, true);
  assert.equal((await fetch(base + hero.url, { headers: h })).status, 200);

  // textures (PNG/JPEG) to 3d/textures/, .hdr to 3d/hdri/; wrong content refused
  r = await (await post(`/api/upload?d=${id}&name=paper.png`, png)).json();
  assert.equal(r.file.kind, 'texture');
  assert.ok(fs.existsSync(path.join(dir, '3d/textures/paper.png')));
  assert.equal((await post(`/api/upload?d=${id}&name=fake.jpg`, 'hello')).status, 400);
  r = await (await post(`/api/upload?d=${id}&name=room.hdr`, '#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n')).json();
  assert.equal(r.file.kind, 'hdri');
  assert.equal((await post(`/api/upload?d=${id}&name=bad.hdr`, 'hello')).status, 400);
  const ctx = await (await fetch(`${base}/api/scene?d=${id}`, { headers: h })).json();
  assert.deepEqual(ctx.files.map((f) => f.kind).sort(), ['hdri', 'texture']);
  assert.equal((await fetch(base + ctx.files[0].url, { headers: h })).status, 200);
});
