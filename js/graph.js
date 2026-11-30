// Spatial graph: derives walls, wall segments and room adjacency from cells.
//
// Every cell contributes four half-edges ("sides"). Collinear sides that
// overlap are welded into one wall (union-find), so a wall knows every cell on
// its negative side (cells whose R/T edge it is) and positive side (L/B edge).
// Moving a wall rewrites that coordinate on every attached cell, which is what
// keeps neighbours glued: no gaps or overlaps can open along a shared wall.
(function (PP) {
  'use strict';
  const EPS = 0.015; // weld tolerance (m)
  const OVL = 0.005;

  function sides(c) {
    return [
      { cell: c, side: 'L', axis: 'x', sgn: 1, a: c.y0, b: c.y1, p: c.x0 },
      { cell: c, side: 'R', axis: 'x', sgn: -1, a: c.y0, b: c.y1, p: c.x1 },
      { cell: c, side: 'B', axis: 'y', sgn: 1, a: c.x0, b: c.x1, p: c.y0 },
      { cell: c, side: 'T', axis: 'y', sgn: -1, a: c.x0, b: c.x1, p: c.y1 },
    ];
  }
  const KEY = { L: 'x0', R: 'x1', B: 'y0', T: 'y1' };
  PP.sideKey = KEY;

  // live position of a wall = the coordinate of any attached side
  PP.wallPos = (w) => w.sides[0].cell[KEY[w.sides[0].side]];
  PP.setWall = function (w, p) { for (const s of w.sides) s.cell[KEY[s.side]] = p; };
  PP.sideSpan = (s) => (s.axis === 'x' ? [s.cell.y0, s.cell.y1] : [s.cell.x0, s.cell.x1]);

  PP.build = function (S, opts) {
    opts = opts || {};
    const all = [];
    for (const c of S.cells) all.push(...sides(c));
    const par = all.map((_, i) => i);
    const find = (i) => (par[i] === i ? i : (par[i] = find(par[i])));
    all.forEach((s, i) => (s.i = i));
    for (const axis of ['x', 'y']) {
      const list = all.filter((s) => s.axis === axis).sort((a, b) => a.p - b.p);
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length && list[j].p - list[i].p < EPS; j++) {
          const A = list[i], B = list[j];
          if (Math.min(A.b, B.b) - Math.max(A.a, B.a) > OVL) par[find(A.i)] = find(B.i);
        }
      }
    }
    const groups = new Map();
    for (const s of all) {
      const r = find(s.i);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(s);
    }

    const cols = PP.columns(S);
    const walls = [], segs = [], sideWall = new Map(), adj = new Map();
    let n = 0;
    for (const g of groups.values()) {
      const w = { id: 'w' + (n++), axis: g[0].axis, sides: g, a: Math.min(...g.map((s) => s.a)), b: Math.max(...g.map((s) => s.b)) };
      if (opts.snap && g.length > 1) {
        const m = Math.round((g.reduce((t, s) => t + s.p, 0) / g.length) * 1000) / 1000;
        PP.setWall(w, m);
      }
      const p = PP.wallPos(w);
      w.fixed = g.some((s) => PP.isFixedRoom(S, s.cell.room));
      w.units = [...new Set(g.map((s) => S.rooms[s.cell.room].unit))];
      // structural column embedded in this wall line -> wall is pinned. The
      // column must sit *in* the wall (its centre within 0.3 m of the line);
      // a column standing in a balcony or room next to the wall, or one at
      // the wall's end (a corner column), does not pin it.
      w.column = cols.some((k) => {
        const [k0, k1, ka, kb] = w.axis === 'x' ? [k[0], k[2], k[1], k[3]] : [k[1], k[3], k[0], k[2]];
        const mid = (ka + kb) / 2;
        return Math.abs((k0 + k1) / 2 - p) <= 0.3 && mid > w.a + 0.3 && mid < w.b - 0.3;
      });
      for (const s of g) sideWall.set(s.cell.id + s.side, w);

      // split the wall into elementary segments and classify each
      const cuts = [...new Set(g.flatMap((s) => [s.a, s.b]))].sort((a, b) => a - b);
      w.segs = [];
      for (let i = 0; i + 1 < cuts.length; i++) {
        const a = cuts[i], b = cuts[i + 1];
        if (b - a < OVL) continue;
        const mid = (a + b) / 2;
        const neg = g.find((s) => s.sgn < 0 && s.a < mid && s.b > mid);
        const pos = g.find((s) => s.sgn > 0 && s.a < mid && s.b > mid);
        if (!neg && !pos) continue;
        const rn = neg && S.rooms[neg.cell.room], rp = pos && S.rooms[pos.cell.room];
        const fx = (r) => r && PP.TYPES[r.type].fixed;
        let kind;
        if (!rn || !rp) kind = fx(rn || rp) ? 'core' : 'exterior';
        else if (rn === rp) kind = 'open';
        else if (fx(rn) && fx(rp)) kind = 'coreint';
        else if (fx(rn) || fx(rp)) kind = 'core';
        else if (rn.unit === rp.unit) kind = 'partition';
        else kind = 'demising';
        const seg = { wall: w, axis: w.axis, p, a, b, kind, neg: neg && neg.cell, pos: pos && pos.cell };
        w.segs.push(seg);
        segs.push(seg);
        if (rn && rp && rn !== rp) {
          const k = rn.id < rp.id ? rn.id + '|' + rp.id : rp.id + '|' + rn.id;
          const e = adj.get(k) || { a: rn.id < rp.id ? rn.id : rp.id, b: rn.id < rp.id ? rp.id : rn.id, len: 0, kind };
          e.len += b - a;
          adj.set(k, e);
        }
      }
      const rank = ['core', 'demising', 'exterior', 'partition', 'coreint', 'open'];
      w.kind = rank.find((k) => w.segs.some((s) => s.kind === k)) || 'open';
      w.locked = w.fixed || w.column;
      walls.push(w);
    }
    return { walls, segs, sideWall, adj: [...adj.values()] };
  };

  // RCC columns from the DXF, minus solid blocks drawn inside the core
  // (landings, beams) which are not part of the unit structure grid
  // (cached per underlay; plans with angled wings don't use the column grid)
  let colCache = null, colSrc;
  PP.columns = function (S) {
    if (PP.framed(S) || S.plate === 'generated') return []; // a generated plate has no drawn columns
    if (colCache && colSrc === window.PP_UNDERLAY) return colCache;
    colSrc = window.PP_UNDERLAY;
    const all = (window.PP_UNDERLAY && PP_UNDERLAY.columns) || [];
    colCache = all.filter((k) => {
      const x = (k[0] + k[2]) / 2, y = (k[1] + k[3]) / 2;
      return !S.cells.some((c) => PP.isFixedRoom(S, c.room) && x > c.x0 + 0.3 && x < c.x1 - 0.3 && y > c.y0 + 0.3 && y < c.y1 - 0.3);
    });
    return colCache;
  };

  // length of a side that faces open air (no cell across the wall)
  PP.exposedLen = function (s, w) {
    let L = 0;
    for (const g of w.segs) {
      const mine = s.sgn < 0 ? g.neg === s.cell : g.pos === s.cell;
      const other = s.sgn < 0 ? g.pos : g.neg;
      if (mine && !other) L += g.b - g.a;
    }
    return L;
  };

  // window-able length (open air or the unit's own balcony) on the boundary
  // of an arbitrary rect lying inside `cell`
  PP.rectExposure = function (S, T, cell, r) {
    let L = 0;
    for (const g of T.segs) {
      if (g.neg !== cell && g.pos !== cell) continue;
      const other = g.neg === cell ? g.pos : g.neg;
      if (other ? !PP.typeOf(S, other).outdoor : g.kind !== 'exterior') continue;
      const onEdge = g.axis === 'x' ? (Math.abs(g.p - r.x0) < 1e-6 || Math.abs(g.p - r.x1) < 1e-6) : (Math.abs(g.p - r.y0) < 1e-6 || Math.abs(g.p - r.y1) < 1e-6);
      if (!onEdge) continue;
      const [a, b] = g.axis === 'x' ? [r.y0, r.y1] : [r.x0, r.x1];
      L += Math.max(0, Math.min(b, g.b) - Math.max(a, g.a));
    }
    return L;
  };
})(window.PP = window.PP || {});
