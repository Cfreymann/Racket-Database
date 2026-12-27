// Draws the subway diagram on a canvas, with pan, pinch and tap.
'use strict';
function SubwayMap(cv, D, onTap) {
  const S = D.st, ctx = cv.getContext('2d'), SP = 5.2, LW = 4.3;
  const col = r => D.routes[r][1], XY = i => [S[i][5], S[i][6]];
  const FONT = '"Helvetica Neue",Helvetica,Arial,sans-serif';

  // ---- where each line runs inside its bundle ----
  const ends = {};                       // ends[route][station] -> pieces arriving there
  const pieces = [];
  D.seg.forEach(([a, b, rs]) => {
    const [ax, ay] = XY(a), [bx, by] = XY(b), L = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / L, uy = (by - ay) / L;
    rs.forEach((r, i) => {
      const o = (i - (rs.length - 1) / 2) * SP, nx = -uy * o, ny = ux * o;
      const p = { r, a, b, L, A: [ax + nx, ay + ny], B: [bx + nx, by + ny], u: [ux, uy] };
      pieces.push(p);
      const m = ends[r] || (ends[r] = {});
      (m[a] || (m[a] = [])).push({ p, at: 'A', d: [ux, uy] });
      (m[b] || (m[b] = [])).push({ p, at: 'B', d: [-ux, -uy] });
    });
  });
  const paths = {}, dot = {}, stubs = [];
  for (const r in ends) {
    const path = paths[r] = new Path2D();
    for (const s in ends[r]) {
      const e = ends[r][s], q = e.map(x => x.p[x.at]);
      let J = [q.reduce((t, v) => t + v[0], 0) / q.length, q.reduce((t, v) => t + v[1], 0) / q.length], D0 = J;
      if (e.length === 2) {
        const [d1, d2] = [e[0].d, e[1].d], cr = d1[0] * d2[1] - d1[1] * d2[0];
        if (Math.abs(cr) > .3) {         // meet where the two offset lines cross
          const t = ((q[1][0] - q[0][0]) * d2[1] - (q[1][1] - q[0][1]) * d2[0]) / cr;
          if (Math.abs(t) < 24) J = [q[0][0] + d1[0] * t, q[0][1] + d1[1] * t];
        }
        const R = Math.min(13, e[0].p.L * .4, e[1].p.L * .4), P1 = [J[0] + d1[0] * R, J[1] + d1[1] * R], P2 = [J[0] + d2[0] * R, J[1] + d2[1] * R];
        e[0].p[e[0].at + 't'] = P1; e[1].p[e[1].at + 't'] = P2;
        path.moveTo(...P1); path.quadraticCurveTo(...J, ...P2);
        D0 = [P1[0] * .25 + J[0] * .5 + P2[0] * .25, P1[1] * .25 + J[1] * .5 + P2[1] * .25];
      } else if (e.length > 2) e.forEach(x => x.p[x.at + 't'] = J);
      else stubs.push({ r, s: +s, d: e[0].d, at: J });
      (dot[s] || (dot[s] = {}))[r] = D0;
    }
  }
  pieces.forEach(p => { paths[p.r].moveTo(...(p.At || p.A)); paths[p.r].lineTo(...(p.Bt || p.B)); });
  const order = Object.keys(paths);
  const poly = c => { const p = new Path2D(); for (let i = 0; i < c.length; i += 2) i ? p.lineTo(c[i], c[i + 1]) : p.moveTo(c[0], c[1]); p.closePath(); return p; };
  const land = D.land.map(([, c]) => poly(c)), parks = D.parks.map(([n, c]) => {
    let x = 0, y = 0; for (let i = 0; i < c.length; i += 2) { x += c[i]; y += c[i + 1]; } return [n, poly(c), x / (c.length / 2), y / (c.length / 2)];
  });
  const dots = new Path2D(), spans = new Path2D(), spansIn = new Path2D();
  S.forEach((s, i) => {
    const ps = s[7].map(r => dot[i] && dot[i][r]).filter(Boolean);
    ps.forEach(([x, y]) => { dots.moveTo(x + 1.75, y); dots.arc(x, y, 1.75, 0, 7); });
    s.c = ps.length ? [ps.reduce((t, p) => t + p[0], 0) / ps.length, ps.reduce((t, p) => t + p[1], 0) / ps.length] : XY(i);
    s.half = Math.max(3, ...ps.map(p => Math.hypot(p[0] - s.c[0], p[1] - s.c[1]) + 3));
  });
  // passages between stations: black line with a white core
  D.xf.forEach(([a, b]) => {
    if (a >= b) return;
    let best = [1e9]; const A = Object.values(dot[a] || {}), B = Object.values(dot[b] || {});
    A.forEach(p => B.forEach(q => { const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < best[0]) best = [d, p, q]; }));
    if (best[1] && best[0] < 260) for (const p of [spans, spansIn]) { p.moveTo(...best[1]); p.lineTo(...best[2]); }
  });
  // route bullets at the end of each line
  const byEnd = {};
  stubs.filter(t => S[t.s][7].includes(t.r)).forEach(t => (byEnd[t.s] || (byEnd[t.s] = [])).push(t));
  const bullets = [];
  Object.values(byEnd).forEach(l => {
    const d = l[0].d, c = S[l[0].s].c;
    l.forEach((t, k) => bullets.push({ r: t.r, x: c[0] - d[0] * (15 + k * 16), y: c[1] - d[1] * (15 + k * 16) }));
  });

  // ---- latitude/longitude to diagram position ----
  const W = D.warp, cs = Math.cos(29 * Math.PI / 180), sn = Math.sin(29 * Math.PI / 180);
  const erf = x => { const t = 1 / (1 + .3275911 * Math.abs(x)), y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - .284496736) * t + .254829592) * t * Math.exp(-x * x); return x < 0 ? -y : y; };
  const str = (v, c, w, g) => v + g * w * Math.sqrt(Math.PI) / 2 * erf((v - c) / w);
  const rot = (x, y) => { x = (x - 988000) / 1000; y = (y - 212000) / 1000; return [x * cs - y * sn, -(x * sn + y * cs)]; };
  function base(lat, lon) {
    const u = lat - 40.7, v = lon + 73.95, m = [1, u, v, u * u, u * v, v * v, u ** 3, u * u * v, u * v * v, v ** 3];
    const [x, y] = W.proj.map(c => c.reduce((t, k, i) => t + k * m[i], 0)), q = rot(x, y);
    if (x < 970500 && y < 178000) { const o = rot(W.si[2], W.si[3]); return [W.si[0] - 60 + (q[0] - o[0]) * 9.5, W.si[1] - 40 + (q[1] - o[1]) * 9.5]; }
    return [str(q[0], W.mx, 8, W.gx) * 19, str(q[1], W.my, 22, .6) * 19];
  }
  const P0 = S.map(s => base(s[2], s[3]));
  function project(lat, lon) {
    const p = base(lat, lon); let sx = 0, sy = 0, sw = 0;
    P0.forEach((q, i) => { const w = ((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + 900) ** -1.6; sx += (S[i][5] - q[0]) * w; sy += (S[i][6] - q[1]) * w; sw += w; });
    return [p[0] + sx / sw, p[1] + sy / sw];
  }

  // ---- labels: placed once per zoom step, never on top of lines or each other ----
  const deg = S.map(() => 0); D.seg.forEach(([a, b]) => { deg[a]++; deg[b]++; });
  const names = [], linked = new Set(D.xf.map(([a, b]) => a + '-' + b));
  S.forEach((s, i) => {
    const twin = names.find(n => n.t === s[1] && linked.has(n.i + '-' + i));
    if (twin) { twin.w += s[7].length; return; }
    names.push({ i, t: s[1], x: s.c[0], y: s.c[1], h: s.half, w: s[7].length + (deg[i] === 1 ? 3 : 0) + (deg[i] > 2 ? 2 : 0) });
  });
  names.sort((a, b) => b.w - a.w);
  const cache = {};
  function wrap(t) {
    if (t.length < 13) return [t];
    let best = null;
    for (let i = 1; i < t.length - 1; i++) if (t[i] === ' ' || t[i] === '-') { const c = Math.max(i, t.length - i); if (!best || c < best[0]) best = [c, i]; }
    return best ? [t.slice(0, best[1] + (t[best[1]] === '-' ? 1 : 0)), t.slice(best[1] + 1)] : [t];
  }
  function labels(z) {
    const q = Math.round(Math.log(z) / Math.log(1.22)); if (cache[q]) return cache[q];
    const k = 1.22 ** q, fs = Math.min(13, 9.5 + k * 1.6), G = 4, grid = new Set(), out = [];
    if (k < .33) return cache[q] = { fs, out };
    const key = (x, y) => Math.floor(x / G) * 100003 + Math.floor(y / G);
    pieces.forEach(p => { const n = Math.ceil(p.L * k / 3); for (let i = 0; i <= n; i++) grid.add(key((p.A[0] + (p.B[0] - p.A[0]) * i / n) * k, (p.A[1] + (p.B[1] - p.A[1]) * i / n) * k)); });
    bullets.forEach(b => { for (let x = -8; x <= 8; x += 4) for (let y = -8; y <= 8; y += 4) grid.add(key((b.x + x) * k, (b.y + y) * k)); });
    ctx.font = `500 ${fs}px ${FONT}`;
    for (const n of names) {
      const L = wrap(n.t), w = Math.max(...L.map(t => ctx.measureText(t).width)), h = L.length * fs * 1.02, x = n.x * k, y = n.y * k, r = n.h * k * .72 + 5, R = n.h * k + 4;
      const c = [[x + R, y - h / 2, 'left'], [x - R - w, y - h / 2, 'right'], [x + r, y + r - 3, 'left'], [x + r, y - r - h + 3, 'left'], [x - r - w, y + r - 3, 'right'], [x - r - w, y - r - h + 3, 'right'], [x - w / 2, y + R, 'center'], [x - w / 2, y - R - h, 'center']];
      for (const [lx, ly, al] of c) {
        let ok = true; const cells = [];
        for (let a = lx - 1; ok && a <= lx + w + G; a += G) for (let b = ly; b <= ly + h + 1; b += G) { const g = key(Math.min(a, lx + w), Math.min(b, ly + h)); if (grid.has(g)) { ok = false; break; } cells.push(g); }
        if (!ok) continue;
        cells.forEach(g => grid.add(g));
        out.push({ i: n.i, L, x: n.x, y: n.y, dx: (al === 'left' ? lx : al === 'right' ? lx + w : lx + w / 2) - x, dy: ly - y, al }); break;
      }
    }
    return cache[q] = { fs, out };
  }

  // ---- drawing ----
  const V = { x: 100, y: -300, z: .7 }; let w = 1, h = 1, dpr = 1, me = null, hq = null, trip = null, sel = null, raf = 0;
  const X = p => [(p[0] - V.x) * V.z + w / 2, (p[1] - V.y) * V.z + h / 2];
  const text = (L, x, y, fs, al, halo) => {
    ctx.textAlign = al; ctx.textBaseline = 'top';
    L.forEach((t, i) => { if (halo) { ctx.lineWidth = 3.5; ctx.strokeStyle = '#fff'; ctx.lineJoin = 'round'; ctx.strokeText(t, x, y + i * fs * 1.02); } ctx.fillText(t, x, y + i * fs * 1.02); });
  };
  const bullet = (r, x, y, R) => {
    ctx.beginPath(); ctx.arc(x, y, R, 0, 7); ctx.fillStyle = col(r); ctx.fill();
    ctx.fillStyle = 'NQRW'.includes(r) ? '#111' : '#fff'; ctx.font = `700 ${R * (D.routes[r][0].length > 1 ? .95 : 1.35)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(D.routes[r][0], x, y + R * .08);
  };
  function draw() {
    raf = 0; const z = V.z;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = '#cbd8ea'; ctx.fillRect(0, 0, w, h);
    const world = () => ctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * (w / 2 - V.x * z), dpr * (h / 2 - V.y * z));
    world(); ctx.fillStyle = '#fff'; land.forEach(p => ctx.fill(p));
    ctx.fillStyle = '#e8efd2'; parks.forEach(p => ctx.fill(p[1]));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (z > .3) { ctx.font = `500 12px ${FONT}`; ctx.fillStyle = '#7d8f45'; if (z > .8) parks.forEach(p => text([p[0]], ...X([p[2], p[3]]), 12, 'center')); }
    ctx.globalAlpha = trip ? .2 : 1; world();
    ctx.lineWidth = Math.max(LW, 1.1 / z); ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
    order.forEach(r => { ctx.strokeStyle = col(r); ctx.stroke(paths[r]); });
    if (z > .45) { ctx.lineCap = 'round'; ctx.strokeStyle = '#111'; ctx.lineWidth = 3.4; ctx.stroke(spans); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke(spansIn); }
    if (z > .35) { ctx.fillStyle = '#111'; ctx.fill(dots); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (z > .22) bullets.forEach(b => { const [x, y] = X([b.x, b.y]); if (x > -20 && y > -20 && x < w + 20 && y < h + 20) bullet(b.r, x, y, Math.max(5, Math.min(14, 7.2 * z))); });
    if (z < .55) { ctx.globalAlpha = trip ? .25 : .75; ctx.fillStyle = '#8d929a'; ctx.font = `700 17px ${FONT}`; [['The Bronx', 170, -1420], ['Queens', 1150, -560], ['Brooklyn', 900, 560], ['Staten Island', -330, 980], ['Manhattan', -250, -560]].forEach(([t, x, y]) => text([t], ...X([x, y]), 17, 'center', 1)); }
    ctx.globalAlpha = 1;
    if (!trip) {
      const lb = labels(z); ctx.font = `500 ${lb.fs}px ${FONT}`; ctx.fillStyle = '#111';
      lb.out.forEach(l => { const [x, y] = X([l.x, l.y]); if (x > -140 && y > -40 && x < w + 140 && y < h + 40) text(l.L, x + l.dx, y + l.dy, lb.fs, l.al); });
    } else drawTrip();
    if (sel != null) { const [x, y] = X(S[sel].c); ctx.beginPath(); ctx.arc(x, y, Math.max(11, S[sel].half * z + 5), 0, 7); ctx.strokeStyle = '#111'; ctx.lineWidth = 3; ctx.stroke(); }
    if (hq && !trip) { const [x, y] = X(hq); ctx.fillStyle = '#111'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.beginPath(); ctx.rect(x - 14, y - 11, 28, 22); ctx.stroke(); ctx.fill(); ctx.fillStyle = '#fff'; ctx.font = `700 14px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('HQ', x, y + 1); }
    if (me) { const [x, y] = X(me); ctx.beginPath(); ctx.arc(x, y, 18, 0, 7); ctx.fillStyle = '#1a73e833'; ctx.fill(); ctx.beginPath(); ctx.arc(x, y, 8, 0, 7); ctx.fillStyle = '#1a73e8'; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke(); }
  }
  const redraw = () => { if (!raf) raf = requestAnimationFrame(draw); };

  // ---- the chosen trip, on top of a faded map ----
  const nb = {}; D.seg.forEach(([a, b, rs]) => { (nb[a] || (nb[a] = [])).push([b, rs]); (nb[b] || (nb[b] = [])).push([a, rs]); });
  function hop(a, b, r) {                // follow the drawn track between two stops
    const q = [[0, a, [a]]], done = new Set();
    while (q.length) {
      q.sort((x, y) => x[0] - y[0]); const [d, n, p] = q.shift(); if (n === b) return p; if (done.has(n) || p.length > 25) continue; done.add(n);
      (nb[n] || []).forEach(([m, rs]) => { if (!done.has(m)) q.push([d + Math.hypot(S[m][5] - S[n][5], S[m][6] - S[n][6]) * (rs.includes(r) ? 1 : 4), m, [...p, m]]); });
    }
    return [a, b];
  }
  const fold = r => ({ FX: 'F', '6X': '6', '7X': '7', Z: 'J' })[r] || r;
  function setTrip(j, A, B) {
    if (!j) { trip = null; redraw(); return; }
    const legs = j.rides.map(l => {
      const r = fold(l.r), st = l.p.s.slice(l.b, l.e + 1), ids = [st[0]];
      for (let i = 1; i < st.length; i++) ids.push(...hop(st[i - 1], st[i], r).slice(1));
      const at = i => (dot[i] && dot[i][r]) || S[i].c;
      return { r, st, pts: ids.map(at), stops: st.map(at) };
    });
    trip = { legs, A, B };
    const all = legs.flatMap(l => l.pts).concat(A ? [A] : [], B ? [B] : []); fit(all);
  }
  function drawTrip() {
    const line = (pts, c, lw, dash) => { ctx.beginPath(); pts.forEach((p, i) => { const q = X(p); i ? ctx.lineTo(...q) : ctx.moveTo(...q); }); ctx.setLineDash(dash || []); ctx.strokeStyle = c; ctx.lineWidth = lw; ctx.lineJoin = ctx.lineCap = 'round'; ctx.stroke(); ctx.setLineDash([]); };
    const L = trip.legs, on = [];
    if (trip.A) line([trip.A, L[0].pts[0]], '#111', 4, [1, 8]);
    if (trip.B) line([L.at(-1).pts.at(-1), trip.B], '#111', 4, [1, 8]);
    L.forEach((l, i) => { if (i) line([L[i - 1].pts.at(-1), l.pts[0]], '#111', 4, [1, 8]); });
    L.forEach(l => { line(l.pts, '#fff', 13); line(l.pts, col(l.r), 8); });
    L.forEach(l => l.stops.forEach((p, i) => { const [x, y] = X(p), end = !i || i === l.stops.length - 1; ctx.beginPath(); ctx.arc(x, y, end ? 7 : 2.4, 0, 7); ctx.fillStyle = end ? '#fff' : '#111'; ctx.fill(); if (end) { ctx.lineWidth = 3.5; ctx.strokeStyle = '#111'; ctx.stroke(); } }));
    if (trip.B) { const [x, y] = X(trip.B); ctx.fillStyle = '#d82233'; ctx.beginPath(); ctx.arc(x, y - 15, 9, 0, 7); ctx.fill(); ctx.beginPath(); ctx.moveTo(x - 7.6, y - 10); ctx.lineTo(x, y); ctx.lineTo(x + 7.6, y - 10); ctx.fill(); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y - 15, 3.5, 0, 7); ctx.fill(); }
    // names: ends of each ride first, then the stops between if there is room
    const box = [], fits = b => !box.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
    L.forEach(l => { for (let i = 1; i < l.pts.length; i++) { const a = X(l.pts[i - 1]), b = X(l.pts[i]), n = Math.ceil(Math.hypot(a[0] - b[0], a[1] - b[1]) / 8); for (let k = 0; k <= n; k++) { const x = a[0] + (b[0] - a[0]) * k / n, y = a[1] + (b[1] - a[1]) * k / n; box.push([x - 4, y - 4, x + 4, y + 4]); } } });
    if (me) { const [x, y] = X(me); box.push([x - 10, y - 10, x + 10, y + 10]); }
    const todo = []; L.forEach((l, k) => { [0, l.st.length - 1].forEach(i => todo.push([l, i, 1])); }); L.forEach(l => l.st.forEach((s, i) => { if (i && i < l.st.length - 1) todo.push([l, i, 0]); }));
    todo.forEach(([l, i, big]) => {
      const t = S[l.st[i]][1]; if (on.includes(t)) return; const fs = big ? 15 : 12; ctx.font = `${big ? 700 : 500} ${fs}px ${FONT}`;
      const T = wrap(t), tw = Math.max(...T.map(v => ctx.measureText(v).width)), th = T.length * fs * 1.02, [x, y] = X(l.stops[i]), R = big ? 12 : 8;
      for (const [lx, ly, al] of [[x + R, y - th / 2, 'left'], [x - R - tw, y - th / 2, 'right'], [x + R, y + 5, 'left'], [x + R, y - th - 5, 'left'], [x - R - tw, y + 5, 'right'], [x - R - tw, y - th - 5, 'right'], [x - tw / 2, y + R, 'center'], [x - tw / 2, y - R - th, 'center']]) {
        const b = [lx - 1, ly, lx + tw + 1, ly + th]; if (!fits(b) || (big && (b[0] < 2 || b[2] > w - 2))) continue;
        box.push(b); on.push(t); ctx.fillStyle = '#111'; text(T, al === 'left' ? lx : al === 'right' ? lx + tw : lx + tw / 2, ly, fs, al, 1); break;
      }
    });
  }
  function fit(pts) {
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), a = Math.min(...xs), b = Math.max(...xs), c = Math.min(...ys), d = Math.max(...ys);
    V.z = Math.max(.1, Math.min(2.2, (w - 130) / (b - a || 1), (h - 80) / (d - c || 1))); V.x = (a + b) / 2; V.y = (c + d) / 2; redraw();
  }

  // ---- touch, mouse and keyboard ----
  const zoom = (f, x = w / 2, y = h / 2) => { const z = Math.max(.12, Math.min(5, V.z * f)); V.x += (x - w / 2) * (1 / V.z - 1 / z); V.y += (y - h / 2) * (1 / V.z - 1 / z); V.z = z; redraw(); };
  const P = new Map(); let moved = 0;
  const loc = e => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); if (!P.size) moved = 0; P.set(e.pointerId, loc(e)); });
  cv.addEventListener('pointermove', e => {
    if (!P.has(e.pointerId)) return; const o = P.get(e.pointerId), n = loc(e);
    if (P.size === 1) { V.x -= (n[0] - o[0]) / V.z; V.y -= (n[1] - o[1]) / V.z; moved += Math.hypot(n[0] - o[0], n[1] - o[1]); }
    else { const q = [...P].find(([k]) => k !== e.pointerId)[1]; const d0 = Math.hypot(o[0] - q[0], o[1] - q[1]) || 1, d1 = Math.hypot(n[0] - q[0], n[1] - q[1]); V.x -= (n[0] - o[0]) / 2 / V.z; V.y -= (n[1] - o[1]) / 2 / V.z; zoom(d1 / d0, (n[0] + q[0]) / 2, (n[1] + q[1]) / 2); moved = 99; }
    P.set(e.pointerId, n); redraw();
  });
  const up = e => {
    const was = P.delete(e.pointerId); if (!was || e.type !== 'pointerup' || moved > 8 || P.size) return;
    const [x, y] = loc(e); let b = [1e9]; S.forEach((s, i) => { const q = X(s.c), d = Math.hypot(q[0] - x, q[1] - y) - s.half * V.z * .7; if (d < b[0]) b = [d, i]; });
    if (b[0] < 22) onTap(b[1]);
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .0016)), ...loc(e)); }, { passive: false });
  cv.addEventListener('keydown', e => { const m = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60] }[e.key]; if (m) { V.x += m[0] / V.z; V.y += m[1] / V.z; e.preventDefault(); redraw(); } else if (e.key === '+' || e.key === '=') zoom(1.4); else if (e.key === '-') zoom(1 / 1.4); });
  new ResizeObserver(() => { const b = cv.getBoundingClientRect(); w = b.width; h = b.height; dpr = Math.min(3, window.devicePixelRatio || 1); cv.width = w * dpr; cv.height = h * dpr; if (trip) { const t = trip; fit(t.legs.flatMap(l => l.pts).concat(t.A ? [t.A] : [], t.B ? [t.B] : [])); } draw(); }).observe(cv);
  return { project, zoom, setTrip, fold, setHQ: p => { hq = p; redraw(); }, setMe: p => { me = p; redraw(); }, select: i => { sel = i; redraw(); }, center: (p, z) => { V.x = p[0]; V.y = p[1]; if (z) V.z = z; redraw(); }, V };
}
