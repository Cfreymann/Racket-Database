// Search, location and directions.
'use strict';
(async () => {
const $ = i => document.getElementById(i), out = $('out');
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const store = { get(k) { try { return JSON.parse(localStorage.getItem('subway.' + k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem('subway.' + k, JSON.stringify(v)); } catch {} } };
let D;
try { const r = await fetch('data.json'); if (!r.ok) throw 0; D = await r.json(); }
catch { out.innerHTML = '<p>The subway timetable did not load. Check your connection, then reload the page.</p>'; return; }
const PL = Planner.make(D), S = PL.S, map = SubwayMap($('map'), D, showStation);

// Popular places. "via" ones need a bus or AirTrain after the subway: [station, extra minutes].
const PLACES = [
  ['Times Square', 40.7580, -73.9855], ['Central Park (south end)', 40.7661, -73.9774], ['Empire State Building', 40.7484, -73.9857],
  ['Statue of Liberty ferry (Battery Park)', 40.7033, -74.0147], ['9/11 Memorial', 40.7115, -74.0134], ['Brooklyn Bridge (Manhattan entrance)', 40.7127, -74.0043],
  ['Grand Central Terminal', 40.7527, -73.9772], ['Penn Station / Madison Square Garden', 40.7505, -73.9934], ['Metropolitan Museum of Art', 40.7794, -73.9632],
  ['American Museum of Natural History', 40.7813, -73.9740], ['Museum of Modern Art (MoMA)', 40.7614, -73.9776], ['Rockefeller Center', 40.7587, -73.9787],
  ['The High Line (14 St)', 40.7421, -74.0061], ['Chinatown', 40.7158, -73.9970], ['Wall Street / NY Stock Exchange', 40.7069, -74.0113], ['DUMBO', 40.7033, -73.9881],
  ['Coney Island', 40.5749, -73.9786], ['Yankee Stadium', 40.8296, -73.9262], ['Citi Field', 40.7571, -73.8458], ['Barclays Center', 40.6826, -73.9754],
  ['Bronx Zoo', 40.8536, -73.8740], ['Brooklyn Museum', 40.6712, -73.9636], ['Port Authority Bus Terminal', 40.7569, -73.9903], ['Hudson Yards / The Edge', 40.7538, -74.0010],
  ['One Dutch Hotel', 40.7093, -74.0077], ['Apollo Theater', 40.8100, -73.9500], ['Washington Square Park', 40.7308, -73.9973], ['Columbia University', 40.8075, -73.9626], ['Staten Island Ferry', 40.7013, -74.0132],
  ['JFK Airport', 40.6448, -73.7823, [['H03', 18], ['G06', 18]], 'Follow the signs to the AirTrain. It stops at every terminal and costs extra (about $8.50).', 'AirTrain'],
  ['LaGuardia Airport (LGA)', 40.7737, -73.8719, [['710', 20], ['G14', 20]], 'Follow the signs to the Q70 LaGuardia Link bus. It is free and stops at Terminals B and C.', 'Q70 bus'],
].map(([name, lat, lon, via, note, ride]) => ({ name, lat, lon, via, note, ride }));
const QUICK = ['Times Square', 'Central Park (south end)', 'Statue of Liberty ferry (Battery Park)', 'JFK Airport', 'LaGuardia Airport (LGA)', 'Coney Island'];

// ---------- New York clock ----------
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
function nyNow() { const p = Object.fromEntries(fmt.formatToParts(new Date()).map(x => [x.type, +x.value])); return { y: p.year, m: p.month, d: p.day, t: p.hour * 120 + p.minute * 2 }; }
const two = n => String(n).padStart(2, '0');
const clock = u => { let m = Math.floor(((u % 2880) + 2880) % 2880 / 2); const h = Math.floor(m / 60); return `${h % 12 || 12}:${two(m % 60)} ${h < 12 ? 'AM' : 'PM'}`; };
const mins = u => Math.max(1, Math.round(u / 2)), minT = u => { const m = mins(u); return m < 60 ? m + ' min' : `${Math.floor(m / 60)} hr ${m % 60} min`; };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const boroN = { M: 'Manhattan', X: 'The Bronx', B: 'Brooklyn', Q: 'Queens', S: 'Staten Island' };

function bul(r) { const [n, c] = D.routes[r], x = n.length > 1 && n.endsWith('X'); return `<span class="b${x ? ' x' : n.length > 1 ? ' w' : ''}" style="background:${c}${'NQRW'.includes(r) ? ';color:#111' : ''}" role="img" aria-label="${n} train"><i>${x ? n[0] : n}</i></span>`; }
const buls = l => `<span class="bs">${[...new Set(l)].map(bul).join('')}</span>`;
// the direction as New Yorkers and the platform signs put it
function dirName(p, i) {
  const here = S[p.s[i]][4], end = S[p.s.at(-1)][4], after = p.s.slice(i + 1).map(s => S[s][4]);
  if (p.r === 'SI') return p.d === 'S' ? 'Toward Tottenville' : 'Toward the ferry';
  if (here === 'M' && !['7', '7X', 'L', 'GS', 'J', 'Z'].includes(p.r)) return (p.d === 'N' ? 'Uptown' : 'Downtown') + (end !== 'M' ? ' & ' + boroN[end] : '');
  if (here !== 'M' && after.includes('M')) return 'Manhattan-bound';
  if (end !== here) return boroN[end].replace('The ', '') + '-bound';
  return '';
}
const headsign = p => S[p.s.at(-1)][1];

// ---------- pull tab: tap or swipe to drop the bottom part and see the whole map ----------
let tabInfo = 'Plan a trip';
function sheet(open) {
  document.body.classList.toggle('down', !open); $('tab').setAttribute('aria-expanded', open);
  $('tabtext').textContent = open ? 'Full map' : tabInfo;
}
{
  let y0 = null, swiped = false;
  $('tab').addEventListener('pointerdown', e => { y0 = e.clientY; swiped = false; $('tab').setPointerCapture(e.pointerId); });
  $('tab').addEventListener('pointermove', e => { if (y0 != null && Math.abs(e.clientY - y0) > 24) { sheet(e.clientY < y0); y0 = null; swiped = true; } });
  for (const t of ['pointerup', 'pointercancel']) $('tab').addEventListener(t, () => { y0 = null; });
  $('tab').onclick = () => { if (swiped) { swiped = false; return; } sheet(document.body.classList.contains('down')); };
}

// ---------- trip state ----------
// HQ: the hotel or home you keep going back to. Saved on this device only.
// A link ending in #hq-one-dutch-hotel sets it from the places list.
const slug = s => 'hq-' + s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
let hq = store.get('hq'), pickHQ = false;
const linkHQ = () => { const p = PLACES.find(p => slug(p.name) === location.hash.slice(1)); if (p) saveHQ(p); return p; };
function saveHQ(p) { hq = { name: p.name, lat: p.lat, lon: p.lon, st: p.st }; store.set('hq', hq); map.setHQ(map.project(hq.lat, hq.lon)); }
const T = { from: null, to: null }; let gps = null, field = null, results = [], seq = 0, trouble = '';
const isMe = x => x && x.me;
const walkLink = (a, b) => `https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${b.join(',')}${a ? '&origin=' + a.join(',') : ''}`;
function toast(t) { $('toast').textContent = t; $('toast').hidden = !t; clearTimeout(toast.t); if (t) toast.t = setTimeout(() => toast(''), 6000); }
function set(k, v) { T[k] = v; $(k).value = v ? v.name : ''; if (k === 'to' && v && !v.me) { store.set('recent', [v, ...(store.get('recent') || []).filter(x => x.name !== v.name)].slice(0, 5)); } }

// ---------- location ----------
const TO = $('to').placeholder;
let watching = null, wantCenter = false;
function locate(center) {
  wantCenter = center;
  if (gps && center) { if (gps.far) return toast('You are outside New York City, so your location is off this map.'); map.center(gps.xy, Math.max(map.V.z, 1.1)); return; }
  if (watching != null) return;
  if (!navigator.geolocation) { lost(); return; }
  watching = navigator.geolocation.watchPosition(p => {
    const { latitude: lat, longitude: lon } = p.coords, far = PL.near(lat, lon)[0][1] > 12000, first = !gps;
    gps = { lat, lon, far, xy: map.project(lat, lon) };
    trouble = far ? 'You look to be outside New York City. Choose where in the city you will start.' : '';
    map.setMe(far ? null : gps.xy);
    if (isMe(T.from)) { T.from.lat = lat; T.from.lon = lon; }
    if (first && !far) { if (!T.from && field !== 'from') set('from', { name: 'My location', me: true, lat, lon }); if (!$('reset').hidden) return; map.center(gps.xy, 1.1); go(); }
    else if (first) { fromHQ(); go(); }
    else if (wantCenter && !far) map.center(gps.xy, Math.max(map.V.z, 1.1));
    wantCenter = false;
  }, e => { if (e.code === 1 || !gps) { navigator.geolocation.clearWatch(watching); watching = null; lost(e); } }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 15000 });
}
const fromHQ = () => { if (hq && !T.from && field !== 'from' && !(T.to && T.to.name === hq.name)) set('from', { ...hq }); };
function lost(e) {
  fromHQ();
  trouble = e && e.code === 3 ? 'Your phone could not find its location. Type where you are starting from.' : 'This page cannot see your location. Allow it in your browser settings, or type where you are starting from.';
  if (wantCenter) toast(trouble); if (!field && !results.length) go();
}

// ---------- search ----------
const norm = s => s.toLowerCase().replace(/\bstreet\b/g, 'st').replace(/\bavenue\b/g, 'av').replace(/\bave\b/g, 'av').replace(/(\d+)(st|nd|rd|th)\b/g, '$1').replace(/[^a-z0-9]+/g, ' ').trim();
const stationPt = i => ({ name: /station$/i.test(S[i][1]) ? S[i][1] : S[i][1] + ' station', st: i, lat: S[i][2], lon: S[i][3] });
function local(q) {
  const n = norm(q).replace(/^1dutch/, '1 dutch'), w = n.split(' '); if (!n) return [];
  const hit = t => { const k = norm(t).replace(/^one /, n.startsWith('1') ? '1 ' : 'one '); return k.startsWith(n) ? 0 : w.every(x => (' ' + k).includes(' ' + x)) ? 1 : -1; };
  const pl = PLACES.map(p => [hit(p.name), p]).filter(x => x[0] >= 0).sort((a, b) => a[0] - b[0]).slice(0, 4).map(x => ({ pt: x[1], sub: x[1].via ? 'Subway, then ' + x[1].ride : 'Popular place' }));
  const st = S.map((s, i) => [hit(s[1]), i]).filter(x => x[0] >= 0).sort((a, b) => a[0] - b[0] || S[b[1]][7].length - S[a[1]][7].length).slice(0, 5).map(x => ({ pt: stationPt(x[1]), sub: 'Station, ' + boroN[S[x[1]][4]], rs: S[x[1]][7] }));
  return /^\d+ \S+ \S/.test(n) ? [...pl, ...st.slice(0, 2)] : [...pl, ...st];
}
async function getJSON(u) { const c = new AbortController(), t = setTimeout(() => c.abort(), 8000); try { const r = await fetch(u, { signal: c.signal }); if (!r.ok) throw Error(r.status); return await r.json(); } finally { clearTimeout(t); } }
const inNYC = (lat, lon) => lat > 40.48 && lat < 40.93 && lon > -74.27 && lon < -73.68;
// NYC's own address finder (every street address in the five boroughs)
async function addresses(q) {
  const j = await getJSON('https://geosearch.planninglabs.nyc/v2/autocomplete?size=6&text=' + encodeURIComponent(q));
  return (j.features || []).map(f => ({ pt: { name: f.properties.name.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/(\d)(St|Nd|Rd|Th)\b/g, (m, a, b) => a + b.toLowerCase()), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }, sub: [f.properties.borough, f.properties.postalcode].filter(Boolean).join(' ') || 'Address' })).filter(x => inNYC(x.pt.lat, x.pt.lon));
}
// OpenStreetMap, for restaurants, hotels and other names; only when asked for
async function places(q) {
  const j = await getJSON('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&bounded=1&viewbox=-74.27,40.93,-73.68,40.48&q=' + encodeURIComponent(q));
  return j.map(f => ({ pt: { name: (f.name || f.display_name.split(',')[0]), lat: +f.lat, lon: +f.lon }, sub: f.display_name.split(', ').slice(1, 4).join(', ') })).filter(x => inNYC(x.pt.lat, x.pt.lon));
}
let shown = [];
function list(items, foot = '') {
  shown = items;
  out.innerHTML = `<ul class="pick">${items.map((x, i) => `<li><button data-i="${i}"><span><b>${esc(x.pt.name)}</b><small>${esc(x.sub)}</small></span>${x.rs ? buls(x.rs) : ''}</button></li>`).join('')}</ul>${foot}`;
  out.querySelectorAll('[data-i]').forEach(b => b.onclick = () => choose(shown[b.dataset.i].pt));
  const m = $('more'); if (m) m.onclick = () => deep($(field || 'to').value);
}
const MORE = '<button id="more" class="back" type="button">Search hotels, shops and other places</button>';
async function suggest(k) {
  const q = $(k).value.trim(), id = ++seq, me = gps && !gps.far && k === 'from' ? [{ pt: { name: 'My location', me: true, lat: gps.lat, lon: gps.lon }, sub: 'Use where I am now' }] : [];
  if (hq && !pickHQ) me.push({ pt: hq, sub: 'Your HQ' });
  if (q.length < 2) return list([...me, ...(store.get('recent') || []).filter(x => !hq || x.name !== hq.name).map(pt => ({ pt, sub: 'Recent' })), ...PLACES.filter(p => QUICK.includes(p.name)).map(pt => ({ pt, sub: 'Popular place' }))].slice(0, 8));
  const l = [...me, ...local(q)]; list(l, '<p class="note">Looking up addresses&hellip;</p>' + MORE);
  await new Promise(r => setTimeout(r, 260)); if (id !== seq) return;
  try {
    const a = await addresses(q); if (id !== seq) return;
    list(/^\d/.test(q) ? [...me, ...a, ...local(q)] : [...l, ...a], (a.length || l.length ? '' : '<p>No address matches yet. Try a number and street, like 350 5 Av.</p>') + MORE);
  } catch { if (id === seq) list(l, '<p class="note">Address lookup is not reachable right now. Stations and popular places still work.</p>' + MORE); }
}
async function deep(q) {
  if (!q.trim()) return; const id = ++seq; list([], '<p class="note">Searching&hellip;</p>');
  const got = await Promise.allSettled([addresses(q), places(q)]); if (id !== seq) return;
  const a = got.flatMap(x => x.status === 'fulfilled' ? x.value : []), l = local(q);
  list(/^\d/.test(q) ? [...a, ...l] : [...l, ...(got[1].value || []), ...(got[0].value || [])].slice(0, 12), a.length + l.length ? '' : got.every(x => x.status === 'rejected') ? '<p>Address lookup is not reachable. Check your connection, or pick a station name.</p>' : `<p>Nothing in New York City matches &ldquo;${esc(q)}&rdquo;. Check the spelling, or try the street address.</p>`);
}
function choose(pt) {
  if (pickHQ) { pickHQ = false; seq++; field = null; saveHQ(pt); $('to').value = ''; $('to').placeholder = TO; $('to').blur(); map.center(map.project(pt.lat, pt.lon), 1.1); toast(pt.name + ' is now your HQ.'); go(); return; }
  const k = field || 'to'; seq++; set(k, { ...pt }); field = null; $(k).blur();
  if (k === 'to' && !T.from && gps && !gps.far) set('from', { name: 'My location', me: true, lat: gps.lat, lon: gps.lon });
  if (!T[k === 'to' ? 'from' : 'to']) { go(); $(k === 'to' ? 'from' : 'to').focus(); return; }
  go();
}
for (const k of ['from', 'to']) {
  $(k).addEventListener('focus', () => { if (k === 'from') { pickHQ = false; $('to').placeholder = TO; } field = k; if (isMe(T[k])) $(k).value = ''; $(k).select(); suggest(k); });
  $(k).addEventListener('input', () => { field = k; T[k] = null; suggest(k); });
  $(k).addEventListener('blur', () => setTimeout(() => { if (T[k] && field !== k) $(k).value = T[k].name; else if (T[k] && document.activeElement !== $(k)) $(k).value = T[k].name; }, 200));
}
$('form').addEventListener('submit', e => { e.preventDefault(); });
$('form').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('#from,#to')) { e.preventDefault(); const x = shown.find(s => norm(s.pt.name) === norm(e.target.value)); x ? choose(x.pt) : deep(e.target.value); } });
$('swap').onclick = () => { const a = T.from, b = T.to; set('from', b); T.to = a; $('to').value = a ? a.name : ''; field = null; go(); };
$('mode').onchange = () => { const m = $('mode').value, n = nyNow(); $('time').hidden = m === 'now'; if (m !== 'now' && !$('time').value) $('time').value = `${n.y}-${two(n.m)}-${two(n.d)}T${two(Math.floor(n.t / 120))}:${two(Math.floor(n.t % 120 / 2))}`; go(); };
$('time').onchange = () => go();
$('zin').onclick = () => map.zoom(1.5); $('zout').onclick = () => map.zoom(1 / 1.5); $('me').onclick = () => locate(true);
$('reset').onclick = () => { sheet(true); set('to', null); close(); if (gps && !gps.far) map.center(gps.xy, 1.1); go(); };

// ---------- live trains ----------
let timer = 0, run = 0;
const epoch = u => Date.now() / 1000 + (u - nyNow().t) * 30, nyClock = s => new Date(s * 1000).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
const away = s => { const m = Math.round((s - Date.now() / 1000) / 60); return m < 1 ? 'now' : m + ' min'; };
const sameDay = () => { const w = when(), n = nyNow(); return w.y === n.y && w.m === n.m && w.d === n.d; };
const soon = l => { const n = nyNow(); return sameDay() && l.dep > n.t - 40 && l.dep < n.t + 90; };
// live trains that make this ride, once you can be on the platform; null when live data is not available
async function liveFor(j, k) {
  const l = j.rides[k]; if (!soon(l)) return null;
  const a = l.p.s[l.b], b = l.p.s[l.e], prev = j.rides[k - 1], x = prev && j.legs[j.legs.indexOf(l) - 1];
  const ready = prev ? prev.arr + (x.kind === 'xfer' ? x.w : 0) : j.depart + j.head;
  try {
    const all = await Live.trips([...new Set([l.r, ...S[a][7], ...l.next.map(n => n.r)])]);
    return Live.leaving(all, S[a][0] + l.p.d, S[b][0] + l.p.d, Math.max(Date.now() / 1000, epoch(ready) - 30)).filter(t => t.arr - t.dep < (l.arr - l.dep) * 30 + 900).slice(0, 3);
  } catch { return null; }
}
const bulletText = t => esc(t).replace(/\[(\w+)\]/g, (m, r) => { const id = r === 'SIR' ? 'SI' : r; return D.routes[id] ? bul(id) : r; }).replace(/\n/g, '<br>');
async function refresh(j, id) {
  j.rides.forEach(async (l, k) => {
    const t = await liveFor(j, k), el = $('live' + k); if (id !== run || !el || !t) return;
    el.innerHTML = t.length ? `<span class="now">Live</span> ${t.map(x => `${bul(x.r)} <b>${away(x.dep)}</b> <time>${nyClock(x.dep)}</time>`).join(' ')}` : '<b class="warn">No live train is making this ride right now.</b> Service may be changed. Read the notices above, try another route, or ask a station worker.';
  });
  try {
    const al = await Live.alerts([...new Set(j.rides.flatMap(l => [l.r, map.fold(l.r)]))]), el = $('alerts'); if (id !== run || !el) return;
    const open = el.querySelector('details') ? el.querySelector('details').open : al.length < 3;
    el.innerHTML = al.length ? `<details class="al"${open ? ' open' : ''}><summary>${plural(al.length, 'service notice')} for these trains today</summary>${al.map(a => `<p>${bulletText(a.text)}</p>`).join('')}</details>` : '';
  } catch {}
}

// ---------- results ----------
function close() { clearInterval(timer); run++; document.body.classList.remove('trip', 'stn'); $('reset').hidden = true; map.setTrip(null); map.select(null); results = []; $('panel').scrollTop = 0; }
function when() {
  const m = $('mode').value, v = $('time').value.match(/(\d+)-(\d+)-(\d+)T(\d+):(\d+)/);
  return m === 'now' || !v ? nyNow() : { y: +v[1], m: +v[2], d: +v[3], t: v[4] * 120 + v[5] * 2 };
}
const pos = p => p.via || p.st != null ? null : map.project(p.lat, p.lon);
const HELP = `<details><summary>How to allow location for this site only</summary><p><b>iPhone, Safari:</b> tap the button at the left of the address bar, then Website Settings (it may be under the three dots), then Location, then Allow. Reload the page.</p><p><b>Chrome:</b> tap the icon at the left of the address bar, then Permissions, then Location, then Allow.</p><p>If it still fails on an iPhone, open Settings, Privacy &amp; Security, Location Services. Turn it on, and set your browser (Safari Websites or Chrome) to While Using the App.</p></details>`;
function home() {
  tabInfo = 'Plan a trip';
  out.innerHTML = `${hq ? `<button class="big" id="gohq">Back to HQ: ${esc(hq.name)}</button>` : ''}<button class="back" id="sethq">${hq ? 'Change HQ' : 'Set my HQ (hotel or home)'}</button>${gps || watching != null ? '' : '<button class="big alt" id="useme">Use my location</button>'}${trouble ? `<p class="note">${esc(trouble)}</p>${/cannot see/.test(trouble) ? HELP : ''}` : ''}<h2>Popular places</h2><div class="chips">${QUICK.map((q, i) => `<button data-q="${i}">${esc(q.replace(/ \(.*/, ''))}</button>`).join('')}</div>
  <p class="note">To ride, tap a contactless card or phone at the turnstile. One tap covers the whole trip, transfers included.</p>`;
  if ($('gohq')) $('gohq').onclick = () => { if (T.from && T.from.name === hq.name) set('from', gps && !gps.far ? { name: 'My location', me: true, lat: gps.lat, lon: gps.lon } : null); field = 'to'; choose({ ...hq }); };
  $('sethq').onclick = () => { pickHQ = true; $('to').placeholder = 'Hotel name or address'; $('to').value = ''; $('to').focus(); };
  if ($('useme')) $('useme').onclick = () => { locate(true); go(); };
  out.querySelectorAll('[data-q]').forEach(b => b.onclick = () => { field = 'to'; choose(PLACES.find(p => p.name === QUICK[b.dataset.q])); });
}
function go() {
  close(); tabInfo = T.to ? 'Routes to ' + T.to.name : 'Plan a trip'; if (document.body.classList.contains('down')) sheet(false); if (!T.from || !T.to) { home(); return; }
  const w = when(), mode = $('mode').value, A = T.from, B = T.to;
  const far = [A, B].find(p => p.st == null && !p.via && PL.near(p.lat, p.lon)[0][1] > 12000);
  if (far) { out.innerHTML = `<p>${esc(far.name)} is too far from any subway station. Choose a place inside New York City.</p>`; return; }
  const direct = PL.walkUnits(PL.meters(A.lat, A.lon, B.lat, B.lon));
  if (direct <= 1) { out.innerHTML = '<p>You are already there.</p>'; return; }
  results = PL.plan(A, B, w, mode);
  const k = '' + w.y + two(w.m) + two(w.d), stale = k < D.valid[0] || k > D.valid[1];
  const best = results[0], walkWins = !B.via && direct <= 50 && (!best || direct <= best.arrive - best.depart + 10);
  const walk = walkWins ? `<p><b>It is close enough to walk: about ${minT(direct)}.</b><br><a class="lnk" href="${walkLink(isMe(A) ? null : [A.lat, A.lon], [B.lat, B.lon])}" target="_blank" rel="noopener">Open walking directions</a></p>` : '';
  if (!best) { out.innerHTML = walk || '<p>No subway trip found at that time. Try another time or a nearby address.</p>'; return; }
  const fast = results.reduce((a, b) => b.arrive < a.arrive ? b : a), few = Math.min(...results.map(j => j.rides.length));
  out.innerHTML = `${walk}<div class="opts">${results.map((j, i) => `<button data-j="${i}"><span class="min">${mins(j.arrive - j.depart)} <small>min</small></span><span>${tripBuls(j)}</span>${i === 0 ? '<span class="tag">Best choice</span>' : j === fast ? '<span class="tag">Arrives first</span>' : j.rides.length === few && results[0].rides.length > few ? '<span class="tag">Fewest changes</span>' : '<span></span>'}<span class="sub" style="grid-column:1/-1">${esc(changes(j))}. Leave ${clock(j.depart)}, arrive ${clock(j.arrive)}. ${esc('Starts at ' + S[j.rides[0].p.s[j.rides[0].b]][1])}</span></button>`).join('')}</div>
  <p class="note">${stale ? 'This date is outside the timetable saved in the app, so times may be wrong. ' : ''}Times are from the MTA timetable, not live trains. Open a route to see live arrivals. Check <a href="https://www.mta.info" target="_blank" rel="noopener">mta.info</a> for delays, most of all on weekends and late at night.</p>`;
  out.querySelectorAll('[data-j]').forEach(b => b.onclick = () => show(results[b.dataset.j]));
  const id = run;
  results.forEach(async (j, i) => {
    const l = await Promise.all(j.rides.map((_, k) => liveFor(j, k))); if (id !== run || !l.some(t => t && !t.length)) return;
    const b = out.querySelector(`[data-j="${i}"]`), t = b && b.querySelector('.tag'); if (!b) return; if (t) t.remove();
    b.insertAdjacentHTML('beforeend', '<span class="sub warn" style="grid-column:1/-1">Live data shows no train making this trip now. Another route may be safer.</span>');
  });
}
const tripBuls = j => `<span class="bs">${j.rides.map(l => bul(l.r)).join('<span aria-hidden="true">&rsaquo;</span>')}</span>`;
const changes = j => { const f = j.headFerry || j.tailFerry || j.legs.some(l => l.ferry); return (j.rides.length === 1 ? 'No transfers' : plural(j.rides.length - 1, 'transfer')) + (f ? ', plus the free ferry' : ''); };

function show(j) {
  const A = T.from, B = T.to, li = [];
  const step = (cls, html, c) => li.push(`<li class="${cls}"${c ? ` style="--c:${c}"` : ''}><span class="dot"></span>${html}</li>`);
  const st = i => S[i][1], stn = i => /station$/i.test(st(i)) ? st(i) : st(i) + ' station', R = j.rides, s0 = R[0].p.s[R[0].b], s1 = R.at(-1).p.s[R.at(-1).e];
  const ferry = '<h3>Take the Staten Island Ferry</h3><p>Follow the signs to the boat. It is free, crosses in 25 minutes and leaves every 15 to 30 minutes. This plan allows time to wait.</p>';
  if (j.headFerry) step('walk', `<h3>Go to the ferry terminal</h3><p><time>Leave ${clock(j.depart)}</time></p>${ferry}`);
  else if (A.via) step('walk', `<h3>Take the ${esc(A.ride)} to ${esc(stn(s0))}</h3><p>About ${minT(j.head)}. <time>Leave ${clock(j.depart)}</time></p>`);
  else if (A.st === s0) step('walk', `<h3>Start at ${esc(stn(s0))}</h3>`);
  else step('walk', `<h3>Walk to ${esc(stn(s0))}</h3><p>About ${minT(j.head)}. <time>Leave ${clock(j.depart)}</time></p><p><a class="lnk" href="${walkLink(isMe(A) ? null : [A.lat, A.lon], [S[s0][2], S[s0][3]])}" target="_blank" rel="noopener">Street directions to the station</a></p>`);
  let last = null;
  j.legs.forEach(l => {
    if (l.kind === 'xfer') { last = l; if (l.ferry) step('walk', ferry); return; }
    const a = l.p.s[l.b], b = l.p.s[l.e], dir = dirName(l.p, l.b), n = l.e - l.b, also = [...new Set(l.next.map(x => x.r))].filter(r => r !== l.r), c = D.routes[l.r][1], prev = R[R.indexOf(l) - 1];
    const ends = [...new Set(l.next.filter(x => x.r === l.r).map(x => headsign(x.p)))];
    const head = !prev || (last && last.ferry) ? 'Take this train' : `Change trains${last ? ` and follow the signs to ${last.a !== a && st(last.a) !== st(a) ? esc(st(a)) : 'this train'}` : ' at the same station'}`;
    const mid = l.p.s.slice(l.b + 1, l.e);
    step('ride', `<h3>${head}</h3><div class="sign">${buls([l.r, ...also])}<span>${esc(dir || 'Toward ' + headsign(l.p))}</span></div>
      ${prev && last && !last.ferry ? `<p>About ${minT(last.w)} on foot inside the station. Stay past the turnstiles, no new fare.</p>` : ''}
      <p>${also.length ? 'Any of these trains works. ' : ''}The front of the ${D.routes[l.r][0]} says ${esc(ends.slice(0, 2).join(' or ') || headsign(l.p))}.</p>
      <p id="live${R.indexOf(l)}"><time>${l.next.slice(0, 3).map(x => (also.length ? D.routes[x.r][0] + ' ' : '') + clock(x.dep)).join(', ')}</time></p>
      <p class="off">Ride ${plural(n, 'stop')}${also.length ? ' on the ' + D.routes[l.r][0] : ''} (${minT(l.arr - l.dep)}). Get off at ${esc(st(b))}.</p>
      ${mid.length ? `<details><summary>${mid.length === 1 ? 'The stop before it' : 'Stops along the way'}</summary><ol>${mid.map((s, i) => `<li>${esc(st(s))}${i === mid.length - 1 && mid.length > 1 ? ' (get ready, yours is next)' : ''}</li>`).join('')}</ol></details>` : ''}`, c);
    last = null;
  });
  if (j.tailFerry) step('walk', ferry);
  if (B.via) step('walk', `<h3>Take the ${esc(B.ride)}</h3><p>${esc(B.note)} Allow about ${minT(j.tail)}.</p>`);
  else if (B.st == null) step('walk', `<h3>Walk to ${esc(B.name)}</h3><p>About ${minT(j.tail)}.</p><p><a class="lnk" href="${walkLink([S[s1][2], S[s1][3]], [B.lat, B.lon])}" target="_blank" rel="noopener">Street directions from the station</a></p>`);
  step('end', `<h3>Arrive at ${esc(B.name)}</h3><p><time>${clock(j.arrive)}</time></p>`);
  tabInfo = `${minT(j.arrive - j.depart)}, arrive ${clock(j.arrive)}`; sheet(true);
  document.body.classList.add('trip'); $('reset').hidden = false;
  out.innerHTML = `<button class="back" id="back">&lsaquo; All routes</button><div class="sum"><strong>${minT(j.arrive - j.depart)}</strong><p>${esc(changes(j))}<br>Arrive ${clock(j.arrive)}</p></div><div id="alerts"></div><ol class="steps">${li.join('')}</ol><p class="note">Times marked Live come from the MTA and refresh every 30 seconds. The rest are from the timetable.</p>`;
  $('back').onclick = () => go(); $('panel').scrollTop = 0;
  map.setTrip(j, pos(A), pos(B));
  clearInterval(timer); const id = ++run; refresh(j, id); timer = setInterval(() => { if (!document.hidden) refresh(j, id); }, 30000);
}

// ---------- tapping a station ----------
function showStation(i) {
  if (document.body.classList.contains('trip')) return;
  const n = nyNow(), pt = stationPt(i); map.select(i); tabInfo = S[i][1]; sheet(true); document.body.classList.add('stn'); $('reset').hidden = true; field = null; seq++; clearInterval(timer); const id = ++run;
  const dep = PL.departures(i, n), groups = {};
  dep.forEach(x => { const k = x.r + x.p.d, g = groups[k] || (groups[k] = { ...x, t: [], heads: new Set() }); if (g.t.length < 3) { g.t.push(x.dep); g.heads.add(headsign(x.p)); } });
  const g = Object.values(groups).sort((a, b) => a.r < b.r ? -1 : a.r > b.r ? 1 : a.p.d < b.p.d ? -1 : 1);
  out.innerHTML = `<button class="back" id="back">&lsaquo; Back</button><h2>${esc(S[i][1])} ${buls(S[i][7])}</h2><div class="two"><button class="big" id="sto">Go here</button><button class="big alt" id="sfrom">Start here</button></div>
  <div id="deps">${g.map(x => `<div class="dep">${bul(x.r)}<span>${esc(dirName(x.p, x.i) || 'Toward ' + headsign(x.p))}<br><small class="note">to ${esc([...x.heads].join(' / '))}</small></span><span>${x.t.slice(0, 2).map(t => mins(t - n.t)).join(', ')} min</span></div>`).join('') || '<p>No trains in the next hour.</p>'}</div><p class="note" id="src">From the timetable, not live.</p>`;
  $('back').onclick = () => go(); $('sto').onclick = () => { field = 'to'; choose(pt); }; $('sfrom').onclick = () => { field = 'from'; choose(pt); }; $('panel').scrollTop = 0;
  const live = async () => {
    try {
      const all = await Live.trips(S[i][7]), rows = {}; if (id !== run) return;
      for (const d of 'NS') for (const t of Live.leaving(all, S[i][0] + d, null, Date.now() / 1000)) {
        const p = { r: t.r, d, s: t.ids.map(x => PL.id[x.slice(0, -1)]).filter(x => x != null) }; if (!D.routes[t.r] || p.s.length < 2) continue;
        const w = rows[t.r + d] || (rows[t.r + d] = { p, t: [], heads: new Set() }); if (w.t.length < 3) { w.t.push(t.dep); w.heads.add(headsign(p)); }
      }
      const l = Object.keys(rows).sort().map(k => rows[k]); if (!l.length) return;
      $('deps').innerHTML = l.map(x => `<div class="dep">${bul(x.p.r)}<span>${esc(dirName(x.p, 0) || 'Toward ' + headsign(x.p))}<br><small class="note">to ${esc([...x.heads].join(' / '))}</small></span><span><b>${x.t.map(away).join(', ')}</b></span></div>`).join('');
      $('src').innerHTML = '<span class="now">Live</span> From the MTA, refreshed every 30 seconds.';
    } catch {}
  };
  live(); timer = setInterval(() => { if (!document.hidden) live(); }, 30000);
}

map.center(map.project(40.7527, -73.9790), innerWidth < 820 ? .8 : .75);
if (hq) map.setHQ(map.project(hq.lat, hq.lon));
if (linkHQ() || hq) map.center(map.project(hq.lat, hq.lon), 1);
addEventListener('hashchange', () => { if (linkHQ()) go(); });
locate(false); home();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
window.__app = { T, map, PL, set, go, show, get results() { return results; }, choose, PLACES };
})();
