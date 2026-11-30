// Seed plan traced from para_planner3.dxf (layer WALL-03) on wall centrelines.
//
// Four apartments to a core, one per quadrant. The plate is mirror-symmetric
// left / right about x = 31.8285; the north apartments mirror the south ones
// about y = 14.4095 except the rooms beside the lobby. The core — two stairs,
// three lifts, the lift lobby and a short passage on each side — is traced
// across the whole plate. Each apartment is entered from that passage through
// its own lobby (the strip at x 15–18), which the kitchen block, a store and
// a powder room open off.
// Frame: metres, origin at DXF (5986, −1208), same as data/underlay3.js.
(function () {
  'use strict';
  const MX = 63.657, MY = 28.819; // mirror sums: x' = MX − x, y' = MY − y

  // south-west apartment
  const APT = [
    // entrance lobby, and the rooms off it
    ['foyer', 'Entrance lobby', [[15.039, 7.434, 18.059, 13.725]]],
    ['study', 'Store', [[18.059, 7.434, 21.142, 11.637]]],
    ['toilet', 'Powder room', [[18.059, 11.637, 21.142, 13.725]]],
    // kitchen block in the side recess
    ['passage', 'Kitchen lobby', [[11.993, 7.879, 15.039, 9.243]]],
    ['toilet', 'WC', [[10.512, 7.879, 11.993, 9.243]]],
    ['kitchen', 'Kitchen', [[11.783, 9.243, 15.039, 11.682]]],
    ['utility', 'Utility', [[10.512, 9.243, 11.783, 11.682]]],
    ['balcony', 'Dry balcony', [[11.783, 11.682, 15.039, 13.075]]],
    // day rooms
    ['passage', 'Hall', [[14.811, 5.779, 17.278, 7.434]]],
    ['living', 'Living', [[10.985, 0.412, 14.811, 7.879]]],
    ['study', 'Bar / pantry', [[14.811, 2.572, 17.278, 5.779]]],
    ['dining', 'Family / dining', [[17.278, 0.412, 21.142, 7.434]]],
    // bedroom wing
    ['passage', 'Passage', [[5.168, 4.248, 10.985, 5.355]]],
    ['bedroom', 'Bedroom 1', [[0.717, 1.828, 5.168, 5.355]]],
    ['toilet', 'Toilet 1', [[2.392, 5.355, 5.168, 7.016]]],
    ['bedroom', 'Bedroom 2', [[5.168, 5.355, 8.486, 9.234]]],
    ['toilet', 'Toilet 2', [[8.486, 5.355, 10.985, 6.95]]],
    ['bedroom', 'Bedroom 3', [[5.168, 0.412, 8.486, 4.248]]],
    ['toilet', 'Toilet 3', [[8.486, 2.603, 10.985, 4.248]]],
    ['dress', 'Dress 3', [[8.486, 0.412, 10.985, 2.603]]],
    // inner wing
    ['passage', 'Gallery', [[21.142, 6.163, 26.569, 7.434]]],
    ['bedroom', 'Bedroom 4', [[23.228, 2.424, 26.569, 6.163]]],
    ['toilet', 'Toilet 4', [[21.65, 3.579, 23.228, 6.163]]],
    ['dress', 'Dress 4', [[21.65, 2.424, 23.228, 3.579]]],
    ['bedroom', 'Bedroom 5', [[26.569, 0.412, 30.108, 4.761]]],
    ['passage', 'Passage 5', [[26.569, 4.761, 27.613, 7.434]]],
    ['toilet', 'Toilet 5', [[27.613, 4.761, 29.221, 7.434]]],
  ];
  // in the north apartments these sit differently (given for the north-west one)
  const NORTH = { 'Entrance lobby': [15.039, 15.8, 18.059, 21.385], 'Powder room': [18.059, 15.8, 21.142, 18.492], Store: [18.059, 18.492, 21.142, 21.385] };
  const DUCTS = [
    [0.717, 5.355, 2.392, 7.016], [8.486, 6.95, 10.985, 7.879], [8.486, 7.879, 10.512, 8.323],
    [21.142, 2.424, 21.65, 6.163], [29.221, 4.761, 30.108, 7.434], [14.811, 0.412, 17.278, 2.572],
  ];

  const fx = (r) => [MX - r[2], r[1], MX - r[0], r[3]];
  const fy = (r) => [r[0], MY - r[3], r[2], MY - r[1]];
  const QUADS = [ // south-west, north-west, north-east, south-east
    { f: (r) => r, S: 'South-west' },
    { f: fy, S: 'North-west', north: (r) => r },
    { f: (r) => fx(fy(r)), S: 'North-east', north: fx },
    { f: fx, S: 'South-east' },
  ];
  const HUE = ['#3fd0ff', '#ffd45d', '#5dffa0', '#ff8f6b'];
  const units = [], core = [];
  QUADS.forEach((q, i) => {
    const rooms = APT.map(([t, n, rs]) => [t, n, q.north && NORTH[n] ? [q.north(NORTH[n])] : rs.map(q.f)]);
    units.push({ id: 'A' + (i + 1), name: 'Apartment ' + (i + 1) + ' - ' + q.S, hue: HUE[i], rooms });
    DUCTS.forEach((d) => core.push(['shaft', 'Duct', [q.f(d)]]));
  });

  // core (left half, mirrored; the middle spans the axis)
  const both = (t, n, rs) => { core.push([t, n + ' W', rs]); core.push([t, n + ' E', rs.map(fx)]); };
  both('corridor', 'Lobby passage', [[15.039, 13.725, 18.059, 15.8], [18.059, 13.725, 21.633, 15.8]]);
  both('corridor', 'Stair lobby', [[21.633, 13.725, 27.688, 16.268]]);
  both('corridor', 'Lobby link', [[25.608, 16.268, 27.688, 17.291]]);
  both('stair', 'Stair', [[21.633, 9.494, 27.688, 13.725]]);
  both('shaft', 'Core wall', [[21.142, 7.434, 21.633, 13.725]]);
  both('shaft', 'Core wall', [[21.142, 15.8, 21.633, 21.385]]);
  both('shaft', 'Services', [[21.633, 16.268, 25.608, 19.142]]);
  both('shaft', 'Service shaft', [[11.783, 13.075, 15.039, 15.744]]);
  core.push(['corridor', 'Lift lobby', [[27.688, 14.216, MX - 27.688, 17.291]]]);
  core.push(['lift', 'Lift 1', [[27.688, 10.761, 31.01, 14.216]]]);
  core.push(['lift', 'Lift 2', [[31.01, 10.761, MX - 31.01, 14.216]]]);
  core.push(['lift', 'Lift 3', [[MX - 31.01, 10.761, MX - 27.688, 14.216]]]);
  // behind the shear walls: the fire passage between the stairs, and the
  // enclosed services north of the lift lobby (no flat opens onto either)
  core.push(['shaft', 'Fire passage', [[21.633, 7.434, MX - 21.633, 9.494], [27.688, 9.494, MX - 27.688, 10.761]]]);
  core.push(['shaft', 'Services N', [[21.633, 19.142, MX - 21.633, 21.385], [25.608, 17.291, MX - 25.608, 19.142]]]);
  units.push({ id: 'CORE', name: 'Core', fixed: true, rooms: core });

  // apartments per core: 2 (an apartment per side, taking the side's lobby
  // passage) to 8 (each apartment cut in two, its entrance lobby shared)
  const limits = { min: 2, max: 8, minWhy: 'two is one apartment per side of the core', maxWhy: 'each apartment can be cut in two around its entrance lobby' };
  window.PP_SEED3 = { name: 'Typical floor - para_planner3.dxf', plate: 'p3', limits, units };
})();
