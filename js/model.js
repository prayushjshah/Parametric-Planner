// Room-type rules, plan state and area helpers.
(function (PP) {
  'use strict';

  // min    : smallest clear side (m) a cell of this type may shrink to
  // max    : largest side (wet rooms stay compact)
  // minArea: smallest room area (m2) kept when a room is split
  // grow   : eligible to absorb area when a unit is scaled
  // wet    : plumbing-bound (never scaled, kept when re-partitioning)
  // fixed  : core / circulation - every wall touching it is locked
  PP.TYPES = {
    living:   { label: 'Living',   min: 3.0, minArea: 9.5, grow: true },
    bedroom:  { label: 'Bedroom',  min: 2.7, minArea: 9.0, grow: true },
    dining:   { label: 'Dining',   min: 2.4, minArea: 5.0, grow: true },
    study:    { label: 'Study',    min: 2.1, minArea: 5.0, grow: true },
    kitchen:  { label: 'Kitchen',  min: 1.8, wet: true },
    toilet:   { label: 'Toilet',   min: 1.2, max: 3.2, wet: true },
    utility:  { label: 'Utility',  min: 1.0, wet: true },
    dress:    { label: 'Dress',    min: 1.0 },
    passage:  { label: 'Passage',  min: 0.9 },
    foyer:    { label: 'Foyer',    min: 1.2 },
    balcony:  { label: 'Balcony',  min: 1.0, outdoor: true },
    corridor: { label: 'Corridor', fixed: true },
    lift:     { label: 'Lift',     fixed: true },
    stair:    { label: 'Stair',    fixed: true },
    shaft:    { label: 'Shaft',    fixed: true },
    servant:  { label: 'Servant room', fixed: true },
  };
  PP.SPLIT_CELL_MIN = 0.9; // cells of a multi-cell (open-plan) room
  PP.BED = { area: 10.5, min: 2.7, window: 1.0 };
  PP.SQFT = 10.7639;

  PP.UNIT_HUES = { W: '#3fd0ff', S1: '#b58cff', S2: '#ff8f6b', E: '#5dffa0', NW: '#ffd45d', NE: '#ff6bb8', SE: '#b58cff', SW: '#ff8f6b', CORE: '#7d8794' };

  PP.createState = function (seed) {
    const S = { name: seed.name, plate: seed.plate || 'p1', cells: [], rooms: {}, units: {}, order: [], seq: 0 };
    if (seed.frames) S.frames = JSON.parse(JSON.stringify(seed.frames));
    if (seed.decor) S.decor = JSON.parse(JSON.stringify(seed.decor));
    if (seed.limits) S.limits = { ...seed.limits };
    for (const u of seed.units) {
      S.units[u.id] = { id: u.id, name: u.name, fixed: !!u.fixed };
      if (u.hue) S.units[u.id].hue = u.hue;
      S.order.push(u.id);
      u.rooms.forEach(([type, name, rects], i) => {
        const rid = u.id + '.' + (i + 1);
        S.rooms[rid] = { id: rid, unit: u.id, type, name };
        for (const r of rects) PP.addCell(S, rid, r);
      });
      S.units[u.id].seq = u.rooms.length;
    }
    for (const id of S.order) S.units[id].base = PP.unitArea(S, id);
    for (const rid in S.rooms) S.rooms[rid].base = PP.roomArea(S, rid); // as-drawn area
    return S;
  };

  // ------------------------------------------------------- file round-trip
  PP.FORMAT = 'parametric-planner';
  const r4 = (v) => Math.round(v * 1e4) / 1e4;

  PP.serialize = function (S) {
    return {
      format: PP.FORMAT, version: 1, name: S.name, plate: S.plate, seq: S.seq, order: S.order,
      ...(S.frames ? { frames: S.frames } : {}), ...(S.decor ? { decor: S.decor } : {}), ...(S.limits ? { limits: S.limits } : {}),
      units: S.order.map((u) => ({ ...S.units[u], config: PP.config(S, u), area: r4(PP.unitArea(S, u)) })),
      rooms: Object.values(S.rooms).map((r) => ({ ...r, area: r4(PP.roomArea(S, r.id)) })),
      cells: S.cells.map((c) => ({ id: c.id, room: c.room, rect: [c.x0, c.y0, c.x1, c.y1].map(r4), o: c.o.map(r4) })),
    };
  };

  // throws Error with a readable message on anything malformed
  PP.deserialize = function (J) {
    const fail = (m) => { throw new Error('not a valid plan file: ' + m); };
    if (!J || J.format !== PP.FORMAT) fail('missing format tag');
    if (J.version !== 1) fail('unsupported version ' + J.version);
    if (!Array.isArray(J.units) || !Array.isArray(J.rooms) || !Array.isArray(J.cells)) fail('units / rooms / cells missing');
    const S = { name: String(J.name || 'Imported plan'), plate: typeof J.plate === 'string' ? J.plate : 'p1', cells: [], rooms: {}, units: {}, order: [], seq: 0 };
    const num = (v) => typeof v === 'number' && isFinite(v);
    const pt = (p) => Array.isArray(p) && p.length === 2 && p.every(num);
    if (J.frames !== undefined) {
      if (!Array.isArray(J.frames) || !J.frames.every((f) => f && num(f.rot) && pt(f.at) && pt(f.to) && pt(f.band) && f.band[1] > f.band[0])) fail('bad frames');
      S.frames = J.frames.map((f) => ({ id: String(f.id || ''), name: String(f.name || f.id || ''), rot: f.rot, at: f.at.slice(), to: f.to.slice(), band: f.band.slice() }));
    }
    if (J.limits && isFinite(J.limits.min) && isFinite(J.limits.max) && J.limits.max >= J.limits.min) {
      S.limits = { min: Math.max(1, Math.round(J.limits.min)), max: Math.round(J.limits.max) };
      if (typeof J.limits.minWhy === 'string') S.limits.minWhy = J.limits.minWhy;
      if (typeof J.limits.maxWhy === 'string') S.limits.maxWhy = J.limits.maxWhy;
    }
    if (J.decor !== undefined) {
      if (!Array.isArray(J.decor) || !J.decor.every((d) => d && PP.TYPES[d.type] && PP.TYPES[d.type].fixed && Array.isArray(d.pts) && d.pts.length >= 3 && d.pts.every(pt))) fail('bad core outlines');
      S.decor = J.decor.map((d) => ({ type: d.type, name: String(d.name || ''), pts: d.pts.map((p) => p.slice()) }));
    }
    for (const u of J.units) {
      if (!u || typeof u.id !== 'string') fail('unit without id');
      S.units[u.id] = { id: u.id, name: String(u.name || u.id), fixed: !!u.fixed, seq: +u.seq || 0, base: +u.base || 0 };
      if (/^#[0-9a-f]{6}$/i.test(u.hue)) S.units[u.id].hue = u.hue;
      if (typeof u.from === 'string') S.units[u.id].from = u.from;
      S.order.push(u.id);
    }
    for (const r of J.rooms) {
      if (!r || !S.units[r.unit]) fail('room ' + (r && r.id) + ' has unknown unit');
      if (!PP.TYPES[r.type]) fail('room ' + r.id + ' has unknown type ' + r.type);
      S.rooms[r.id] = { id: String(r.id), unit: r.unit, type: r.type, name: String(r.name || r.id) };
      if (r.released && typeof r.released.unit === 'string' && PP.TYPES[r.released.type]) S.rooms[r.id].released = { unit: r.released.unit, type: r.released.type, name: String(r.released.name || '') };
      if (isFinite(r.base)) S.rooms[r.id].base = +r.base;
    }
    let maxId = 0;
    for (const c of J.cells) {
      const ok = c && Array.isArray(c.rect) && c.rect.length === 4 && c.rect.every(isFinite) && c.rect[2] > c.rect[0] && c.rect[3] > c.rect[1];
      if (!ok) fail('cell ' + (c && c.id) + ' has a bad rectangle');
      if (!S.rooms[c.room]) fail('cell ' + c.id + ' points to unknown room');
      const [x0, y0, x1, y1] = c.rect.map(Number);
      const o = Array.isArray(c.o) && c.o.length === 4 && c.o.every(isFinite) ? c.o.map(Number) : [x0, y0, x1, y1];
      S.cells.push({ id: String(c.id), room: c.room, x0, y0, x1, y1, o });
      maxId = Math.max(maxId, parseInt(String(c.id).replace(/\D/g, ''), 10) || 0);
    }
    for (const rid in S.rooms) if (!S.cells.some((c) => c.room === rid)) delete S.rooms[rid];
    S.seq = Math.max(+J.seq || 0, maxId);
    for (const u of S.order) if (!S.units[u].base) S.units[u].base = PP.unitArea(S, u);
    return S;
  };

  PP.addCell = function (S, rid, [x0, y0, x1, y1], orig) {
    const c = { id: 'c' + (++S.seq), room: rid, x0, y0, x1, y1 };
    c.o = orig ? orig.slice() : [x0, y0, x1, y1]; // as-drawn rect: envelope reference
    S.cells.push(c);
    return c;
  };

  PP.clone = (S) => JSON.parse(JSON.stringify(S));

  PP.typeOf = (S, c) => PP.TYPES[S.rooms[c.room].type];
  PP.isFixedRoom = (S, rid) => !!PP.TYPES[S.rooms[rid].type].fixed;
  PP.cellArea = (c) => (c.x1 - c.x0) * (c.y1 - c.y0);
  PP.roomCells = (S, rid) => S.cells.filter((c) => c.room === rid);
  PP.roomArea = (S, rid) => PP.roomCells(S, rid).reduce((a, c) => a + PP.cellArea(c), 0);
  PP.unitRooms = (S, uid) => Object.values(S.rooms).filter((r) => r.unit === uid);
  PP.unitArea = (S, uid) => S.cells.reduce((a, c) => a + (S.rooms[c.room].unit === uid ? PP.cellArea(c) : 0), 0);
  // carpet = enclosed rooms only (balconies reported separately)
  PP.unitCarpet = (S, uid) => S.cells.reduce((a, c) => {
    const r = S.rooms[c.room];
    return a + (r.unit === uid && !PP.TYPES[r.type].outdoor ? PP.cellArea(c) : 0);
  }, 0);
  PP.bedrooms = (S, uid) => PP.unitRooms(S, uid).filter((r) => r.type === 'bedroom').length;
  PP.config = (S, uid) => { const n = PP.bedrooms(S, uid); return n ? n + 'BHK' : '1RK'; };

  // smallest side along `axis`; never stricter than the room as drawn
  PP.cellMin = (S, c, axis) => PP.cellMinAs(S, c, axis, S.rooms[c.room].type);
  // the same for the cell's room if it had type `type` (used when re-zoning)
  PP.cellMinAs = function (S, c, axis, type) {
    const t = PP.TYPES[type];
    const multi = S.cells.some((q) => q !== c && q.room === c.room);
    const base = multi ? Math.min(t.min || 0.9, PP.SPLIT_CELL_MIN) : (t.min || 0.9);
    const drawn = axis === 'x' ? c.o[2] - c.o[0] : c.o[3] - c.o[1];
    return Math.min(base, Math.floor(drawn * 100 + 1e-6) / 100);
  };

  // ------------------------------------------------------------- frames
  // A plan may place groups of cells (wings) at an angle. Cells are always
  // edited axis-aligned in layout coordinates; a frame maps its band of the
  // layout into the world:  world = to + R(rot)·(layout − at).
  PP.IDENTITY = { id: '', name: '', rot: 0, at: [0, 0], to: [0, 0], band: [-Infinity, Infinity] };
  PP.framed = (S) => !!(S.frames && S.frames.length);
  PP.frameAt = function (S, x) {
    if (!PP.framed(S)) return PP.IDENTITY;
    return S.frames.find((f) => x >= f.band[0] && x < f.band[1]) || S.frames[0];
  };
  PP.frameOf = (S, c) => PP.frameAt(S, (c.x0 + c.x1) / 2);
  PP.unitFrame = function (S, uid) {
    const c = S.cells.find((q) => S.rooms[q.room].unit === uid);
    return c ? PP.frameOf(S, c) : PP.IDENTITY;
  };
  PP.toWorld = function (f, x, y) {
    if (!f.rot && !f.at[0] && !f.at[1] && !f.to[0] && !f.to[1]) return [x, y];
    const a = f.rot * Math.PI / 180, dx = x - f.at[0], dy = y - f.at[1];
    return [f.to[0] + Math.cos(a) * dx - Math.sin(a) * dy, f.to[1] + Math.sin(a) * dx + Math.cos(a) * dy];
  };
  PP.toLayout = function (f, X, Y) {
    const a = -f.rot * Math.PI / 180, dx = X - f.to[0], dy = Y - f.to[1];
    return [f.at[0] + Math.cos(a) * dx - Math.sin(a) * dy, f.at[1] + Math.sin(a) * dx + Math.cos(a) * dy];
  };
  // world corners (counter-clockwise) of a layout rect in frame f
  PP.rectWorld = (f, x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => PP.toWorld(f, x, y));
  // compass name of a cell side as it faces in the world (N, NE, E, ...)
  const OUTV = { L: [-1, 0], R: [1, 0], B: [0, -1], T: [0, 1] };
  PP.sideDir = function (S, c, sd) {
    const a = PP.frameOf(S, c).rot * Math.PI / 180, [x, y] = OUTV[sd];
    const ang = Math.atan2(Math.sin(a) * x + Math.cos(a) * y, Math.cos(a) * x - Math.sin(a) * y) * 180 / Math.PI;
    return ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'][((Math.round(ang / 45) % 8) + 8) % 8];
  };
  PP.cellWorld = (S, c) => PP.rectWorld(PP.frameOf(S, c), c.x0, c.y0, c.x1, c.y1);

  PP.roomBox = function (S, rid) {
    const cs = PP.roomCells(S, rid);
    return {
      x0: Math.min(...cs.map((c) => c.x0)), y0: Math.min(...cs.map((c) => c.y0)),
      x1: Math.max(...cs.map((c) => c.x1)), y1: Math.max(...cs.map((c) => c.y1)),
    };
  };

  PP.nextRoomId = function (S, uid) {
    const u = S.units[uid];
    let id;
    do { id = uid + '.' + (++u.seq); } while (S.rooms[id]);
    return id;
  };
})(window.PP = window.PP || {});
