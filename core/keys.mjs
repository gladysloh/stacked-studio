import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { readJson, sha256, writeJsonAtomic } from './fsutil.mjs';
import { paths, which } from './paths.mjs';

// API keys and tokens live in the OS keychain (macOS Keychain, or libsecret on Linux). Where neither
// exists they go in ~/.stacked-studio/secrets.json with owner-only permissions. A key is never printed,
// logged or passed on a command line, and is only ever sent to its own service.
//
// Team billing: the team owner creates one key per teammate in the team's Google Cloud / fal account,
// so billing is shared but each key can be revoked on its own. `studio keys import` stores it here.

const SERVICE = 'stacked-studio';

export const SERVICES = {
  gemini: { label: 'Gemini', env: 'GEMINI_API_KEY', used_for: 'images, video (Veo), embeddings' },
  fal: { label: 'fal.ai', env: 'FAL_KEY', used_for: 'images, video, upscaling' },
  byteplus: { label: 'BytePlus ModelArk', env: 'ARK_API_KEY', used_for: 'Seedream images, direct' },
  brave: { label: 'Brave Search', env: 'BRAVE_API_KEY', used_for: 'image search for references (optional)' },
  serpapi: { label: 'SerpAPI', env: 'SERPAPI_KEY', used_for: 'Google Images search for references (optional)' },
};

/** Secrets that aren't API keys a person types (e.g. the Google sign-in token). */
const INTERNAL = new Set(['google-oauth']);

export function keyBackend() {
  const forced = process.env.STACKED_KEYCHAIN;
  if (forced) return forced;
  if (process.platform === 'darwin' && which('security')) return 'macos';
  if (process.platform === 'linux' && which('secret-tool')) return 'libsecret';
  return 'file';
}

export function backendLabel(b = keyBackend()) {
  return { macos: 'macOS Keychain', libsecret: 'system keyring', file: 'private file in ~/.stacked-studio' }[b] ?? b;
}

// Named keys: each labelled key is also kept as "<service>@<label>", so a person can switch between
// them (`studio keys use gemini work`) without pasting again. "<service>" itself is the active key.
// Any label is fine to show; switching uses its short form ("Team key" → team-key).
export const keyName = (l) => String(l ?? '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
const named = (service, label) => `${service}@${keyName(label)}`;
const validLabel = (l) => typeof l === 'string' && /^[a-z0-9_-]{1,32}$/.test(l);

function assertAccount(a) {
  const [base, n] = String(a).split('@');
  if (n !== undefined && SERVICES[base] && validLabel(n)) return;
  if (!SERVICES[a] && !INTERNAL.has(a)) throw new Error(`Unknown service "${a}". Use one of: ${Object.keys(SERVICES).join(', ')}.`);
}

export function validKey(key) {
  return typeof key === 'string' && /^[A-Za-z0-9_\-.:]{8,512}$/.test(key);
}

const fileStore = () => readJson(paths().secrets, {});

function store(account, value) {
  const b = keyBackend();
  if (b === 'macos') {
    // Sent on stdin to `security -i`, so the value never appears in the process list.
    // Values are limited to a safe character set (see setSecret), so no quoting is needed.
    const r = spawnSync('security', ['-i'], { input: `add-generic-password -U -a ${account} -s ${SERVICE} -w ${value}\n`, encoding: 'utf8' });
    if (r.status !== 0) throw new Error('Could not save to the macOS Keychain.');
  } else if (b === 'libsecret') {
    const r = spawnSync('secret-tool', ['store', `--label=stacked-studio ${account}`, 'service', SERVICE, 'account', account], { input: value, encoding: 'utf8' });
    if (r.status !== 0) throw new Error('Could not save to the system keyring.');
  } else {
    const all = fileStore();
    all[account] = value;
    writeJsonAtomic(paths().secrets, all, 0o600);
  }
  return b;
}

function load(account) {
  const b = keyBackend();
  if (b === 'macos') {
    const r = spawnSync('security', ['find-generic-password', '-a', account, '-s', SERVICE, '-w'], { encoding: 'utf8' });
    return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
  }
  if (b === 'libsecret') {
    const r = spawnSync('secret-tool', ['lookup', 'service', SERVICE, 'account', account], { encoding: 'utf8' });
    return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
  }
  return fileStore()[account] ?? null;
}

function forget(account) {
  const b = keyBackend();
  if (b === 'macos') spawnSync('security', ['delete-generic-password', '-a', account, '-s', SERVICE], { encoding: 'utf8' });
  else if (b === 'libsecret') spawnSync('secret-tool', ['clear', 'service', SERVICE, 'account', account], { encoding: 'utf8' });
  else {
    const file = paths().secrets;
    const all = fileStore();
    delete all[account];
    if (Object.keys(all).length) writeJsonAtomic(file, all, 0o600);
    else fs.rmSync(file, { force: true });
  }
}

/** A short, non-reversible fingerprint so spend can be grouped per key without storing the key. */
export const fingerprint = (key) => sha256(key).slice(0, 8);

const readCfg = () => readJson(paths().userConfig, {}) ?? {};

/** Keeps a copy of the active key under its label, so switching away never loses it. */
function adoptActive(service, cfg) {
  const meta = cfg.keys?.[service];
  const n = keyName(meta?.label);
  if (!n || cfg.named_keys?.[service]?.[n]) return;
  const key = load(service);
  if (!key || fingerprint(key) !== meta.fingerprint) return;
  store(named(service, n), key);
  cfg.named_keys = { ...(cfg.named_keys ?? {}), [service]: { ...(cfg.named_keys?.[service] ?? {}), [n]: { label: meta.label, fingerprint: meta.fingerprint, saved_at: meta.saved_at ?? null } } };
}

export function setKey(service, key, { label } = {}) {
  assertAccount(service);
  if (!validKey(key)) throw new Error('That does not look like an API key. Check that you copied the whole key.');
  const cfg = readCfg();
  adoptActive(service, cfg);
  const b = store(service, key);
  if (load(service) !== key) throw new Error('The key was not saved correctly. Try again.');
  const meta = { label: label ?? null, fingerprint: fingerprint(key), saved_at: new Date().toISOString() };
  const n = keyName(label);
  if (n) {
    store(named(service, n), key);
    cfg.named_keys = { ...(cfg.named_keys ?? {}), [service]: { ...(cfg.named_keys?.[service] ?? {}), [n]: { label, fingerprint: meta.fingerprint, saved_at: meta.saved_at } } };
  }
  cfg.keys = { ...(cfg.keys ?? {}), [service]: meta };
  writeJsonAtomic(paths().userConfig, cfg);
  return b;
}

/** Makes a saved, named key the active one. No pasting. */
export function useKey(service, name) {
  assertAccount(service);
  const n = keyName(name);
  if (!n) throw new Error('Which key? e.g. studio keys use gemini work');
  const cfg = readCfg();
  adoptActive(service, cfg);
  const saved = cfg.named_keys?.[service]?.[n];
  const key = saved ? load(named(service, n)) : null;
  const names = Object.keys(cfg.named_keys?.[service] ?? {});
  if (!key) throw new Error(`There's no ${SERVICES[service]?.label ?? service} key named "${name}".${names.length ? ` Saved: ${names.join(', ')}.` : ''} Save it once with: studio keys set ${service} --label ${n}`);
  store(service, key);
  cfg.keys = { ...(cfg.keys ?? {}), [service]: { label: saved.label ?? n, fingerprint: fingerprint(key), saved_at: saved.saved_at } };
  writeJsonAtomic(paths().userConfig, cfg);
  return { service, label: saved.label ?? n, fingerprint: fingerprint(key) };
}

/** The names of a service's saved keys, the active one marked. Never the keys themselves. */
export function namedKeys(service) {
  const cfg = readCfg();
  const active = keyName(cfg.keys?.[service]?.label);
  return Object.entries(cfg.named_keys?.[service] ?? {}).map(([n, m]) => ({ label: n, fingerprint: m.fingerprint, active: n === active }));
}

/** Returns { key, source, label, fingerprint } or null. An environment variable wins over a saved key. */
export function getKey(service) {
  assertAccount(service);
  const env = SERVICES[service] && process.env[SERVICES[service].env];
  const key = env || load(service);
  if (!key) return null;
  const meta = readJson(paths().userConfig, {})?.keys?.[service] ?? {};
  return { key, source: env ? 'environment' : 'saved', label: env ? 'environment' : meta.label ?? null, fingerprint: fingerprint(key) };
}

/** Removes the active key, or with a label only that named key. */
export function removeKey(service, label) {
  assertAccount(service);
  const cfg = readCfg();
  if (label) {
    const n = keyName(label);
    forget(named(service, n));
    if (cfg.named_keys?.[service]) delete cfg.named_keys[service][n];
    if (keyName(cfg.keys?.[service]?.label) === n) { forget(service); delete cfg.keys[service]; }
  } else {
    forget(service);
    if (cfg.keys) delete cfg.keys[service];
  }
  writeJsonAtomic(paths().userConfig, cfg);
}

// Internal secrets (JSON tokens) are base64url-encoded so they fit the keychain's safe character set.
export const setSecret = (account, value) => (assertAccount(account), store(account, Buffer.from(value).toString('base64url')));
export function getSecret(account) {
  assertAccount(account);
  const v = load(account);
  return v ? Buffer.from(v, 'base64url').toString('utf8') : null;
}
export const removeSecret = (account) => (assertAccount(account), forget(account));

/** Which services have a key. Never includes the keys themselves. */
export function keyStatus() {
  return Object.entries(SERVICES).map(([id, s]) => {
    const found = getKey(id);
    return { id, label: s.label, used_for: s.used_for, saved: Boolean(found), source: found?.source ?? null, key_label: found?.label ?? null, fingerprint: found?.fingerprint ?? null };
  });
}

/** Reads a secret without showing it: from a pipe, or from a hidden prompt in a terminal. */
export async function readSecret(promptText) {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    let data = '';
    for await (const chunk of stdin) data += chunk;
    return data.trim();
  }
  process.stderr.write(promptText);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let value = '';
    const done = (err) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
      process.stderr.write('\n');
      err ? reject(err) : resolve(value.trim());
    };
    const onData = (chars) => {
      for (const ch of chars) {
        if (ch === '\r' || ch === '\n') return done();
        if (ch === '\u0003') return done(new Error('Cancelled.'));
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}
