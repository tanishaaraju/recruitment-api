// Synthetic telemetry for the API City dashboard. Every value here is invented
// for the practice case; nothing comes from a real system.
// Totals are kept consistent: endpoint req/s sum to the 6.2k "Current" figure,
// 3 non-healthy endpoints = 3 alerts = 3 incident beacons, donut sums to 100%.
window.CITY = (function () {
  const services = {
    Auth:     { quadrant: [-1, -1], version: 'v2.31', team: 'Identity Platform', uptime: 99.9 },
    Payments: { quadrant: [-1,  1], version: 'v4.18', team: 'Payments Core',     uptime: 97.2 },
    Users:    { quadrant: [ 1, -1], version: 'v3.07', team: 'Accounts',          uptime: 99.8 },
    Search:   { quadrant: [ 1,  1], version: 'v1.42', team: 'Discovery',         uptime: 94.1 },
  };

  // [method, path, id, req/s, trend, p95 ms, error %, health, auth, rate limit/min]
  const raw = {
    Auth: [
      ['POST', '/auth/token',      'A-01', 720, 'Stable',  84, 0.2, 'healthy', 'Client credentials', 3000],
      ['GET',  '/auth/userinfo',   'A-02', 240, 'Stable',  41, 0.1, 'healthy', 'OAuth 2.0', 2000],
      ['POST', '/auth/refresh',    'A-03', 310, 'Rising',  62, 0.3, 'healthy', 'OAuth 2.0', 2000],
      ['GET',  '/auth/jwks',       'A-04', 180, 'Stable',  12, 0.0, 'healthy', 'None (public)', 5000],
      ['POST', '/auth/logout',     'A-05',  60, 'Stable',  38, 0.1, 'healthy', 'OAuth 2.0', 600],
      ['POST', '/auth/mfa/verify', 'A-06',  45, 'Falling', 95, 0.4, 'healthy', 'OAuth 2.0', 300],
      ['POST', '/auth/revoke',     'A-07',  25, 'Stable',  44, 0.1, 'healthy', 'OAuth 2.0', 300],
    ],
    Payments: [
      ['POST', '/payments',               'P-12', 620, 'Rising', 640, 1.8, 'degraded', 'OAuth 2.0', 1000],
      ['GET',  '/payments/{id}',          'P-03', 290, 'Rising', 110, 0.3, 'healthy', 'OAuth 2.0', 2000],
      ['GET',  '/payments',               'P-01', 180, 'Stable', 150, 0.2, 'healthy', 'OAuth 2.0', 1200],
      ['POST', '/payments/{id}/capture',  'P-07', 160, 'Rising', 320, 0.6, 'healthy', 'OAuth 2.0', 800],
      ['POST', '/payments/webhooks',      'P-15', 110, 'Stable',  70, 0.1, 'healthy', 'HMAC signature', 2000],
      ['GET',  '/invoices/{id}',          'P-21',  90, 'Stable',  95, 0.2, 'healthy', 'OAuth 2.0', 1200],
      ['POST', '/refunds',                'P-09',  40, 'Stable', 280, 0.5, 'healthy', 'OAuth 2.0', 300],
    ],
    Users: [
      ['GET',    '/users/me',                'U-01', 610, 'Rising', 48, 0.1, 'healthy', 'OAuth 2.0', 3000],
      ['GET',    '/users/{id}',              'U-02', 520, 'Stable', 55, 0.2, 'healthy', 'OAuth 2.0', 3000],
      ['GET',    '/users/{id}/preferences',  'U-06', 150, 'Stable', 40, 0.1, 'healthy', 'OAuth 2.0', 1200],
      ['PATCH',  '/users/{id}',              'U-03',  90, 'Stable', 88, 0.3, 'healthy', 'OAuth 2.0', 600],
      ['POST',   '/users',                   'U-04',  60, 'Rising', 130, 0.4, 'healthy', 'OAuth 2.0', 300],
      ['DELETE', '/users/{id}',              'U-05',  10, 'Stable', 96, 0.0, 'healthy', 'OAuth 2.0 (admin)', 60],
    ],
    Search: [
      ['GET',  '/search',          'S-01', 830, 'Rising', 1240, 6.3, 'failing', 'API key', 6000],
      ['GET',  '/search/suggest',  'S-02', 560, 'Rising',  410, 2.4, 'degraded', 'API key', 6000],
      ['GET',  '/search/facets',   'S-04', 190, 'Stable',  180, 0.4, 'healthy', 'API key', 3000],
      ['GET',  '/search/trending', 'S-05',  70, 'Stable',   90, 0.1, 'healthy', 'API key', 1200],
      ['POST', '/search/index',    'S-03',  40, 'Falling', 520, 0.6, 'healthy', 'OAuth 2.0 (service)', 120],
    ],
  };

  const endpoints = [];
  for (const [service, list] of Object.entries(raw)) {
    list.forEach(([method, path, id, rps, trend, p95, err, health, auth, rate], i) => {
      endpoints.push({ service, slot: i, method, path, id, rps, trend, p95, err, health, auth, rate,
        version: services[service].version, team: services[service].team });
    });
  }

  // Requests per minute (in req/s) for the last 60 minutes: rises with the
  // checkout campaign, peaks at 9.4k at minute 42, settles to the current 6.2k.
  const series = [];
  for (let m = 0; m < 60; m++) {
    const base = 4300 + m * 30;
    const spike = 4400 * Math.exp(-Math.pow((m - 42) / 5.5, 2));
    const wobble = 260 * Math.sin(m * 1.7) + 140 * Math.sin(m * 0.53 + 1);
    series.push(Math.round(base + spike + wobble));
  }
  series[42] = 9400;
  series.forEach((v, i) => { if (i !== 42 && v >= 9400) series[i] = 9200; });
  series[59] = 6200;

  const codes = [
    { label: '2xx', pct: 92, color: '#3B82F6', note: 'Success' },
    { label: '4xx', pct: 5,  color: '#1E3A8A', note: 'Client error' },
    { label: '5xx', pct: 2,  color: '#EF4444', note: 'Server error' },
    { label: 'Timeouts', pct: 1, color: '#F59E0B', note: 'Over 10 s' },
  ];

  const incidents = [
    { id: 'INC-2041', endpoint: 'S-01', severity: 'Critical', opened: '14:12', summary: 'Error rate 6.3% on GET /search after index shard rebalance' },
    { id: 'INC-2043', endpoint: 'P-12', severity: 'Warning',  opened: '14:26', summary: 'p95 latency 640 ms on POST /payments during checkout campaign' },
    { id: 'INC-2044', endpoint: 'S-02', severity: 'Warning',  opened: '14:31', summary: 'p95 latency 410 ms on GET /search/suggest, cache hit ratio down to 61%' },
  ];

  // Data flows between services (drawn as roads with moving light streaks).
  const flows = [
    { from: 'Gateway', to: 'Payments', rps: 1490 },
    { from: 'Gateway', to: 'Auth', rps: 1580 },
    { from: 'Gateway', to: 'Users', rps: 1440 },
    { from: 'Gateway', to: 'Search', rps: 1690 },
    { from: 'Payments', to: 'Auth', rps: 420 },
    { from: 'Users', to: 'Auth', rps: 260 },
    { from: 'Search', to: 'Users', rps: 180 },
    { from: 'Payments', to: 'Users', rps: 140 },
  ];

  const keys = [
    { name: 'checkout-web', scope: 'payments:write, users:read', env: 'Production', lastUsed: '2 s ago', rate: '1,000/min' },
    { name: 'mobile-app-ios', scope: 'users:read, search:read', env: 'Production', lastUsed: '1 s ago', rate: '3,000/min' },
    { name: 'partner-catalog-sync', scope: 'search:write', env: 'Production', lastUsed: '4 min ago', rate: '120/min' },
    { name: 'qa-automation', scope: 'all:read', env: 'Staging', lastUsed: '18 min ago', rate: '600/min' },
  ];

  return { services, endpoints, series, codes, incidents, flows, keys, selectedId: 'P-12' };
})();
