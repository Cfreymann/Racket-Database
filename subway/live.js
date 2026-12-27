// Live trains and service alerts from the MTA's public feeds (no key needed).
'use strict';
const Live = (() => {
  const BASE = 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/';
  const FEED = {}; Object.entries({ 'nyct%2Fgtfs-ace': 'A C E H', 'nyct%2Fgtfs-bdfm': 'B D F FX M FS', 'nyct%2Fgtfs-g': 'G', 'nyct%2Fgtfs-jz': 'J Z', 'nyct%2Fgtfs-nqrw': 'N Q R W', 'nyct%2Fgtfs-l': 'L', 'nyct%2Fgtfs': '1 2 3 4 5 6 6X 7 7X GS', 'nyct%2Fgtfs-si': 'SI' })
    .forEach(([f, rs]) => rs.split(' ').forEach(r => FEED[r] = f));
  const txt = new TextDecoder();
  // minimal protobuf reader: calls on(field, value) where value is a number or a byte range
  function read(b, i, end, on) {
    const vi = () => { let v = 0, m = 1, c; do { c = b[i++]; v += (c & 127) * m; m *= 128; } while (c > 127); return v; };
    while (i < end) {
      const k = vi(), f = Math.floor(k / 8), t = k & 7;
      if (t === 0) on(f, vi()); else if (t === 2) { const n = vi(); on(f, [i, i + n]); i += n; } else if (t === 5) i += 4; else if (t === 1) i += 8; else throw Error('feed');
    }
  }
  function parse(b) {
    const out = []; let stamp = 0;
    const str = v => txt.decode(b.subarray(v[0], v[1])), sub = (v, on) => read(b, v[0], v[1], on);
    read(b, 0, b.length, (f, v) => {
      if (f === 1) return sub(v, (g, x) => { if (g === 3) stamp = x; });
      if (f !== 2) return;
      sub(v, (g, tu) => {
        if (g !== 3) return; const t = { r: '', s: [] };
        sub(tu, (h, x) => {
          if (h === 1) sub(x, (k, y) => { if (k === 5) t.r = str(y); });
          if (h === 2) { const s = [null, 0, 0]; sub(x, (k, y) => { if (k === 4) s[0] = str(y); if (k === 2 || k === 3) sub(y, (q, z) => { if (q === 2) s[k - 1] = z; }); }); if (s[0]) t.s.push([s[0], s[1] || s[2], s[2] || s[1]]); }
        });
        if (t.r === 'SS') t.r = 'SI'; if (t.s.length) out.push(t);
      });
    });
    return { stamp, trips: out };
  }
  const cache = {};
  function get(path, use) {
    const c = cache[path]; if (c && Date.now() - c.t < 25000) return c.p;
    const p = (async () => { const a = new AbortController(), k = setTimeout(() => a.abort(), 9000); try { const r = await fetch(BASE + path, { signal: a.signal }); if (!r.ok) throw Error(r.status); return await use(r); } finally { clearTimeout(k); } })();
    cache[path] = { t: Date.now(), p }; p.catch(() => delete cache[path]); return p;
  }
  // all live trips for some routes; rejects if any feed is missing or older than five minutes
  async function trips(routes) {
    const fs = [...new Set(routes.map(r => FEED[r]).filter(Boolean))];
    const got = await Promise.all(fs.map(f => get(f, async r => parse(new Uint8Array(await r.arrayBuffer())))));
    if (got.some(g => Math.abs(Date.now() / 1000 - g.stamp) > 300)) throw Error('old');
    return got.flatMap(g => g.trips);
  }
  // trains leaving stop a (and reaching b, if given) from now on; times are epoch seconds
  function leaving(all, a, b, after) {
    return all.map(t => {
      const i = t.s.findIndex(s => s[0] === a); if (i < 0 || i === t.s.length - 1) return null;
      const e = b ? t.s.findIndex((s, k) => k > i && s[0] === b) : t.s.length - 1; if (e < 0) return null;
      return { r: t.r, dep: t.s[i][2], arr: t.s[e][1], end: t.s.at(-1)[0], ids: t.s.slice(i).map(s => s[0]) };
    }).filter(x => x && x.dep >= after).sort((x, y) => x.dep - y.dep);
  }
  async function alerts(routes) {
    const j = await get('camsys%2Fsubway-alerts.json', r => r.json()), now = Date.now() / 1000, out = [];
    for (const { alert: a } of j.entity || []) {
      if (!a || !(a.active_period || []).some(p => (p.start || 0) <= now && (!p.end || p.end > now))) continue;
      const rs = [...new Set((a.informed_entity || []).map(e => e.route_id).filter(r => routes.includes(r)))]; if (!rs.length) continue;
      const t = ((a.header_text || {}).translation || []).find(x => x.language === 'en'); if (t && t.text) out.push({ rs, text: t.text });
    }
    return out;
  }
  return { trips, leaving, alerts, parse };
})();
if (typeof module !== 'undefined') module.exports = Live;
