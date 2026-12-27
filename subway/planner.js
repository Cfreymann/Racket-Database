// Trip planner: schedule lookups and routing over the MTA timetable in data.json.
// Times are in 30-second units after midnight, New York time.
'use strict';
(function (root) {
const H = 120, DAY = 24 * H;
const rad = Math.PI / 180;
function meters(a, b, c, d) {
  const x = (d - b) * Math.cos((a + c) / 2 * rad), y = c - a;
  return Math.hypot(x, y) * 111195;
}
// street walking: the grid makes real walks about 25% longer than a straight line
const walkUnits = m => Math.ceil(m * 1.25 / 1.25 / 30) // 1.25 m/s;

function make(D) {
  const S = D.st, N = S.length;
  const pats = D.pat.map((p, id) => {
    const prof = p.p.map(([ride, dw]) => {
      const arr = [0], dep = [0]; let t = 0; const w = {};
      for (let i = 0; i < dw.length; i += 2) w[dw[i]] = dw[i + 1];
      ride.forEach((r, i) => { t += r; arr.push(t); t += w[i] || 0; dep.push(t); });
      return { arr, dep };
    });
    const svc = p.t.map(f => { const o = []; let a = 0; for (let i = 0; i < f.length; i += 2) o.push([a += f[i], f[i + 1]]); return o; });
    return { id, r: p.r, d: p.d, s: p.s, prof, svc };
  });
  const at = Array.from({ length: N }, () => []);
  pats.forEach(p => p.s.forEach((s, i) => at[s].push([p, i])));
  const xf = Array.from({ length: N }, () => []), same = new Array(N).fill(6);
  D.xf.forEach(([a, b, t]) => { if (a === b) same[a] = Math.ceil(t / 30); else xf[a].push([b, Math.ceil(t / 30)]); });

  // Staten Island Ferry: free, 25 min crossing, a boat every 15-30 min
  const id = {}; S.forEach((s, i) => id[s[0]] = i);
  const FERRY = 75, sg = id.S31, docks = [id['142'], id.R27, id['420']], docW = [4, 4, 14];
  docks.forEach((d, i) => { xf[d].push([sg, FERRY + docW[i]]); xf[sg].push([d, FERRY + docW[i]]); });
  const isFerry = (a, b) => (a === sg) !== (b === sg);

  // which timetable runs on a date: 0 weekday, 1 Saturday, 2 Sunday / holiday
  function service(y, m, d) {
    const k = '' + y + String(m).padStart(2, '0') + String(d).padStart(2, '0');
    if (k in D.exc) return D.exc[k];
    const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return w === 0 ? 2 : w === 6 ? 1 : 0;
  }
  // trips for a day also include yesterday's after-midnight trains and tomorrow's first ones
  function dayFor(y, m, d) {
    const sv = o => { const t = new Date(Date.UTC(y, m - 1, d + o)); return service(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); };
    const y0 = sv(-1), t0 = sv(0), n0 = sv(1);
    const key = '' + y0 + t0 + n0;
    if (dayFor.c[key]) return dayFor.c[key];
    const trips = pats.map(p => {
      const o = [];
      for (const [a, k] of p.svc[y0]) if (a + p.prof[k].arr.at(-1) >= DAY) o.push([a - DAY, k]);
      for (const x of p.svc[t0]) o.push(x);
      for (const [a, k] of p.svc[n0]) if (a < 6 * H) o.push([a + DAY, k]);
      return o.sort((x, y) => x[0] - y[0]);
    });
    return dayFor.c[key] = trips;
  }
  dayFor.c = {};

  // first trip of pattern p leaving its i-th stop at or after t
  function board(p, trips, i, t) {
    let lo = 0, hi = trips.length;
    const slack = p.slack || (p.slack = p.s.map((_, j) => { const v = p.prof.map(f => f.dep[j]); return [Math.min(...v), Math.max(...v)]; }));
    const [mn, mx] = slack[i];
    while (lo < hi) { const m = (lo + hi) >> 1; if (trips[m][0] + mx < t) lo = m + 1; else hi = m; }
    let best = null, bt = 1e9;
    for (; lo < trips.length && trips[lo][0] + mn < bt; lo++) {
      const v = trips[lo][0] + p.prof[trips[lo][1]].dep[i];
      if (v >= t && v < bt) { bt = v; best = trips[lo]; }
    }
    return best;
  }

  const near = (lat, lon) => S.map((s, i) => [i, meters(lat, lon, s[2], s[3])]).sort((a, b) => a[1] - b[1]);
  function access(pt) {
    if (pt.via) return pt.via.map(([s, min]) => [id[s], min * 2]);
    if (pt.st != null) return [[pt.st, 0], ...xf[pt.st]].map(([i, w]) => [i, w, isFerry(pt.st, i)]);
    const n = near(pt.lat, pt.lon), lim = Math.max(1300, n[0][1] * 1.6);
    const o = n.filter((x, k) => x[1] <= lim && k < 22).map(([i, m]) => [i, walkUnits(m)]);
    for (const [i, w] of o.slice()) for (const [j, v] of xf[i]) if (isFerry(i, j)) o.push([j, w + v, true]);
    return o;
  }

  // round-based search (RAPTOR): round k = best arrival using k trains
  function search(from, to, t0, trips, rounds) {
    const best = new Float64Array(N).fill(1e9), R = [];
    const first = { at: new Float64Array(N).fill(1e9), by: new Array(N) };
    for (const [i, w, f] of from) if (t0 + w < first.at[i]) { first.at[i] = t0 + w; first.by[i] = { walk: w, ferry: f }; }
    let mark = new Set(from.map(x => x[0])); R.push(first);
    const out = [];
    let bound = 1e9;
    for (let k = 1; k <= rounds && mark.size; k++) {
      const prev = R[k - 1], cur = { at: new Float64Array(N).fill(1e9), by: new Array(N) };
      const q = new Map();
      for (const s of mark) for (const [p, i] of at[s]) if (!q.has(p) || q.get(p) > i) q.set(p, i);
      const hit = new Set();
      for (const [p, i0] of q) {
        let tr = null, bi = -1; const T = trips[p.id];
        for (let i = i0; i < p.s.length; i++) {
          const s = p.s[i];
          if (tr) {
            const a = tr[0] + p.prof[tr[1]].arr[i];
            if (a < best[s] && a < bound && a < cur.at[s]) { cur.at[s] = a; best[s] = a; cur.by[s] = { p, tr, b: bi, e: i }; hit.add(s); }
          }
          if (prev.at[s] < 1e9) {
            const need = prev.at[s] + (prev.by[s] && prev.by[s].p ? same[s] : 0);
            if (!tr || need <= tr[0] + p.prof[tr[1]].dep[i]) {
              const n = board(p, T, i, need);
              if (n && (!tr || n[0] + p.prof[n[1]].dep[i] < tr[0] + p.prof[tr[1]].dep[i])) { tr = n; bi = i; }
            }
          }
        }
      }
      const ride = [...hit].map(s => [s, cur.at[s]]);
      for (const [s, a] of ride) for (const [o, w] of xf[s]) if (a + w < best[o]) { best[o] = cur.at[o] = a + w; cur.by[o] = { from: s, walk: w, ride: cur.by[s] }; hit.add(o); }
      R.push(cur); mark = hit;
      let e = null;
      for (const [s, w, f] of to) if (cur.at[s] < 1e9 && cur.at[s] + w < bound) { bound = cur.at[s] + w; e = [s, w, f]; }
      if (e) out.push(trace(R, k, e, t0));
    }
    return out;
  }
  function trace(R, k, [s, w, endFerry], t0) {
    const legs = []; let at = s, end = R[k].at[s] + w;
    let tail = w;
    for (; k > 0; k--) {
      let by = R[k].by[at];
      if (by.from != null) { legs.unshift({ kind: 'xfer', a: by.from, b: at, w: by.walk, ferry: isFerry(by.from, at) }); at = by.from; by = by.ride; }
      const { p, tr, b, e } = by, f = p.prof[tr[1]];
      legs.unshift({ kind: 'ride', p, b, e, dep: tr[0] + f.dep[b], arr: tr[0] + f.arr[e], r: p.r, tr });
      at = p.s[b];
    }
    // changing platforms without a train on the far side is really part of the walk out
    const f = R[0].by[at];
    if (legs.at(-1).kind === 'xfer' && !legs.at(-1).ferry) tail += legs.pop().w;
    const rides = legs.filter(l => l.kind === 'ride');
    const depart = rides[0].dep - f.walk;
    return { legs, rides, head: f.walk, tail, headFerry: !!f.ferry, tailFerry: !!endFerry, depart, arrive: end };
  }
  const cost = j => (j.arrive - j.depart) + (j.rides.length - 1) * 16 + (j.head + j.tail) * .5;
  const sig = j => j.rides.map(l => l.p.s[l.b] + '-' + l.p.s[l.e]).join('|');

  function plan(A, B, when, mode) {
    const trips = dayFor(when.y, when.m, when.d), from = access(A), to = access(B), pool = [];
    const add = js => js.forEach(j => pool.push(j));
    if (mode === 'arrive') {
      for (let t = when.t - 20; t > when.t - 4 * H && t > -2 * H; t -= 10) {
        add(search(from, to, t, trips, 4).filter(j => j.arrive <= when.t));
        if (pool.length > 14) break;
      }
    } else {
      let t = when.t;
      for (let k = 0; k < 4; k++) {
        const js = search(from, to, t, trips, 4); if (!js.length) break;
        add(js); t = Math.min(...js.map(j => j.depart)) + 1;
        if (t < when.t + k * 6) t = when.t + k * 6 + 1;
      }
    }
    // rank: time spent, a little extra for each change and for walking, and for waiting to start
    const score = j => cost(j) + (mode === 'arrive' ? (when.t - j.arrive) * .8 : (j.depart - when.t) * .8);
    pool.sort((a, b) => score(a) - score(b));
    const seen = new Set(), res = [];
    for (const j of pool) {
      const g = j.rides.map(l => l.r + l.p.d).join('|');
      if (seen.has(sig(j)) || seen.has(g)) continue;
      if (res.length && score(j) > score(res[0]) * 1.6 + 20) continue;
      seen.add(sig(j)); seen.add(g); res.push(j); if (res.length === 3) break;
    }
    res.forEach(j => j.rides.forEach(l => l.next = direct(l, trips)));
    return res;
  }
  // every train from the same platform area that also gets you to the same stop
  function direct(l, trips) {
    const a = l.p.s[l.b], b = l.p.s[l.e], out = [], base = l.arr - l.dep;
    for (const [p, i] of at[a]) {
      const e = p.s.indexOf(b, i + 1); if (e < 0 || p.d !== l.p.d) continue;
      for (const [s, k] of trips[p.id]) {
        const dep = s + p.prof[k].dep[i], arr = s + p.prof[k].arr[e];
        if (dep >= l.dep && dep < l.dep + 60 && arr - dep <= base + 12) out.push({ r: p.r, dep, arr, p });
      }
    }
    return out.sort((x, y) => x.dep - y.dep).slice(0, 5);
  }
  function departures(i, w) {
    const trips = dayFor(w.y, w.m, w.d), o = [];
    for (const [p, k] of at[i]) if (k < p.s.length - 1) for (const [s, f] of trips[p.id]) { const dep = s + p.prof[f].dep[k]; if (dep >= w.t && dep < w.t + 120) o.push({ r: p.r, p, i: k, dep }); }
    return o.sort((a, b) => a.dep - b.dep);
  }
  return { S, id, departures, plan, near, meters, walkUnits, service, H, DAY };
}
root.Planner = { make, meters };
if (typeof module !== 'undefined') module.exports = root.Planner;
})(typeof window !== 'undefined' ? window : globalThis);
