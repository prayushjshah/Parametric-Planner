// Seed plan traced from para_planner2.dxf (layer WALL-03) on wall centrelines.
//
// The plate is three wings round a central lift lobby. The DXF draws the north
// wing in model space and inserts the same wing twice as a block, rotated
// about ±121° (one copy mirrored). So the wing is traced once, in the block's
// own axis-aligned frame, and placed three times.
//
// Each wing lives in its own *frame*: the planner edits it in straight
// "layout" coordinates and draws it rotated into place:
//     world = to + R(rot) · (layout − at)
// Layout bands keep the wings apart (north 0…26, south-west 200…225,
// south-east 375…400) so walls of different wings never weld. World frame:
// metres, origin at DXF (6544, −1250), same as data/underlay2.js.
(function () {
  'use strict';
  // one wing, in block coordinates (x 0…25, y 0…13.6; the lobby is at y < 1.8)
  const LEFT = [
    ['bedroom', 'Bedroom 3', [[0.075, 5.05, 4.675, 8.575]]],
    ['passage', 'Bedroom lobby', [[4.675, 7.325, 6.175, 8.575]]],
    ['toilet', 'Toilet 2', [[4.675, 5.05, 6.175, 7.325]]],
    ['dress', 'Dress', [[0.675, 8.575, 2.875, 11.0]]],
    ['toilet', 'Toilet 1', [[0.675, 11.95, 2.875, 13.575], [2.05, 11.0, 2.875, 11.95]]],
    ['bedroom', 'Bedroom 1', [[2.875, 8.575, 6.175, 13.575]]],
    ['bedroom', 'Bedroom 2', [[6.175, 8.575, 8.775, 12.225]]],
    ['dining', 'Dining', [[6.175, 5.05, 8.775, 8.575]]],
    ['living', 'Living', [[8.775, 5.05, 12.475, 11.0]]],
    ['balcony', 'Balcony', [[9.35, 11.0, 12.475, 13.575]]],
    ['foyer', 'Foyer', [[10.375, 1.8, 12.475, 3.335], [11.125, 3.335, 12.475, 5.05]]],
    ['kitchen', 'Kitchen', [[7.375, 2.375, 10.375, 5.05], [10.375, 3.335, 11.125, 5.05]]],
  ];
  // the right-hand flat mirrors the left one about x = 12.475, except at the
  // top of the living room, where the drawing differs
  const MX = 24.95;
  const mirror = (r) => [MX - r[2], r[1], MX - r[0], r[3]];
  const DIFF = {
    'Bedroom 2': [[16.175, 8.575, 18.775, 11.625]],
    Living: [[12.475, 5.05, 16.175, 11.625]],
    Balcony: [[15.475, 11.625, 18.775, 13.575]],
  };
  const RIGHT = LEFT.map(([t, n, rs]) => [t, n, DIFF[n] || rs.map(mirror)]);
  const CORE = [
    ['corridor', 'Lobby', [[10.375, 0.0, 14.575, 1.8]]],
    ['shaft', 'Duct', [[0.675, 11.0, 2.05, 11.95]]],
    ['shaft', 'Duct', [[6.175, 2.375, 7.375, 5.05]]],
    ['shaft', 'Duct', [mirror([0.675, 11.0, 2.05, 11.95])]],
    ['shaft', 'Duct', [mirror([6.175, 2.375, 7.375, 5.05])]],
  ];

  // wings: placement of block coordinates in the layout, and the frame that
  // puts the layout into the world (from the DXF's INSERT records)
  const WINGS = [
    { id: 'N', name: 'North wing', place: (r) => [r[0] + 0.749, r[1] + 19.862, r[2] + 0.749, r[3] + 19.862],
      frame: { rot: 0, at: [0, 0], to: [0, 0], band: [-100, 100] }, left: 'NW', right: 'NE' },
    { id: 'SW', name: 'South-west wing', place: (r) => [r[0] + 200, r[1], r[2] + 200, r[3]],
      frame: { rot: 121.1037349937552, at: [200, 0], to: [16.1421, 3.1826], band: [100, 300] }, left: 'SW', right: 'W' },
    { id: 'SE', name: 'South-east wing', place: (r) => [400 - r[2], r[1], 400 - r[0], r[3]], // mirrored insert
      frame: { rot: 238.8962650062448, at: [400, 0], to: [10.4807, 3.1826], band: [300, 500] }, left: 'SE', right: 'E' },
  ];
  const FLAT = {
    NW: 'Unit 1 - North-west', NE: 'Unit 2 - North-east', E: 'Unit 3 - East',
    SE: 'Unit 4 - South-east', SW: 'Unit 5 - South-west', W: 'Unit 6 - West',
  };

  const units = [], core = [];
  const flats = {};
  for (const w of WINGS) {
    const put = (rooms) => rooms.map(([t, n, rs]) => [t, n, rs.map(w.place)]);
    flats[w.left] = put(LEFT);
    flats[w.right] = put(RIGHT);
    for (const [t, n, rs] of put(CORE)) core.push([t, n + (t === 'corridor' ? ' ' + w.id : ''), rs]);
  }
  for (const id of ['NW', 'NE', 'E', 'SE', 'SW', 'W']) units.push({ id, name: FLAT[id], rooms: flats[id] });
  units.push({ id: 'CORE', name: 'Core', fixed: true, rooms: core });

  const frames = WINGS.map((w) => ({ id: w.id, name: w.name, ...w.frame }));

  // central lobby (world): the two lifts, the two angled stairs, and the hall
  // that joins the three wing lobbies
  const toWorld = (f, x, y) => {
    const a = f.rot * Math.PI / 180, dx = x - f.at[0], dy = y - f.at[1];
    return [f.to[0] + Math.cos(a) * dx - Math.sin(a) * dy, f.to[1] + Math.sin(a) * dx + Math.cos(a) * dy];
  };
  const hullPts = [];
  for (const w of WINGS) {
    const r = w.place([10.375, 0.0, 14.575, 1.8]);
    for (const [x, y] of [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]]) hullPts.push(toWorld(w.frame, x, y));
  }
  const lifts = [
    [[10.991, 10.535], [13.148, 10.535], [13.148, 12.814], [10.991, 12.814]],
    [[13.298, 10.535], [15.457, 10.535], [15.457, 12.814], [13.298, 12.814]],
  ];
  for (const l of lifts) hullPts.push(...l);
  const hull = (P) => {
    const p = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (const q of p.reverse()) { while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    return lo.slice(0, -1).concat(up.slice(0, -1)).map((q) => q.map((v) => Math.round(v * 1000) / 1000));
  };
  const decor = [
    { type: 'corridor', name: 'Lift lobby', pts: hull(hullPts) },
    { type: 'lift', name: 'Lift 1', pts: lifts[0] },
    { type: 'lift', name: 'Lift 2', pts: lifts[1] },
    { type: 'stair', name: 'Stair 1', pts: [[5.21, 18.564], [6.843, 21.44], [11.435, 18.799], [9.761, 15.92]] },
    { type: 'stair', name: 'Stair 2', pts: [[14.744, 19.279], [17.462, 20.86], [18.587, 18.928], [17.798, 18.502], [18.907, 16.55], [16.924, 15.422]] },
  ];

  // flats per floor: one per wing at least (a 222 m² 4BHK each); each wing
  // lobby meets only two flat entrances
  const limits = { min: 3, max: 6, minWhy: 'one flat per wing is the fewest the three lobbies serve', maxWhy: 'each wing lobby meets only two flat entrances' };
  window.PP_SEED2 = { name: 'Typical floor - para_planner2.dxf', plate: 'p2', limits, frames, decor, units };
})();
