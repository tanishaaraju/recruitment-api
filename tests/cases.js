'use strict';
// Validation cases shared by `npm test` and `npm run validate`.
// Each case runs against a freshly reset store, so cases are independent.

const NEW_APP = { role: 'agent', reviewer_role: 'recruiter', submitted_date: '2026-12-17T09:30:00Z' };

module.exports = [
  {
    id: 'T01',
    name: 'Normal input',
    detail: 'POST a valid synthetic application, then list all applications',
    expected: '201 Created; id APPLICATION-0025; status "open"; list total goes 24 -> 25',
    async run(call) {
      const before = await call('GET', '/api/applications?limit=100');
      const created = await call('POST', '/api/applications', NEW_APP);
      const after = await call('GET', '/api/applications?limit=100');
      const observed = `${created.status}; id ${created.body.data && created.body.data.application_id}; status "${created.body.data && created.body.data.status}"; list total ${before.body.total} -> ${after.body.total}`;
      const pass = created.status === 201 && created.body.data.application_id === 'APPLICATION-0025' &&
        created.body.data.status === 'open' && before.body.total === 24 && after.body.total === 25;
      return { observed, pass };
    },
  },
  {
    id: 'T02',
    name: 'Missing or empty input',
    detail: 'POST an empty JSON object, then POST with reviewer_role missing',
    expected: 'Empty body -> 400 empty_body; missing reviewer_role -> 422 naming the field; nothing stored (total stays 24)',
    async run(call) {
      const empty = await call('POST', '/api/applications', {});
      const partial = await call('POST', '/api/applications', { role: 'owner' });
      const list = await call('GET', '/api/applications');
      const fields = (partial.body.error && partial.body.error.details || []).map((d) => d.field).join(',');
      const observed = `Empty body -> ${empty.status} ${empty.body.error && empty.body.error.code}; missing reviewer_role -> ${partial.status} (fields: ${fields}); total ${list.body.total}`;
      const pass = empty.status === 400 && empty.body.error.code === 'empty_body' &&
        partial.status === 422 && fields === 'reviewer_role' && list.body.total === 24;
      return { observed, pass };
    },
  },
  {
    id: 'T03',
    name: 'Constraint violation',
    detail: 'PATCH a closed application (APPLICATION-0004) back to "open"',
    expected: '409 invalid_transition; allowed list is empty; record still "closed"',
    async run(call) {
      const res = await call('PATCH', '/api/applications/APPLICATION-0004/status', { status: 'open' });
      const check = await call('GET', '/api/applications/APPLICATION-0004/status');
      const allowed = res.body.error && res.body.error.details && res.body.error.details.allowed;
      const observed = `${res.status} ${res.body.error && res.body.error.code}; allowed ${JSON.stringify(allowed)}; record still "${check.body.data.status}"`;
      const pass = res.status === 409 && res.body.error.code === 'invalid_transition' &&
        Array.isArray(allowed) && allowed.length === 0 && check.body.data.status === 'closed';
      return { observed, pass };
    },
  },
  {
    id: 'T04',
    name: 'Valid status change',
    detail: 'PATCH APPLICATION-0011 from "open" to "pending"',
    expected: '200; status "pending"; changed true; summary shows open 8 / pending 11 / closed 5',
    async run(call) {
      const res = await call('PATCH', '/api/applications/APPLICATION-0011/status', { status: 'pending' });
      const sum = await call('GET', '/api/applications/summary');
      const s = sum.body.data.by_status;
      const observed = `${res.status}; status "${res.body.data && res.body.data.status}"; changed ${res.body.changed}; open ${s.open} / pending ${s.pending} / closed ${s.closed}`;
      const pass = res.status === 200 && res.body.data.status === 'pending' && res.body.changed === true &&
        s.open === 8 && s.pending === 11 && s.closed === 5;
      return { observed, pass };
    },
  },
  {
    id: 'T05',
    name: 'List with filter',
    detail: 'GET /api/applications?status=open and ?status=archived',
    expected: 'status=open -> 200 with 9 records, all "open"; unknown status -> 400 invalid_value',
    async run(call) {
      const ok = await call('GET', '/api/applications?status=open');
      const bad = await call('GET', '/api/applications?status=archived');
      const allOpen = ok.body.data.every((r) => r.status === 'open');
      const observed = `status=open -> ${ok.status} with ${ok.body.total} records, all open: ${allOpen}; status=archived -> ${bad.status} ${bad.body.error && bad.body.error.code}`;
      const pass = ok.status === 200 && ok.body.total === 9 && allOpen && bad.status === 400 && bad.body.error.code === 'invalid_value';
      return { observed, pass };
    },
  },
  {
    id: 'T06',
    name: 'Unknown and malformed id',
    detail: 'GET APPLICATION-9999 and GET a malformed id',
    expected: 'APPLICATION-9999 -> 404 not_found; "abc" -> 400 invalid_id',
    async run(call) {
      const missing = await call('GET', '/api/applications/APPLICATION-9999');
      const bad = await call('GET', '/api/applications/abc');
      const observed = `APPLICATION-9999 -> ${missing.status} ${missing.body.error.code}; "abc" -> ${bad.status} ${bad.body.error.code}`;
      const pass = missing.status === 404 && missing.body.error.code === 'not_found' && bad.status === 400 && bad.body.error.code === 'invalid_id';
      return { observed, pass };
    },
  },
  {
    id: 'T07',
    name: 'Invalid field values',
    detail: 'POST with role "manager" and a non-ISO submitted_date',
    expected: '422 with errors on role and submitted_date; nothing stored',
    async run(call) {
      const res = await call('POST', '/api/applications', { role: 'manager', reviewer_role: 'viewer', submitted_date: 'Submitted Date 6' });
      const list = await call('GET', '/api/applications');
      const fields = (res.body.error && res.body.error.details || []).map((d) => d.field).sort().join(',');
      const observed = `${res.status} (fields: ${fields}); total ${list.body.total}`;
      const pass = res.status === 422 && fields === 'role,submitted_date' && list.body.total === 24;
      return { observed, pass };
    },
  },
];
