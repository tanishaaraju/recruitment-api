'use strict';
// In-memory application store, seeded from the supplied practice-data.csv.
// The original CSV is only ever read, never written.

const fs = require('node:fs');
const path = require('node:path');

const FIELDS = ['application_id', 'role', 'status', 'submitted_date', 'reviewer_role'];
const ROLES = ['owner', 'agent', 'requester'];
const STATUSES = ['open', 'pending', 'closed'];
const REVIEWER_ROLES = ['recruiter', 'viewer'];

// Assumed lifecycle (not stated in the brief, documented in README):
// open -> pending -> closed, pending may go back to open, closed is final.
const TRANSITIONS = {
  open: ['pending', 'closed'],
  pending: ['open', 'closed'],
  closed: [],
};

const ID_PATTERN = /^APPLICATION-\d{4}$/;
// ISO 8601 date or date-time, e.g. 2026-12-17 or 2026-12-17T09:30:00Z
const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;

class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function parseCsv(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim() !== '');
  const header = lines[0].split(',').map((h) => h.trim());
  return {
    header,
    rows: lines.slice(1).map((line) => {
      const cells = line.split(',');
      const row = {};
      header.forEach((h, i) => { row[h] = cells[i] === undefined ? '' : cells[i].trim(); });
      return row;
    }),
  };
}

function toCsv(records) {
  const esc = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [FIELDS.join(','), ...records.map((r) => FIELDS.map((f) => esc(r[f])).join(','))].join('\n') + '\n';
}

function isIsoDate(value) {
  if (!ISO_PATTERN.test(value)) return false;
  return !Number.isNaN(Date.parse(value));
}

class Store {
  constructor(csvPath) {
    this.csvPath = csvPath;
    this.reset();
  }

  reset() {
    const { header, rows } = parseCsv(fs.readFileSync(this.csvPath, 'utf8'));
    const missing = FIELDS.filter((f) => !header.includes(f));
    if (missing.length) throw new Error(`practice-data.csv is missing fields: ${missing.join(', ')}`);
    this.records = rows.map((r) => {
      const rec = {};
      FIELDS.forEach((f) => { rec[f] = r[f]; });
      return rec;
    });
    this.history = [];
    this.dataQuality = this.records
      .filter((r) => !isIsoDate(r.submitted_date))
      .map((r) => r.application_id);
  }

  list({ status, role, reviewer_role, limit, offset } = {}) {
    if (status !== undefined) assertEnum('status', status, STATUSES);
    if (role !== undefined) assertEnum('role', role, ROLES);
    if (reviewer_role !== undefined) assertEnum('reviewer_role', reviewer_role, REVIEWER_ROLES);
    const lim = limit === undefined ? 50 : toInt('limit', limit, 1, 100);
    const off = offset === undefined ? 0 : toInt('offset', offset, 0, 100000);
    const filtered = this.records.filter((r) =>
      (status === undefined || r.status === status) &&
      (role === undefined || r.role === role) &&
      (reviewer_role === undefined || r.reviewer_role === reviewer_role));
    return { total: filtered.length, limit: lim, offset: off, data: filtered.slice(off, off + lim) };
  }

  get(id) {
    const rec = this.records.find((r) => r.application_id === id);
    if (!rec) throw new ApiError(404, 'not_found', `Application ${id} was not found`);
    return rec;
  }

  create(body) {
    if (body === null || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length === 0) {
      throw new ApiError(400, 'empty_body', 'Request body must be a non-empty JSON object');
    }
    const errors = [];
    const unknown = Object.keys(body).filter((k) => !FIELDS.includes(k));
    if (unknown.length) errors.push({ field: unknown.join(','), message: 'Unknown field(s)' });
    if ('application_id' in body) errors.push({ field: 'application_id', message: 'Assigned by the server; do not send it' });

    for (const [field, allowed] of [['role', ROLES], ['reviewer_role', REVIEWER_ROLES]]) {
      const v = body[field];
      if (v === undefined || v === null || String(v).trim() === '') errors.push({ field, message: 'Required' });
      else if (!allowed.includes(v)) errors.push({ field, message: `Must be one of: ${allowed.join(', ')}` });
    }
    // New applications always start as "open"; other states are reached via the status endpoint.
    if (body.status !== undefined && body.status !== 'open') {
      errors.push({ field: 'status', message: 'New applications must start as "open" (or omit status)' });
    }
    const date = body.submitted_date;
    if (date !== undefined && (typeof date !== 'string' || !isIsoDate(date))) {
      errors.push({ field: 'submitted_date', message: 'Must be an ISO 8601 date or date-time, e.g. 2026-12-17T09:30:00Z' });
    }
    if (errors.length) throw new ApiError(422, 'validation_failed', 'One or more fields are invalid', errors);

    const rec = {
      application_id: this.nextId(),
      role: body.role,
      status: 'open',
      submitted_date: date || new Date().toISOString(),
      reviewer_role: body.reviewer_role,
    };
    this.records.push(rec);
    return rec;
  }

  updateStatus(id, body) {
    const rec = this.get(id);
    if (body === null || typeof body !== 'object' || body.status === undefined || String(body.status).trim() === '') {
      throw new ApiError(400, 'empty_body', 'Body must include "status"');
    }
    assertEnum('status', body.status, STATUSES, 422);
    if (body.status === rec.status) return { record: rec, changed: false };
    if (!TRANSITIONS[rec.status].includes(body.status)) {
      throw new ApiError(409, 'invalid_transition',
        `Cannot change status from "${rec.status}" to "${body.status}"`,
        { allowed: TRANSITIONS[rec.status] });
    }
    this.history.push({ application_id: id, from: rec.status, to: body.status, at: new Date().toISOString() });
    rec.status = body.status;
    return { record: rec, changed: true };
  }

  summary() {
    const by = (field, values) => Object.fromEntries(values.map((v) => [v, this.records.filter((r) => r[field] === v).length]));
    return {
      total: this.records.length,
      by_status: by('status', STATUSES),
      by_role: by('role', ROLES),
      by_reviewer_role: by('reviewer_role', REVIEWER_ROLES),
      status_changes: this.history.length,
      non_iso_submitted_dates: this.dataQuality.length,
    };
  }

  nextId() {
    const max = this.records.reduce((m, r) => Math.max(m, Number(r.application_id.slice(-4)) || 0), 0);
    return `APPLICATION-${String(max + 1).padStart(4, '0')}`;
  }

  exportCsv() { return toCsv(this.records); }
}

function assertEnum(field, value, allowed, status = 400) {
  if (!allowed.includes(value)) {
    throw new ApiError(status, 'invalid_value', `${field} must be one of: ${allowed.join(', ')}`, { field, received: value });
  }
}

function toInt(field, value, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ApiError(400, 'invalid_value', `${field} must be an integer between ${min} and ${max}`);
  }
  return n;
}

module.exports = {
  Store, ApiError, parseCsv, toCsv, isIsoDate,
  FIELDS, ROLES, STATUSES, REVIEWER_ROLES, TRANSITIONS, ID_PATTERN,
  DEFAULT_CSV: path.join(__dirname, '..', 'data', 'practice-data.csv'),
};
