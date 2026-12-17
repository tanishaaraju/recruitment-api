'use strict';
// Starts the API on a random local port and records every request/response.

const { createServer } = require('../src/server');

async function startHarness() {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let log = [];

  async function call(method, path, body) {
    const init = { method, headers: {} };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await fetch(base + path, init);
    const text = await res.text();
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = text; }
    log.push({ request: { method, path, ...(body !== undefined ? { body } : {}) }, response: { status: res.status, body: parsed } });
    return { status: res.status, body: parsed };
  }

  return {
    call,
    store: server.store,
    takeLog() { const l = log; log = []; return l; },
    close: () => new Promise((r) => server.close(r)),
  };
}

module.exports = { startHarness };
