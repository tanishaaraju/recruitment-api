'use strict';
// Runs every validation case, saves the raw request/response log for each one
// as evidence, and fills validation/validation-results.csv from the template.
// pass_fail is computed from observed responses only, never written by hand.

const fs = require('node:fs');
const path = require('node:path');
const { startHarness } = require('../tests/harness');
const cases = require('../tests/cases');

const ROOT = path.join(__dirname, '..');
const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;

(async () => {
  const h = await startHarness();
  const evidenceDir = path.join(ROOT, 'validation', 'evidence');
  fs.mkdirSync(evidenceDir, { recursive: true });
  const rows = ['test_id,test_case,expected,observed,pass_fail,evidence'];
  let failures = 0;

  for (const c of cases) {
    h.store.reset();
    const { observed, pass } = await c.run(h.call);
    const evidenceFile = `validation/evidence/${c.id}.json`;
    fs.writeFileSync(path.join(ROOT, evidenceFile), JSON.stringify({
      test_id: c.id, test_case: c.name, detail: c.detail, expected: c.expected, observed,
      pass_fail: pass ? 'PASS' : 'FAIL', run_at: new Date().toISOString(), exchanges: h.takeLog(),
    }, null, 2));
    if (!pass) failures++;
    rows.push([c.id, `${c.name}: ${c.detail}`, c.expected, observed, pass ? 'PASS' : 'FAIL', evidenceFile].map(esc).join(','));
    console.log(`${c.id} ${pass ? 'PASS' : 'FAIL'}  ${c.name}\n     expected: ${c.expected}\n     observed: ${observed}`);
  }

  // Working output: state after a short demo workflow on a fresh copy of the input.
  h.store.reset();
  await h.call('POST', '/api/applications', { role: 'requester', reviewer_role: 'viewer', submitted_date: '2026-12-17' });
  await h.call('PATCH', '/api/applications/APPLICATION-0011/status', { status: 'pending' });
  await h.call('PATCH', '/api/applications/APPLICATION-0002/status', { status: 'closed' });
  fs.mkdirSync(path.join(ROOT, 'output'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'output', 'applications-after-demo.csv'), h.store.exportCsv());
  fs.writeFileSync(path.join(ROOT, 'output', 'demo-workflow-log.json'), JSON.stringify(h.takeLog(), null, 2));

  fs.writeFileSync(path.join(ROOT, 'validation', 'validation-results.csv'), rows.join('\n') + '\n');
  await h.close();
  console.log(`\n${cases.length - failures}/${cases.length} cases passed. Results: validation/validation-results.csv`);
  process.exit(failures ? 1 : 0);
})();
