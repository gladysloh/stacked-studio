import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { settings } from './config.mjs';
import { repoRoot, which } from './paths.mjs';

// Blender is optional. The SCALE skills (product-3d, scene-3d) run the scripts in py/blender/
// headless: <blender> -b [scene.blend] --python py/blender/<script>.py -- '<json>'.

const CANDIDATES = [
  '/Applications/Blender.app/Contents/MacOS/Blender',
  'C:\\Program Files\\Blender Foundation\\Blender\\blender.exe',
];

export const BLENDER_SCRIPTS = path.join(repoRoot, 'py', 'blender');

/** The Blender executable: the blender_path setting, then the usual install places, then PATH. */
export function blenderPath() {
  const set = settings().blender_path;
  if (set) return fs.existsSync(set) ? set : null;
  for (const c of CANDIDATES) if (fs.existsSync(c)) return c;
  return which('blender') || null;
}

/** { path, version } or null when Blender isn't installed. */
export function blenderInfo() {
  const bin = blenderPath();
  if (!bin) return null;
  const r = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 30000 });
  const m = (r.stdout || '').match(/Blender\s+(\d+\.\d+(?:\.\d+)?)/);
  return { path: bin, version: m ? m[1] : null };
}

/** Run a py/blender script; returns its RESULT JSON. */
export function runBlender(script, args = {}, { blend, timeout = 600000 } = {}) {
  const bin = blenderPath();
  if (!bin) throw new Error('Blender not found. Install it, or: studio config blender_path <path to the Blender executable>');
  const argv = ['-b', ...(blend ? [blend] : []), '--python', path.join(BLENDER_SCRIPTS, script), '--', JSON.stringify(args)];
  const r = spawnSync(bin, argv, { encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 });
  const line = (r.stdout || '').split('\n').reverse().find((l) => l.startsWith('RESULT:'));
  if (!line) throw new Error(`Blender ${script} gave no result: ${(r.stderr || r.stdout || '').slice(-500)}`);
  return JSON.parse(line.slice('RESULT:'.length));
}
