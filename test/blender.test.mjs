import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { tempStudio } from './helpers.mjs';

let t;
beforeEach(() => (t = tempStudio()));
afterEach(() => t.cleanup());

test('SCALE skills and pipeline are in the catalog with their steps', async () => {
  const { listSkills, readSkill } = await import('../core/skills.mjs');
  const names = listSkills().map((s) => s.name);
  for (const n of ['product-3d', 'scene-3d', 'layout-to-image', 'scale']) assert.ok(names.includes(n), `${n} missing`);
  const scale = listSkills().find((s) => s.name === 'scale');
  assert.equal(scale.type, 'pipeline');
  assert.ok(scale.description.length > 40);
  assert.ok(readSkill('layout-to-image').text.includes('one authoritative reference'));
  assert.ok(fs.existsSync(path.join(readSkill('image-prompt-craft').dir, 'references', 'lookdev-render.md')));
});

test('blender_path setting: an unknown path means Blender is not found', async () => {
  const { setUserSetting } = await import('../core/config.mjs');
  setUserSetting('blender_path', path.join(t.ws, 'no-blender-here'));
  const { blenderPath, blenderInfo } = await import('../core/blender.mjs');
  assert.equal(blenderPath(), null);
  assert.equal(blenderInfo(), null);
});

test('Blender renders a moved scene to a copy and never overwrites the input', async (ctx) => {
  const { blenderPath, runBlender } = await import('../core/blender.mjs');
  if (!blenderPath()) return ctx.skip('Blender not installed');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scale-'));
  const blend = path.join(dir, 'tiny.blend');
  // A tiny scene: default cube + camera, saved by Blender itself.
  const make = await import('node:child_process').then((cp) => cp.spawnSync(blenderPath(), ['-b', '--factory-startup', '--python-expr',
    `import bpy; bpy.context.scene.render.engine='CYCLES'; bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(blend)})`], { encoding: 'utf8', timeout: 120000 }));
  assert.ok(fs.existsSync(blend), make.stderr);
  const before = fs.statSync(blend).mtimeMs;

  const info = runBlender('inspect_scene.py', {}, { blend, timeout: 120000 });
  assert.equal(info.ok, true);
  assert.ok(info.objects.some((o) => o.name === 'Cube'));

  const out = path.join(dir, 'out.png');
  const r = runBlender('render.py', { out, aspect: '4:5', long_edge: 80, preview: true, samples: 1, moves: { Cube: { location: [0.5, 0, 0] } } }, { blend, timeout: 300000 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.size, [32, 40]);
  assert.ok(fs.existsSync(out));
  assert.ok(fs.existsSync(r.blend));
  assert.equal(fs.statSync(blend).mtimeMs, before);
  fs.rmSync(dir, { recursive: true, force: true });
});
