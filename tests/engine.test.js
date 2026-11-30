// Engine regression tests (no dependencies).   node tests/engine.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const ctx = { console, Math, JSON };
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ['data/underlay.js', 'data/underlay2.js', 'data/underlay3.js', 'js/seed.js', 'js/seed2.js', 'js/seed3.js', 'js/model.js', 'js/graph.js', 'js/solver.js', 'js/function.js', 'js/units.js', 'js/dxf.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
}
const PP = ctx.PP;
const opt = { envTol: 1.5, snap: 0.05 };
const UNITS = ['W', 'S1', 'S2', 'E', 'NW', 'NE'];

let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + e.message); }
}
function assert(c, m) { if (!c) throw new Error(m); }
const fresh = () => { const S = PP.createState(ctx.PP_SEED); PP.build(S, { snap: true }); return S; };
const valid = (S, what) => {
  const v = PP.validate(S);
  assert(!v.overlaps.length, what + ': overlap ' + JSON.stringify(v.overlaps[0]));
  assert(!v.undersize.length, what + ': undersize ' + v.undersize[0]);
};
const works = (S, u) => { const e = PP.evaluateUnit(S, u); assert(e.ok, u + ' does not work: ' + e.issues.filter((i) => i.sev === 'error').map((i) => i.msg).join('; ')); };
const coreSig = (S) => S.cells.filter((c) => PP.isFixedRoom(S, c.room)).map((c) => [c.x0, c.y0, c.x1, c.y1].join(',')).sort().join('|');

console.log('parametric planner engine');

test('seed plan is valid and welded', () => {
  const S = fresh();
  valid(S, 'seed');
  const T = PP.build(S);
  assert(S.cells.length === 81, 'expected 81 cells, got ' + S.cells.length);
  assert(T.walls.some((w) => w.kind === 'demising'), 'no demising walls found');
  assert(T.walls.filter((w) => w.column).length > 0, 'no column-pinned walls');
});

test('every free wall stays valid at both ends of its range', () => {
  const S = fresh(), T = PP.build(S);
  let n = 0;
  for (const w of T.walls) {
    const r = PP.wallRange(S, T, w, opt);
    if (r.locked) continue;
    for (const p of [r.lo, r.hi]) {
      const s2 = PP.clone(S), T2 = PP.build(s2);
      const w2 = T2.sideWall.get(w.sides[0].cell.id + w.sides[0].side);
      PP.setWall(w2, isFinite(p) ? p : PP.wallPos(w2) + 3);
      valid(s2, 'wall ' + w.id + ' at ' + p);
      n++;
    }
  }
  assert(n > 150, 'too few free walls tested: ' + n);
});

test('locked walls report a reason and do not move', () => {
  const S = fresh(), T = PP.build(S);
  const w = T.walls.find((q) => q.locked);
  const r = PP.wallRange(S, T, w, opt);
  assert(r.locked && r.loWhy, 'locked wall without reason');
  const p = PP.wallPos(w);
  assert(PP.moveWall(S, T, w, p + 1, opt) === p, 'locked wall moved');
});

for (const u of UNITS) {
  test('scale ' + u + ' ±5 m² hits target (or caps) and stays valid; core untouched', () => {
    for (const d of [5, -5]) {
      const S = fresh(), core = coreSig(S);
      const r = PP.scaleUnit(S, u, d, opt);
      valid(S, u + ' ' + d);
      assert(coreSig(S) === core, 'core moved');
      assert(Math.sign(r.achieved) === Math.sign(d) || Math.abs(r.achieved) < 1e-6, 'wrong direction');
      assert(Math.abs(r.achieved) <= Math.abs(d) + 1e-3, 'overshoot ' + r.achieved);
      if (['W', 'S1', 'E', 'NE'].includes(u) || d > 0) assert(Math.abs(r.achieved - d) < 1e-3, 'missed target: ' + r.achieved);
    }
  });
}

test('scaling never resizes wet rooms', () => {
  const S = fresh();
  const wet = S.cells.filter((c) => PP.typeOf(S, c).wet).map((c) => c.id + ':' + PP.cellArea(c).toFixed(6));
  PP.scaleUnit(S, 'W', 15, opt);
  PP.scaleUnit(S, 'E', -10, opt);
  const after = S.cells.filter((c) => PP.typeOf(S, c).wet).map((c) => c.id + ':' + PP.cellArea(c).toFixed(6));
  assert(wet.join() === after.join(), 'a wet room changed size');
});

test('demising shift conserves area between units', () => {
  const S = fresh();
  const tot = UNITS.reduce((t, u) => t + PP.unitArea(S, u), 0);
  PP.scaleUnit(S, 'S2', 3, { ...opt, tiers: [2] }); // demising walls only
  const tot2 = UNITS.reduce((t, u) => t + PP.unitArea(S, u), 0);
  assert(Math.abs(tot - tot2) < 1e-6, 'plate unit area changed by ' + (tot2 - tot));
});

for (const [u, n, expect] of [['NE', 2, true], ['W', 4, true], ['E', 3, true], ['E', 2, true], ['E', 1, true], ['S2', 1, true], ['S1', 2, false]]) {
  test('BHK ' + u + ' → ' + n + (expect ? '' : ' (expected to fail)'), () => {
    const S = fresh();
    const r = PP.setBedrooms(S, u, n, opt);
    assert(r.ok === expect, 'ok=' + r.ok + ' · ' + r.log.join('; '));
    if (expect) { assert(PP.bedrooms(S, u) === n, 'bedrooms=' + PP.bedrooms(S, u)); valid(S, u); works(S, u); }
  });
}

test('serialize → deserialize round-trip is lossless', () => {
  const S = fresh();
  PP.scaleUnit(S, 'W', 7, opt);
  PP.setBedrooms(S, 'NE', 2, opt);
  const J = JSON.parse(JSON.stringify(PP.serialize(S)));
  const S2 = PP.deserialize(J);
  valid(S2, 'round-trip');
  for (const u of UNITS) assert(Math.abs(PP.unitArea(S, u) - PP.unitArea(S2, u)) < 1e-3, u + ' area differs');
  assert(PP.config(S2, 'NE') === '2BHK', 'config lost');
  const id = PP.nextRoomId(S2, 'NE');
  assert(!S2.rooms[id], 'room id collision after import');
});

test('deserialize rejects malformed files', () => {
  const bad = [null, {}, { format: 'x' }, { format: PP.FORMAT, version: 2 },
    { format: PP.FORMAT, version: 1, units: [], rooms: [], cells: [{ id: 'c1', room: 'zz', rect: [0, 0, 1, 1] }] },
    { format: PP.FORMAT, version: 1, units: [{ id: 'A' }], rooms: [{ id: 'A.1', unit: 'A', type: 'nope' }], cells: [] },
    { format: PP.FORMAT, version: 1, units: [{ id: 'A' }], rooms: [{ id: 'A.1', unit: 'A', type: 'living' }], cells: [{ id: 'c1', room: 'A.1', rect: [2, 0, 1, 1] }] }];
  for (const b of bad) {
    let threw = false;
    try { PP.deserialize(b); } catch (e) { threw = /not a valid plan file/.test(e.message); }
    assert(threw, 'accepted ' + JSON.stringify(b));
  }
});

// ------------------------------------------------------- unit split / merge
const unitOk = (S, id) => {
  const rs = PP.unitRooms(S, id);
  assert(rs.some((r) => r.type === 'toilet'), id + ' has no toilet');
  assert(rs.some((r) => r.type === 'kitchen'), id + ' has no kitchen');
  const T = PP.build(S);
  const door = T.segs.some((g) => g.neg && g.pos && [g.neg, g.pos].some((c) => S.rooms[c.room].type === 'corridor') && [g.neg, g.pos].some((c) => S.rooms[c.room].unit === id));
  assert(door, id + ' has no door to the corridor');
};

test('split E (4BHK) into 2 × 2BHK keeps area, validity, doors, kitchens', () => {
  const S = fresh(), total = PP.unitArea(S, 'E'), core = coreSig(S);
  const r = PP.splitUnit(S, 'E', [{ bhk: 2 }, { bhk: 2 }], opt);
  assert(r.ok, r.msg);
  valid(S, 'split E');
  assert(coreSig(S) === core, 'core moved');
  assert(r.units.length === 2 && r.units.every((u) => PP.config(S, u) === '2BHK'), r.units.map((u) => PP.config(S, u)).join());
  r.units.forEach((u) => unitOk(S, u));
  const sum = r.units.reduce((t, u) => t + PP.unitArea(S, u), 0);
  assert(Math.abs(sum - total) < 25, 'split changed total area by ' + (sum - total).toFixed(2));
});

test('split W (3BHK) into 2 × 2BHK at set areas', () => {
  const S = fresh();
  const r = PP.splitUnit(S, 'W', [{ bhk: 2, area: 105 }, { bhk: 2, area: 110 }], opt);
  assert(r.ok, r.msg);
  valid(S, 'split W');
  r.units.forEach((u) => unitOk(S, u));
  assert(Math.abs(PP.unitArea(S, r.units[0]) - 105) < 0.05 && Math.abs(PP.unitArea(S, r.units[1]) - 110) < 0.05, r.units.map((u) => PP.unitArea(S, u).toFixed(2)).join());
});

test('impossible split is refused with a reason and leaves no new unit', () => {
  const S = fresh();
  const r = PP.splitUnit(S, 'S2', [{ bhk: 1 }, { bhk: 1 }], opt);
  assert(!r.ok && /toilet|corridor|pieces/.test(r.msg), 'got ' + JSON.stringify(r));
});

test('merge S1 + S2 into a 3BHK of 160 m²', () => {
  const S = fresh(), core = coreSig(S);
  const r = PP.mergeUnits(S, ['S1', 'S2'], { bhk: 3, area: 160, name: 'South flat' }, opt);
  assert(r.ok, r.msg);
  valid(S, 'merge');
  assert(coreSig(S) === core, 'core moved');
  const u = r.units[0];
  assert(S.order.length === 6, 'unit count ' + S.order.length);
  assert(PP.config(S, u) === '3BHK' && Math.abs(PP.unitArea(S, u) - 160) < 0.05, PP.config(S, u) + ' ' + PP.unitArea(S, u));
  assert(S.units[u].name === 'South flat', 'name');
  assert(PP.unitRooms(S, u).filter((x) => x.type === 'kitchen').length === 1, 'kitchen count');
  const names = PP.unitRooms(S, u).map((x) => x.name);
  assert(new Set(names).size === names.length, 'duplicate room names');
});

test('merge refuses units that do not touch', () => {
  const S = fresh();
  const r = PP.mergeUnits(S, ['W', 'NE'], {}, opt);
  assert(!r.ok && /demising/.test(r.msg), r.msg);
});

test('split then merge round-trips through the plan file', () => {
  const S = fresh();
  const r = PP.splitUnit(S, 'E', [{ bhk: 2 }, { bhk: 2 }], opt);
  const S2 = PP.deserialize(JSON.parse(JSON.stringify(PP.serialize(S))));
  valid(S2, 'reload');
  assert(S2.units[r.units[1]].hue === S.units[r.units[1]].hue, 'hue lost');
  const m = PP.mergeUnits(S2, r.units, { bhk: 4 }, opt);
  assert(m.ok, m.msg);
  valid(S2, 'remerge');
});


// ----------------------------------------------------------- function
test('every flat of the drawn plan works (entrance, circulation, light, programme)', () => {
  const S = fresh();
  for (const u of UNITS) works(S, u);
});

test('area scaling never breaks a flat (shrink stops where function would fail)', () => {
  for (const u of UNITS) for (const d of [12, -12]) {
    const S = fresh();
    PP.scaleUnit(S, u, d, opt);
    for (const v of UNITS) works(S, v);
  }
});

test('a merged flat has one entrance, one living, one kitchen', () => {
  for (const pair of [['S1', 'S2'], ['NW', 'NE'], ['S2', 'E']]) {
    const S = fresh();
    const r = PP.mergeUnits(S, pair, {}, opt);
    assert(r.ok, pair.join('+') + ': ' + r.msg);
    const u = r.units[0], rooms = PP.unitRooms(S, u);
    assert(rooms.filter((x) => x.type === 'living').length === 1, pair.join('+') + ' living rooms: ' + rooms.filter((x) => x.type === 'living').length);
    assert(rooms.filter((x) => x.type === 'kitchen').length === 1, pair.join('+') + ' kitchens');
    assert(rooms.filter((x) => x.type === 'foyer').length <= 1, pair.join('+') + ' foyers');
    works(S, u);
  }
});

test('merge can grow into free space (envelope 3 m, bays)', () => {
  const S = fresh();
  const r = PP.mergeUnits(S, ['S1', 'S2'], { area: 200 }, { ...opt, envTol: 3 }); // the app default
  assert(r.ok && Math.abs(PP.unitArea(S, r.units[0]) - 200) < 0.05, r.msg + ' ' + PP.unitArea(S, r.units[0]));
  valid(S, 'merge 200'); works(S, r.units[0]);
});

test('4BHK → 2 × 2BHK and 3BHK → 2 × 2BHK both give working flats', () => {
  for (const u of ['E', 'W']) {
    const S = fresh();
    const r = PP.splitUnit(S, u, [{ bhk: 2 }, { bhk: 2 }], opt);
    assert(r.ok, u + ': ' + r.msg);
    r.units.forEach((x) => { assert(PP.config(S, x) === '2BHK', x + ' is ' + PP.config(S, x)); works(S, x); });
  }
});

test('the organiser fixes a flat that was zoned badly', () => {
  const S = fresh();
  const liv = PP.unitRooms(S, 'W').find((r) => r.type === 'living');
  const bed = PP.unitRooms(S, 'W').find((r) => r.name === 'Bedroom 3');
  liv.type = 'study'; // no living room any more
  assert(!PP.evaluateUnit(S, 'W').ok, 'should be broken');
  PP.organizeUnit(S, 'W', { beds: 3, deep: true });
  works(S, 'W');
  assert(bed && S.rooms[bed.id], 'room lost');
});
// ---------------------------------------------------------------- DXF
test('DXF export round-trips through the embedded plan', () => {
  const S = fresh();
  PP.splitUnit(S, 'E', [{ bhk: 2 }, { bhk: 2 }], opt);
  const dxf = PP.toDXF(S);
  assert(/\r\nEOF\r\n$/.test(dxf), 'no EOF');
  assert(/[^\x00-\x7f]/.test(dxf) === false, 'non-ASCII in DXF');
  const r = PP.planFromDXF(PP.parseDXF(dxf));
  assert(r && r.how === 'embedded plan', 'plan not found');
  valid(r.S, 'dxf');
  for (const u of S.order) assert(Math.abs(PP.unitArea(S, u) - PP.unitArea(r.S, u)) < 1e-3, u + ' area');
  assert(PP.config(r.S, 'E-2') === '2BHK' && r.S.units['E-2'].hue === S.units['E-2'].hue, 'units lost');
});

test('DXF walls are drawn double-line with poche, doors and windows', () => {
  const D = PP.parseDXF(PP.toDXF(fresh()));
  const n = (layer, type) => D.ents.filter((e) => e.layer === layer && (!type || e.type === type)).length;
  assert(n('PP-WALL', 'LINE') > 200, 'wall outline ' + n('PP-WALL', 'LINE'));
  assert(PP.toDXF(fresh()).indexOf('SOLID') > 0, 'no poche');
  assert(n('PP-WINDOW') > 20 && n('PP-DOOR') > 20 && n('PP-ENTRANCE') >= 6, 'openings ' + n('PP-WINDOW') + '/' + n('PP-DOOR') + '/' + n('PP-ENTRANCE'));
});

test('DXF without comments is rebuilt from the room layer', () => {
  const S = fresh();
  const dxf = PP.toDXF(S).split('\r\n');
  const kept = [];
  for (let i = 0; i < dxf.length - 1; i += 2) if (dxf[i] !== '999') kept.push(dxf[i], dxf[i + 1]); // a CAD re-save drops comments
  const r = PP.planFromDXF(PP.parseDXF(kept.join('\n')));
  assert(r && /room layer/.test(r.how), 'not rebuilt');
  valid(r.S, 'rebuilt');
  for (const u of UNITS) { assert(Math.abs(PP.unitArea(S, u) - PP.unitArea(r.S, u)) < 1e-2, u + ' area'); assert(PP.config(S, u) === PP.config(r.S, u), u + ' config'); works(r.S, u); }
});

test('a foreign DXF becomes reference linework in the plan frame', () => {
  const src = path.join(root, '..', '..', 'para_planner1.dxf');
  if (!fs.existsSync(src)) { console.log('       (source DXF not found, skipped)'); return; }
  const D = PP.parseDXF(fs.readFileSync(src, 'utf8'));
  assert(!PP.planFromDXF(D), 'should not look like a planner DXF');
  const U = PP.underlayFromDXF(D, fresh());
  assert(U.aligned && U.lines.length > 500, 'lines ' + U.lines.length + ' aligned ' + U.aligned);
  const xs = U.lines.flatMap((l) => [l[0], l[2]]);
  assert(Math.min(...xs) > -1 && Math.max(...xs) < 53, 'not in the plan frame');
});

test('garbage is refused with a reason', () => {
  for (const t of ['hello', '{"a":1}', 'AutoCAD Binary DXF\r\n\x1a\x00']) {
    let msg = '';
    try { PP.parseDXF(t); } catch (e) { msg = e.message; }
    assert(/DXF/.test(msg), 'accepted: ' + t);
  }
});

// ------------------------------------------- plate 2: three angled wings
console.log('plate 2 (para_planner2.dxf, angled wings)');
const U1 = ctx.PP_UNDERLAY;
const fresh2 = () => { const S = PP.createState(ctx.PP_SEED2); PP.build(S, { snap: true }); return S; };
const opt3 = { ...opt, envTol: 3 }; // the app default
const FLATS2 = ['NW', 'NE', 'E', 'SE', 'SW', 'W'];
const plate2 = (name, fn) => test(name, () => { ctx.PP_UNDERLAY = ctx.PP_UNDERLAY2; try { fn(); } finally { ctx.PP_UNDERLAY = U1; } });

plate2('plate 2 seed: three wings, six working 3BHKs, nothing collides in the world', () => {
  const S = fresh2();
  valid(S, 'seed 2');
  assert(S.cells.length === 105 && S.frames.length === 3 && S.decor.length === 5, 'cells ' + S.cells.length);
  for (const u of FLATS2) { works(S, u); assert(PP.config(S, u) === '3BHK', u + ' ' + PP.config(S, u)); }
  // every wing is the same flat pair: identical areas wing to wing
  const a = (u) => PP.unitArea(S, u).toFixed(3);
  assert(a('NW') === a('SW') && a('NW') === a('SE') && a('NE') === a('W') && a('NE') === a('E'), 'wings differ');
});

plate2('wings land on the DXF linework (frames match the block inserts)', () => {
  const S = fresh2();
  const ends = ctx.PP_UNDERLAY2.lines.flatMap((l) => [[l[0], l[1]], [l[2], l[3]]]);
  const seen = (P) => ends.some((q) => Math.hypot(q[0] - P[0], q[1] - P[1]) < 0.02);
  // lobby wall corner of each wing (block 10.25, 1.75) and the far façade corner (block 0, 5.0)
  const probes = { N: (x, y) => [x + 0.749, y + 19.862], SW: (x, y) => [x + 200, y], SE: (x, y) => [400 - x, y] };
  for (const f of S.frames) for (const [x, y] of [[10.25, 1.75], [0, 5.0], [24.95, 5.0]]) {
    const P = PP.toWorld(f, ...probes[f.id](x, y));
    assert(seen(P), f.id + ' block point ' + x + ',' + y + ' → ' + P.map((v) => v.toFixed(3)) + ' not on the drawing');
    const L = PP.toLayout(f, ...P), B = probes[f.id](x, y);
    assert(Math.hypot(L[0] - B[0], L[1] - B[1]) < 1e-9, 'toLayout does not invert toWorld');
  }
});

plate2('plate 2: scaling every flat ±, no clash with other wings or the core', () => {
  for (const u of FLATS2) for (const pct of [12, -8]) {
    const S = fresh2(), a0 = PP.unitArea(S, u);
    PP.scaleUnit(S, u, a0 * pct / 100, opt3);
    assert(Math.abs(PP.unitArea(S, u) - a0 * (1 + pct / 100)) < 0.05, u + ' ' + pct + '%: got ' + (PP.unitArea(S, u) - a0).toFixed(2));
    valid(S, u + ' ' + pct + '%');
    for (const v of FLATS2) works(S, v);
  }
});

plate2('plate 2: a wall stops where it would run into another wing or the core', () => {
  const S = fresh2(), T = PP.build(S);
  let clashes = 0;
  for (const w of T.walls) {
    const r = PP.wallRange(S, T, w, opt3);
    for (const [p, why] of [[r.lo, r.loWhy], [r.hi, r.hiWhy]]) {
      if (!/^clash /.test(why)) continue;
      // the clash is with something the layout sweep can't see (another wing / the core)
      const S2 = PP.clone(S), T2 = PP.build(S2);
      PP.setWall(T2.sideWall.get(w.sides[0].cell.id + w.sides[0].side), p);
      valid(S2, 'wall at clash limit');
      const S3 = PP.clone(S), T3 = PP.build(S3);
      PP.setWall(T3.sideWall.get(w.sides[0].cell.id + w.sides[0].side), p + (p > PP.wallPos(w) ? 0.3 : -0.3));
      if (PP.validate(S3).overlaps.length) clashes++;
    }
  }
  assert(clashes > 0, 'no wall is limited by another wing or the core');
});

plate2('plate 2: every flat converts to 2BHK and 4BHK and still works', () => {
  for (const u of FLATS2) for (const n of [2, 4]) {
    const S = fresh2();
    const r = PP.setBedrooms(S, u, n, opt3);
    assert(r.ok && PP.bedrooms(S, u) === n, u + '→' + n + ': ' + r.log.join('; '));
    valid(S, u + '→' + n); works(S, u);
  }
});

plate2('plate 2: merge within a wing works, across wings is refused, the pair splits back', () => {
  const S = fresh2();
  const r = PP.mergeUnits(S, ['SW', 'W'], { bhk: 5 }, opt3);
  assert(r.ok, r.msg);
  valid(S, 'merge'); works(S, r.units[0]);
  assert(PP.unitRooms(S, r.units[0]).filter((x) => x.type === 'living').length === 1, 'two living rooms after merge');
  const b = PP.splitUnit(S, r.units[0], [{ bhk: 3 }, { bhk: 2 }], opt3);
  assert(b.ok, b.msg);
  b.units.forEach((x) => works(S, x));
  const S2 = fresh2();
  assert(!PP.mergeUnits(S2, ['NE', 'E'], { bhk: 5 }, opt3).ok, 'merged flats of two different wings');
});

plate2('plate 2: plan file and DXF keep the wings (embedded and room layer)', () => {
  const S = fresh2();
  PP.setBedrooms(S, 'SE', 2, opt3);
  const J = PP.deserialize(JSON.parse(JSON.stringify(PP.serialize(S))));
  assert(J.plate === 'p2' && J.frames.length === 3 && J.decor.length === 5, 'frames lost in the plan file');
  const dxf = PP.toDXF(S);
  // a rotated room is written where it stands in the drawing
  const [ox, oy] = ctx.PP_UNDERLAY2.origin;
  const c = S.cells.find((q) => S.rooms[q.room].unit === 'SE' && S.rooms[q.room].type === 'living');
  const [X, Y] = PP.cellWorld(S, c)[0];
  assert(dxf.includes('\r\n' + (Math.round((X + ox) * 1e4) / 1e4) + '\r\n'), 'rotated room not at its world position');
  const kept = [], L = dxf.split('\r\n');
  for (let i = 0; i < L.length - 1; i += 2) if (L[i] !== '999') kept.push(L[i], L[i + 1]);
  for (const [txt, how] of [[dxf, /embedded/], [kept.join('\n'), /room layer/]]) {
    const r = PP.planFromDXF(PP.parseDXF(txt));
    assert(r && how.test(r.how), 'not read back: ' + (r && r.how));
    valid(r.S, r.how);
    assert(r.S.frames.length === 3 && r.S.plate === 'p2' && (r.S.decor || []).length === 5, r.how + ': frames / core lost');
    for (const u of FLATS2) { assert(Math.abs(PP.unitArea(S, u) - PP.unitArea(r.S, u)) < 1e-2, r.how + ' ' + u + ' area'); assert(PP.config(S, u) === PP.config(r.S, u), u + ' config'); works(r.S, u); }
  }
});

// ------------------------------------------------ number of flats per plate
console.log('number of flats');
const flatsOf = (S) => S.order.filter((u) => !S.units[u].fixed);

test('plate 1 takes 4–8 flats; only W and E can be cut', () => {
  const R = PP.unitRange(fresh(), opt3);
  assert(R.now === 6 && R.min === 4 && R.max === 8, R.min + '–' + R.max);
  assert(R.cuttable.slice().sort().join() === 'E,W', 'cuttable ' + R.cuttable);
  for (const n of [3, 9]) assert(!PP.unitPlans(fresh(), n, opt3).ok, n + ' flats accepted');
});

test('plate 1 re-planned to 4 flats with chosen bedrooms and area', () => {
  const S = fresh(), P = PP.unitPlans(S, 4, opt3);
  assert(P.ok && P.options.length > 1, 'no grouping options');
  const specs = P.options[0].rows.map(() => null);
  const rows = P.options[0].rows;
  const m = rows.findIndex((r) => r.kind === 'merge'), k = rows.findIndex((r) => r.kind === 'keep' && r.from[0] === 'W');
  specs[m] = { area: 170 };  // a merged flat, grown
  specs[k] = { bhk: 4 };     // a kept flat, re-planned
  const r = PP.setUnitCount(S, 4, 0, specs, opt3);
  assert(r.ok, r.msg);
  assert(flatsOf(S).length === 4, flatsOf(S).length + ' flats');
  valid(S, '4 flats');
  flatsOf(S).forEach((u) => works(S, u));
  assert(Math.abs(PP.unitArea(S, r.units[m]) - 170) < 0.1, 'merged area ' + PP.unitArea(S, r.units[m]).toFixed(2));
  assert(PP.config(S, r.units[k]) === '4BHK', 'W is ' + PP.config(S, r.units[k]));
  // the merged pair's old kitchen (now a utility) must not end up cut off
  // when a bedroom is added next to it — it becomes a toilet / dress
  const S3 = fresh(), four = rows.map(() => null);
  four[m] = { bhk: 4 };
  const r3 = PP.setUnitCount(S3, 4, 0, four, opt3);
  assert(r3.ok && PP.config(S3, r3.units[m]) === '4BHK', 'merged B + C → 4BHK: ' + r3.msg);
  works(S3, r3.units[m]);
  // a spec a flat can't take is refused whole, with the reason
  const S2 = fresh(), bad = rows.map(() => null), n = rows.findIndex((r) => r.kind === 'merge' && r.from.includes('NE'));
  bad[n] = { bhk: 5 };
  const r2 = PP.setUnitCount(S2, 4, 0, bad, opt3);
  assert(!r2.ok && /would not work|can't reach/.test(r2.msg), 'impossible 5BHK accepted: ' + r2.msg);
  assert(flatsOf(S2).length === 6 || !r2.ok, 'partial result');
  assert(coreSig(S) === coreSig(fresh()), 'core moved');
});

test('plate 1 re-planned to 8 flats; a blank area takes what the twin leaves', () => {
  const S = fresh(), P = PP.unitPlans(S, 8, opt3);
  const rows = P.options[0].rows, i = rows.findIndex((r) => r.kind === 'split' && r.part === 1);
  const whole = PP.unitArea(S, rows[i].from[0]);
  const specs = rows.map(() => null);
  specs[i] = { area: 120 };
  const r = PP.setUnitCount(S, 8, 0, specs, opt3);
  assert(r.ok, r.msg);
  assert(flatsOf(S).length === 8, flatsOf(S).length + ' flats');
  valid(S, '8 flats');
  flatsOf(S).forEach((u) => works(S, u));
  const a = PP.unitArea(S, r.units[i]), b = PP.unitArea(S, r.units[i + 1]);
  assert(Math.abs(a - 120) < 0.1 && Math.abs(a + b - whole) < 0.5, 'parts ' + a.toFixed(2) + ' + ' + b.toFixed(2) + ' of ' + whole.toFixed(2));
});

plate2('plate 2 takes 3–6 flats: one per wing at least, two per wing at most', () => {
  const R = PP.unitRange(fresh2(), opt3);
  assert(R.min === 3 && R.max === 6 && !R.cuttable.length, R.min + '–' + R.max);
  assert(!PP.unitPlans(fresh2(), 7, opt3).ok, '7 flats accepted');
  const S = fresh2();
  const r = PP.setUnitCount(S, 3, 0, null, opt3);
  assert(r.ok, r.msg);
  valid(S, '3 flats');
  flatsOf(S).forEach((u) => works(S, u));
  const wings = new Set(flatsOf(S).map((u) => PP.unitFrame(S, u).id));
  assert(flatsOf(S).length === 3 && wings.size === 3, 'not one flat per wing');
});

// ------------------------------------------- plate 3 (4 apartments a core)
console.log('plate 3 (para_planner3.dxf, 4 apartments to a core)');
const fresh3 = () => { const S = PP.createState(ctx.PP_SEED3); PP.build(S, { snap: true }); return S; };
const plate3 = (name, fn) => test(name, () => { ctx.PP_UNDERLAY = ctx.PP_UNDERLAY3; try { fn(); } finally { ctx.PP_UNDERLAY = U1; } });
const APTS = ['A1', 'A2', 'A3', 'A4'];

plate3('plate 3 seed: four 5BHK apartments that work, entered through their own lobby', () => {
  const S = fresh3();
  valid(S, 'seed 3');
  assert(flatsOf(S).join() === APTS.join(), 'flats ' + flatsOf(S));
  for (const u of APTS) {
    works(S, u);
    assert(PP.config(S, u) === '5BHK', u + ' ' + PP.config(S, u));
    const e = PP.evaluateUnit(S, u);
    assert(e.entry && S.rooms[e.entry.room].name === 'Entrance lobby', u + ' enters through ' + (e.entry && S.rooms[e.entry.room].name));
  }
  const a = (u) => PP.unitArea(S, u).toFixed(3);
  assert(a('A1') === a('A4') && a('A2') === a('A3'), 'left and right differ');
});

plate3('plate 3 cells sit on the DXF wall lines', () => {
  const S = fresh3(), L = ctx.PP_UNDERLAY3.lines;
  // a wall centreline corner is within a half-thickness of the drawn faces
  const near = (x, y) => L.some((l) => {
    const dx = l[2] - l[0], dy = l[3] - l[1], t = Math.max(0, Math.min(1, ((x - l[0]) * dx + (y - l[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(l[0] + t * dx - x, l[1] + t * dy - y) < 0.16;
  });
  let n = 0, hit = 0;
  for (const c of S.cells) {
    if (PP.isFixedRoom(S, c.room)) continue;
    for (const [x, y] of [[c.x0, c.y0], [c.x1, c.y0], [c.x1, c.y1], [c.x0, c.y1]]) { n++; if (near(x, y)) hit++; }
  }
  assert(hit / n > 0.9, 'only ' + hit + ' of ' + n + ' room corners lie on the drawing');
});

plate3('plate 3: scaling every apartment ± and changing its BHK', () => {
  for (const u of APTS) for (const pct of [8, -6]) {
    const S = fresh3(), a0 = PP.unitArea(S, u);
    PP.scaleUnit(S, u, a0 * pct / 100, opt3);
    assert(Math.abs(PP.unitArea(S, u) - a0 * (1 + pct / 100)) < 0.05, u + ' ' + pct + '%');
    valid(S, u + ' ' + pct + '%'); APTS.forEach((v) => works(S, v));
  }
  for (const [u, n] of [['A1', 4], ['A2', 3]]) {
    const S = fresh3(), r = PP.setBedrooms(S, u, n, opt3);
    assert(r.ok && PP.bedrooms(S, u) === n, u + '→' + n + ': ' + r.log.join('; '));
    valid(S, u + '→' + n); works(S, u);
  }
});

plate3('plate 3 takes 2–8 a core: every apartment can be cut around a shared lobby', () => {
  const R = PP.unitRange(fresh3(), opt3);
  assert(R.min === 2 && R.max === 8 && R.cuttable.length === 4, R.min + '–' + R.max + ' cuttable ' + R.cuttable);
  const S = fresh3(), r = PP.setUnitCount(S, 8, 0, null, opt3);
  assert(r.ok, r.msg);
  valid(S, '8 a core');
  assert(flatsOf(S).length === 8, flatsOf(S).length + ' flats');
  flatsOf(S).forEach((u) => works(S, u));
  const shared = Object.values(S.rooms).filter((x) => x.released);
  assert(shared.length === 4 && shared.every((x) => x.type === 'corridor' && S.units[x.unit].fixed), 'lobbies not shared');
  // and back to 4: the shared lobbies return to their apartments
  const b = PP.setUnitCount(S, 4, 0, null, opt3);
  assert(b.ok, b.msg);
  flatsOf(S).forEach((u) => works(S, u));
  assert(!Object.values(S.rooms).some((x) => x.released), 'a shared lobby was not returned');
});

plate3('plate 3 at 2 a core: each side becomes one apartment with the side lobby as its own', () => {
  const S = fresh3(), r = PP.setUnitCount(S, 2, 0, null, opt3);
  assert(r.ok, r.msg);
  valid(S, '2 a core');
  assert(flatsOf(S).length === 2, flatsOf(S).length + ' flats');
  flatsOf(S).forEach((u) => works(S, u));
  assert(!Object.values(S.rooms).some((x) => /Lobby passage/.test(x.name) && S.units[x.unit].fixed), 'side lobby still in the core');
  const u = flatsOf(S)[0], b = PP.setBedrooms(S, u, PP.bedrooms(S, u) - 1, opt3); // the typology still changes after
  assert(b.ok, b.log.join('; '));
  works(S, u);
});

plate3('plate 3: plan file and DXF keep apartments and shared lobbies', () => {
  const S = fresh3();
  PP.splitUnit(S, 'A1', [{ area: 'cut' }, { area: 'cut' }], opt3);
  const J = PP.deserialize(JSON.parse(JSON.stringify(PP.serialize(S))));
  assert(Object.values(J.rooms).some((x) => x.released && x.released.unit === 'A1'), 'shared lobby forgot its apartment');
  const r = PP.planFromDXF(PP.parseDXF(PP.toDXF(S)));
  assert(r && r.S.plate === 'p3', 'not read back');
  valid(r.S, 'dxf 3');
  for (const u of flatsOf(S)) { assert(Math.abs(PP.unitArea(S, u) - PP.unitArea(r.S, u)) < 1e-3, u); works(r.S, u); }
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
