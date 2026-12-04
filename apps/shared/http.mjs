// Small HTTP helpers shared by the local apps (Workbench, 3D Studio, Stage). Each app still
// owns its routes, its login cookie name and its token; these only remove copy-paste.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const TEXT_TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

export function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

export function sendFile(res, file, types = TEXT_TYPES) {
  if (!fs.existsSync(file)) return sendJson(res, 404, { error: 'Not found.' });
  res.writeHead(200, { 'content-type': types[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}

/** A JSON body, at most `limit` characters. */
export function readJson(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > limit) reject(new Error('Too large.'));
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new Error('Bad request.'));
      }
    });
    req.on('error', reject);
  });
}

/** A raw body (uploads), at most `limit` bytes. */
export function readRaw(req, limit, message = 'Too large.') {
  return new Promise((resolve, reject) => {
    const parts = [];
    let n = 0;
    req.on('data', (c) => {
      n += c.length;
      if (n > limit) {
        reject(new Error(message));
        req.destroy();
      } else parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

export const loopbackHosts = (port) => [`127.0.0.1:${port}`, `localhost:${port}`];

/** Refuses requests for another host (DNS rebinding) or from another origin. Returns an error or null. */
export function hostOriginError(req, port) {
  const hosts = loopbackHosts(port);
  if (!hosts.includes(req.headers.host)) return 'Wrong host.';
  if (req.headers.origin && !hosts.some((h) => req.headers.origin === `http://${h}`)) return 'Wrong origin.';
  return null;
}

export const hasCookie = (req, name, value) => (req.headers.cookie || '').split(';').some((c) => c.trim() === `${name}=${value}`);

/** Opens a link in the default browser; never throws. */
export function openInBrowser(link) {
  const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
  try {
    spawn(opener, [link], { stdio: 'ignore', detached: true, shell: process.platform === 'win32' }).unref();
  } catch {}
}

/** Opens a folder in Finder / Explorer / the file manager. */
export function openFolder(target) {
  const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  spawn(opener, [target], { stdio: 'ignore', detached: true }).unref();
}
