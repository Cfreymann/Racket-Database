"""Builds data.json for the subway app from the MTA's public GTFS feed.

  pip install numpy scipy shapely pyproj pyshp
  python build_data.py <unzipped gtfs dir> <nybb shapefile (.shp)> <output data.json>

GTFS:  https://rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip
nybb:  NYC borough boundaries (clipped to the shoreline), EPSG:2263
"""
import csv, sys, json, math, collections
import numpy as np, shapefile
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import spsolve
from shapely.geometry import shape, Point
from pyproj import Transformer

G, NYBB, OUT = sys.argv[1:4]
rd = lambda f: list(csv.DictReader(open(f'{G}/{f}.txt', encoding='utf-8-sig')))
sec = lambda t: sum(int(x) * k for x, k in zip(t.split(':'), (3600, 60, 1)))
FOLD = {'FX': 'F', '6X': '6', '7X': '7'}

# ---------- stations ----------
stops = {r['stop_id']: r for r in rd('stops')}
par = {i: (r['parent_station'] or i) for i, r in stops.items()}
stt = collections.defaultdict(list)
for r in rd('stop_times'):
    stt[r['trip_id']].append((int(r['stop_sequence']), r['stop_id'], sec(r['arrival_time']), sec(r['departure_time'])))
trips = {r['trip_id']: r for r in rd('trips')}
served = {par[x[1]] for l in stt.values() for x in l}
ids = sorted(i for i, r in stops.items() if r['location_type'] == '1' and i in served)
ix = {s: k for k, s in enumerate(ids)}
ll = np.array([[float(stops[i]['stop_lat']), float(stops[i]['stop_lon'])] for i in ids])
to_ft = Transformer.from_crs(4326, 2263, always_xy=True)
to_ll = Transformer.from_crs(2263, 4326, always_xy=True)
boros = {r.record['BoroName']: shape(r.shape.__geo_interface__) for r in shapefile.Reader(NYBB).shapeRecords()}
ft = np.array([to_ft.transform(lo, la) for la, lo in ll])
CODE = {'Manhattan': 'M', 'Bronx': 'X', 'Brooklyn': 'B', 'Queens': 'Q', 'Staten Island': 'S'}
boro = [CODE[min(boros, key=lambda b: boros[b].distance(Point(p)))] for p in ft]

# ---------- timetable: one record per stopping pattern ----------
pats = {}
for t, l in stt.items():
    l.sort(); tr = trips[t]
    key = (tr['route_id'], l[0][1][-1], tuple(ix[par[x[1]]] for x in l))
    p = pats.setdefault(key, {'prof': {}, 'S': {'Weekday': [], 'Saturday': [], 'Sunday': []}})
    # units of 30 s; each stop has [ride from previous departure, dwell]
    u = lambda v: int(round(v / 30))
    prof, prev = [], u(l[0][3])
    dw = []
    for x in l[1:]:
        prof.append(u(x[2]) - prev); dw.append(u(x[3]) - u(x[2])); prev = u(x[3])
    k = p['prof'].setdefault((tuple(prof), tuple(dw)), len(p['prof']))
    p['S'][tr['service_id']].append((u(l[0][3]), k))
patterns = []
for (r, d, s), p in sorted(pats.items()):
    svc = []
    for name in ('Weekday', 'Saturday', 'Sunday'):
        flat, last = [], 0
        for a, k in sorted(p['S'][name]): flat += [a - last, k]; last = a
        svc.append(flat)
    prof = [[list(a), [v for i, w in enumerate(b) if w for v in (i, w)]] for a, b in p['prof']]
    patterns.append({'r': r, 'd': d, 's': list(s), 'p': prof, 't': svc})

xfer = {}
for r in rd('transfers'):
    a, b = r['from_stop_id'], r['to_stop_id']
    if a in ix and b in ix: xfer[ix[a], ix[b]] = int(r['min_transfer_time'] or 180)

# ---------- which lines to draw where (typical weekday daytime service) ----------
def dist(a, b): return float(np.hypot(*(ft[a] - ft[b])))
use = collections.defaultdict(collections.Counter); tot = collections.Counter(); sto = collections.defaultdict(collections.Counter)
for (r, d, s), p in pats.items():
    r = FOLD.get(r, r)
    if r == 'Z': r = 'J'
    n = sum(1 for a, _ in p['S']['Weekday'] if 6 * 120 <= a <= 21 * 120)
    tot[r] += n
    for a, b in zip(s, s[1:]): use[r][min(a, b), max(a, b)] += n
    for a in s: sto[r][a] += n
raw = {r: {e for e, n in c.items() if n >= max(3, tot[r] * .06)} for r, c in use.items()}
rstop = {r: {a for a, n in c.items() if n >= max(3, tot[r] * .06)} for r, c in sto.items()}
alle = sorted({e for v in raw.values() for e in v}, key=lambda e: dist(*e))
adj = collections.defaultdict(dict); expand = {}
import heapq
def path(a, b, lim):
    q, best = [(0, a, (a,))], {}
    while q:
        d, n, p = heapq.heappop(q)
        if n == b: return p
        if best.get(n, 1e18) <= d: continue
        best[n] = d
        for m, w in adj[n].items():
            if d + w + dist(m, b) <= lim: heapq.heappush(q, (d + w, m, p + (m,)))
for a, b in alle:                       # express hops follow the local stations they pass
    d = dist(a, b); p = path(a, b, d * (1.45 if raw['6'] >= {(a, b)} else 1.13) + 300) if d > 1500 else None
    if p and len(p) > 2: expand[a, b] = p
    else: adj[a][b] = adj[b][a] = d
prim = sorted({(min(a, b), max(a, b)) for a in adj for b in adj[a]})
on = collections.defaultdict(set)
for r, es in raw.items():
    for e in es:
        p = expand.get(e, e)
        for a, b in zip(p, p[1:]): on[min(a, b), max(a, b)].add(r)
print(len(ids), 'stations', len(prim), 'segments', len(patterns), 'patterns')
nm = lambda i: stops[ids[i]]['stop_name']
for a, b in prim:
    if dist(a, b) > 7000: print('  long hop', nm(a), '-', nm(b), sorted(on[a, b]))

ORDER = ['7', 'A', 'C', 'E', 'B', 'D', 'F', 'M', 'G', 'L', 'J', 'N', 'Q', 'R', 'W', '1', '2', '3', '4', '5', '6', 'GS', 'FS', 'H', 'SI']
width = {e: len(on[e]) for e in prim}

# ---------- diagram layout ----------
# 1. turn the city so Manhattan's avenues run straight up, 2. widen the crowded core,
# 3. pull every segment to the nearest 45 degree direction.
GX = 2.2; TH = math.radians(29); C0 = np.array([988000., 212000.])
def rot(p):
    q = (np.asarray(p, float) - C0) / 1000.0
    return np.stack([q[..., 0] * math.cos(TH) - q[..., 1] * math.sin(TH), -(q[..., 0] * math.sin(TH) + q[..., 1] * math.cos(TH))], -1)
def stretch(v, c, w, g):                # integral of 1 + g*exp(-((v-c)/w)^2)
    from scipy.special import erf
    return v + g * w * math.sqrt(math.pi) / 2 * erf((v - c) / w)
def warp(p):
    p = np.asarray(p, float); q = rot(p)
    o = np.stack([stretch(q[..., 0], MX, 8, GX) * 19, stretch(q[..., 1], MY, 22, .6) * 19], -1)
    si = (p[..., 0] < 970500) & (p[..., 1] < 178000)     # Staten Island is drawn at half size, like the real diagram
    return np.where(si[..., None], SI0 + np.array([-60., -40.]) + (q - rot(SIP)) * 19 * .5, o)
core = rot(ft[[i for i in range(len(ids)) if boro[i] == 'M' and 40.70 < ll[i][0] < 40.80]])
MX, MY = core[:, 0].mean(), core[:, 1].mean() + 4
SIP = np.array(to_ft.transform(-74.0736, 40.6437)); q0 = rot(SIP)
SI0 = np.array([stretch(q0[0], MX, 8, GX) * 19, stretch(q0[1], MY, 22, .6) * 19])
P0 = warp(ft); P = P0.copy(); N = len(ids)
E = np.array(prim); W = np.array([width[e] for e in prim])
links = sorted({(min(a, b), max(a, b)) for a, b in xfer if a != b})
deg = collections.defaultdict(list)
for k, (a, b) in enumerate(prim): deg[a].append(k); deg[b].append(k)
nw = np.array([max([W[k] for k in deg[i]] or [1]) for i in range(N)])
AW = .16; SP = 5.2                                # gap between neighbouring lines
def target_len(d0): return np.clip(24 + 6.6 * np.sqrt(d0), 34, 200)
L0 = np.hypot(*(P0[E[:, 0]] - P0[E[:, 1]]).T)
Lt = target_len(L0); Lt[[boro[a] == 'S' for a, b in prim]] *= .72
T0 = rot(ft[E[:, 1]]) - rot(ft[E[:, 0]]); ANG0 = np.arctan2(T0[:, 1], T0[:, 0])
for it in range(260):
    ph = min(1, max(0, it - 40) / 100); wide, sw = .75, .6
    rows, cols, vals, rhs = [], [], [], [[], []]; m = 0
    def eq(terms, val, w):
        global m
        for i, c in terms: rows.append(m); cols.append(i); vals.append(c * w)
        rhs[0].append(val[0] * w); rhs[1].append(val[1] * w); m += 1
    D = P[E[:, 1]] - P[E[:, 0]]; ang = np.arctan2(D[:, 1], D[:, 0])
    ang = np.arctan2(np.sin(ang) + np.sin(ANG0), np.cos(ang) + np.cos(ANG0))   # stay honest to the true compass direction
    for k, (a, b) in enumerate(prim):
        # take the direction from this segment and its straight-on neighbours, so runs stay straight
        sx = sy = 0
        for n in (a, b):
            for j in deg[n]:
                if j != k and len(deg[n]) <= 6 and on[prim[j]] & on[a, b]:
                    t = ang[j] if (np.cos(ang[j] - ang[k]) > 0) else ang[j] + math.pi
                    if np.cos(t - ang[k]) > wide: sx += np.cos(t) * sw; sy += np.sin(t) * sw
        t = math.atan2(sy + math.sin(ang[k]), sx + math.cos(ang[k]))
        s = round(t / (math.pi / 4)) * math.pi / 4
        t = t + ph * math.atan2(math.sin(s - t), math.cos(s - t))
        eq([(b, 1), (a, -1)], (math.cos(t) * Lt[k], math.sin(t) * Lt[k]), 1.0 + 1.2 * ph)
    for i in range(N): eq([(i, 1)], P0[i], AW)
    for a, b in links:                  # stations joined by a passage: close, never on top of each other
        v = P[b] - P[a]; d = np.hypot(*v) or 1
        if d < .5: v = np.array([1., .3]); d = 1
        need = (nw[a] + nw[b]) / 2 * SP + 9
        eq([(b, 1), (a, -1)], v / d * min(max(d, need), need * 1.7), .8)
    # keep stations off lines they are not on
    A, B = P[E[:, 0]], P[E[:, 1]]; AB = B - A; q = (AB ** 2).sum(1)
    for i in range(N):
        u = np.clip(((P[i] - A) * AB).sum(1) / q, 0, 1); near = A + AB * u[:, None]; v = P[i] - near; d = np.hypot(v[:, 0], v[:, 1])
        need = (nw[i] + W) / 2 * SP + 13
        for k in np.where(d < need)[0]:
            a, b = prim[k]
            if i in (a, b) or d[k] < 1e-6: continue
            if any(prim[j] == (min(i, x), max(i, x)) for x in (a, b) for j in deg[i]) and .02 > u[k] or u[k] > .98 and b in [y for j in deg[i] for y in prim[j]] or u[k] < .02 and a in [y for j in deg[i] for y in prim[j]]: continue
            g = v[k] / d[k] * need[k]
            eq([(i, 1), (a, -(1 - u[k])), (b, -u[k])], g, 1.1)
    M = coo_matrix((vals, (rows, cols)), (m, N)).tocsr(); MtM = (M.T @ M).tocsc()
    new = np.stack([spsolve(MtM, M.T @ np.array(rhs[c])) for c in (0, 1)], 1)
    P = P + (new - P) * .6
D = P[E[:, 1]] - P[E[:, 0]]; a = np.degrees(np.arctan2(D[:, 1], D[:, 0])); off = np.abs((a + 22.5) % 45 - 22.5)
print('median angle error %.1f, 90th pct %.1f' % (np.median(off), np.percentile(off, 90)))

# ---------- shoreline and parks follow the same distortion ----------
disp = P - P0
def bend(xy):
    b = warp(np.atleast_2d(xy)); out = np.empty_like(b)
    for k, p in enumerate(b):
        w = 1 / (((P0 - p) ** 2).sum(1) + 900) ** 1.6
        out[k] = p + (disp * w[:, None]).sum(0) / w.sum()
    return out
def dens(c, step=900):
    o = []
    for p, q in zip(c, c[1:]):
        n = max(1, int(math.hypot(q[0] - p[0], q[1] - p[1]) // step)); o += [(p[0] + (q[0] - p[0]) * i / n, p[1] + (q[1] - p[1]) * i / n) for i in range(n)]
    return o
from shapely.geometry import Polygon
from shapely.ops import unary_union
def tidy(b):                            # smooth off the piers, and keep every station and line on dry land
    g = unary_union([Polygon(bend(dens(list(pg.exterior.coords)))).buffer(0) for pg in b.geoms if pg.area > 6e6])
    return g.buffer(-7).buffer(14).buffer(-7)
rail = {c: unary_union([Point(P[i]).buffer(30) for i in range(N) if boro[i] == c] +
        [Polygon([P[a], P[b], P[b] + .1]).buffer(26) for a, b in prim if boro[a] == boro[b] == c and L0[prim.index((a, b))] < 260]) for c in CODE.values()}
land = []
g = {c: tidy(b) for b, c in ((boros[n], c) for n, c in CODE.items())}
g = {c: v.union(rail[c]) for c, v in g.items()}
for c in 'XQBSM':                       # water stays between Manhattan and its neighbours
    v = g[c] if c == 'M' else g[c].difference(g['M'].buffer(9)).union(rail[c])
    v = v.buffer(-10).buffer(20).buffer(-10).simplify(1.2)
    for pg in getattr(v, 'geoms', [v]):
        if pg.area > 900: land.append([c, np.round(pg.exterior.coords).astype(int).ravel().tolist()])
PARKS = {
 'Central Park': [(40.7681, -73.9819), (40.7644, -73.9730), (40.7968, -73.9493), (40.8005, -73.9582)],
 'Prospect Park': [(40.6727, -73.9705), (40.6615, -73.9620), (40.6553, -73.9617), (40.6510, -73.9720), (40.6609, -73.9797)],
 'Van Cortlandt Park': [(40.8890, -73.8975), (40.9105, -73.8960), (40.9085, -73.8780), (40.8860, -73.8790)],
 'Flushing Meadows': [(40.7560, -73.8480), (40.7520, -73.8380), (40.7280, -73.8330), (40.7300, -73.8480)],
 'JFK Airport': [(40.6620, -73.8230), (40.6650, -73.7800), (40.6480, -73.7480), (40.6280, -73.7720), (40.6430, -73.8200)],
 'LaGuardia Airport': [(40.7690, -73.8890), (40.7850, -73.8850), (40.7820, -73.8700), (40.7690, -73.8600), (40.7650, -73.8700)],
}
parks = []
for n, c in PARKS.items():
    c = [to_ft.transform(lo, la) for la, lo in c + c[:1]]
    parks.append([n, np.round(bend(dens(c, 1500)), 0).astype(int).ravel().tolist()])

# ---------- side-by-side order: every segment gets a consistent left-to-right ----------
orient = {}
for e0 in sorted(prim, key=lambda e: -width[e]):
    if e0 in orient: continue
    orient[e0] = e0 if D[prim.index(e0)][1] >= 0 else e0[::-1]
    q = [e0]
    while q:
        q.sort(key=lambda e: width[e]); e = q.pop(); u, v = orient[e]
        for n, isend in ((v, 1), (u, 0)):
            for j in deg[n]:
                f = prim[j]
                if f in orient or not on[f] & on[e]: continue
                o = f[0] if f[1] == n else f[1]
                if np.dot((P[o] - P[n]), (P[v] - P[u]) * (1 if isend else -1)) < -.5 * np.hypot(*(P[o] - P[n])) * np.hypot(*(P[v] - P[u])): continue
                orient[f] = (n, o) if isend else (o, n); q.append(f)
seg = [[int(a), int(b), sorted(on[min(a, b), max(a, b)], key=ORDER.index)] for a, b in orient.values()]

colors = {r['route_id']: [r['route_short_name'], '#' + (r['route_color'] or '7C858C')] for r in rd('routes')}
exc = {r['date']: ['Weekday', 'Saturday', 'Sunday'].index(r['service_id']) for r in rd('calendar_dates') if r['exception_type'] == '1'}
info = rd('feed_info')[0]
# latitude/longitude -> state-plane feet as a small polynomial, so the page needs no projection library
u, v = ll[:, 0] - 40.7, ll[:, 1] + 73.95
A = np.stack([np.ones(N), u, v, u * u, u * v, v * v, u**3, u * u * v, u * v * v, v**3], 1)
cf = np.linalg.lstsq(A, ft, rcond=None)[0]
print('projection error (ft): %.2f' % np.abs(A @ cf - ft).max())
proj = [[float('%.8g' % x) for x in cf[:, k]] for k in (0, 1)]
data = {
 'valid': [info['feed_start_date'], info['feed_end_date']], 'exc': exc, 'routes': colors,
 'st': [[ids[i], nm(i), round(ll[i][0], 5), round(ll[i][1], 5), boro[i], int(round(P[i][0])), int(round(P[i][1])), [r for r in ORDER if i in rstop.get(r, ())]] for i in range(N)],
 'warp': {'mx': round(MX, 4), 'my': round(MY, 4), 'gx': GX, 'proj': proj, 'si': [round(float(v), 2) for v in (*SI0, *SIP)]},
 'xf': [[a, b, t] for (a, b), t in sorted(xfer.items())], 'seg': seg, 'land': land, 'parks': parks, 'pat': patterns}
json.dump(data, open(OUT, 'w'), separators=(',', ':'))
