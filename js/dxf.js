// DXF export / import (ASCII R12, readable by AutoCAD, Rhino, ezdxf, …).
//
// Export writes the plan in the source drawing's coordinates (so it overlays
// para_planner1.dxf) on named layers, walls as double lines over a solid
// poche with door and window openings, plus the full plan file as `999`
// comments. Import reads, in order of fidelity:
//   1. the embedded plan (999 PPJSON comments)          → exact plan
//   2. PP-ROOM rectangles + PP-ROOM-ID tags              → plan rebuilt
//      (CAD programs drop comments when they re-save)
//   3. anything else                                     → reference linework
(function (PP) {
  'use strict';
  // a negative colour turns the layer off: centrelines and the room cells
  // (which run down the middle of the walls) stay in the file for re-import
  // but do not show
  const LAYERS = [
    ['PP-WALL', 7], ['PP-WALL-HATCH', 253], ['PP-WINDOW', 4], ['PP-DOOR', 3], ['PP-ENTRANCE', 1],
    ['PP-LABEL', 2], ['PP-UNIT', 6], ['PP-COLUMN', 7], ['PP-CORE', 9],
    ['PP-WALL-AXIS', -8], ['PP-ROOM', -4], ['PP-ROOM-ID', -251],
  ];
  // wall thickness (m) by kind, as drawn in the planner
  const THICK = { exterior: 0.23, demising: 0.2, partition: 0.115, core: 0.3, coreint: 0.2, parapet: 0.15 };
  const ascii = (s) => String(s).replace(/[^\x20-\x7e]/g, (c) => ({ '²': '2', '×': 'x', '·': '-', '→': '>', '–': '-', '—': '-' }[c] || '?'));
  const f = (v) => (Math.round(v * 1e4) / 1e4).toString();
  const origin = () => (window.PP_UNDERLAY && PP_UNDERLAY.origin) || [0, 0];

  // ------------------------------------------------------------- walls
  // Every wall segment becomes a rectangle of its thickness around the
  // centreline, run on at each end into the wall it meets (so corners and
  // tees close), with door and window openings cut out. Grouped by frame:
  // an angled wing's walls are built in its own axes.
  const wallPlan = function (S, T) {
    const ev = PP.evaluateAll ? PP.evaluateAll(S, T) : {};
    const fid = (s) => PP.frameOf(S, s.neg || s.pos).id || '';
    const room = (s) => S.rooms[(s.neg || s.pos).room];
    const thick = (s) => (s.kind === 'open' ? 0 : s.kind === 'exterior' && PP.TYPES[room(s).type].outdoor ? THICK.parapet : THICK[s.kind]);
    const segs = T.segs.filter((s) => thick(s) > 0);
    // openings by segment
    const cut = new Map(), openings = [];
    const add = (s, o) => { openings.push(o); (cut.get(s) || cut.set(s, []).get(s)).push(o); };
    for (const u in ev) {
      const door = (seg, child, layer) => {
        if (!seg || thick(seg) === 0 || cut.has(seg)) return;
        const L = seg.b - seg.a, w = Math.min(layer === 'PP-ENTRANCE' ? 1.0 : 0.9, L - 0.2);
        if (w < 0.6) return;
        const a = (seg.a + seg.b) / 2 - w / 2;
        add(seg, { seg, kind: 'door', layer, a, b: a + w, t: thick(seg), side: seg.neg && seg.neg.room === child ? -1 : 1 });
      };
      if (ev[u].entry) door(ev[u].entry.seg, ev[u].entry.room, 'PP-ENTRANCE');
      for (const d of ev[u].doors) door(d.seg, d.b, 'PP-DOOR');
    }
    // windows in the outside walls of rooms that need light
    const WIN = { living: 2.4, dining: 1.8, bedroom: 1.8, study: 1.5, kitchen: 1.2, toilet: 0.6, utility: 0.9, dress: 0.9 };
    for (const s of segs) {
      if (s.kind !== 'exterior' || cut.has(s)) continue;
      const max = WIN[room(s).type], L = s.b - s.a;
      if (!max) continue;
      const w = Math.min(max, L - 0.6);
      if (w < Math.min(0.6, max)) continue;
      const a = (s.a + s.b) / 2 - w / 2;
      add(s, { seg: s, kind: 'window', a, b: a + w, t: thick(s) });
    }
    // run each end on into the perpendicular wall it meets (half its thickness)
    const ext = (s, e) => {
      let m = 0;
      for (const q of segs) if (q.axis !== s.axis && Math.abs(q.p - e) < 1e-3 && q.a - 1e-3 <= s.p && q.b + 1e-3 >= s.p && fid(q) === fid(s)) m = Math.max(m, thick(q) / 2);
      return m;
    };
    const rects = new Map();
    for (const s of segs) {
      const h = thick(s) / 2, k = fid(s);
      const spans = [];
      let u = s.a - ext(s, s.a);
      for (const o of (cut.get(s) || []).sort((x, y) => x.a - y.a)) { spans.push([u, o.a]); u = o.b; }
      spans.push([u, s.b + ext(s, s.b)]);
      const list = rects.get(k) || rects.set(k, []).get(k);
      for (const [u0, u1] of spans) if (u1 - u0 > 1e-4) list.push(s.axis === 'x' ? [s.p - h, u0, s.p + h, u1] : [u0, s.p - h, u1, s.p + h]);
    }
    return { rects, openings };
  };

  // outline and fill of a union of axis-aligned rectangles, on the grid of
  // their own edges: fill = one rectangle per covered run of a grid row,
  // edges = maximal lines between covered and uncovered grid cells
  const union = function (rects) {
    const key = (v) => Math.round(v * 1e4) / 1e4;
    const xs = [...new Set(rects.flatMap((r) => [key(r[0]), key(r[2])]))].sort((a, b) => a - b);
    const ys = [...new Set(rects.flatMap((r) => [key(r[1]), key(r[3])]))].sort((a, b) => a - b);
    const ix = new Map(xs.map((v, i) => [v, i])), iy = new Map(ys.map((v, i) => [v, i]));
    const nx = xs.length - 1, ny = ys.length - 1, on = new Uint8Array(Math.max(0, nx * ny));
    for (const r of rects) {
      const i0 = ix.get(key(r[0])), i1 = ix.get(key(r[2])), j0 = iy.get(key(r[1])), j1 = iy.get(key(r[3]));
      for (let j = j0; j < j1; j++) on.fill(1, j * nx + i0, j * nx + i1);
    }
    const at = (i, j) => (i >= 0 && j >= 0 && i < nx && j < ny ? on[j * nx + i] : 0);
    const fill = [], edges = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx;) {
      if (!at(i, j)) { i++; continue; }
      let e = i; while (e < nx && at(e, j)) e++;
      fill.push([xs[i], ys[j], xs[e], ys[j + 1]]);
      i = e;
    }
    // horizontal boundaries on grid line j, vertical on grid line i; a run
    // continues while the same side stays covered
    for (let j = 0; j <= ny; j++) for (let i = 0; i < nx;) {
      const d = at(i, j) - at(i, j - 1);
      if (!d) { i++; continue; }
      let e = i; while (e < nx && at(e, j) - at(e, j - 1) === d) e++;
      edges.push([xs[i], ys[j], xs[e], ys[j]]);
      i = e;
    }
    for (let i = 0; i <= nx; i++) for (let j = 0; j < ny;) {
      const d = at(i, j) - at(i - 1, j);
      if (!d) { j++; continue; }
      let e = j; while (e < ny && at(i, e) - at(i - 1, e) === d) e++;
      edges.push([xs[i], ys[j], xs[i], ys[e]]);
      j = e;
    }
    return { fill, edges };
  };

  // ------------------------------------------------------------- export
  // Cells of an angled wing are written in their world position: every point
  // goes through the frame `fr` that is current when it is emitted.
  PP.toDXF = function (S) {
    const [ox, oy] = origin();
    const out = [];
    const g = (code, v) => out.push(String(code), String(v));
    let fr = PP.IDENTITY;
    const at = (c) => { fr = c ? PP.frameOf(S, c) : PP.IDENTITY; };
    const P = (x, y) => { const [X, Y] = PP.toWorld(fr, x, y); return [f(X + ox), f(Y + oy)]; };
    const X = (x) => f(x + ox), Y = (y) => f(y + oy);
    // embedded plan (non-ASCII escaped so it is valid JSON *and* plain ASCII)
    const json = JSON.stringify({ ...PP.serialize(S), dxfOrigin: [ox, oy] }).replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
    g(999, 'Parametric Planner plan - layers PP-*; units metres; origin ' + ox + ',' + oy);
    for (let i = 0; i < json.length; i += 240) g(999, 'PPJSON:' + json.slice(i, i + 240));
    g(0, 'SECTION'); g(2, 'HEADER');
    g(9, '$ACADVER'); g(1, 'AC1009');
    g(9, '$INSBASE'); g(10, 0); g(20, 0); g(30, 0);
    const wp = S.cells.flatMap((c) => PP.cellWorld(S, c)).concat(...(S.decor || []).map((d) => d.pts));
    g(9, '$EXTMIN'); g(10, X(Math.min(...wp.map((q) => q[0])) - 1)); g(20, Y(Math.min(...wp.map((q) => q[1])) - 1)); g(30, 0);
    g(9, '$EXTMAX'); g(10, X(Math.max(...wp.map((q) => q[0])) + 1)); g(20, Y(Math.max(...wp.map((q) => q[1])) + 1)); g(30, 0);
    g(0, 'ENDSEC');
    g(0, 'SECTION'); g(2, 'TABLES');
    g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 1);
    g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 0); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, 0);
    g(0, 'ENDTAB');
    g(0, 'TABLE'); g(2, 'LAYER'); g(70, LAYERS.length);
    for (const [name, col] of LAYERS) { g(0, 'LAYER'); g(2, name); g(70, 0); g(62, col); g(6, 'CONTINUOUS'); }
    g(0, 'ENDTAB');
    g(0, 'ENDSEC');
    g(0, 'SECTION'); g(2, 'ENTITIES');
    const line = (layer, x0, y0, x1, y1) => { const a = P(x0, y0), b = P(x1, y1); g(0, 'LINE'); g(8, layer); g(10, a[0]); g(20, a[1]); g(30, 0); g(11, b[0]); g(21, b[1]); g(31, 0); };
    const poly = (layer, pts) => {
      g(0, 'POLYLINE'); g(8, layer); g(66, 1); g(70, 1); g(10, 0); g(20, 0); g(30, 0);
      for (const [x, y] of pts) { const q = P(x, y); g(0, 'VERTEX'); g(8, layer); g(10, q[0]); g(20, q[1]); g(30, 0); }
      g(0, 'SEQEND'); g(8, layer);
    };
    const rect = (layer, x0, y0, x1, y1) => poly(layer, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
    const text = (layer, x, y, h, s) => { const q = P(x, y); g(0, 'TEXT'); g(8, layer); g(10, q[0]); g(20, q[1]); g(30, 0); g(40, f(h)); g(1, ascii(s)); g(72, 1); g(11, q[0]); g(21, q[1]); g(31, 0); };
    const arc = (layer, cx, cy, r, a0, a1) => { const q = P(cx, cy); g(0, 'ARC'); g(8, layer); g(10, q[0]); g(20, q[1]); g(30, 0); g(40, f(r)); g(50, f(a0 + fr.rot)); g(51, f(a1 + fr.rot)); };

    const solid = (layer, x0, y0, x1, y1) => {
      const q = [P(x0, y0), P(x1, y0), P(x0, y1), P(x1, y1)];
      g(0, 'SOLID'); g(8, layer); q.forEach((v, i) => { g(10 + i, v[0]); g(20 + i, v[1]); g(30 + i, 0); });
    };
    const T = PP.build(S);
    const W = wallPlan(S, T);
    for (const s of T.segs) {
      at(s.neg || s.pos);
      if (s.axis === 'x') line('PP-WALL-AXIS', s.p, s.a, s.p, s.b); else line('PP-WALL-AXIS', s.a, s.p, s.b, s.p);
    }
    // walls: the union of every wall's thick rectangle, openings cut out,
    // drawn as its outline (double lines) over a solid poche
    for (const [fid, rects] of W.rects) {
      fr = (S.frames || []).find((q) => q.id === fid) || PP.IDENTITY;
      const U = union(rects);
      for (const r of U.fill) solid('PP-WALL-HATCH', ...r);
      for (const e of U.edges) line('PP-WALL', ...e);
    }
    // in the openings: windows (wall faces + glass) and doors (leaf + swing)
    for (const o of W.openings) {
      at(o.seg.neg || o.seg.pos);
      const s = o.seg, h = o.t / 2;
      const L = (layer, u0, v0, u1, v1) => (s.axis === 'x' ? line(layer, v0, u0, v1, u1) : line(layer, u0, v0, u1, v1));
      if (o.kind === 'window') {
        for (const v of [s.p - h, s.p + h]) L('PP-WINDOW', o.a, v, o.b, v);
        for (const v of [s.p - 0.025, s.p + 0.025]) L('PP-WINDOW', o.a, v, o.b, v);
        continue;
      }
      const w = o.b - o.a, side = o.side, face = s.p + side * h;
      if (s.axis === 'x') { line(o.layer, face, o.a, face + side * w, o.a); arc(o.layer, face, o.a, w, side > 0 ? 0 : 90, side > 0 ? 90 : 180); }
      else { line(o.layer, o.a, face, o.a, face + side * w); arc(o.layer, o.a, face, w, side > 0 ? 0 : 270, side > 0 ? 90 : 360); }
    }
    const tag = (...v) => v.map((x) => String(x).replace(/\|/g, '/')).join('|');
    at(null);
    text('PP-ROOM-ID', 0, 0, 0.05, tag('PPPLATE', S.plate || 'p1'));
    // frames of angled wings: id | name | rot | at | to | band
    for (const fm of S.frames || []) text('PP-ROOM-ID', fm.to[0], fm.to[1], 0.05, tag('PPFRAME', fm.id, fm.name, fm.rot, fm.at[0], fm.at[1], fm.to[0], fm.to[1], fm.band[0], fm.band[1]));
    for (const c of S.cells) {
      const r = S.rooms[c.room], u = S.units[r.unit];
      at(c);
      rect('PP-ROOM', c.x0, c.y0, c.x1, c.y1);
      // machine-readable tag: unit | unit name | room | type | room name | fixed | frame
      text('PP-ROOM-ID', (c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2, 0.05, tag('PPROOM', r.unit, u.name, r.id, r.type, r.name, u.fixed ? 1 : 0, fr.id || ''));
    }
    for (const d of S.decor || []) {
      at(null);
      poly('PP-CORE', d.pts);
      const cx = d.pts.reduce((t, q) => t + q[0], 0) / d.pts.length, cy = d.pts.reduce((t, q) => t + q[1], 0) / d.pts.length;
      text('PP-ROOM-ID', cx, cy, 0.05, tag('PPDECOR', d.type, d.name));
      if (d.type !== 'corridor') text('PP-LABEL', cx, cy, 0.22, d.name.toUpperCase());
    }
    for (const rid in S.rooms) {
      const cells = PP.roomCells(S, rid);
      const big = cells.reduce((m, q) => (PP.cellArea(q) > PP.cellArea(m) ? q : m));
      at(big);
      const cx = (big.x0 + big.x1) / 2, cy = (big.y0 + big.y1) / 2;
      text('PP-LABEL', cx, cy + 0.18, 0.22, S.rooms[rid].name.toUpperCase());
      text('PP-LABEL', cx, cy - 0.18, 0.18, PP.roomArea(S, rid).toFixed(2) + ' m2');
    }
    at(null);
    for (const k of PP.columns(S)) { solid('PP-WALL-HATCH', k[0], k[1], k[2], k[3]); rect('PP-COLUMN', k[0], k[1], k[2], k[3]); }
    for (const u of S.order) {
      if (S.units[u].fixed) continue;
      const cs2 = S.cells.filter((c) => S.rooms[c.room].unit === u);
      const b = { x0: Math.min(...cs2.map((c) => c.x0)), y0: Math.min(...cs2.map((c) => c.y0)), x1: Math.max(...cs2.map((c) => c.x1)) };
      at(cs2[0]);
      text('PP-UNIT', (b.x0 + b.x1) / 2, b.y0 - 0.6, 0.35, S.units[u].name + '  ' + PP.config(S, u) + '  ' + PP.unitArea(S, u).toFixed(2) + ' m2');
    }
    g(0, 'ENDSEC');
    g(0, 'EOF');
    return out.join('\r\n') + '\r\n';
  };

  // ------------------------------------------------------------- import
  // tolerant group-code reader for ASCII DXF (R12 – R2018 entities we need)
  PP.parseDXF = function (text) {
    const lines = text.split(/\r\n|\r|\n/);
    if (lines.length < 4 || !/^\s*(0|999)\s*$/.test(lines[0])) {
      if (/^AutoCAD Binary DXF/.test(text.slice(0, 22))) throw new Error('binary DXF is not supported — save it as ASCII DXF');
      throw new Error('not an ASCII DXF file');
    }
    const comments = [], ents = [], header = {};
    let i = 0, section = null, cur = null, poly = null, hvar = null;
    const flush = () => {
      if (!cur) return;
      if (cur.type === 'VERTEX' && poly) poly.pts.push([cur.x, cur.y]);
      else if (cur.type === 'SEQEND') { if (poly) { ents.push(poly); poly = null; } }
      else if (cur.type === 'POLYLINE') poly = { type: 'POLY', layer: cur.layer, closed: !!(cur.flags & 1), pts: [] };
      else if (cur.type === 'LWPOLYLINE') ents.push({ type: 'POLY', layer: cur.layer, closed: !!(cur.flags & 1), pts: cur.pts });
      else if (cur.type === 'LINE' || cur.type === 'TEXT' || cur.type === 'MTEXT') ents.push(cur);
      cur = null;
    };
    while (i + 1 < lines.length) {
      const code = parseInt(lines[i], 10), val = lines[i + 1].trim();
      i += 2;
      if (isNaN(code)) continue;
      if (code === 999) { comments.push(lines[i - 1]); continue; }
      if (code === 0) {
        if (section === 'ENTITIES' || section === 'BLOCKS') flush();
        if (val === 'SECTION') { section = '?'; continue; }
        if (val === 'ENDSEC') { section = null; continue; }
        if (val === 'EOF') break;
        if (section === 'ENTITIES') cur = { type: val, layer: '0', pts: [], flags: 0 };
        continue;
      }
      if (section === '?' && code === 2) { section = val; continue; }
      if (section === 'HEADER') {
        if (code === 9) hvar = val;
        else if (hvar === '$INSUNITS' && code === 70) header.insunits = +val;
        continue;
      }
      if (section !== 'ENTITIES' || !cur) continue;
      const n = parseFloat(val);
      switch (code) {
        case 8: cur.layer = val; break;
        case 70: cur.flags = +val; break;
        case 1: cur.text = (cur.text || '') + val; break;
        case 3: cur.text = (cur.text || '') + val; break;
        case 10: if (cur.type === 'LWPOLYLINE') cur.pts.push([n, NaN]); else cur.x = n; break;
        case 20: if (cur.type === 'LWPOLYLINE' && cur.pts.length) cur.pts[cur.pts.length - 1][1] = n; else cur.y = n; break;
        case 11: cur.x1 = n; break;
        case 21: cur.y1 = n; break;
        default: break;
      }
    }
    flush();
    return { comments, ents, header };
  };

  // 1 + 2: a planner DXF → plan state (or null)
  PP.planFromDXF = function (D) {
    const chunks = D.comments.filter((c) => c.startsWith('PPJSON:')).map((c) => c.slice(7));
    if (chunks.length) {
      const S = PP.deserialize(JSON.parse(chunks.join('')));
      return { S, how: 'embedded plan' };
    }
    const ids = D.ents.filter((e) => (e.type === 'TEXT' || e.type === 'MTEXT') && e.layer.toUpperCase() === 'PP-ROOM-ID' && /^PP[A-Z]+\|/.test(e.text || ''));
    const tags = ids.filter((t) => /^PPROOM\|/.test(t.text));
    const rects = D.ents.filter((e) => e.type === 'POLY' && e.layer.toUpperCase() === 'PP-ROOM' && e.pts.length >= 4);
    if (!tags.length || !rects.length) return null;
    const [ox, oy] = origin();
    const J = { format: PP.FORMAT, version: 1, name: 'Imported DXF plan', units: [], rooms: [], cells: [] };
    const plate = ids.find((t) => /^PPPLATE\|/.test(t.text));
    if (plate) J.plate = plate.text.split('|')[1];
    const frames = ids.filter((t) => /^PPFRAME\|/.test(t.text)).map((t) => {
      const [, id, name, ...n] = t.text.split('|');
      const v = n.map(Number);
      return { id, name, rot: v[0], at: [v[1], v[2]], to: [v[3], v[4]], band: [v[5], v[6]] };
    });
    if (frames.length) J.frames = frames;
    // a polygon belongs to the tag at its centre
    const centre = (pts) => [pts.reduce((t, q) => t + q[0], 0) / pts.length - ox, pts.reduce((t, q) => t + q[1], 0) / pts.length - oy];
    const near = (list, c) => list.find((t) => Math.hypot(t.x - ox - c[0], t.y - oy - c[1]) < 0.05);
    const dtags = ids.filter((t) => /^PPDECOR\|/.test(t.text));
    for (const d of D.ents.filter((e) => e.type === 'POLY' && e.layer.toUpperCase() === 'PP-CORE' && e.pts.length >= 3)) {
      const t = near(dtags, centre(d.pts));
      if (!t) continue;
      const [, type, name] = t.text.split('|');
      (J.decor = J.decor || []).push({ type, name, pts: d.pts.map((q) => [q[0] - ox, q[1] - oy].map((v) => Math.round(v * 1e4) / 1e4)) });
    }
    const units = new Map(), rooms = new Map();
    let n = 0;
    for (const r of rects) {
      const tag = near(tags, centre(r.pts.slice(0, 4)));
      if (!tag) continue;
      const [, uid, uname, rid, type, rname, fixed, fid] = tag.text.split('|');
      const fm = frames.find((q) => q.id === fid) || PP.IDENTITY;
      const L = r.pts.slice(0, 4).map((q) => PP.toLayout(fm, q[0] - ox, q[1] - oy));
      const xs = L.map((q) => q[0]), ys = L.map((q) => q[1]);
      const rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      if (!units.has(uid)) units.set(uid, { id: uid, name: uname || uid, fixed: fixed === '1' });
      if (!rooms.has(rid)) rooms.set(rid, { id: rid, unit: uid, type, name: rname || rid });
      J.cells.push({ id: 'c' + (++n), room: rid, rect: rect.map((v) => Math.round(v * 1e4) / 1e4) });
    }
    if (!J.cells.length) return null;
    J.units = [...units.values()];
    J.rooms = [...rooms.values()];
    J.seq = n;
    return { S: PP.deserialize(J), how: 'room layer (comments were not kept)' };
  };

  // 3: any DXF → reference linework in the planner's frame
  PP.underlayFromDXF = function (D, S) {
    const segs = [];
    for (const e of D.ents) {
      if (e.type === 'LINE' && isFinite(e.x) && isFinite(e.y1)) segs.push([e.x, e.y, e.x1, e.y1]);
      else if (e.type === 'POLY' && e.pts.length > 1) {
        const p = e.pts.filter((q) => isFinite(q[0]) && isFinite(q[1]));
        const seq = e.closed ? p.concat([p[0]]) : p;
        for (let k = 0; k + 1 < seq.length; k++) segs.push([seq[k][0], seq[k][1], seq[k + 1][0], seq[k + 1][1]]);
      }
    }
    if (!segs.length) throw new Error('no lines or polylines found (blocks / INSERTs are not read — explode them first)');
    const xs = segs.flatMap((s) => [s[0], s[2]]), ys = segs.flatMap((s) => [s[1], s[3]]);
    let x0 = Math.min(...xs), y0 = Math.min(...ys), span = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0);
    const k = span > 1000 ? 0.001 : 1; // millimetre drawings
    // same frame as the plan if it lands on it, else centred on the plan
    const [ox, oy] = origin();
    const cs = S.cells, px0 = Math.min(...cs.map((c) => c.x0)), px1 = Math.max(...cs.map((c) => c.x1)), py0 = Math.min(...cs.map((c) => c.y0)), py1 = Math.max(...cs.map((c) => c.y1));
    let dx = -ox, dy = -oy;
    const bx0 = x0 * k + dx, by0 = y0 * k + dy, bx1 = Math.max(...xs) * k + dx, by1 = Math.max(...ys) * k + dy;
    const onPlan = bx1 > px0 - 20 && bx0 < px1 + 20 && by1 > py0 - 20 && by0 < py1 + 20;
    if (!onPlan) { dx = (px0 + px1) / 2 - (x0 + Math.max(...xs)) / 2 * k; dy = (py0 + py1) / 2 - (y0 + Math.max(...ys)) / 2 * k; }
    return { lines: segs.map((s) => [s[0] * k + dx, s[1] * k + dy, s[2] * k + dx, s[3] * k + dy].map((v) => Math.round(v * 1000) / 1000)), aligned: onPlan, scaled: k !== 1 };
  };
})(window.PP = window.PP || {});
