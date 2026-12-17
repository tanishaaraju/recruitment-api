'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startHarness } = require('./harness');
const cases = require('./cases');
const { Store, DEFAULT_CSV } = require('../src/store');

test('practice data loads with 24 records and 5 fields', () => {
  const store = new Store(DEFAULT_CSV);
  assert.equal(store.records.length, 24);
  assert.deepEqual(Object.keys(store.records[0]), ['application_id', 'role', 'status', 'submitted_date', 'reviewer_role']);
  assert.deepEqual(store.summary().by_status, { open: 9, pending: 10, closed: 5 });
});

test('validation cases', async (t) => {
  const h = await startHarness();
  try {
    for (const c of cases) {
      await t.test(`${c.id} ${c.name}`, async () => {
        h.store.reset();
        const { observed, pass } = await c.run(h.call);
        h.takeLog();
        assert.ok(pass, `expected: ${c.expected}\nobserved: ${observed}`);
      });
    }
  } finally {
    await h.close();
  }
});
