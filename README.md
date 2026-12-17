Live Site - https://tanishaaraju.github.io/recruitment-api/
# Recruitment Portal: Application API (Task 02)

Simulated practice project. All records are synthetic; no real people, accounts or credentials are used.

This repository contains:

1. **Applications API**: create, list and status endpoints over the 24 synthetic records in `data/practice-data.csv`.
2. **API City dashboard**: a front end served by the same server. The Overview tab shows an observability concept with simulated telemetry. The **Endpoints** tab is a live console that calls this API.
3. **Validation**: 7 automated cases. Each one records the expected result, the observed result, PASS/FAIL and the raw request/response evidence.

![Dashboard](docs/dashboard-overview.png)

## Quick start

Requires Node.js 18 or newer. There are no npm dependencies, so nothing needs installing.

```bash
npm start            # http://localhost:3000  (dashboard + API)
npm test             # node:test suite (9 tests)
npm run validate     # runs the cases, writes validation/validation-results.csv + evidence
```

Set a different port with `PORT=4000 npm start`.

**No server?** Open `index.html` (top of the repo) in any browser. It is the same dashboard as one self-contained file, with styles, scripts and fonts built in. If no API server is reachable, the Endpoints tab switches to **demo mode**: an in-browser copy of the same rules over the same 24 records, which resets on reload. `public/` holds the same page as separate source files, which the server uses.

## Endpoints

| Method | Path | Purpose | Success | Errors |
|---|---|---|---|---|
| GET | `/api/applications` | List, with optional `status`, `role`, `reviewer_role`, `limit` (1-100, default 50), `offset` filters | 200 `{total, limit, offset, data}` | 400 unknown filter value |
| POST | `/api/applications` | Create an application | 201 `{data}` + `Location` header | 400 empty body, 415 non-JSON, 422 invalid fields |
| GET | `/api/applications/{id}` | Fetch one application | 200 | 400 malformed id, 404 unknown id |
| GET | `/api/applications/{id}/status` | Current status and the statuses it may move to | 200 `{status, allowed_next}` | 400, 404 |
| PATCH | `/api/applications/{id}/status` | Change status | 200 `{data, changed}` | 400 missing status, 404, 409 invalid transition, 422 unknown status |
| GET | `/api/applications/summary` | Counts by status, role and reviewer role | 200 | |
| GET | `/api/applications/export.csv` | Current in-memory state as CSV | 200 | |
| GET | `/api/health` | Liveness | 200 | |

All errors use the same shape: `{"error": {"code", "message", "details?"}}`.

```bash
curl -X POST localhost:3000/api/applications -H 'Content-Type: application/json' \
  -d '{"role":"agent","reviewer_role":"recruiter","submitted_date":"2026-12-17T09:30:00Z"}'
curl -X PATCH localhost:3000/api/applications/APPLICATION-0011/status \
  -H 'Content-Type: application/json' -d '{"status":"pending"}'
curl 'localhost:3000/api/applications?status=open'
```

## Inputs

| File | Source | Notes |
|---|---|---|
| `data/practice-data.csv` | Supplied (24 records, 5 fields) | Read-only. The server checks the header on start-up. |
| `data/data-dictionary.csv` | Supplied | Field meanings |
| `data/mock-input.json` | Supplied | Same 24 records as JSON; not used at runtime |
| `validation/validation-template.csv` | Supplied | Columns reused for `validation-results.csv` |
| `public/city-data.js` | **Synthetic, created for this task** | Invented dashboard telemetry, clearly labelled |
| `public/fonts/*` | Inter and JetBrains Mono, SIL Open Font License | Licence files included |

> These input files were transcribed from screenshots of the task files. Before you submit, replace them with the original downloads and run `npm test`. A test checks the record count, the field names and the 9/10/5 status split.

## Original-to-output workflow

1. `data/practice-data.csv` (original, never modified) is loaded into an in-memory store on start-up.
2. The API changes only the in-memory copy. `store.reset()` reloads from the original file, and every validation case runs on a fresh copy.
3. `npm run validate` runs the cases, then a short demo workflow: create APPLICATION-0025, move 0011 to `pending`, move 0002 to `closed`. It writes:
   - `output/applications-after-demo.csv`: the working output
   - `output/demo-workflow-log.json`: every request and response from the demo
   - `validation/validation-results.csv` and `validation/evidence/T0x.json`

## Assumptions and decisions

- **Baseline.** The Task 01 output was not available, so the baseline is rebuilt from `practice-data.csv`, as the learning guide allows.
- **Status lifecycle (assumed).** `open -> pending | closed`, `pending -> open | closed`, and `closed` is final. The brief names the statuses but not the rules, so this is my assumption. It lives in one place: `TRANSITIONS` in `src/store.js`.
- **New applications start as `open`.** A POST with any other status is rejected, so status changes always go through the status endpoint.
- **Allowed values** are the ones seen in the data: role `owner|agent|requester`, reviewer_role `recruiter|viewer`, status `open|pending|closed`. Values are case-sensitive.
- **`submitted_date` conflict.** The dictionary says "ISO date/time", but all 24 supplied rows hold placeholder text ("Submitted Date 1" to "Submitted Date 5"). The guide says not to replace values silently, so the API keeps them exactly as supplied. The console tags them "as supplied", and the summary reports `non_iso_submitted_dates: 24`. New records must use ISO 8601. If you omit the date, the server uses the current time.
- **IDs** are assigned by the server (highest existing number + 1) and stay text in the `APPLICATION-0000` format. A client-sent `application_id` is rejected.
- **No dependencies.** The project uses Node's built-in `http` module and `node:test`, so a reviewer can run it with no install step.
- **Dashboard.** The API City overview follows the supplied design brief. Its telemetry is invented and internally consistent: endpoint req/s sum to the 6.2k "Current" figure, 3 non-healthy endpoints = 3 alerts = 3 beacons, status codes sum to 100%, and bar lengths equal their percentages. The city is drawn with the 2D canvas in isometric projection, so no 3D library or network access is needed.

## Validation results

Produced by `npm run validate` against the running code. Full rows and evidence are in `validation/`.

| ID | Case | Expected | Observed | Result |
|---|---|---|---|---|
| T01 | Normal input | 201, id APPLICATION-0025, status open, total 24 -> 25 | 201, APPLICATION-0025, open, 24 -> 25 | PASS |
| T02 | Missing or empty input | `{}` -> 400; missing reviewer_role -> 422 naming it; nothing stored | 400 empty_body; 422 (reviewer_role); total 24 | PASS |
| T03 | Constraint violation | closed -> open gives 409, record unchanged | 409 invalid_transition; still closed | PASS |
| T04 | Valid status change | 0011 open -> pending; counts 8/11/5 | 200; pending; 8/11/5 | PASS |
| T05 | List with filter | status=open gives 9 rows; unknown status gives 400 | 9 rows, all open; 400 | PASS |
| T06 | Unknown / malformed id | 404 / 400 | 404 / 400 | PASS |
| T07 | Invalid field values | role "manager" + non-ISO date gives 422 on both | 422 (role, submitted_date) | PASS |

To check that the tests can actually fail, I temporarily allowed `closed -> open`. T03 failed as expected, and the rule was then restored.

## Limitations

- Storage is in memory: changes are lost when the server restarts. A real portal would need a database and concurrency control.
- There is no authentication or authorisation. Reviewer roles are stored but not enforced, which suits the local sandbox the brief requires.
- `submitted_date` for the supplied rows is placeholder text, so sorting or filtering by date isn't meaningful for those rows.
- The CSV parser handles the simple supplied format only: no quoted commas in input fields.
- Dashboard telemetry is static synthetic data, not measured from this API. The env selector, notifications and "Export logs" (a CSV of the snapshot) are demo behaviour.
- The dashboard is designed for desktop (1440x900).

## Structure

```
src/store.js            data loading, validation rules, status transitions
src/server.js           HTTP routing, JSON handling, static files
tests/cases.js          validation cases (shared by test + validate)
tests/api.test.js       node:test suite
scripts/run-validation.js
data/                   supplied inputs (read-only)
validation/             template, results, evidence
output/                 working output from the demo workflow
index.html              standalone single-file dashboard (built from public/)
public/                 API City dashboard (index.html, styles.css, app.js, city-data.js, fonts)
docs/                   screenshots
```
