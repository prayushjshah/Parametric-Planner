// Constraint solver: wall travel ranges, area scaling, typology re-partition.
(function (PP) {
  'use strict';
  const E = 1e-6;
  const OPP = { L: 'R', R: 'L', B: 'T', T: 'B' };

  // ---------------------------------------------------------------- ranges
  // Feasible interval [lo, hi] for a wall's position, with the reason that
  // binds each end. Constraints: locked elements, min/max room sides, the
  // envelope tolerance on open-air faces, and a sweep test against every cell
  // that is not attached to the wall (nothing may be overrun).
  PP.wallRange = function (S, T, w, opt) {
    const p = PP.wallPos(w);
    if (w.locked) {
      const why = w.fixed ? 'core / corridor boundary' : 'structural column';
      return { lo: p, hi: p, locked: true, loWhy: why, hiWhy: why };
    }
    let lo = -Infinity, hi = Infinity, loWhy = '', hiWhy = '';
    const up = (v, why) => { if (v < hi) { hi = v; hiWhy = why; } };
    const dn = (v, why) => { if (v > lo) { lo = v; loWhy = why; } };
    const tol = opt.envTol;
    const mine = new Set(w.sides.map((s) => s.cell));
    for (const s of w.sides) {
      const c = s.cell, t = PP.typeOf(S, c), nm = S.rooms[c.room].name;
      let min = PP.cellMin(S, c, w.axis);
      // single-cell rooms also keep their minimum area (a 2.7 m wide bedroom
      // can't be squeezed to 7 m²) — never stricter than the room as drawn
      if (t.minArea && !S.cells.some((q) => q !== c && q.room === c.room)) {
        const perp = w.axis === 'x' ? c.y1 - c.y0 : c.x1 - c.x0;
        const drawn = w.axis === 'x' ? c.o[2] - c.o[0] : c.o[3] - c.o[1];
        min = Math.max(min, Math.min(t.minArea / perp, drawn));
      }
      const [c0, c1] = w.axis === 'x' ? [c.x0, c.x1] : [c.y0, c.y1];
      const [o0, o1] = w.axis === 'x' ? [c.o[0], c.o[2]] : [c.o[1], c.o[3]];
      const exposed = PP.exposedLen(s, w) > 0.01;
      if (s.sgn > 0) { // wall is this cell's low edge
        up(c1 - min, nm + ' min ' + min.toFixed(2) + ' m');
        if (t.max) dn(c1 - t.max, nm + ' max ' + t.max + ' m');
        if (exposed) dn(o0 - tol, 'envelope +' + tol + ' m');
      } else {
        dn(c0 + min, nm + ' min ' + min.toFixed(2) + ' m');
        if (t.max) up(c0 + t.max, nm + ' max ' + t.max + ' m');
        if (exposed) up(o1 + tol, 'envelope +' + tol + ' m');
      }
    }
    for (const q of S.cells) {
      if (mine.has(q)) continue;
      const [qa, qb, q0, q1] = w.axis === 'x' ? [q.y0, q.y1, q.x0, q.x1] : [q.x0, q.x1, q.y0, q.y1];
      if (!w.sides.some((s) => Math.min(s.b, qb) - Math.max(s.a, qa) > 0.005)) continue;
      const nm = S.rooms[q.room].name;
      if (q0 >= p - E) up(q0, 'clash ' + nm);
      else if (q1 <= p + E) dn(q1, 'clash ' + nm);
    }
    // angled wings: nothing may run into another wing or the drawn core
    if (PP.framed(S) && !w.fixed) {
      const f = PP.frameOf(S, w.sides[0].cell), obs = PP.obstacles(S, f);
      const hit = (pos) => {
        for (const s of w.sides) {
          const c = s.cell, r = [c.x0, c.y0, c.x1, c.y1];
          r[IDX[s.side]] = pos;
          if (r[2] - r[0] < 1e-6 || r[3] - r[1] < 1e-6) continue;
          const h = PP.worldHit(f, r, obs);
          if (h) return h;
        }
        return null;
      };
      if (!hit(p)) {
        for (const dir of [1, -1]) {
          const lim = dir > 0 ? hi : lo, far = isFinite(lim) ? lim : p + dir * 10;
          if (Math.abs(far - p) < 1e-4) continue;
          const h = hit(far);
          if (!h) continue;
          let ok = p, bad = far;
          for (let i = 0; i < 18; i++) { const m = (ok + bad) / 2; if (hit(m)) bad = m; else ok = m; }
          if (dir > 0) { hi = ok; hiWhy = 'clash ' + h; } else { lo = ok; loWhy = 'clash ' + h; }
        }
      }
    }
    if (lo > p) lo = p; // already out of bounds: allow staying put only
    if (hi < p) hi = p;
    return { lo, hi, locked: hi - lo < 1e-4, loWhy, hiWhy };
  };
  const IDX = { L: 0, B: 1, R: 2, T: 3 };

  // ------------------------------------------------- world clashes (wings)
  // Cells of one frame are checked against everything they can't see in
  // layout space: cells of the other frames and the drawn core outlines.
  const TOL = 0.02; // touching, or overlapping by under 2 cm, is fine
  const bbox = (P) => [Math.min(...P.map((q) => q[0])), Math.min(...P.map((q) => q[1])), Math.max(...P.map((q) => q[0])), Math.max(...P.map((q) => q[1]))];
  function hull(P) {
    const p = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (const q of p.reverse()) { while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    return lo.slice(0, -1).concat(up.slice(0, -1));
  }
  function separated(A, B) {
    for (let i = 0; i < A.length; i++) {
      const p = A[i], q = A[(i + 1) % A.length];
      let nx = q[1] - p[1], ny = p[0] - q[0];
      const L = Math.hypot(nx, ny);
      if (L < 1e-9) continue;
      nx /= L; ny /= L;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const v of A) { const d = v[0] * nx + v[1] * ny; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
      for (const v of B) { const d = v[0] * nx + v[1] * ny; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
      if (a1 < b0 + TOL || b1 < a0 + TOL) return true;
    }
    return false;
  }
  PP.polyClash = (A, B) => !separated(A, B) && !separated(B, A);
  PP.obstacles = function (S, f) {
    const out = [];
    for (const c of S.cells) {
      const g = PP.frameOf(S, c);
      if (g === f) continue;
      const P = PP.rectWorld(g, c.x0, c.y0, c.x1, c.y1);
      out.push({ id: c.room, name: S.rooms[c.room].name, P, bb: bbox(P) });
    }
    for (const d of S.decor || []) {
      const P = hull(d.pts);
      out.push({ id: d.name, name: d.name, P, bb: bbox(P) });
    }
    return out;
  };
  // first obstacle a layout rect of frame f runs into (or null)
  PP.worldHit = function (f, r, obs, full) {
    const P = PP.rectWorld(f, r[0], r[1], r[2], r[3]), b = bbox(P);
    for (const o of obs) {
      if (o.bb[0] > b[2] - TOL || o.bb[2] < b[0] + TOL || o.bb[1] > b[3] - TOL || o.bb[3] < b[1] + TOL) continue;
      if (PP.polyClash(P, o.P)) return full ? o : o.name;
    }
    return null;
  };

  PP.moveWall = function (S, T, w, target, opt) {
    const r = PP.wallRange(S, T, w, opt);
    const p = Math.min(r.hi, Math.max(r.lo, target));
    PP.setWall(w, p);
    return p;
  };

  // ------------------------------------------------------------- validation
  PP.validate = function (S) {
    const out = { overlaps: [], undersize: [] };
    const cs = S.cells;
    for (let i = 0; i < cs.length; i++) {
      const a = cs[i];
      if (a.x1 - a.x0 < PP.cellMin(S, a, 'x') - 1e-3 || a.y1 - a.y0 < PP.cellMin(S, a, 'y') - 1e-3) out.undersize.push(a.room);
      for (let j = i + 1; j < cs.length; j++) {
        const b = cs[j];
        const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
        const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
        if (ox > 1e-3 && oy > 1e-3) out.overlaps.push([a.room, b.room]);
      }
    }
    if (PP.framed(S)) {
      const obs = new Map();
      for (const c of cs) {
        if (PP.isFixedRoom(S, c.room)) continue;
        const f = PP.frameOf(S, c);
        if (!obs.has(f)) obs.set(f, PP.obstacles(S, f));
        const o = PP.worldHit(f, [c.x0, c.y0, c.x1, c.y1], obs.get(f), true);
        if (o) out.overlaps.push([c.room, o.id]);
      }
    }
    return out;
  };

  // ---------------------------------------------------------------- scaling
  // Change a unit's area by dA (m2). Eligible walls are offset by one common
  // distance d (a rectilinear polygon offset of the eligible boundary), with
  // water-filling when a wall hits its range: Î£ rate_i * d_i = |dA|.
  //   tier 1: open-air faces of living / bedroom / dining / study
  //   tier 2: demising walls, pushing into (or giving to) eligible rooms of the
  //           neighbouring unit - the shift propagates across the shared wall
  // Wet rooms, balconies, circulation and the core never move.
  PP.scaleUnit = function (S, uid, dA, opt) {
    // growth: façades, then bays, then demising walls, then a façade pass that
    // trims any overshoot (bays come in ≥ 0.9 m steps)
    const tiers = opt.tiers || (dA > 0 ? [1, 'bay', 2, 1] : [1, 2]);
    const before = PP.unitArea(S, uid);
    const dir = Math.sign(dA);
    const moved = new Map();
    const errs0 = fnErrors(S);
    const blocked = new Set(); // walls whose every move would break a flat
    const wkey = (w) => w.sides.map((s) => s.cell.id + s.side).sort()[0];
    for (const tier of tiers) {
      for (let it = 0; it < 12; it++) {
        // signed error: a corner cell offset on two axes adds a d*d term, so
        // an overshoot is corrected by the next pass running the other way
        const err = dA - (PP.unitArea(S, uid) - before);
        if (Math.abs(err) < 1e-3 || (tier === 2 && Math.sign(err) !== dir)) break; // never hand area to a neighbour to fix an overshoot
        const cur = Math.sign(err);
        const T = PP.build(S);
        const cands = [];
        const unitOf = (s) => S.rooms[s.cell.room].unit;
        const capOf = (w, sdir) => {
          const r = PP.wallRange(S, T, w, opt), p = PP.wallPos(w);
          return sdir > 0 ? r.hi - p : p - r.lo;
        };
        if (tier === 'bay') {
          if (cur < 0) break;
          const got = growBays(S, T, uid, err, opt, capOf);
          if (got < 1e-3) break;
          moved.set('bay' + it, { tier: 1, d: got });
          continue;
        }
        for (const w of T.walls) {
          if (w.locked || blocked.has(wkey(w))) continue;
          // near side: only this unit's dry cells, at least one habitable room
          const g0 = w.sides.find((s) => unitOf(s) === uid && PP.typeOf(S, s.cell).grow);
          if (!g0) continue;
          const side = g0.sgn;
          const near = w.sides.filter((s) => s.sgn === side);
          if (near.some((s) => unitOf(s) !== uid || PP.typeOf(S, s.cell).wet)) continue;
          const far = w.sides.filter((s) => s.sgn !== side);
          if (far.some((s) => unitOf(s) === uid && !PP.typeOf(S, s.cell).outdoor)) continue; // internal partition
          let wtier, carry = null;
          if (!far.length) wtier = 1; // open-air face
          else if (far.every((s) => unitOf(s) !== uid && !PP.typeOf(S, s.cell).wet && !PP.typeOf(S, s.cell).fixed)) wtier = 2; // demising
          else if (far.every((s) => unitOf(s) === uid && PP.typeOf(S, s.cell).outdoor)) {
            // facade behind the unit's own balcony: carry the balcony's outer
            // face along so the balcony keeps its depth and the room grows
            carry = [];
            for (const s of far) {
              const ow = T.sideWall.get(s.cell.id + OPP[s.side]);
              if (!ow || ow.locked || ow.sides.some((q) => q.sgn === s.sgn)) { carry = null; break; }
              if (!carry.includes(ow)) carry.push(ow);
            }
            if (!carry) continue;
            wtier = 1;
          } else continue; // internal partition / wet room / core across
          if (wtier !== tier) continue;
          // d(area)/d(pos): cells on the negative side grow when pos increases
          const rate = near.reduce((t, s) => t + (s.b - s.a), 0);
          const sdir = (side < 0 ? 1 : -1) * cur; // pos direction that moves area the right way
          const cap = carry && cur > 0 ? Math.min(...carry.map((ow) => capOf(ow, sdir))) : capOf(w, sdir);
          if (cap > 1e-4) cands.push({ w, rate, sdir, cap, carry, d: 0 });
        }
        if (!cands.length) break;
        let rem = Math.abs(err), act = cands.slice();
        while (act.length && rem > 1e-6) {
          const R = act.reduce((t, c) => t + c.rate, 0);
          const d = rem / R;
          const cl = act.filter((c) => c.cap - c.d <= d);
          if (!cl.length) { act.forEach((c) => (c.d += d)); rem = 0; break; }
          for (const c of cl) { rem -= (c.cap - c.d) * c.rate; c.d = c.cap; }
          act = act.filter((c) => !cl.includes(c));
        }
        // never trade function for area: trim each move where it would close
        // a door, block a window or shrink a room below its role
        for (const c of cands) {
          if (c.d < 1e-6 || c.carry) continue;
          const f = functionalCap(S, c.w, c.sdir, c.d, errs0);
          if (f < c.d - 1e-6) { c.d = f; if (f < 1e-3) blocked.add(wkey(c.w)); }
        }
        const snap = S.cells.map((c) => [c, c.x0, c.y0, c.x1, c.y1]);
        let step = 0;
        for (const c of cands) {
          if (c.d < 1e-6) continue;
          const p0 = PP.wallPos(c.w);
          const shift = (ow) => PP.moveWall(S, T, ow, PP.wallPos(ow) + c.sdir * c.d, opt);
          if (c.carry && cur > 0) c.carry.forEach(shift); // outer face leads when growing
          const p = PP.moveWall(S, T, c.w, p0 + c.sdir * c.d, opt); // fresh range per wall
          if (c.carry && cur < 0) c.carry.forEach((ow) => PP.moveWall(S, T, ow, PP.wallPos(ow) + c.sdir * Math.abs(p - p0), opt));
          if (Math.abs(p - p0) > 1e-6) {
            const key = c.w.sides[0].cell.id + c.w.sides[0].side; // wall ids change per build
            const m = moved.get(key) || { tier, d: 0 };
            m.d += p - p0;
            moved.set(key, m);
            step += Math.abs(p - p0);
          }
        }
        if (step > 1e-6 && fnErrors(S) > errs0) { // moves interacted badly: undo this pass
          for (const [c, x0, y0, x1, y1] of snap) Object.assign(c, { x0, y0, x1, y1 });
          cands.forEach((c) => { if (c.d > 1e-6) blocked.add(wkey(c.w)); });
          continue;
        }
        if (step < 1e-6) break;
      }
    }
    const moves = [...moved.values()].filter((m) => Math.abs(m.d) > 1e-4);
    return {
      requested: dA, achieved: PP.unitArea(S, uid) - before,
      walls: moves.length, facade: moves.filter((m) => m.tier === 1).length, demising: moves.filter((m) => m.tier === 2).length,
      offset: moves.length ? Math.max(...moves.map((m) => Math.abs(m.d))) : 0,
    };
  };

  // total functional errors over every flat (0 when the functional engine
  // isn't loaded, e.g. a bare geometry test)
  function fnErrors(S) {
    if (!PP.evaluateAll) return 0;
    return Object.values(PP.evaluateAll(S)).reduce((t, e) => t + e.errors, 0);
  }
  PP.fnErrors = fnErrors;

  // largest travel (≤ cap) of wall w in direction sdir that adds no
  // functional error anywhere — a door, window, entrance or room size
  function functionalCap(S, w, sdir, cap, errs0) {
    const p0 = PP.wallPos(w);
    const ok = (d) => { PP.setWall(w, p0 + sdir * d); const e = fnErrors(S); PP.setWall(w, p0); return e <= errs0; };
    if (ok(cap)) return cap;
    let lo = 0, hi = cap;
    for (let i = 0; i < 6; i++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
    return lo;
  }

  // Bays: when a habitable room's façade can't move as a whole (a column or a
  // wet room shares its wall line), extrude just its open-air stretch as a
  // new cell of the same room. A bay must be ≥ 0.9 m deep, stay inside the
  // envelope tolerance, overrun nothing, and must not cost any flat a
  // functional check (e.g. block another room's only window).
  function growBays(S, T, uid, need, opt, capOf) {
    const runs = [];
    for (const g of T.segs) {
      if (g.kind !== 'exterior') continue;
      const c = g.neg || g.pos;
      if (S.rooms[c.room].unit !== uid || !PP.typeOf(S, c).grow) continue;
      const out = g.neg ? 1 : -1; // cell on the − side faces +
      const side = g.axis === 'x' ? (out > 0 ? 'R' : 'L') : (out > 0 ? 'T' : 'B');
      const last = runs[runs.length - 1];
      if (last && last.c === c && last.side === side && Math.abs(last.b - g.a) < 1e-6) last.b = g.b;
      else runs.push({ c, side, out, axis: g.axis, p: g.p, a: g.a, b: g.b });
    }
    const errs0 = fnErrors(S);
    const cands = [];
    for (const r of runs) {
      if (r.b - r.a < 1.5) continue;
      const w = T.sideWall.get(r.c.id + r.side);
      if (w && !w.locked && capOf(w, r.out) > 0.1) continue; // the whole wall can still move
      const o = r.axis === 'x' ? (r.out > 0 ? r.c.o[2] : r.c.o[0]) : (r.out > 0 ? r.c.o[3] : r.c.o[1]);
      let depth = opt.envTol - (r.p - o) * r.out;
      for (const q of S.cells) {
        const [qa, qb, q0, q1] = r.axis === 'x' ? [q.y0, q.y1, q.x0, q.x1] : [q.x0, q.x1, q.y0, q.y1];
        if (Math.min(qb, r.b) - Math.max(qa, r.a) <= 0.005) continue;
        if (r.out > 0 && q0 >= r.p - 1e-6) depth = Math.min(depth, q0 - r.p);
        if (r.out < 0 && q1 <= r.p + 1e-6) depth = Math.min(depth, r.p - q1);
      }
      if (depth >= 0.9) cands.push({ ...r, depth, len: r.b - r.a });
    }
    cands.sort((x, y) => y.len * y.depth - x.len * x.depth);
    let got = 0;
    for (const k of cands) {
      if (need - got < 0.3) break;
      const d = Math.min(k.depth, Math.max(0.9, (need - got) / k.len));
      const q = k.p + k.out * d;
      const rect = k.axis === 'x' ? [Math.min(k.p, q), k.a, Math.max(k.p, q), k.b] : [k.a, Math.min(k.p, q), k.b, Math.max(k.p, q)];
      // envelope reference: the original façade line, 0.9 m deep
      const ref = k.axis === 'x' ? (k.out > 0 ? [k.p - 0.9, k.a, k.p, k.b] : [k.p, k.a, k.p + 0.9, k.b]) : (k.out > 0 ? [k.a, k.p - 0.9, k.b, k.p] : [k.a, k.p, k.b, k.p + 0.9]);
      const cell = PP.addCell(S, k.c.room, rect, ref);
      // never against another flat (it would sit in front of their façade)
      const t = (a, b) => Math.max(
        Math.abs(a.x1 - b.x0) < 1e-6 || Math.abs(b.x1 - a.x0) < 1e-6 ? Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) : 0,
        Math.abs(a.y1 - b.y0) < 1e-6 || Math.abs(b.y1 - a.y0) < 1e-6 ? Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) : 0);
      const foreign = S.cells.some((q) => q !== cell && S.rooms[q.room].unit !== uid && t(cell, q) > 0.05);
      if (foreign || PP.validate(S).overlaps.length || fnErrors(S) > errs0) { S.cells.splice(S.cells.indexOf(cell), 1); continue; }
      got += PP.cellArea(cell);
    }
    return got;
  }

  // ------------------------------------------------------- typology changes
  function entryPoint(S, T, uid) {
    for (const g of T.segs) {
      if (g.kind !== 'core' || !g.neg || !g.pos) continue;
      const ru = S.rooms[g.neg.room].unit, rv = S.rooms[g.pos.room].unit;
      if (ru === uid || rv === uid) {
        const m = (g.a + g.b) / 2;
        return g.axis === 'x' ? [g.p, m] : [m, g.p];
      }
    }
    return null;
  }

  // Split the best living / dining / study / large-bedroom cell to create a
  // bedroom with a window. If nothing can host one, grow the unit first.
  PP.addBedroom = function (S, uid, opt, grown) {
    const T = PP.build(S);
    const entry = entryPoint(S, T, uid);
    const hosts = { living: 2, dining: 1.5, study: 1.2, bedroom: 0 };
    let best = null;
    const cands = [], shorts = [];
    const PASS = 1.0; // passage width carved with a bedroom
    for (const room of PP.unitRooms(S, uid)) {
      if (!(room.type in hosts)) continue;
      const t = PP.TYPES[room.type];
      const cells = PP.roomCells(S, room.id);
      const rArea = PP.roomArea(S, room.id);
      for (const c of cells) {
        const keepMin = cells.length > 1 ? PP.SPLIT_CELL_MIN : t.min;
        const keepAreaMin = room.type === 'bedroom' ? PP.TYPES.bedroom.minArea : (t.minArea || 0);
        // window length on each side of the cell: decides whether growing it
        // could ever yield a lit bedroom *and* a lit remainder
        const ex = {
          L: PP.rectExposure(S, T, c, { x0: c.x0, x1: c.x0, y0: c.y0, y1: c.y1 }), R: PP.rectExposure(S, T, c, { x0: c.x1, x1: c.x1, y0: c.y0, y1: c.y1 }),
          B: PP.rectExposure(S, T, c, { x0: c.x0, x1: c.x1, y0: c.y0, y1: c.y0 }), T: PP.rectExposure(S, T, c, { x0: c.x0, x1: c.x1, y0: c.y1, y1: c.y1 }),
        };
        const litRemainder = room.type === 'dining';
        const viable = (axis, sideStrip) => {
          const [e0, e1, l0, l1] = axis === 'x' ? [ex.L, ex.R, ex.B, ex.T] : [ex.B, ex.T, ex.L, ex.R];
          if (sideStrip !== undefined) { const far = sideStrip ? l0 : l1; return far >= 2 || (e0 >= 1 && (e1 >= 1 || litRemainder)); }
          const lat = Math.max(l0, l1);
          return (e0 >= 1 || e1 >= 1 || lat >= 1) && (litRemainder || lat >= 1 || (e0 >= 1 && e1 >= 1));
        };
        // Split `rest` along `axis` into [keep | (passage) | bedroom]. With
        // `side` (a passage strip along the rest's long side) both pieces
        // open off that strip instead.
        const layout = (rest, axis, side, sideAt) => {
          const L = axis === 'x' ? rest.x1 - rest.x0 : rest.y1 - rest.y0;
          const D = axis === 'x' ? rest.y1 - rest.y0 : rest.x1 - rest.x0;
          if (D < PP.BED.min - E) return;
          // aim for 10.5 m², accept down to the 9 m² bedroom minimum when tight
          const lenMin = Math.max(PP.BED.min, PP.TYPES.bedroom.minArea / D);
          const lo = axis === 'x' ? rest.x0 : rest.y0, hi = axis === 'x' ? rest.x1 : rest.y1;
          const span = (a, b) => (axis === 'x' ? { x0: a, y0: rest.y0, x1: b, y1: rest.y1 } : { x0: rest.x0, y0: a, x1: rest.x1, y1: b });
          const sideA = side ? (side.x1 - side.x0) * (side.y1 - side.y0) : 0;
          // the remainder needs its minimum side *and* area (other cells of an
          // L-shaped room count towards the area)
          const otherA = rArea - L * D - sideA;
          const keepLen = Math.max(keepMin, (keepAreaMin - otherA) / D);
          for (const pw of side ? [0] : [0, PASS]) {
            const need = lenMin + pw + keepLen - L;
            if (need > E) {
              if (viable(axis, side ? sideAt : undefined)) shorts.push({ deficit: need + 0.01, c, axis, pref: hosts[room.type] - pw - (side ? 1 : 0) });
              continue;
            }
            // the ideal 10.5 m² bedroom (or as much as fits), plus deeper variants
            const hiLen = L - pw - keepLen;
            const len0 = Math.max(lenMin, Math.min(PP.BED.area / D, hiLen));
            for (const len of [...new Set([len0, (len0 + hiLen) / 2, hiLen].map((v) => Math.floor(v * 100) / 100))]) {
              if (len < lenMin - 0.011 || L - len - pw < keepMin - E) continue;
              if (rArea - (len + pw) * D - sideA < keepAreaMin - E) continue;
              for (const end of [0, 1]) {
                const bed = end ? span(hi - len, hi) : span(lo, lo + len);
                const pass = side || (pw ? (end ? span(hi - len - pw, hi - len) : span(lo + len, lo + len + pw)) : null);
                const keep = end ? span(lo, hi - len - pw) : span(lo + len + pw, hi);
                const win = PP.rectExposure(S, T, c, bed);
                if (win < PP.BED.window) continue;
                const keepWin = PP.rectExposure(S, T, c, keep);
                if (room.type !== 'dining' && keepWin < PP.BED.window) continue; // habitable remainder keeps light
                const bx = (bed.x0 + bed.x1) / 2, by = (bed.y0 + bed.y1) / 2;
                const far = entry ? Math.hypot(bx - entry[0], by - entry[1]) : 0;
                const score = hosts[room.type] + Math.min(win, 3) + 0.5 * Math.min(keepWin, 3) + 0.08 * far - 0.15 * Math.abs(len * D - PP.BED.area) - (pass ? 1 : 0);
                cands.push({ score, room, c, bed, keep, pass, axis });
              }
            }
          }
        };
        const R = { x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 };
        for (const axis of ['x', 'y']) {
          layout(R, axis, null);
          // side passage along each long side parallel to the split axis
          const D = axis === 'x' ? c.y1 - c.y0 : c.x1 - c.x0;
          if (D - PASS < PP.BED.min - E) {
            if (viable(axis, 0) || viable(axis, 1)) shorts.push({ deficit: PP.BED.min - (D - PASS) + 0.01, c, axis: axis === 'x' ? 'y' : 'x', pref: hosts[room.type] - 2 });
            continue;
          }
          for (const at of [0, 1]) {
            if (axis === 'x') {
              const y = at ? c.y1 - PASS : c.y0;
              layout(at ? { ...R, y1: y } : { ...R, y0: y + PASS }, 'x', { x0: c.x0, x1: c.x1, y0: y, y1: y + PASS }, at);
            } else {
              const x = at ? c.x1 - PASS : c.x0;
              layout(at ? { ...R, x1: x } : { ...R, x0: x + PASS }, 'y', { y0: c.y0, y1: c.y1, x0: x, x1: x + PASS }, at);
            }
          }
        }
      }
    }
    // pick among the geometric candidates by simulating the flat: the new
    // bedroom must not cut off circulation, light or the living room
    const carve = (S2, k) => {
      const c2 = S2.cells.find((x) => x.id === k.c.id);
      const nid = PP.nextRoomId(S2, uid);
      S2.rooms[nid] = { id: nid, unit: uid, type: 'bedroom', name: 'Bedroom' };
      Object.assign(c2, k.keep);
      PP.addCell(S2, nid, [k.bed.x0, k.bed.y0, k.bed.x1, k.bed.y1], c2.o);
      if (k.pass) {
        const pid = PP.nextRoomId(S2, uid);
        S2.rooms[pid] = { id: pid, unit: uid, type: 'passage', name: 'Passage' };
        PP.addCell(S2, pid, [k.pass.x0, k.pass.y0, k.pass.x1, k.pass.y1], c2.o);
      }
      return nid;
    };
    cands.sort((a, b) => b.score - a.score);
    const baseErrors = PP.evaluateUnit(S, uid).errors;
    for (const k of cands.slice(0, 32)) {
      const S2 = PP.clone(S);
      carve(S2, k);
      const want = PP.bedrooms(S2, uid);
      PP.organizeUnit(S2, uid, { beds: want }); // let rooms re-zone around it
      const ev = PP.evaluateUnit(S2, uid);
      // reject a carve that breaks the flat, or one the re-zoning simply
      // undoes — unless spending it (e.g. on a missing living) fixed an error
      if (ev.errors > baseErrors || (PP.bedrooms(S2, uid) < want && ev.errors >= baseErrors)) continue;
      k.rank = ev.score - 3 * k.score;
      if (!best || k.rank < best.rank) best = k;
    }
    if (!best) {
      // Footprint adjustment: stretch the most promising host cell along the
      // split axis (pushing a facade out or a demising wall into the
      // neighbour), else offset the whole unit, then try again.
      grown = grown || 0;
      if (grown >= 8) return { ok: false, msg: 'no room can host a ' + PP.BED.min + ' m bedroom with a window, even after growing the unit' };
      const before = PP.unitArea(S, uid);
      let stretched = false;
      const errs0 = fnErrors(S);
      // how far each too-short host could stretch along its split axis
      const plans = shorts.map((sh) => {
        const ends = sh.axis === 'x' ? ['L', 'R'] : ['B', 'T'];
        const opts = ends.map((sd) => {
          const w = T.sideWall.get(sh.c.id + sd);
          if (!w || w.locked) return null;
          // only push into open air or rooms that can give area (never wet / core)
          if (w.sides.some((s) => s.cell !== sh.c && s.sgn !== (sd === 'L' || sd === 'B' ? 1 : -1) && !PP.typeOf(S, s.cell).grow)) return null;
          const r = PP.wallRange(S, T, w, opt), p = PP.wallPos(w);
          const dirn = sd === 'L' || sd === 'B' ? -1 : 1;
          const cap = functionalCap(S, w, dirn, Math.max(0, dirn < 0 ? p - r.lo : r.hi - p), errs0);
          return { w, dirn, cap };
        }).filter((o) => o && o.cap > 0.05);
        return { ...sh, opts, room: opts.reduce((t, o) => t + o.cap, 0) };
      }).filter((pl) => pl.room > 0.05)
        .sort((a, b) => (b.room >= b.deficit) - (a.room >= a.deficit) || a.deficit - b.deficit || b.pref - a.pref);
      if (plans.length) {
        let need = plans[0].deficit;
        for (const o of plans[0].opts.sort((a, b) => b.cap - a.cap)) {
          if (need <= 1e-4) break;
          const d = Math.min(need, o.cap), p = PP.wallPos(o.w);
          PP.moveWall(S, T, o.w, p + o.dirn * d, opt);
          need -= d;
          stretched = true;
        }
      }
      if (!stretched && PP.scaleUnit(S, uid, 5, opt).achieved < 0.5) {
        return { ok: false, msg: 'unit cannot grow (envelope / neighbours locked) and has no room large enough to split' };
      }
      const r = PP.addBedroom(S, uid, opt, grown + 1);
      r.grew = PP.unitArea(S, uid) - before;
      return r;
    }
    const nid = carve(S, best);
    S.rooms[nid].name = 'Bedroom ' + PP.bedrooms(S, uid);
    return { ok: true, msg: 'split ' + best.room.name + ' -> new ' + S.rooms[nid].name + ' (' + (best.bed.x1 - best.bed.x0).toFixed(2) + ' x ' + (best.bed.y1 - best.bed.y0).toFixed(2) + ' m)', room: nid };
  };

  // Merge the smallest bedroom into its best-connected living / dining /
  // study / bedroom neighbour (the wall between them disappears).
  PP.removeBedroom = function (S, uid) {
    const T = PP.build(S);
    const beds = PP.unitRooms(S, uid).filter((r) => r.type === 'bedroom')
      .sort((a, b) => PP.roomArea(S, a.id) - PP.roomArea(S, b.id));
    const pref = { living: 0, dining: 1, study: 2, bedroom: 3 };
    // every (bedroom, open-able neighbour) pair, ranked by how well the flat
    // works afterwards, then by preference and size
    const pairs = [];
    beds.forEach((bed, i) => {
      for (const e of T.adj) {
        if ((e.a !== bed.id && e.b !== bed.id) || e.len <= 0.9) continue;
        const h = S.rooms[e.a === bed.id ? e.b : e.a];
        if (h.unit !== uid || !(h.type in pref)) continue;
        const S2 = PP.clone(S);
        for (const c of S2.cells) if (c.room === bed.id) c.room = h.id;
        delete S2.rooms[bed.id];
        pairs.push({ bed, host: h, rank: PP.evaluateUnit(S2, uid).score + 4 * pref[h.type] + i });
      }
    });
    pairs.sort((a, b) => a.rank - b.rank);
    for (const { bed, host } of pairs.slice(0, 1)) {
      const msg = 'merged ' + bed.name + ' into ' + host.name + ' (wall removed, open plan)';
      for (const c of PP.roomCells(S, bed.id)) c.room = host.id;
      delete S.rooms[bed.id];
      coalesce(S, host.id);
      renumber(S, uid);
      return { ok: true, msg, room: host.id };
    }
    if (!beds.length) return { ok: false, msg: 'unit has no bedroom left' };
    beds[0].type = 'study';
    beds[0].name = 'Study';
    renumber(S, uid);
    return { ok: true, msg: 'no habitable neighbour to merge with - smallest bedroom re-tagged as study', room: beds[0].id };
  };

  // Reach n bedrooms: first by re-zoning existing rooms (e.g. a lit study or
  // second living becomes a bedroom), then by splitting / merging rooms, and
  // finally re-zone again so the flat circulates.
  PP.setBedrooms = function (S, uid, n, opt) {
    if (PP.bedrooms(S, uid) === n && PP.evaluateUnit(S, uid).ok) return { ok: true, log: [] }; // nothing to do
    // two orders, tried on copies: re-zone first (a lit study may simply
    // become a bedroom), or carve / merge rooms first and re-zone after.
    // Keep the one that reaches n bedrooms with the flat working best.
    const attempt = (zoneFirst, extra) => {
      const S2 = PP.clone(S), log = [];
      const zone = () => { const z = PP.organizeUnit(S2, uid, { beds: n, deep: true }); if (z.log.length) log.push('re-zoned: ' + z.log.join(', ')); };
      if (zoneFirst && PP.bedrooms(S2, uid) !== n) zone();
      // zoning may spend a bedroom on a missing living room: keep adjusting
      // the count and re-zoning until both hold. `extra` carves one spare
      // bedroom up front for zoning to turn into the living room.
      for (let round = 0; round < 3; round++) {
        const goal = round === 0 ? n + extra : n;
        for (let k = 0; k < 6 && PP.bedrooms(S2, uid) !== goal; k++) {
          const r = PP.bedrooms(S2, uid) < goal ? PP.addBedroom(S2, uid, opt) : PP.removeBedroom(S2, uid);
          log.push(r.msg + (r.grew ? ' (unit grown ' + r.grew.toFixed(2) + ' m2 first)' : ''));
          if (!r.ok) return { S2, log, ok: false };
        }
        zone();
        if (PP.bedrooms(S2, uid) === n) break;
      }
      const ok = PP.bedrooms(S2, uid) === n;
      if (!ok) log.push('re-zoning could not keep ' + n + ' bedrooms');
      const ev = PP.evaluateUnit(S2, uid);
      return { S2, log, ok, rank: ev.errors * 1000 + ev.score };
    };
    const noLiving = !PP.unitRooms(S, uid).some((r) => r.type === 'living');
    // a layout with n bedrooms that leaves the flat broken is no answer
    // (nor one that leaves a room under its type's minimum side)
    const base = PP.evaluateUnit(S, uid).errors;
    const short = (X) => PP.validate(X).undersize.filter((r) => X.rooms[r] && X.rooms[r].unit === uid).length;
    const short0 = short(S);
    const fine = (t) => t.ok && Math.floor(t.rank / 1000) <= base && short(t.S2) <= short0;
    const tries = [attempt(true, 0), attempt(false, 0)];
    if (noLiving || !tries.some(fine)) tries.push(attempt(false, 1));
    const good = tries.filter(fine).sort((a, b) => a.rank - b.rank)[0];
    if (good) { adopt(S, good.S2); return { ok: true, log: good.log }; }
    const broke = tries.find((t) => t.ok);
    if (broke) {
      const ev = PP.evaluateUnit(broke.S2, uid), e = ev.issues.find((i) => i.sev === 'error');
      return { ok: false, log: broke.log.concat('every layout with ' + n + ' bedrooms breaks the flat (' + (e ? e.msg : 'it stops working') + ')') };
    }
    return { ok: false, log: tries[0].log };
  };

  // replace S's contents with another copy (callers keep their reference)
  function adopt(S, S2) {
    S.cells = S2.cells; S.rooms = S2.rooms; S.units = S2.units; S.order = S2.order; S.seq = S2.seq;
  }
  PP.adopt = adopt;

  // fuse cells of one room that share a full edge back into one rectangle
  function coalesce(S, rid) {
    let again = true;
    while (again) {
      again = false;
      const cs = PP.roomCells(S, rid);
      outer: for (const a of cs) for (const b of cs) {
        if (a === b) continue;
        const h = Math.abs(a.y0 - b.y0) < 1e-6 && Math.abs(a.y1 - b.y1) < 1e-6 && Math.abs(a.x1 - b.x0) < 1e-6;
        const v = Math.abs(a.x0 - b.x0) < 1e-6 && Math.abs(a.x1 - b.x1) < 1e-6 && Math.abs(a.y1 - b.y0) < 1e-6;
        if (h || v) {
          if (h) a.x1 = b.x1; else a.y1 = b.y1;
          a.o = [Math.min(a.o[0], b.o[0]), Math.min(a.o[1], b.o[1]), Math.max(a.o[2], b.o[2]), Math.max(a.o[3], b.o[3])];
          S.cells.splice(S.cells.indexOf(b), 1);
          again = true;
          break outer;
        }
      }
    }
  }

  function renumber(S, uid) {
    const beds = PP.unitRooms(S, uid).filter((r) => r.type === 'bedroom');
    beds.sort((a, b) => (a.id.length - b.id.length) || (a.id < b.id ? -1 : 1));
    beds.forEach((r, i) => (r.name = 'Bedroom ' + (i + 1)));
  }
})(window.PP = window.PP || {});
