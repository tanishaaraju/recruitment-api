'use strict';
// Recruitment portal API (simulated). No dependencies: Node.js 18+ only.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Store, ApiError, ID_PATTERN, TRANSITIONS, DEFAULT_CSV } = require('./store');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MAX_BODY = 10 * 1024;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.json': 'application/json',
};

function send(res, status, payload, headers = {}) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    'Content-Type': typeof payload === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const type = req.headers['content-type'] || '';
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new ApiError(413, 'too_large', 'Body exceeds 10 KB')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (raw.trim() === '') return resolve(null);
      if (!type.includes('application/json')) return reject(new ApiError(415, 'unsupported_media_type', 'Use Content-Type: application/json'));
      try { resolve(JSON.parse(raw)); } catch { reject(new ApiError(400, 'invalid_json', 'Body is not valid JSON')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return false;
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
  return true;
}

function createServer(store = new Store(DEFAULT_CSV)) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const { pathname } = url;
    const q = Object.fromEntries(url.searchParams);
    try {
      if (pathname === '/api/health' && req.method === 'GET') {
        return send(res, 200, { ok: true, records: store.records.length });
      }
      if (pathname === '/api/applications') {
        if (req.method === 'GET') return send(res, 200, store.list(q));
        if (req.method === 'POST') {
          const rec = store.create(await readJson(req));
          return send(res, 201, { data: rec }, { Location: `/api/applications/${rec.application_id}` });
        }
        throw new ApiError(405, 'method_not_allowed', 'Use GET or POST');
      }
      if (pathname === '/api/applications/summary' && req.method === 'GET') {
        return send(res, 200, { data: store.summary() });
      }
      if (pathname === '/api/applications/export.csv' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8' });
        return res.end(store.exportCsv());
      }
      const m = pathname.match(/^\/api\/applications\/([^/]+)(\/status)?$/);
      if (m) {
        const id = decodeURIComponent(m[1]);
        if (!ID_PATTERN.test(id)) throw new ApiError(400, 'invalid_id', 'application_id must look like APPLICATION-0001');
        if (!m[2] && req.method === 'GET') return send(res, 200, { data: store.get(id) });
        if (m[2] && req.method === 'GET') {
          const rec = store.get(id);
          return send(res, 200, { data: { application_id: id, status: rec.status, allowed_next: TRANSITIONS[rec.status] } });
        }
        if (m[2] && req.method === 'PATCH') {
          const { record, changed } = store.updateStatus(id, await readJson(req));
          return send(res, 200, { data: record, changed });
        }
        throw new ApiError(405, 'method_not_allowed', 'Method not allowed on this resource');
      }
      if (req.method === 'GET' && serveStatic(req, res, pathname)) return;
      throw new ApiError(404, 'not_found', `No route for ${req.method} ${pathname}`);
    } catch (err) {
      if (err instanceof ApiError) {
        return send(res, err.status, { error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
      }
      console.error(err);
      return send(res, 500, { error: { code: 'internal', message: 'Unexpected server error' } });
    }
  });
  server.store = store;
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => console.log(`Recruitment API + API City dashboard on http://localhost:${port}`));
}

module.exports = { createServer };
