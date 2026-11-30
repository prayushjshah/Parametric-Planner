// Functional model of a flat: inferred doors, circulation from the entrance,
// daylight, programme (one living / kitchen / entrance), room sizes — and an
// organiser that re-zones room roles until the flat works.
(function (PP) {
  'use strict';
  const PUBLIC = new Set(['living', 'dining', 'foyer', 'passage']);
  // rooms reachable *through* a private room (en-suite chains)
  const SERVES = {
    bedroom: ['dress', 'toilet', 'balcony'], dress: ['toilet'], study: ['balcony', 'toilet'],
    kitchen: ['utility', 'balcony'], utility: ['balcony'],
  };
  const PRIVATE_PAIRS = new Set(['bedroom|dress', 'bedroom|toilet', 'bedroom|balcony', 'dress|toilet', 'study|balcony', 'study|toilet', 'kitchen|utility', 'kitchen|balcony', 'utility|balcony']);
  PP.FN = { PUBLIC };

  // can a door join rooms of these two types?
  function doorOK(a, b) {
    if (PUBLIC.has(a) && PUBLIC.has(b)) return true;
    if (PUBLIC.has(a) || PUBLIC.has(b)) {
      const o = PUBLIC.has(a) ? b : a;
      return o !== 'balcony' || a === 'living' || b === 'living' || a === 'dining' || b === 'dining';
    }
    return PRIVATE_PAIRS.has(a + '|' + b) || PRIVATE_PAIRS.has(b + '|' + a);
  }
  const doorMin = (a, b) => (a === 'toilet' || b === 'toilet' || a === 'dress' || b === 'dress' ? 0.75 : 0.9);

  // cell-level facts that only change with geometry (reused while re-zoning)
  PP.fnContext = function (S, T) {
    T = T || PP.build(S);
    const pairs = new Map(), ext = new Map();
    for (const g of T.segs) {
      const L = g.b - g.a;
      if (g.neg && g.pos) {
        const [a, b] = g.neg.id < g.pos.id ? [g.neg, g.pos] : [g.pos, g.neg];
        const k = a.id + '|' + b.id;
        const e = pairs.get(k) || { a, b, len: 0, seg: null };
        e.len += L;
        if (!e.seg || L > e.seg.b - e.seg.a) e.seg = g;
        pairs.set(k, e);
      } else if (g.kind === 'exterior') {
        const c = g.neg || g.pos;
        ext.set(c, (ext.get(c) || 0) + L);
      }
    }
    return { T, pairs: [...pairs.values()], ext };
  };

  const box = (S, rid) => PP.roomBox(S, rid);
  function dims(S, rid) {
    const cs = PP.roomCells(S, rid);
    // smallest side of the largest cell (an L-shaped room is judged by its main body)
    const c = cs.reduce((m, q) => (PP.cellArea(q) > PP.cellArea(m) ? q : m));
    return { side: Math.min(c.x1 - c.x0, c.y1 - c.y0), area: cs.reduce((t, q) => t + PP.cellArea(q), 0) };
  }
  // hard / soft size thresholds per role (side m, area m²)
  const SIZE = {
    bedroom: { hard: [2.4, 7.5], soft: [2.7, 9] },
    living: { hard: [2.7, 9], soft: [3.0, 11] },
    dining: { hard: [2.0, 4], soft: [2.4, 6] },
    study: { hard: [1.8, 4], soft: [2.1, 5] },
    kitchen: { hard: [1.5, 4], soft: [1.8, 5] },
    toilet: { hard: [0.9, 1.8], soft: [1.2, 2.5] },
  };
  PP.fitsRole = function (S, rid, type) {
    const z = SIZE[type];
    if (!z) return true;
    const d = dims(S, rid);
    return d.side >= z.hard[0] - 1e-6 && d.area >= z.hard[1] - 1e-6;
  };

  // ---------------------------------------------------------- evaluation
  // returns { ok, score, issues[{sev:'error'|'warn', msg, room}], doors[], entry }
  PP.evaluateUnit = function (S, uid, ctx, o) {
    o = o || {};
    ctx = ctx || PP.fnContext(S);
    const rooms = PP.unitRooms(S, uid);
    const type = (rid) => S.rooms[rid].type;
    const issues = [];
    let score = 0;
    const add = (sev, w, msg, room) => { issues.push({ sev, msg, room }); score += w; };
    if (!rooms.length) return { ok: false, score: 1e6, issues: [{ sev: 'error', msg: 'unit has no rooms' }], doors: [], entry: null };

    // room graph
    const nb = new Map(rooms.map((r) => [r.id, new Map()]));
    const corridor = new Map(), light = new Map(rooms.map((r) => [r.id, 0]));
    for (const c of S.cells) if (S.rooms[c.room].unit === uid) light.set(c.room, light.get(c.room) + (ctx.ext.get(c) || 0));
    for (const p of ctx.pairs) {
      const ra = S.rooms[p.a.room], rb = S.rooms[p.b.room];
      if (!ra || !rb || ra === rb) continue;
      const inA = ra.unit === uid, inB = rb.unit === uid;
      if (inA && inB) {
        for (const [x, y] of [[ra.id, rb.id], [rb.id, ra.id]]) {
          const e = nb.get(x).get(y) || { len: 0, seg: null };
          e.len += p.len;
          if (!e.seg || p.seg.b - p.seg.a > e.seg.b - e.seg.a) e.seg = p.seg;
          nb.get(x).set(y, e);
        }
        if (PP.TYPES[rb.type].outdoor) light.set(ra.id, light.get(ra.id) + p.len);
        if (PP.TYPES[ra.type].outdoor) light.set(rb.id, light.get(rb.id) + p.len);
      } else if (inA !== inB) {
        const mine = inA ? ra : rb, other = inA ? rb : ra;
        if (other.type === 'corridor') {
          const e = corridor.get(mine.id) || { len: 0, seg: null };
          e.len += p.len;
          if (!e.seg || p.seg.b - p.seg.a > e.seg.b - e.seg.a) e.seg = p.seg;
          corridor.set(mine.id, e);
        }
      }
    }

    // contiguity
    {
      const seen = new Set([rooms[0].id]), q = [rooms[0].id];
      while (q.length) for (const [n, e] of nb.get(q.pop())) if (e.len > 0.3 && !seen.has(n)) { seen.add(n); q.push(n); }
      if (seen.size < rooms.length) add('error', 200, 'the flat is in two separate pieces');
    }

    // programme
    const count = (t) => rooms.filter((r) => r.type === t).length;
    if (!count('living')) add('error', 150, 'no living room');
    if (count('living') > 1) add('warn', 40 * (count('living') - 1), count('living') + ' living rooms in one flat');
    if (!count('kitchen')) add('error', 150, 'no kitchen');
    if (count('kitchen') > 1) add('warn', 40 * (count('kitchen') - 1), count('kitchen') + ' kitchens in one flat');
    if (!count('toilet')) add('error', 150, 'no toilet');
    const beds = count('bedroom');
    if (beds >= 2 && count('toilet') < 2) add('warn', 10, beds + ' bedrooms share one toilet');

    // entrance + circulation
    const pref = { foyer: 0, passage: 1, dining: 2, living: 3 };
    const entries = rooms.filter((r) => PUBLIC.has(r.type) && corridor.has(r.id) && corridor.get(r.id).len >= 1.0)
      .sort((a, b) => pref[a.type] - pref[b.type] || corridor.get(b.id).len - corridor.get(a.id).len);
    const walk = (start) => {
      const parent = new Map([[start, null]]), q = [start];
      while (q.length) {
        const r = q.shift(), tr = type(r);
        const nexts = [...nb.get(r)].sort((x, y) => PUBLIC.has(type(y[0])) - PUBLIC.has(type(x[0])));
        for (const [n, e] of nexts) {
          if (parent.has(n)) continue;
          const tn = type(n);
          if (!doorOK(tr, tn) || e.len < doorMin(tr, tn)) continue;
          if (!PUBLIC.has(tr) && !(SERVES[tr] || []).includes(tn)) continue;
          parent.set(n, { from: r, seg: e.seg });
          if (PUBLIC.has(tn)) q.unshift(n); else q.push(n);
        }
      }
      return parent;
    };
    let entry = null, reach = new Map();
    for (const e of entries.slice(0, 4)) {
      const p = walk(e.id);
      if (p.size > reach.size) { reach = p; entry = e; }
    }
    if (!entry) add('error', 250, 'no entrance: no foyer, passage or living room opens onto the corridor');
    const extraFoyer = rooms.filter((r) => r.type === 'foyer' && (!entry || r.id !== entry.id)).length;
    if (extraFoyer) add('warn', 8 * extraFoyer, extraFoyer + ' extra foyer' + (extraFoyer > 1 ? 's' : '') + ' (only one entrance is used)');
    if (entry) {
      for (const r of rooms) {
        if (reach.has(r.id)) continue;
        const t = r.type;
        const why = t === 'bedroom' ? 'only through another private room' : 'from the entrance';
        add('error', t === 'balcony' ? 30 : 100, r.name + ' can\'t be reached ' + why, r.id);
      }
      // living close to the entrance
      const hops = (rid) => { let n = 0, x = rid; while (reach.get(x)) { x = reach.get(x).from; n++; } return n; };
      for (const r of rooms) if (r.type === 'living' && reach.has(r.id) && hops(r.id) > 2) add('warn', 10, r.name + ' is ' + hops(r.id) + ' rooms from the entrance', r.id);
      const commonWC = rooms.some((r) => r.type === 'toilet' && reach.has(r.id) && PUBLIC.has(type(reach.get(r.id).from)));
      if (beds >= 2 && count('toilet') >= 2 && !commonWC) add('warn', 6, 'no common toilet off the living / passage');
      for (const r of rooms) {
        if (r.type !== 'kitchen' || !reach.has(r.id)) continue;
        if (!['living', 'dining', 'foyer', 'passage'].includes(type(reach.get(r.id).from))) add('warn', 20, r.name + ' is not off the living / dining', r.id);
      }
    }

    // daylight + size
    for (const r of rooms) {
      const t = r.type, L = light.get(r.id);
      if ((t === 'living' || t === 'bedroom') && L < 1.0) add('error', 60, r.name + ' has no window', r.id);
      else if (t === 'study' && L < 0.9) add('warn', 15, r.name + ' has no window', r.id);
      else if (t === 'kitchen' && L < 0.6 && !rooms.some((u) => u.type === 'utility' && nb.get(r.id).has(u.id) && light.get(u.id) >= 0.6)) add('warn', 15, r.name + ' has no window or ventilated utility', r.id);
      const z = SIZE[t];
      if (z) {
        const d = dims(S, r.id);
        if (d.side < z.hard[0] - 1e-6 || d.area < z.hard[1] - 1e-6) add('error', 50, r.name + ' is too small for a ' + PP.TYPES[t].label.toLowerCase() + ' (' + d.side.toFixed(2) + ' m, ' + d.area.toFixed(1) + ' m²)', r.id);
        else if (d.side < z.soft[0] - 1e-6 || d.area < z.soft[1] - 1e-6) add('warn', 8, r.name + ' is tight (' + d.side.toFixed(2) + ' m, ' + d.area.toFixed(1) + ' m²)', r.id);
      }
    }

    const doors = [];
    for (const [rid, p] of reach) if (p) doors.push({ a: p.from, b: rid, seg: p.seg });
    const errs = issues.filter((i) => i.sev === 'error').length;
    return { ok: !errs, score, issues: issues.sort((a, b) => (a.sev === b.sev ? 0 : a.sev === 'error' ? -1 : 1)), doors, entry: entry ? { room: entry.id, seg: corridor.get(entry.id).seg } : null, errors: errs, warnings: issues.length - errs };
  };

  PP.evaluateAll = function (S, T) {
    const ctx = PP.fnContext(S, T), out = {};
    for (const u of S.order) if (!S.units[u].fixed) out[u] = PP.evaluateUnit(S, u, ctx);
    return out;
  };

  // ---------------------------------------------------------- organiser
  // Local search over room roles (and fusing adjacent open rooms) to make a
  // flat functional with the requested bedroom count. Geometry is untouched.
  const POOL = ['living', 'dining', 'bedroom', 'study', 'foyer', 'passage', 'dress', 'kitchen'];
  const FUSE = new Set(['living', 'dining', 'passage', 'foyer', 'balcony']);
  // Moves are plain data (room ids) so they can be replayed on copies:
  //   type     r → t
  //   swap     a ⇄ b
  //   relocate the one-per-flat role of a (kitchen / living) moves to b and
  //            a takes role t — one step, since either half alone usually
  //            makes the flat worse
  //   fuse     two touching open rooms become one (e.g. two halves of a living)
  function env(S, uid, o) {
    const ctx = PP.fnContext(S);
    // the kitchen role may only move to a room that touches plumbing (a wet
    // room or a shaft) — or stay where it is
    const plumbed = new Set();
    for (const p of ctx.pairs) {
      for (const [x, y] of [[p.a, p.b], [p.b, p.a]]) {
        const ty = S.rooms[y.room] && S.rooms[y.room].type;
        if (ty && (PP.TYPES[ty].wet || ty === 'shaft')) plumbed.add(x.room);
      }
    }
    const canBe = (r, t) => (t !== 'kitchen' || r.type === 'kitchen' || plumbed.has(r.id)) && PP.fitsRole(S, r.id, t);
    // a role whose minimum side a room can't meet (e.g. a 2.7 m deep room as
    // a living) costs as much as a broken flat
    const cells = S.cells.filter((c) => S.rooms[c.room].unit === uid);
    const short = () => cells.reduce((t, c) => t + (S.rooms[c.room] && (c.x1 - c.x0 < PP.cellMin(S, c, 'x') - 1e-3 || c.y1 - c.y0 < PP.cellMin(S, c, 'y') - 1e-3) ? 1 : 0), 0);
    const cost = () => PP.evaluateUnit(S, uid, ctx).score + 60 * short() + (o.beds != null ? 120 * Math.abs(PP.bedrooms(S, uid) - o.beds) : 0);
    // rooms that touch (a very large flat only swaps / relocates between these)
    const touch = new Set();
    for (const p of ctx.pairs) touch.add(p.a.room + '|' + p.b.room).add(p.b.room + '|' + p.a.room);
    const big = PP.unitRooms(S, uid).length > 30;
    const near = (a, b) => !big || touch.has(a + '|' + b);
    return { ctx, canBe, cost, near };
  }

  function applyMove(S, m, undo) {
    const R = S.rooms;
    if (m.kind === 'type') { if (undo) R[m.r].type = m.from; else { m.from = R[m.r].type; R[m.r].type = m.t; } }
    else if (m.kind === 'swap') { const t = R[m.a].type; R[m.a].type = R[m.b].type; R[m.b].type = t; }
    else if (m.kind === 'relocate') {
      if (undo) { R[m.b].type = m.tb; R[m.a].type = m.role; } else { m.tb = R[m.b].type; R[m.b].type = m.role; R[m.a].type = m.t; }
    } else if (undo) { m.cells.forEach((c) => (c.room = m.gone)); R[m.gone] = m.goneRoom; }
    else { m.goneRoom = R[m.gone]; m.cells = S.cells.filter((c) => c.room === m.gone); m.cells.forEach((c) => (c.room = m.keep)); delete R[m.gone]; }
  }

  // every move with the cost it leads to, best first
  function scoreMoves(S, uid, E) {
    const pool = PP.unitRooms(S, uid).filter((r) => POOL.includes(r.type));
    const out = [];
    const tryIt = (m) => { applyMove(S, m); out.push({ m, c: E.cost() }); applyMove(S, m, true); };
    for (const r of pool) for (const t of POOL) if (t !== r.type && E.canBe(r, t)) tryIt({ kind: 'type', r: r.id, t });
    // a utility cut off from the kitchen (e.g. a merged flat's old kitchen once
    // a bedroom is carved next to it) is plumbed: it can serve as a toilet or dress
    for (const r of PP.unitRooms(S, uid)) {
      if (r.type !== 'utility') continue;
      for (const t of ['toilet', 'dress']) if (PP.fitsRole(S, r.id, t)) tryIt({ kind: 'type', r: r.id, t });
    }
    for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) {
      const a = pool[i], b = pool[j];
      if (a.type !== b.type && E.near(a.id, b.id) && E.canBe(a, b.type) && E.canBe(b, a.type)) tryIt({ kind: 'swap', a: a.id, b: b.id });
    }
    for (const a of pool) {
      if (a.type !== 'kitchen' && a.type !== 'living') continue;
      for (const b of pool) {
        if (b === a || b.type === a.type || !E.near(a.id, b.id) || !E.canBe(b, a.type)) continue;
        for (const t of POOL) if (t !== a.type && E.canBe(a, t)) tryIt({ kind: 'relocate', a: a.id, b: b.id, role: a.type, t });
      }
    }
    for (const p of E.ctx.pairs) {
      const ra = S.rooms[p.a.room], rb = S.rooms[p.b.room];
      if (!ra || !rb || ra === rb || ra.unit !== uid || rb.unit !== uid || p.len < 1.2) continue;
      const ok = (ra.type === rb.type && FUSE.has(ra.type)) || (ra.type !== rb.type && ['living', 'dining'].includes(ra.type) && ['living', 'dining'].includes(rb.type));
      if (!ok) continue;
      const keep = ra.type === 'living' || PP.roomArea(S, ra.id) >= PP.roomArea(S, rb.id) ? ra : rb;
      tryIt({ kind: 'fuse', keep: keep.id, gone: keep === ra ? rb.id : ra.id });
    }
    return out.sort((x, y) => x.c - y.c);
  }

  function describe(S, m) {
    const n = (id) => (S.rooms[id] ? S.rooms[id].name : id), L = (t) => PP.TYPES[t].label.toLowerCase();
    if (m.kind === 'type') return n(m.r) + ' → ' + L(m.t);
    if (m.kind === 'swap') return n(m.a) + ' ⇄ ' + n(m.b);
    if (m.kind === 'relocate') return L(m.role) + ' moved from ' + n(m.a) + ' to ' + n(m.b) + ' (' + n(m.a) + ' → ' + L(m.t) + ')';
    return n(m.keep) + ' + ' + n(m.gone) + ' opened into one ' + L(S.rooms[m.keep].type);
  }
  function commitMove(S, m, log) {
    log.push(describe(S, m));
    applyMove(S, m);
    for (const id of [m.r, m.a, m.b]) if (id && S.rooms[id]) S.rooms[id].name = PP.TYPES[S.rooms[id].type].label;
  }

  // greedy descent; `first` forces an opening move
  function greedy(S, uid, o, first) {
    const E = env(S, uid, o), log = [];
    if (first) commitMove(S, first, log);
    let best = E.cost();
    for (let it = 0; it < 40; it++) {
      const top = scoreMoves(S, uid, E)[0];
      if (!top || top.c >= best - 1e-6) break;
      commitMove(S, top.m, log);
      best = top.c;
    }
    return { log, cost: best };
  }

  PP.organizeUnit = function (S, uid, o) {
    o = o || {};
    let log;
    if (!o.deep) log = greedy(S, uid, o).log;
    else {
      // look one move further: follow plain greedy and the 6 best opening
      // moves (even ones that look worse at first), keep the best end state
      // (a very large flat — two merged apartments — looks at fewer)
      const big = PP.unitRooms(S, uid).length > 30;
      const firsts = scoreMoves(S, uid, env(S, uid, o)).slice(0, big ? 2 : 6).map((x) => x.m);
      let pick = null;
      for (const f of [null, ...firsts]) {
        const S2 = PP.clone(S);
        const r = greedy(S2, uid, o, f && { ...f });
        if (!pick || r.cost < pick.cost - 1e-6) pick = { ...r, S2 };
      }
      PP.adopt(S, pick.S2);
      log = pick.log;
    }
    PP.tidyNames(S, uid);
    const ev = PP.evaluateUnit(S, uid);
    return { ok: ev.ok, log, eval: ev };
  };

  // Bedroom 1..n top-to-bottom; other repeated names numbered
  PP.tidyNames = function (S, uid) {
    PP.unitRooms(S, uid).filter((r) => r.type === 'bedroom')
      .sort((a, b) => box(S, b.id).y1 - box(S, a.id).y1 || box(S, a.id).x0 - box(S, b.id).x0)
      .forEach((r, i) => (r.name = 'Bedroom ' + (i + 1)));
    const fam = {};
    for (const r of PP.unitRooms(S, uid)) {
      if (r.type === 'bedroom') continue;
      const stem = r.name.replace(/\s+\d+$/, '');
      (fam[stem] = fam[stem] || []).push(r);
    }
    for (const stem in fam) {
      const rs = fam[stem];
      if (rs.length === 1) { rs[0].name = stem; continue; }
      if (new Set(rs.map((r) => r.name)).size === rs.length && rs.every((r) => /\d$/.test(r.name))) continue;
      rs.forEach((r, i) => (r.name = stem + ' ' + (i + 1)));
    }
  };
})(window.PP = window.PP || {});
