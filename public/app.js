/* API City dashboard: isometric city renderer + panels + live Applications API console. */
(function () {
  'use strict';
  const D = window.CITY;
  const COLORS = { healthy: '#3B82F6', degraded: '#F59E0B', failing: '#EF4444' };
  const HEALTH_LABEL = { healthy: 'Healthy', degraded: 'Degraded', failing: 'Failing' };
  const COS = Math.cos(Math.PI / 6), SIN = 0.5;
  const BLOCK_OFF = [3, 11, 19], BLOCK = 6;
  const SLOTS = [[0, 0], [1, 0], [0, 1], [2, 0], [0, 2], [2, 1], [1, 2], [2, 2]]; // (1,1) is the district square
  const params = new URLSearchParams(location.search);
  const FROZEN = params.has('freeze');

  const $ = (id) => document.getElementById(id);
  const canvas = $('city'), ctx = canvas.getContext('2d');
  const view = { k: 13, ox: 0, oy: 0 };
  const layers = { traffic: true, beacons: true, labels: true, shadows: true };
  let W = 0, H = 0, DPR = 1, groundLayer, buildLayer, hoverId = null;
  let selected = D.endpoints.find((e) => e.id === D.selectedId);

  // ---------- World model ----------
  function blockRect(q, i, j) {
    const [qx, qy] = q;
    const x0 = qx > 0 ? BLOCK_OFF[i] : -(BLOCK_OFF[i] + BLOCK);
    const y0 = qy > 0 ? BLOCK_OFF[j] : -(BLOCK_OFF[j] + BLOCK);
    return { x0, y0, x1: x0 + BLOCK, y1: y0 + BLOCK };
  }
  const blocks = [], buildings = [], parks = [], squares = [];
  for (const [name, svc] of Object.entries(D.services)) {
    const eps = D.endpoints.filter((e) => e.service === name);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) blocks.push({ ...blockRect(svc.quadrant, i, j), square: i === 1 && j === 1 });
    squares.push({ name, ...blockRect(svc.quadrant, 1, 1) });
    SLOTS.forEach(([i, j], s) => {
      const b = blockRect(svc.quadrant, i, j);
      const ep = eps[s];
      if (!ep) { parks.push(b); return; }
      const w = Math.min(4.8, 3.2 + ep.rps / 450);
      const d = w * (s % 2 ? 0.82 : 0.96);
      const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
      ep.box = { x0: cx - w / 2, y0: cy - d / 2, x1: cx + w / 2, y1: cy + d / 2, h: 1.8 + Math.sqrt(ep.rps) * 0.25 };
      buildings.push(ep);
    });
  }
  const trees = [];
  parks.forEach((p) => {
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
      if ((a + b) % 2 === 1) continue;
      trees.push({ x: p.x0 + 1.3 + a * 1.7, y: p.y0 + 1.3 + b * 1.7, r: 0.62 + ((a * 3 + b) % 3) * 0.08 });
    }
  });

  const flowPaths = {
    'Gateway>Payments': [[0, 0], [0, 10], [-26, 10]],
    'Gateway>Auth': [[0, 0], [0, -10], [-26, -10]],
    'Gateway>Users': [[0, 0], [10, 0], [10, -26]],
    'Gateway>Search': [[0, 0], [10, 0], [10, 26]],
    'Payments>Auth': [[-10, 18], [-10, -18]],
    'Users>Auth': [[18, -10], [-18, -10]],
    'Search>Users': [[18, 18], [18, -18]],
    'Payments>Users': [[-18, 10], [-18, 0], [18, 0], [18, -10]],
  };
  const flows = D.flows.map((f) => {
    const pts = flowPaths[`${f.from}>${f.to}`];
    const segs = [];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const len = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      segs.push({ a: pts[i - 1], b: pts[i], len, start: total });
      total += len;
    }
    const n = Math.max(3, Math.round(f.rps / 110));
    return { ...f, segs, total, streaks: Array.from({ length: n }, (_, i) => ({ off: (i / n) * total + ((i * 7.3) % 3), dir: i % 3 === 2 ? -1 : 1 })) };
  });

  // ---------- Projection ----------
  const P = (x, y, z = 0) => [view.ox + (x - y) * COS * view.k, view.oy + (x + y) * SIN * view.k - z * view.k];
  const toWorld = (sx, sy) => {
    const u = (sx - view.ox) / (COS * view.k), v = (sy - view.oy) / (SIN * view.k);
    return [(u + v) / 2, (v - u) / 2];
  };
  function poly(c, pts) { c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); }
  function rectPts(x0, y0, x1, y1, z = 0) { return [P(x0, y0, z), P(x1, y0, z), P(x1, y1, z), P(x0, y1, z)]; }

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = W * DPR; canvas.height = H * DPR;
    groundLayer = makeLayer(); buildLayer = makeLayer();
    if (!view.ox) centerOn(-2, 2, 0.43 * Math.min(W, 1440) + 60, H * 0.56);
    renderStatic();
  }
  function makeLayer() { const c = document.createElement('canvas'); c.width = W * DPR; c.height = H * DPR; return c; }
  function centerOn(x, y, sx = 0.4 * W, sy = 0.55 * H) {
    view.ox = 0; view.oy = 0;
    const [px, py] = P(x, y);
    view.ox = sx - px; view.oy = sy - py;
  }

  // ---------- Static layers ----------
  function renderStatic() {
    drawGround(groundLayer.getContext('2d'));
    drawBuildings(buildLayer.getContext('2d'));
    placeCallout();
    drawMinimap();
    if (FROZEN && groundLayer) frame(0);
  }

  function drawGround(c) {
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#EEF1F5'); g.addColorStop(1, '#E3E8EE');
    c.fillStyle = g; c.fillRect(0, 0, W, H);

    // Road surface covering the city, fading out at the edges
    poly(c, rectPts(-34, -34, 34, 34)); c.fillStyle = '#E4E8ED'; c.fill();
    poly(c, rectPts(-28, -28, 28, 28)); c.fillStyle = '#D9DEE5'; c.fill();

    // Lane markings
    c.save(); c.strokeStyle = 'rgba(255,255,255,0.85)'; c.lineWidth = Math.max(1, view.k * 0.07); c.setLineDash([view.k * 0.6, view.k * 0.6]);
    const lines = [[0, -28, 0, 28], [-28, 0, 28, 0]];
    [-26, -18, -10, 10, 18, 26].forEach((v) => { lines.push([v, -28, v, 28], [-28, v, 28, v]); });
    lines.forEach(([x0, y0, x1, y1]) => { c.beginPath(); c.moveTo(...P(x0, y0)); c.lineTo(...P(x1, y1)); c.stroke(); });
    c.restore();

    // Block plates (sidewalk curb + inner plate)
    blocks.forEach((b) => {
      poly(c, rectPts(b.x0, b.y0, b.x1, b.y1)); c.fillStyle = '#C9D0D9'; c.fill();
      const s = 0.12;
      poly(c, rectPts(b.x0, b.y0, b.x1, b.y1, s)); c.fillStyle = b.square ? '#F3F5F8' : '#F6F7F9'; c.fill();
      c.strokeStyle = 'rgba(100,116,139,0.18)'; c.lineWidth = 1; c.stroke();
    });
    parks.forEach((p) => { poly(c, rectPts(p.x0 + 0.5, p.y0 + 0.5, p.x1 - 0.5, p.y1 - 0.5, 0.12)); c.fillStyle = '#E2EAE4'; c.fill(); });

    // Gateway plaza
    c.save();
    const ring = (r, z = 0.13) => { c.beginPath(); for (let a = 0; a <= 64; a++) { const t = (a / 64) * Math.PI * 2; const [x, y] = P(Math.cos(t) * r, Math.sin(t) * r, z); a ? c.lineTo(x, y) : c.moveTo(x, y); } c.closePath(); };
    ring(4.2); c.fillStyle = '#F6F8FB'; c.fill(); c.strokeStyle = 'rgba(100,116,139,0.25)'; c.lineWidth = 1; c.stroke();
    ring(3.1); c.strokeStyle = 'rgba(59,130,246,0.55)'; c.lineWidth = 2; c.stroke();
    ring(1.6); c.fillStyle = 'rgba(59,130,246,0.12)'; c.fill(); c.strokeStyle = 'rgba(59,130,246,0.8)'; c.lineWidth = 1.5; c.stroke();
    c.restore();
    groundText(c, 'API GATEWAY', 0, 3.6, 0.95, 'rgba(30,64,175,0.75)');

    // Shadows (sun from upper-left, shadows fall towards +x)
    if (layers.shadows) {
      c.fillStyle = 'rgba(51,65,85,0.13)';
      buildings.forEach(({ box: b }) => {
        const dx = b.h * 0.42, dy = -b.h * 0.12;
        const pts = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1], [b.x0 + dx, b.y0 + dy], [b.x1 + dx, b.y0 + dy], [b.x1 + dx, b.y1 + dy], [b.x0 + dx, b.y1 + dy]];
        poly(c, hull(pts).map(([x, y]) => P(x, y, 0.12))); c.fill();
      });
    }

    // District names on the district squares
    if (layers.labels) {
      squares.forEach((s) => {
        groundText(c, s.name.toUpperCase(), (s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2 - 0.2, 1.15, 'rgba(51,65,85,0.62)');
        groundText(c, `${D.services[s.name].version} · ${buildings.filter((b) => b.service === s.name).length} endpoints`, (s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2 + 1.3, 0.62, 'rgba(71,85,105,0.55)', true);
      });
    }
  }

  // Text laid flat on the ground plane, running along the +x axis
  function groundText(c, text, x, y, size, color, mono) {
    const [ox, oy] = P(x, y, 0.13);
    c.save();
    c.setTransform(DPR * COS, DPR * SIN, -DPR * COS, DPR * SIN, ox * DPR, oy * DPR);
    c.font = `${mono ? 500 : 700} ${size * view.k}px ${mono ? "'JetBrains Mono'" : 'Inter'}, sans-serif`;
    if ('letterSpacing' in c && !mono) c.letterSpacing = `${size * view.k * 0.14}px`;
    c.fillStyle = color; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(text, 0, 0);
    c.restore();
  }

  function hull(points) {
    const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [], upper = [];
    for (const pt of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pt) <= 0) lower.pop(); lower.push(pt); }
    for (const pt of p.reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pt) <= 0) upper.pop(); upper.push(pt); }
    return lower.slice(0, -1).concat(upper.slice(0, -1));
  }

  function drawBuildings(c) {
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    c.clearRect(0, 0, W, H);
    const items = [
      ...buildings.map((b) => ({ depth: (b.box.x0 + b.box.x1 + b.box.y0 + b.box.y1) / 2, draw: () => drawBuilding(c, b) })),
      ...trees.map((t) => ({ depth: t.x + t.y, draw: () => drawTree(c, t) })),
    ].sort((a, b) => a.depth - b.depth);
    items.forEach((it) => it.draw());
  }

  function drawTree(c, t) {
    const [x, y] = P(t.x, t.y, 0.12 + t.r * 1.1);
    const r = t.r * view.k;
    const [bx, by] = P(t.x, t.y, 0.12);
    c.strokeStyle = '#A3B1A8'; c.lineWidth = Math.max(1, view.k * 0.1); c.beginPath(); c.moveTo(bx, by); c.lineTo(x, y); c.stroke();
    const g = c.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    g.addColorStop(0, '#E4EDE6'); g.addColorStop(1, '#B9CABF');
    c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
  }

  function drawBuilding(c, ep) {
    const b = ep.box, z0 = 0.12, h = b.h + z0;
    const top = rectPts(b.x0, b.y0, b.x1, b.y1, h);
    const right = [P(b.x1, b.y0, z0), P(b.x1, b.y1, z0), P(b.x1, b.y1, h), P(b.x1, b.y0, h)];   // faces +x (darker)
    const left = [P(b.x0, b.y1, z0), P(b.x1, b.y1, z0), P(b.x1, b.y1, h), P(b.x0, b.y1, h)];    // faces +y (lighter)
    const isSel = selected && ep.id === selected.id, isHover = ep.id === hoverId;
    const edge = 'rgba(100,116,139,0.38)';

    const lg = c.createLinearGradient(...P(b.x0, b.y1, z0), ...P(b.x0, b.y1, h));
    lg.addColorStop(0, '#DDE3EA'); lg.addColorStop(1, '#F2F5F8');
    poly(c, left); c.fillStyle = lg; c.fill(); c.strokeStyle = edge; c.lineWidth = 0.8; c.stroke();
    const rg = c.createLinearGradient(...P(b.x1, b.y0, z0), ...P(b.x1, b.y0, h));
    rg.addColorStop(0, '#C3CBD5'); rg.addColorStop(1, '#D9DFE6');
    poly(c, right); c.fillStyle = rg; c.fill(); c.stroke();

    // Facade: floor lines and mullions
    c.save(); c.lineWidth = 0.7;
    for (let z = z0 + 0.85; z < h - 0.3; z += 0.85) {
      c.strokeStyle = 'rgba(100,116,139,0.20)';
      c.beginPath(); c.moveTo(...P(b.x0, b.y1, z)); c.lineTo(...P(b.x1, b.y1, z)); c.stroke();
      c.strokeStyle = 'rgba(71,85,105,0.22)';
      c.beginPath(); c.moveTo(...P(b.x1, b.y0, z)); c.lineTo(...P(b.x1, b.y1, z)); c.stroke();
    }
    for (let x = b.x0 + 0.7; x < b.x1 - 0.2; x += 0.7) { c.strokeStyle = 'rgba(100,116,139,0.10)'; c.beginPath(); c.moveTo(...P(x, b.y1, z0 + 0.4)); c.lineTo(...P(x, b.y1, h - 0.2)); c.stroke(); }
    for (let y = b.y0 + 0.7; y < b.y1 - 0.2; y += 0.7) { c.strokeStyle = 'rgba(71,85,105,0.12)'; c.beginPath(); c.moveTo(...P(b.x1, y, z0 + 0.4)); c.lineTo(...P(b.x1, y, h - 0.2)); c.stroke(); }
    c.restore();

    // Roof with health glow
    const col = COLORS[ep.health];
    poly(c, top); c.fillStyle = '#FBFCFD'; c.fill(); c.strokeStyle = edge; c.lineWidth = 0.8; c.stroke();
    const inset = 0.35;
    const inner = rectPts(b.x0 + inset, b.y0 + inset, b.x1 - inset, b.y1 - inset, h);
    c.save();
    c.shadowColor = col; c.shadowBlur = ep.health === 'healthy' ? 8 : 16;
    poly(c, inner); c.fillStyle = hexA(col, ep.health === 'healthy' ? 0.14 : 0.24); c.fill();
    c.strokeStyle = hexA(col, 0.9); c.lineWidth = 1.6; c.stroke();
    c.restore();
    // Rooftop plant room on taller towers
    if (b.h > 5.5) {
      const u = { x0: b.x0 + 0.7, y0: b.y0 + 0.7, x1: b.x0 + 1.9, y1: b.y0 + 1.6 }, uh = h + 0.6;
      poly(c, [P(u.x1, u.y0, h), P(u.x1, u.y1, h), P(u.x1, u.y1, uh), P(u.x1, u.y0, uh)]); c.fillStyle = '#CDD4DC'; c.fill();
      poly(c, [P(u.x0, u.y1, h), P(u.x1, u.y1, h), P(u.x1, u.y1, uh), P(u.x0, u.y1, uh)]); c.fillStyle = '#E6EAEF'; c.fill();
      poly(c, rectPts(u.x0, u.y0, u.x1, u.y1, uh)); c.fillStyle = '#FFFFFF'; c.fill(); c.strokeStyle = edge; c.lineWidth = 0.6; c.stroke();
    }

    if (isSel || isHover) {
      c.save();
      const blue = '#3B82F6';
      if (isSel) {
        poly(c, rectPts(b.x0 - 0.5, b.y0 - 0.5, b.x1 + 0.5, b.y1 + 0.5, 0.13));
        c.strokeStyle = 'rgba(59,130,246,0.55)'; c.lineWidth = 1.5; c.setLineDash([4, 3]); c.stroke(); c.setLineDash([]);
      }
      [left, right, top].forEach((f) => { poly(c, f); c.fillStyle = `rgba(59,130,246,${isSel ? 0.16 : 0.08})`; c.fill(); });
      c.shadowColor = blue; c.shadowBlur = isSel ? 14 : 6;
      c.strokeStyle = isSel ? blue : 'rgba(59,130,246,0.7)'; c.lineWidth = isSel ? 1.8 : 1.2;
      [left, right, top].forEach((f) => { poly(c, f); c.stroke(); });
      c.restore();
    }

    ep.hit = [top, left, right];
    ep.anchor = P((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, h);
  }

  function hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  }

  // ---------- Animated layer ----------
  function pointAt(f, s) {
    s = ((s % f.total) + f.total) % f.total;
    const seg = f.segs.find((g) => s >= g.start && s <= g.start + g.len) || f.segs[f.segs.length - 1];
    const t = (s - seg.start) / seg.len;
    const dx = (seg.b[0] - seg.a[0]) / seg.len, dy = (seg.b[1] - seg.a[1]) / seg.len;
    return { x: seg.a[0] + dx * seg.len * t, y: seg.a[1] + dy * seg.len * t, nx: -dy, ny: dx };
  }

  function drawStreaks(c, time) {
    c.save(); c.lineCap = 'round';
    flows.forEach((f) => {
      const speed = 5 + f.rps / 600;
      f.streaks.forEach((st) => {
        let s = st.off + time * speed * st.dir;
        if (st.dir < 0) s = f.total - (((-s) % f.total) + f.total) % f.total;
        const len = 2.6, lane = 0.75 * st.dir;
        const pts = [0, 0.5, 1].map((q) => {
          const p = pointAt(f, s - st.dir * len * q);
          return P(p.x + p.nx * lane, p.y + p.ny * lane, 0.14);
        });
        if (Math.hypot(pts[0][0] - pts[2][0], pts[0][1] - pts[2][1]) > len * view.k * 1.4) return; // wrapping around path end
        const g = c.createLinearGradient(pts[2][0], pts[2][1], pts[0][0], pts[0][1]);
        g.addColorStop(0, 'rgba(59,130,246,0)'); g.addColorStop(1, 'rgba(37,99,235,0.85)');
        c.strokeStyle = g; c.lineWidth = Math.max(3.5, view.k * 0.36);
        c.beginPath(); c.moveTo(...pts[2]); c.lineTo(...pts[1]); c.lineTo(...pts[0]); c.stroke();
        c.fillStyle = '#FFFFFF'; c.beginPath(); c.arc(pts[0][0], pts[0][1], Math.max(1.4, view.k * 0.1), 0, Math.PI * 2); c.fill();
        c.fillStyle = 'rgba(59,130,246,0.9)'; c.beginPath(); c.arc(pts[0][0], pts[0][1], Math.max(0.8, view.k * 0.05), 0, Math.PI * 2); c.fill();
      });
    });
    c.restore();
  }

  function drawBeacons(c, time) {
    buildings.filter((b) => b.health !== 'healthy').forEach((ep, idx) => {
      const b = ep.box, h = b.h + 0.12, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
      const col = COLORS[ep.health];
      for (let r = 0; r < 2; r++) {
        const ph = ((time * 0.65 + r * 0.5 + idx * 0.21) % 1);
        c.beginPath();
        for (let a = 0; a <= 40; a++) {
          const t = (a / 40) * Math.PI * 2, rad = 0.8 + ph * 3.4;
          const [x, y] = P(cx + Math.cos(t) * rad, cy + Math.sin(t) * rad, h);
          a ? c.lineTo(x, y) : c.moveTo(x, y);
        }
        c.strokeStyle = hexA(col, 0.75 * (1 - ph)); c.lineWidth = 2; c.stroke();
      }
      const [bx, by] = P(cx, cy, h);
      const bob = Math.sin(time * 2.4 + idx) * 3;
      const topY = by - 74 - bob;
      const g = c.createLinearGradient(bx, by, bx, topY);
      g.addColorStop(0, hexA(col, 0.65)); g.addColorStop(1, hexA(col, 0));
      c.fillStyle = g; c.fillRect(bx - 1.5, topY, 3, by - topY);
      c.save(); c.shadowColor = col; c.shadowBlur = 16;
      c.fillStyle = col; c.beginPath(); c.moveTo(bx, topY - 9); c.lineTo(bx + 8, topY); c.lineTo(bx, topY + 9); c.lineTo(bx - 8, topY); c.closePath(); c.fill();
      c.restore();
      c.fillStyle = '#fff'; c.fillRect(bx - 1, topY - 4.5, 2, 5.5); c.fillRect(bx - 1, topY + 2.4, 2, 2);
    });
  }

  let t0 = performance.now();
  function frame(now) {
    const time = FROZEN ? 1.35 : (now - t0) / 1000;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(groundLayer, 0, 0);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (layers.traffic) drawStreaks(ctx, time);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(buildLayer, 0, 0);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (layers.beacons) drawBeacons(ctx, time);
    if (!FROZEN) requestAnimationFrame(frame);
  }

  // ---------- Callout + connector ----------
  function placeCallout() {
    const co = $('callout'), svg = $('connector');
    if (!selected || !selected.anchor) { co.hidden = true; svg.innerHTML = ''; return; }
    co.hidden = false;
    const [ax, ay] = selected.anchor;
    const cw = co.offsetWidth || 258, ch = co.offsetHeight || 140;
    const rightLimit = W - 348 - 24 - 16;
    let x = ax - cw - 90, y = ay - ch / 2 - 40, side = 'left';
    if (x < 24) { x = ax + 90; side = 'right'; }
    x = Math.min(Math.max(24, x), rightLimit - cw);
    y = Math.min(Math.max(196, y), H - ch - 150);
    co.style.left = `${x}px`; co.style.top = `${y}px`;
    const ex = side === 'left' ? x + cw : x, ey = y + ch / 2;
    const mx = side === 'left' ? ex + 26 : ex - 26;
    svg.innerHTML = `<polyline points="${ex},${ey} ${mx},${ey} ${ax},${ay}" fill="none" stroke="#3B82F6" stroke-width="1.4" stroke-dasharray="0"/>
      <circle cx="${ax}" cy="${ay}" r="7" fill="rgba(59,130,246,0.18)"/><circle cx="${ax}" cy="${ay}" r="3.5" fill="#3B82F6" stroke="#fff" stroke-width="1.5"/>
      <circle cx="${ex}" cy="${ey}" r="3" fill="#3B82F6"/>`;
  }

  // ---------- Panels ----------
  const fmtK = (v) => (v >= 1000 ? `${(v / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(v));
  const fmtInt = (v) => v.toLocaleString('en-US');

  function renderSelection() {
    const e = selected;
    $('coTitle').textContent = `${e.method} ${e.path}`;
    $('coSub').textContent = `endpoint #${e.id}`;
    const chip = $('coChip'); chip.textContent = HEALTH_LABEL[e.health]; chip.className = `chip ${e.health}`;
    $('coReq').textContent = `${fmtInt(e.rps)}/s (${e.trend})`;
    $('coP95').textContent = `${fmtInt(e.p95)} ms`;
    $('coErr').textContent = `${e.err.toFixed(1)}%`;
    $('coErr').style.color = e.err >= 5 ? '#B91C1C' : e.err >= 1 ? '#B45309' : '';
    $('coP95').style.color = e.p95 >= 1000 ? '#B91C1C' : e.p95 >= 400 ? '#B45309' : '';
    $('details').innerHTML = [
      ['Method', `<span class="method">${e.method}</span> <span class="mono">${e.path}</span>`],
      ['Service', `${e.service}`],
      ['Version', `<span class="mono">${e.version}</span>`],
      ['Auth type', e.auth],
      ['Rate limit', `<span class="mono">${fmtInt(e.rate)}/min</span>`],
      ['Owner team', e.team],
    ].map(([k, v]) => `<div><dt>${k}</dt><dd title="${v.replace(/<[^>]+>/g, '')}">${v}</dd></div>`).join('');
  }

  function renderChart() {
    const svg = $('trafficChart'), s = D.series;
    const L = 34, R = 308, T = 16, B = 86, max = 10000;
    const bw = (R - L) / s.length;
    const y = (v) => B - (v / max) * (B - T);
    let out = '';
    [0, 2500, 5000, 7500, 10000].forEach((v) => {
      out += `<line x1="${L}" x2="${R}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(15,23,42,${v ? 0.07 : 0.2})"/>`;
      out += `<text x="${L - 5}" y="${y(v) + 3.5}" text-anchor="end" font-family="JetBrains Mono" font-size="9.5" fill="#475569">${v ? fmtK(v) : '0'}</text>`;
    });
    out += `<text x="0" y="7" font-family="Inter" font-size="9.5" font-weight="600" fill="#475569">req/s</text>`;
    const peakI = s.indexOf(Math.max(...s));
    s.forEach((v, i) => {
      const isPeak = i === peakI, isNow = i === s.length - 1;
      const fill = isPeak ? '#2563EB' : isNow ? '#1D4ED8' : `rgba(59,130,246,${0.38 + 0.4 * (i / s.length)})`;
      out += `<rect x="${(L + i * bw + 0.6).toFixed(2)}" y="${y(v).toFixed(2)}" width="${(bw - 1.2).toFixed(2)}" height="${(B - y(v)).toFixed(2)}" rx="1" fill="${fill}"><title>${60 - i} min ago: ${fmtInt(v)} req/s</title></rect>`;
    });
    const px = L + peakI * bw + bw / 2;
    out += `<text x="${px}" y="${y(s[peakI]) - 4}" text-anchor="middle" font-family="JetBrains Mono" font-size="9.5" font-weight="600" fill="#1D4ED8">${fmtK(s[peakI])}</text>`;
    out += `<text x="${R}" y="${y(s[s.length - 1]) - 4}" text-anchor="end" font-family="JetBrains Mono" font-size="9.5" font-weight="600" fill="#1D4ED8">${fmtK(s[s.length - 1])}</text>`;
    [['-60 min', L, 'start'], ['-30 min', (L + R) / 2, 'middle'], ['now', R, 'end']].forEach(([t, x, a]) => {
      out += `<text x="${x}" y="99" text-anchor="${a}" font-family="Inter" font-size="9.5" fill="#475569">${t}</text>`;
    });
    svg.innerHTML = out;
    $('statPeak').textContent = fmtK(Math.max(...s));
    $('statCur').textContent = fmtK(s[s.length - 1]);
    $('statAlerts').textContent = String(D.incidents.length);
  }

  function renderHealth() {
    const rows = ['Auth', 'Payments', 'Search'].map((name) => {
      const u = D.services[name].uptime;
      const col = u >= 99 ? '#3B82F6' : u >= 95 ? '#F59E0B' : '#EF4444';
      const txt = u >= 99 ? '' : u >= 95 ? 'style="color:#B45309"' : 'style="color:#B91C1C"';
      return `<div class="hbar"><div class="hbar-top"><span>${name}</span><b ${txt}>${u.toFixed(1)}%</b></div>
        <div class="track" role="progressbar" aria-valuenow="${u}" aria-valuemin="0" aria-valuemax="100" aria-label="${name} uptime"><div class="fill" style="width:${u}%;background:${col}"></div></div></div>`;
    });
    $('health').innerHTML = rows.join('');
  }

  function renderDonut() {
    const r = 44, C = 2 * Math.PI * r, gap = 1.6;
    let acc = 0, arcs = '';
    D.codes.forEach((c) => {
      const len = (c.pct / 100) * C;
      arcs += `<circle cx="60" cy="60" r="${r}" fill="none" stroke="${c.color}" stroke-width="16" stroke-dasharray="${Math.max(0.5, len - gap)} ${C}" stroke-dashoffset="${-acc}" transform="rotate(-90 60 60)"><title>${c.label}: ${c.pct}%</title></circle>`;
      acc += len;
    });
    arcs += `<text x="60" y="58" text-anchor="middle" font-family="JetBrains Mono" font-size="17" font-weight="600" fill="#0F172A">${D.codes[0].pct}%</text>
      <text x="60" y="74" text-anchor="middle" font-family="Inter" font-size="10.5" fill="#475569">success</text>`;
    $('donut').innerHTML = arcs;
    $('legend').innerHTML = D.codes.map((c) => `<li><i style="background:${c.color}"></i><span>${c.label} <span class="muted small">${c.note}</span></span><b>${c.pct}%</b></li>`).join('');
  }

  // ---------- Minimap ----------
  function drawMinimap() {
    const mc = $('minimap'), c = mc.getContext('2d'), d = window.devicePixelRatio || 1;
    if (mc.width !== 176 * d) { mc.width = 176 * d; mc.height = 112 * d; }
    c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, 176, 112);
    const k = 1.82, mox = 88, moy = 56;
    const m = (x, y) => [mox + (x - y) * COS * k, moy + (x + y) * SIN * k];
    const mpoly = (pts) => { c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(...m(...p)) : c.moveTo(...m(...p)))); c.closePath(); };
    mpoly([[-28, -28], [28, -28], [28, 28], [-28, 28]]); c.fillStyle = '#DCE1E8'; c.fill();
    for (const [name, s] of Object.entries(D.services)) {
      const [qx, qy] = s.quadrant;
      const a = [qx * 3, qy * 3], b = [qx * 25, qy * 25];
      mpoly([[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]]);
      c.fillStyle = name === selected.service ? 'rgba(59,130,246,0.22)' : '#F4F6F9'; c.fill();
      c.strokeStyle = 'rgba(100,116,139,0.35)'; c.lineWidth = 0.8; c.stroke();
      const [lx, ly] = m(qx * 14, qy * 14);
      c.font = '600 9.5px Inter'; c.fillStyle = '#334155'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(name, lx, ly);
    }
    buildings.forEach((b) => {
      if (b.health === 'healthy' && b !== selected) return;
      const [x, y] = m((b.box.x0 + b.box.x1) / 2, (b.box.y0 + b.box.y1) / 2);
      c.beginPath(); c.arc(x, y, b === selected ? 3.2 : 2.6, 0, Math.PI * 2);
      c.fillStyle = b === selected ? '#3B82F6' : COLORS[b.health]; c.fill();
      c.strokeStyle = '#fff'; c.lineWidth = 1; c.stroke();
    });
    // Visible viewport (excluding the right-hand panel column)
    const vis = [[0, 64], [W - 380, 64], [W - 380, H], [0, H]].map(([sx, sy]) => toWorld(sx, sy));
    c.save(); c.beginPath(); c.rect(1, 1, 174, 110); c.clip(); mpoly(vis); c.strokeStyle = 'rgba(37,99,235,0.9)'; c.lineWidth = 1.2; c.setLineDash([3, 2]); c.stroke(); c.setLineDash([]); c.restore();
    mc.onclick = (ev) => {
      const r = mc.getBoundingClientRect();
      const u = (ev.clientX - r.left - mox) / (COS * k), v = (ev.clientY - r.top - moy) / (SIN * k);
      centerOn((u + v) / 2, (v - u) / 2, (W - 380) / 2, H * 0.55);
      renderStatic();
    };
  }

  // ---------- Interaction ----------
  function inPoly(x, y, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function pick(x, y) {
    const sorted = buildings.slice().sort((a, b) => (b.box.x0 + b.box.y0) - (a.box.x0 + a.box.y0));
    return sorted.find((b) => b.hit && b.hit.some((f) => inPoly(x, y, f)));
  }
  function select(ep) {
    selected = ep;
    renderSelection();
    drawBuildings(buildLayer.getContext('2d'));
    placeCallout();
    drawMinimap();
    if (FROZEN) frame(0);
  }

  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, ox: view.ox, oy: view.oy, moved: false }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) { drag.moved = true; canvas.classList.add('dragging'); }
      if (drag.moved) { view.ox = drag.ox + dx; view.oy = drag.oy + dy; renderStatic(); }
      return;
    }
    const hit = pick(e.clientX, e.clientY);
    const tip = $('tooltip');
    if ((hit && hit.id) !== hoverId) { hoverId = hit ? hit.id : null; drawBuildings(buildLayer.getContext('2d')); }
    canvas.style.cursor = hit ? 'pointer' : 'grab';
    if (hit) {
      tip.hidden = false; tip.style.left = `${e.clientX}px`; tip.style.top = `${e.clientY}px`;
      tip.textContent = `${hit.method} ${hit.path} · ${fmtInt(hit.rps)} req/s · ${HEALTH_LABEL[hit.health]}`;
    } else tip.hidden = true;
  });
  canvas.addEventListener('pointerup', (e) => {
    canvas.classList.remove('dragging');
    if (drag && !drag.moved) { const hit = pick(e.clientX, e.clientY); if (hit) select(hit); }
    drag = null;
  });
  canvas.addEventListener('pointerleave', () => { $('tooltip').hidden = true; if (hoverId) { hoverId = null; drawBuildings(buildLayer.getContext('2d')); } });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX, e.clientY); }, { passive: false });

  function zoom(f, sx = (W - 380) / 2, sy = H / 2) {
    const nk = Math.min(30, Math.max(7, view.k * f));
    const [wx, wy] = toWorld(sx, sy);
    view.k = nk;
    centerOn(wx, wy, sx, sy);
    renderStatic();
  }
  $('zoomIn').onclick = () => zoom(1.2);
  $('zoomOut').onclick = () => zoom(1 / 1.2);
  $('layersBtn').onclick = () => { $('layersPop').hidden = !$('layersPop').hidden; };
  document.querySelectorAll('[data-layer]').forEach((cb) => cb.addEventListener('change', () => { layers[cb.dataset.layer] = cb.checked; renderStatic(); }));

  // Search
  $('searchBtn').onclick = () => { const p = $('searchPop'); p.hidden = !p.hidden; if (!p.hidden) { $('searchInput').focus(); runSearch(); } };
  $('searchInput').addEventListener('input', runSearch);
  function runSearch() {
    const q = $('searchInput').value.trim().toLowerCase();
    const hits = buildings.filter((b) => `${b.method} ${b.path} ${b.service} ${b.id}`.toLowerCase().includes(q)).slice(0, 10);
    $('searchResults').innerHTML = hits.map((b) => `<li data-id="${b.id}"><span>${b.method} ${b.path}</span><span class="muted">${b.service}</span></li>`).join('') || '<li class="muted">No matching endpoint</li>';
    $('searchResults').querySelectorAll('li[data-id]').forEach((li) => li.onclick = () => {
      const ep = buildings.find((b) => b.id === li.dataset.id);
      $('searchPop').hidden = true;
      const b = ep.box; centerOn((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (W - 380) / 2 + 60, H * 0.6);
      renderStatic(); select(ep);
    });
  }

  // Clock
  function tick() {
    const now = FROZEN ? new Date('2026-12-17T14:49:12') : new Date();
    $('clock').textContent = now.toLocaleTimeString('en-GB', { hour12: false });
    $('date').textContent = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // Export logs: telemetry snapshot as CSV (synthetic)
  $('exportBtn').onclick = async () => {
    const rows = [['endpoint_id', 'service', 'method', 'path', 'req_per_s', 'trend', 'p95_ms', 'error_rate_pct', 'health']]
      .concat(buildings.map((b) => [b.id, b.service, b.method, b.path, b.rps, b.trend, b.p95, b.err, b.health]));
    const csv = rows.map((r) => r.join(',')).join('\n') + '\n';
    const filename = `api-city-${$('envSelect').value.replace(/\W+/g, '-').toLowerCase()}-snapshot.csv`;
    // Hosted artifact: use the downloads capability. Local server: a normal download link.
    const dl = window.claude && window.claude.use ? await window.claude.use('downloads').catch(() => null) : null;
    if (dl) { try { await dl.save({ filename, data: csv }); } catch (e) { /* viewer declined */ } return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = filename; a.click();
  };

  // ---------- Tabs / sheets ----------
  const sheet = $('sheet'), body = $('sheetBody');
  sheet.addEventListener('click', (e) => { if (e.target === sheet) setTab('overview'); });
  document.querySelectorAll('.tab').forEach((t) => t.onclick = () => setTab(t.dataset.tab));
  $('docsBtn').onclick = () => openDocs();

  function setTab(name) {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    if (name === 'overview') { sheet.hidden = true; return; }
    sheet.hidden = false;
    ({ endpoints: renderEndpointsSheet, traffic: renderTrafficSheet, incidents: renderIncidentsSheet, keys: renderKeysSheet })[name]();
  }

  function renderTrafficSheet() {
    body.innerHTML = `<h1>Traffic</h1><p class="lead">Data flows between services, drawn as roads with light streaks on the map. Synthetic values.</p>
      <table><thead><tr><th>From</th><th>To</th><th>Requests</th><th>Share of current</th></tr></thead><tbody>
      ${D.flows.map((f) => `<tr><td>${f.from === 'Gateway' ? 'API Gateway' : f.from}</td><td>${f.to}</td><td class="mono">${fmtInt(f.rps)}/s</td><td class="mono">${((f.rps / 6200) * 100).toFixed(1)}%</td></tr>`).join('')}
      </tbody></table>`;
  }
  function renderIncidentsSheet() {
    body.innerHTML = `<h1>Incidents</h1><p class="lead">${D.incidents.length} open alerts, shown as beacons above the affected buildings.</p>
      <table><thead><tr><th>ID</th><th>Severity</th><th>Endpoint</th><th>Opened</th><th>Summary</th><th></th></tr></thead><tbody>
      ${D.incidents.map((i) => { const ep = buildings.find((b) => b.id === i.endpoint); return `<tr><td class="mono">${i.id}</td><td><span class="chip ${ep.health}">${i.severity}</span></td><td class="mono">${ep.method} ${ep.path}</td><td class="mono">${i.opened}</td><td>${i.summary}</td><td><button class="btn secondary small" data-goto="${ep.id}">Show on map</button></td></tr>`; }).join('')}
      </tbody></table>`;
    body.querySelectorAll('[data-goto]').forEach((btn) => btn.onclick = () => { setTab('overview'); select(buildings.find((b) => b.id === btn.dataset.goto)); });
  }
  function renderKeysSheet() {
    body.innerHTML = `<h1>Keys</h1><p class="lead">Client keys by name and scope. Key values are never displayed or stored in this dashboard.</p>
      <table><thead><tr><th>Name</th><th>Scopes</th><th>Environment</th><th>Rate limit</th><th>Last used</th></tr></thead><tbody>
      ${D.keys.map((k) => `<tr><td class="mono">${k.name}</td><td class="mono">${k.scope}</td><td>${k.env}</td><td class="mono">${k.rate}</td><td>${k.lastUsed}</td></tr>`).join('')}
      </tbody></table>`;
  }
  function openDocs() {
    const e = selected;
    sheet.hidden = false;
    body.innerHTML = `<h1><span class="method">${e.method}</span> <span class="mono">${e.path}</span></h1>
      <p class="lead">${e.service} service ${e.version} · owned by ${e.team} · endpoint #${e.id}</p>
      <div class="grid2"><div class="box"><b>Authentication</b><p class="muted">${e.auth}</p></div><div class="box"><b>Rate limit</b><p class="muted mono">${fmtInt(e.rate)} requests per minute per client</p></div></div>
      <div class="log">curl -X ${e.method} https://api.example.test${e.path.replace('{id}', 'pay_7Hq2')} \\
  -H "Authorization: Bearer &lt;token&gt;"</div>
      <p class="muted small" style="margin-top:12px">Simulated documentation for the practice case; example.test is a reserved, non-routable domain.</p>
      <button class="btn secondary" style="margin-top:8px" id="closeDocs">Close</button>`;
    $('closeDocs').onclick = () => setTab('overview');
  }

  // Live console for the Recruitment Applications API served by this repo
  const api = { filters: {}, log: [], local: null };

  // Demo mode: when the page is opened without the Node server (for example as a
  // shared link), the console runs an in-browser copy of the same rules as
  // src/store.js over the same 24 synthetic records. Nothing is saved.
  function makeLocalApi() {
    const seed = 'owner,pending,1,recruiter|agent,pending,2,viewer|owner,pending,3,viewer|requester,closed,4,recruiter|agent,closed,5,viewer|requester,pending,1,recruiter|owner,closed,2,recruiter|agent,pending,3,recruiter|agent,pending,4,recruiter|requester,closed,5,viewer|agent,open,1,recruiter|owner,closed,2,recruiter|owner,pending,3,recruiter|requester,pending,4,recruiter|owner,open,5,viewer|owner,open,1,recruiter|owner,open,2,recruiter|requester,open,3,recruiter|agent,pending,4,viewer|requester,open,5,recruiter|agent,pending,1,viewer|owner,open,2,recruiter|agent,open,3,viewer|owner,open,4,viewer';
    const recs = seed.split('|').map((r, i) => { const [role, status, d, reviewer_role] = r.split(','); return { application_id: `APPLICATION-${String(i + 1).padStart(4, '0')}`, role, status, submitted_date: `Submitted Date ${d}`, reviewer_role }; });
    const E = { role: ['owner', 'agent', 'requester'], status: ['open', 'pending', 'closed'], reviewer_role: ['recruiter', 'viewer'] };
    const NEXT = { open: ['pending', 'closed'], pending: ['open', 'closed'], closed: [] };
    const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;
    let changes = 0;
    const err = (status, code, message, details) => ({ status, json: { error: { code, message, ...(details ? { details } : {}) } } });
    return function (method, path, body) {
      const [route, qs] = path.split('?'), q = Object.fromEntries(new URLSearchParams(qs || ''));
      if (route === '/api/health') return { status: 200, json: { ok: true, records: recs.length } };
      if (route === '/api/applications/summary') {
        const by = (f) => Object.fromEntries(E[f].map((v) => [v, recs.filter((r) => r[f] === v).length]));
        return { status: 200, json: { data: { total: recs.length, by_status: by('status'), by_role: by('role'), by_reviewer_role: by('reviewer_role'), status_changes: changes } } };
      }
      if (route === '/api/applications' && method === 'GET') {
        for (const f of ['status', 'role', 'reviewer_role']) if (q[f] !== undefined && !E[f].includes(q[f])) return err(400, 'invalid_value', `${f} must be one of: ${E[f].join(', ')}`);
        const data = recs.filter((r) => ['status', 'role', 'reviewer_role'].every((f) => q[f] === undefined || r[f] === q[f]));
        return { status: 200, json: { total: data.length, limit: 100, offset: 0, data } };
      }
      if (route === '/api/applications' && method === 'POST') {
        if (!body || !Object.keys(body).length) return err(400, 'empty_body', 'Request body must be a non-empty JSON object');
        const errors = [];
        for (const f of ['role', 'reviewer_role']) { if (!body[f]) errors.push({ field: f, message: 'Required' }); else if (!E[f].includes(body[f])) errors.push({ field: f, message: `Must be one of: ${E[f].join(', ')}` }); }
        if (body.submitted_date && !(ISO.test(body.submitted_date) && !isNaN(Date.parse(body.submitted_date)))) errors.push({ field: 'submitted_date', message: 'Must be an ISO 8601 date or date-time' });
        if (errors.length) return err(422, 'validation_failed', 'One or more fields are invalid', errors);
        const rec = { application_id: `APPLICATION-${String(recs.length + 1).padStart(4, '0')}`, role: body.role, status: 'open', submitted_date: body.submitted_date || new Date().toISOString(), reviewer_role: body.reviewer_role };
        recs.push(rec); return { status: 201, json: { data: rec } };
      }
      const m = route.match(/^\/api\/applications\/(APPLICATION-\d{4})\/status$/);
      if (m && method === 'PATCH') {
        const rec = recs.find((r) => r.application_id === m[1]);
        if (!rec) return err(404, 'not_found', `Application ${m[1]} was not found`);
        if (!body || !body.status) return err(400, 'empty_body', 'Body must include "status"');
        if (!E.status.includes(body.status)) return err(422, 'invalid_value', 'status must be one of: open, pending, closed');
        if (body.status === rec.status) return { status: 200, json: { data: rec, changed: false } };
        if (!NEXT[rec.status].includes(body.status)) return err(409, 'invalid_transition', `Cannot change status from "${rec.status}" to "${body.status}"`, { allowed: NEXT[rec.status] });
        rec.status = body.status; changes++; return { status: 200, json: { data: rec, changed: true } };
      }
      return err(404, 'not_found', `No route for ${method} ${route}`);
    };
  }

  async function call(method, path, payload) {
    let status, json;
    if (api.local) ({ status, json } = api.local(method, path, payload));
    else {
      const init = { method, headers: {} };
      if (payload !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(payload); }
      const res = await fetch(path, init);
      status = res.status;
      json = await res.json().catch(() => ({}));
      if (path === '/api/health' && (status !== 200 || !json.ok)) throw new Error('no server');
    }
    api.log.unshift(`${method} ${path}${payload ? ' ' + JSON.stringify(payload) : ''}\n  -> ${status} ${json.error ? json.error.code + ': ' + json.error.message : 'OK'}`);
    api.log = api.log.slice(0, 8);
    return { status, json };
  }
  async function renderEndpointsSheet() {
    body.innerHTML = `<h1>Endpoints · Applications service</h1>
      <p class="lead" id="apiLead">Live console for this repository's Recruitment API (create, list, status). Data is synthetic, loaded from <span class="mono">practice-data.csv</span>; changes live in memory until the server restarts.</p>
      <div id="apiBody"><p class="muted">Connecting to <span class="mono">/api/applications</span>...</p></div>`;
    if (!api.local) {
      try { await call('GET', '/api/health'); } catch {
        api.local = makeLocalApi();
      }
    }
    if (api.local) $('apiLead').innerHTML = '<b>Demo mode:</b> no API server is running here, so this console uses an in-browser copy of the same rules and the same 24 synthetic records. Changes reset when the page reloads. Run <span class="mono">npm start</span> to use the real API.';
    await refreshApi();
  }
  async function refreshApi() {
    const q = new URLSearchParams({ limit: '100', ...Object.fromEntries(Object.entries(api.filters).filter(([, v]) => v)) });
    const [{ json: list }, { json: sum }] = [await call('GET', `/api/applications?${q}`), await call('GET', '/api/applications/summary')];
    const s = sum.data;
    const sel = (name, opts) => `<label class="field">${name}<select data-filter="${name}"><option value="">All</option>${opts.map((o) => `<option ${api.filters[name] === o ? 'selected' : ''}>${o}</option>`).join('')}</select></label>`;
    const next = { open: ['pending', 'closed'], pending: ['open', 'closed'], closed: [] };
    $('apiBody').innerHTML = `
      <div class="grid2">
        <div class="box"><div class="summary">
          <div><span class="muted small">Total</span><b>${s.total}</b></div>
          <div><span class="muted small">Open</span><b>${s.by_status.open}</b></div>
          <div><span class="muted small">Pending</span><b>${s.by_status.pending}</b></div>
          <div><span class="muted small">Closed</span><b>${s.by_status.closed}</b></div>
          <div><span class="muted small">Status changes</span><b>${s.status_changes}</b></div>
        </div></div>
        <form class="box" id="createForm"><b>POST /api/applications</b>
          <div class="row" style="margin-top:8px">
            <label class="field">role<select name="role"><option value="">Choose</option><option>owner</option><option>agent</option><option>requester</option></select></label>
            <label class="field">reviewer_role<select name="reviewer_role"><option value="">Choose</option><option>recruiter</option><option>viewer</option></select></label>
            <label class="field">submitted_date<input type="date" name="submitted_date"></label>
            <button class="btn primary small" type="submit">Create</button>
          </div><div class="err" id="createErr"></div></form>
      </div>
      <div class="row" style="margin-bottom:10px">${sel('status', ['open', 'pending', 'closed'])}${sel('role', ['owner', 'agent', 'requester'])}${sel('reviewer_role', ['recruiter', 'viewer'])}
        <span class="muted small" style="margin-left:auto">${list.total} matching</span></div>
      <table><thead><tr><th>application_id</th><th>role</th><th>status</th><th>submitted_date</th><th>reviewer_role</th><th>Change status (PATCH)</th></tr></thead><tbody>
      ${list.data.map((r) => `<tr><td class="mono">${r.application_id}</td><td>${r.role}</td><td><span class="chip status-${r.status}">${r.status}</span></td>
        <td class="mono">${r.submitted_date}${/^\d{4}-/.test(r.submitted_date) ? '' : '<span class="tag" title="Source value is not ISO 8601; kept as supplied">as supplied</span>'}</td><td>${r.reviewer_role}</td>
        <td>${next[r.status].length ? `<select data-id="${r.application_id}" class="field" style="padding:4px 6px;border-radius:8px;border:1px solid rgba(15,23,42,.14)"><option value="">Move to...</option>${next[r.status].map((n) => `<option>${n}</option>`).join('')}</select>` : '<span class="muted small">Final state</span>'}</td></tr>`).join('')}
      </tbody></table>
      <div class="log" id="apiLog">${api.log.join('\n')}</div>`;
    $('apiBody').querySelectorAll('[data-filter]').forEach((s) => s.onchange = () => { api.filters[s.dataset.filter] = s.value; refreshApi(); });
    $('apiBody').querySelectorAll('select[data-id]').forEach((s) => s.onchange = async () => { if (s.value) { await call('PATCH', `/api/applications/${s.dataset.id}/status`, { status: s.value }); refreshApi(); } });
    $('createForm').onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target), payload = {};
      for (const [k, v] of fd.entries()) if (v) payload[k] = v;
      const { status, json } = await call('POST', '/api/applications', payload);
      if (status === 201) refreshApi();
      else {
        $('createErr').textContent = json.error ? `${status}: ${json.error.message}${json.error.details && json.error.details.map ? ' (' + json.error.details.map((d) => `${d.field}: ${d.message}`).join('; ') + ')' : ''}` : `HTTP ${status}`;
        $('apiLog').textContent = api.log.join('\n');
      }
    };
  }

  // ---------- Boot ----------
  window.addEventListener('resize', () => { resize(); placeCallout(); });
  renderSelection(); renderChart(); renderHealth(); renderDonut();
  tick(); if (!FROZEN) setInterval(tick, 1000);
  const start = () => { resize(); requestAnimationFrame(frame); if (params.get('tab')) setTab(params.get('tab')); };
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(start); else start();
})();
