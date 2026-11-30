// Unit-level re-partition: split one unit into several, merge adjacent units.
(function (PP) {
  'use strict';
  const E = 1e-6;
  const PALETTE = ['#3fd0ff', '#b58cff', '#ff8f6b', '#5dffa0', '#ffd45d', '#ff6bb8', '#7cf5e3', '#ff9d3d', '#9bb4ff', '#c7f25e', '#f78fff', '#62d2a2'];

  PP.hue = (S, u) => (S.units[u] && S.units[u].hue) || PP.UNIT_HUES[u] || '#8899aa';
  function freeHue(S) {
    const used = new Set(S.order.map((u) => PP.hue(S, u)));
    return PALETTE.find((h) => !used.has(h)) || PALETTE[S.order.length % PALETTE.length];
  }
  function newUnitId(S, base) {
    let i = 2, id;
    do { id = base + '-' + i++; } while (S.units[id]);
    return id;
  }
  function partName(name, i) {
    const m = name.match(/^(\S+\s+)(\S+?)(\s.*)?$/);
    if (!m) return name + ' ' + i;
    return m[1] + m[2] + (/\d$/.test(m[2]) ? 'abcd'[i - 1] : i) + (m[3] || '');
  }

  // shared edge length between two rectangles that touch
  function touch(a, b) {
    let L = 0;
    if (Math.abs(a.x1 - b.x0) < 1e-6 || Math.abs(b.x1 - a.x0) < 1e-6) L = Math.max(L, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    if (Math.abs(a.y1 - b.y0) < 1e-6 || Math.abs(b.y1 - a.y0) < 1e-6) L = Math.max(L, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
    return L;
  }
  function connected(rs) {
    if (!rs.length) return false;
    const seen = new Set([0]), q = [0];
    while (q.length) {
      const i = q.pop();
      rs.forEach((r, j) => { if (!seen.has(j) && touch(rs[i], r) > 0.3) { seen.add(j); q.push(j); } });
    }
    return seen.size === rs.length;
  }
  const area = (rs) => rs.reduce((t, r) => t + (r.x1 - r.x0) * (r.y1 - r.y0), 0);
  // rooms that are, or can be re-zoned into, a flat's entrance
  const ENTRY = new Set(['foyer', 'passage', 'living', 'dining', 'study', 'bedroom', 'dress', 'kitchen']);

  // Best straight cut of a unit into a part of `share` × its area and the
  // rest. Cut lines run along every existing wall plus the exact-share line.
  // Rooms the line crosses are split if both pieces keep the type's minimum
  // side; wet rooms and rooms that would get too thin go whole to one side,
  // so the cut steps around them. Both sides must stay connected, reach the
  // corridor and keep a toilet.
  function bestCut(S, uid, share) {
    const cells = S.cells.filter((c) => S.rooms[c.room].unit === uid);
    const total = area(cells);
    const corridors = S.cells.filter((c) => S.rooms[c.room].type === 'corridor');
    const type = (r) => S.rooms[r.room].type;
    const why = {};
    const no = (k) => { why[k] = (why[k] || 0) + 1; };
    let best = null;
    const cands = [];
    for (const axis of ['x', 'y']) {
      const k0 = axis === 'x' ? 'x0' : 'y0', k1 = axis === 'x' ? 'x1' : 'y1';
      const lo = Math.min(...cells.map((c) => c[k0])), hi = Math.max(...cells.map((c) => c[k1]));
      const below = (p) => cells.reduce((t, c) => t + Math.max(0, Math.min(c[k1], p) - c[k0]) * (axis === 'x' ? c.y1 - c.y0 : c.x1 - c.x0), 0);
      const solve = (target) => { let a = lo, b = hi; for (let i = 0; i < 50; i++) { const m = (a + b) / 2; if (below(m) < target) a = m; else b = m; } return (a + b) / 2; };
      const pos = new Set();
      for (const c of cells) for (const e of [c[k0], c[k1]]) if (e > lo + 0.5 && e < hi - 0.5) pos.add(Math.round(e * 1e4) / 1e4);
      for (const s of [share, 1 - share]) pos.add(Math.round(solve(s * total) * 100) / 100);
      for (const p of pos) {
        const L = [], R = [];
        let splits = 0;
        for (const c of cells) {
          const piece = (a, b) => ({ cell: c, room: c.room, x0: axis === 'x' ? a : c.x0, x1: axis === 'x' ? b : c.x1, y0: axis === 'y' ? a : c.y0, y1: axis === 'y' ? b : c.y1 });
          const a = c[k0], b = c[k1];
          if (b <= p + E) L.push(piece(a, b));
          else if (a >= p - E) R.push(piece(a, b));
          else {
            const t = PP.typeOf(S, c), m = Math.max(0.9, t.min || 0.9);
            if (!t.wet && p - a >= m && b - p >= m) { L.push(piece(a, p)); R.push(piece(p, b)); splits++; }
            else (p - a >= b - p ? L : R).push(piece(a, b));
          }
        }
        for (const [P, Q] of [[L, R], [R, L]]) {
          if (!P.length || !Q.length) { no('one side empty'); continue; }
          if (!connected(P) || !connected(Q)) { no('a part would be in two pieces'); continue; }
          const access = (rs) => rs.some((r) => ENTRY.has(type(r)) && corridors.some((k) => touch(r, k) > 0.9));
          if (!access(P) || !access(Q)) { no('a part would have no door to the corridor'); continue; }
          if (!P.some((r) => type(r) === 'toilet') || !Q.some((r) => type(r) === 'toilet')) { no('a part would have no toilet'); continue; }
          const kit = (rs) => (rs.some((r) => type(r) === 'kitchen') ? 0 : rs.some((r) => type(r) === 'utility') ? 1.5 : 4);
          const score = Math.abs(area(P) - share * total) + 2 * splits + kit(P) + kit(Q);
          cands.push({ score, P, Q, axis, p, splits });
        }
      }
    }
    // simulate the best geometric cuts and keep the one where both flats work
    cands.sort((a, b) => a.score - b.score);
    for (const k of cands.slice(0, 12)) {
      const S2 = PP.clone(S), log = [];
      const nid = applyCut(S2, uid, k);
      ensureKitchen(S2, uid, log); ensureKitchen(S2, nid, log);
      for (const id of [uid, nid]) PP.organizeUnit(S2, id, { beds: Math.max(1, PP.bedrooms(S2, id)) });
      const ctx = PP.fnContext(S2);
      k.rank = k.score + PP.evaluateUnit(S2, uid, ctx).score + PP.evaluateUnit(S2, nid, ctx).score;
      if (!best || k.rank < best.rank) best = k;
    }
    if (best) return { ok: true, ...best };
    const top = Object.entries(why).sort((a, b) => b[1] - a[1])[0];
    return { ok: false, msg: top ? 'every cut leaves ' + top[0].replace(/^a part would/, 'a part that would') : 'unit is too small to cut' };
  }

  // move the Q side of a cut into a new unit, splitting crossed cells / rooms
  function applyCut(S, uid, cut) {
    // the cut may come from another copy of the plan: resolve cells by id
    const byId = new Map(S.cells.map((c) => [c.id, c]));
    const local = (r) => ({ ...r, cell: byId.get(r.cell.id) });
    cut = { ...cut, P: cut.P.map(local), Q: cut.Q.map(local) };
    const nid = newUnitId(S, uid);
    const src = S.units[uid];
    S.units[nid] = { id: nid, name: src.name, fixed: false, seq: 0, hue: freeHue(S), from: uid };
    S.order.splice(S.order.indexOf(uid) + 1, 0, nid);
    const qRooms = new Map(); // room id → room id it uses on the Q side
    const pRoomIds = new Set(cut.P.map((r) => r.room));
    for (const q of cut.Q) {
      let rid = qRooms.get(q.room);
      if (!rid) {
        if (pRoomIds.has(q.room)) { // room straddles the cut: Q side becomes its own room
          rid = PP.nextRoomId(S, nid);
          const o = S.rooms[q.room];
          S.rooms[rid] = { id: rid, unit: nid, type: o.type, name: o.name };
        } else { rid = q.room; S.rooms[rid].unit = nid; }
        qRooms.set(q.room, rid);
      }
      const P = cut.P.find((r) => r.cell === q.cell);
      if (P) { // crossed cell: P keeps the original, Q gets a new cell
        Object.assign(q.cell, { x0: P.x0, y0: P.y0, x1: P.x1, y1: P.y1 });
        PP.addCell(S, rid, [q.x0, q.y0, q.x1, q.y1], q.cell.o);
      } else q.cell.room = rid;
    }
    return nid;
  }

  function renumberBeds(S, uid) {
    PP.unitRooms(S, uid).filter((r) => r.type === 'bedroom')
      .sort((a, b) => PP.roomBox(S, b.id).y1 - PP.roomBox(S, a.id).y1 || PP.roomBox(S, a.id).x0 - PP.roomBox(S, b.id).x0)
      .forEach((r, i) => (r.name = 'Bedroom ' + (i + 1)));
  }
  // a new unit needs a kitchen: re-type the best dry room, preferring one
  // next to a wet room (shared plumbing)
  function ensureKitchen(S, uid, log) {
    const rooms = PP.unitRooms(S, uid);
    if (rooms.some((r) => r.type === 'kitchen')) return;
    const T = PP.build(S);
    const pref = { utility: 0, dress: 1, dining: 2, study: 3, passage: 4 };
    const wetNb = (r) => T.adj.some((e) => (e.a === r.id || e.b === r.id) && PP.TYPES[S.rooms[e.a === r.id ? e.b : e.a].type].wet);
    const ctx = PP.fnContext(S, T);
    // rank by how well the flat works with the kitchen there, then plumbing
    const rank = (r) => {
      const t = r.type;
      r.type = 'kitchen';
      const s = PP.evaluateUnit(S, uid, ctx).score;
      r.type = t;
      return s - (wetNb(r) ? 5 : 0) + pref[t];
    };
    const cand = rooms.filter((r) => r.type in pref).filter((r) => {
      const b = PP.roomBox(S, r.id);
      return Math.min(b.x1 - b.x0, b.y1 - b.y0) >= 1.5 && PP.roomArea(S, r.id) >= 4;
    }).map((r) => ({ r, s: rank(r) })).sort((a, b) => a.s - b.s).map((x) => x.r);
    const k = cand[0];
    if (!k) { log.push(S.units[uid].name + ' has no room that can become a kitchen: re-type one'); return; }
    log.push(S.units[uid].name + ': ' + k.name + ' re-typed as kitchen');
    k.type = 'kitchen'; k.name = 'Kitchen';
  }
  // number repeated room names within a unit (Living, Living 2, …)
  function dedupeNames(S, uid) {
    const fam = {};
    for (const r of PP.unitRooms(S, uid)) (fam[r.name.replace(/\s+\d+$/, '')] = fam[r.name.replace(/\s+\d+$/, '')] || []).push(r);
    for (const stem in fam) {
      const rs = fam[stem];
      if (new Set(rs.map((r) => r.name)).size === rs.length) continue; // already unique
      rs.forEach((r, i) => (r.name = stem + ' ' + (i + 1)));
    }
  }
  function fitPart(S, uid, part, opt, log) {
    const nm = S.units[uid].name;
    if (part.bhk) {
      const r = PP.setBedrooms(S, uid, part.bhk, opt);
      if (!r.ok) return nm + ' can\'t reach ' + part.bhk + 'BHK: ' + r.log[r.log.length - 1].replace(/ \(unit grown [^)]*\)$/, '');
    }
    if (part.area > 0) {
      const want = part.area - PP.unitArea(S, uid);
      if (Math.abs(want) > 0.01) {
        const r = PP.scaleUnit(S, uid, want, opt);
        if (Math.abs(r.achieved - want) > 0.05) log.push(nm + ' area capped at ' + PP.unitArea(S, uid).toFixed(2) + ' m² (asked ' + part.area.toFixed(2) + ')');
      }
    }
    return null;
  }

  // parts: [{ bhk: n | null, area: m² | null }, ...]  (2–4 parts)
  PP.splitUnit = function (S, uid, parts, opt) {
    const u = S.units[uid];
    if (!u || u.fixed) return { ok: false, msg: 'select a unit to split' };
    if (parts.length < 2 || parts.length > 4) return { ok: false, msg: 'split into 2 to 4 units' };
    const total = PP.unitArea(S, uid);
    const asCut = parts.every((p) => p.area === 'cut');
    if (asCut) parts = parts.map((p) => ({ ...p, area: null }));
    const given = parts.reduce((t, p) => t + (p.area > 0 ? p.area : 0), 0);
    const free = parts.filter((p) => !(p.area > 0)).length;
    if (free && total - given < free * 20) return { ok: false, msg: 'the given areas leave less than 20 m² for each remaining unit' };
    const targets = parts.map((p) => (p.area > 0 ? p.area : (total - given) / free));
    const log = [];
    u.hue = PP.hue(S, uid);
    const ids = [];
    let rest = uid;
    for (let i = 0; i < parts.length - 1; i++) {
      const share = targets[i] / targets.slice(i).reduce((a, b) => a + b, 0);
      let cut = bestCut(S, rest, share);
      // no cut gives both parts a door: share the flat's entrance lobby
      if (!cut.ok && /corridor/.test(cut.msg)) {
        const lob = releaseLobby(S, rest);
        if (lob) {
          const was = S.rooms[lob].released.name;
          cut = bestCut(S, rest, share);
          if (cut.ok) log.push(u.name.split(' - ')[0] + '\'s ' + was.toLowerCase() + ' becomes a shared lobby'); else restoreLobby(S, lob);
        }
      }
      if (!cut.ok) return { ok: false, msg: 'can\'t cut ' + (i ? 'the remaining part' : u.name) + ': ' + cut.msg };
      const nid = applyCut(S, rest, cut);
      log.push('cut along ' + cut.axis + ' = ' + cut.p.toFixed(2) + (cut.splits ? ' through ' + cut.splits + ' room' + (cut.splits > 1 ? 's' : '') : ' on existing walls'));
      ids.push(rest);
      rest = nid;
    }
    ids.push(rest);
    const baseName = u.name;
    ids.forEach((id, i) => {
      S.units[id].name = partName(baseName, i + 1);
      S.units[id].from = uid;
      ensureKitchen(S, id, log);
      renumberBeds(S, id);
      dedupeNames(S, id);
    });
    for (let i = 0; i < ids.length; i++) { // blank areas take an equal share of what is left
      const err = finishUnit(S, ids[i], { bhk: parts[i].bhk, area: asCut ? null : targets[i] }, opt, log);
      if (err) return { ok: false, msg: err };
    }
    ids.forEach((id) => { S.units[id].base = PP.unitArea(S, id); });
    const bad = gate(S, ids);
    if (bad) return { ok: false, msg: bad };
    return {
      ok: true, units: ids, log,
      msg: baseName + ' split into ' + ids.map((id) => PP.config(S, id) + ' ' + PP.unitArea(S, id).toFixed(2) + ' m²').join(' + '),
    };
  };

  // zone → bedrooms → area → zone again, so every flat ends up working
  function finishUnit(S, id, part, opt, log) {
    // bedrooms "as cut": keep them if the flat can, else one fewer, and so on
    if (!part.bhk) {
      let err = null;
      for (let b = Math.max(1, PP.bedrooms(S, id)); b >= 1; b--) {
        const S2 = PP.clone(S), log2 = [];
        err = finishUnit(S2, id, { ...part, bhk: b }, opt, log2);
        if (!err) { PP.adopt(S, S2); log.push(...log2); return null; }
      }
      return err;
    }
    const beds = part.bhk;
    const nm = () => S.units[id].name;
    const err = fitPart(S, id, { bhk: beds, area: part.area }, opt, log); // bedrooms re-zone internally
    if (err) return err;
    const z2 = PP.organizeUnit(S, id, { beds, deep: true });
    if (z2.log.length) log.push(nm() + ' re-zoned: ' + z2.log.join(', '));
    PP.tidyNames(S, id);
    return null;
  }

  // refuse a result in which any new flat doesn't work
  function gate(S, ids) {
    const ctx = PP.fnContext(S);
    for (const id of ids) {
      const ev = PP.evaluateUnit(S, id, ctx);
      if (!ev.ok) return S.units[id].name + ' would not work: ' + ev.issues.filter((i) => i.sev === 'error').map((i) => i.msg).slice(0, 3).join('; ');
    }
    return null;
  }

  PP.unitNeighbours = function (S, uid, T) {
    T = T || PP.build(S);
    const out = new Set();
    for (const e of T.adj) {
      if (e.kind !== 'demising' || e.len < 0.6) continue;
      const a = S.rooms[e.a].unit, b = S.rooms[e.b].unit;
      if (a === uid) out.add(b); else if (b === uid) out.add(a);
    }
    return [...out];
  };

  // o: { bhk: n | null, area: m² | null, name: string | null }
  PP.mergeUnits = function (S, uids, o, opt) {
    uids = [...new Set(uids)].filter((u) => S.units[u]);
    if (uids.length < 2) return { ok: false, msg: 'select at least two units to merge' };
    if (uids.some((u) => S.units[u].fixed)) return { ok: false, msg: 'the core can\'t be merged' };
    const T = PP.build(S);
    const lobbies = PP.privateLobbies(S, uids, T), take = new Set();
    const seen = new Set([uids[0]]), q = [uids[0]];
    while (q.length) {
      const v = q.pop();
      for (const n of PP.unitNeighbours(S, v, T)) if (uids.includes(n) && !seen.has(n)) { seen.add(n); q.push(n); }
      for (const l of lobbies) {
        if (!l.flats.includes(v)) continue;
        for (const n of l.flats) if (!seen.has(n)) { seen.add(n); q.push(n); take.add(l.id); }
      }
    }
    const apart = uids.filter((u) => !seen.has(u));
    if (apart.length) return { ok: false, msg: apart.map((u) => S.units[u].name).join(', ') + ' shares no demising wall or lobby with the others' };
    // a lobby that was once these flats' own goes back to them as well
    for (const l of lobbies) if (S.rooms[l.id].released && uids.includes(S.rooms[l.id].released.unit)) take.add(l.id);
    const keep = uids.slice().sort((a, b) => PP.unitArea(S, b) - PP.unitArea(S, a))[0];
    const names = uids.map((u) => S.units[u].name);
    const base = uids.reduce((t, u) => t + (S.units[u].base || PP.unitArea(S, u)), 0);
    const hue = PP.hue(S, keep);
    for (const u of uids) {
      if (u === keep) continue;
      for (const r of PP.unitRooms(S, u)) r.unit = keep;
      delete S.units[u];
      S.order.splice(S.order.indexOf(u), 1);
    }
    const taken = [...take].map((id) => S.rooms[id].name);
    for (const id of take) takeLobby(S, id, keep);
    const K = S.units[keep];
    K.hue = hue; K.base = base;
    K.name = (o.name && String(o.name).trim()) || names.join(' + ');
    const log = [];
    // one flat now: one kitchen. Extra kitchens become utilities; if that
    // leaves the flat broken (a far-off old kitchen can't serve as the kept
    // kitchen's utility), a far one becomes a pantry and its utility a store.
    // Then re-zone the rooms: one entrance, one living, one kitchen.
    const settle = (X, far, lg) => {
      const kits = PP.unitRooms(X, keep).filter((r) => r.type === 'kitchen').sort((a, b) => PP.roomArea(X, b.id) - PP.roomArea(X, a.id));
      const TK = PP.build(X), touches = (x, y) => TK.adj.some((e) => (e.a === x && e.b === y) || (e.a === y && e.b === x));
      for (const r of kits.slice(1)) {
        if (!far || touches(r.id, kits[0].id)) { r.type = 'utility'; r.name = 'Utility'; lg.push('second kitchen re-typed as utility'); } else { r.type = 'dining'; r.name = 'Pantry'; lg.push('second kitchen re-typed as pantry'); }
      }
      if (far) for (const r of PP.unitRooms(X, keep)) if (r.type === 'utility' && !touches(r.id, kits[0].id)) { r.type = 'study'; r.name = 'Store'; }
      renumberBeds(X, keep);
      dedupeNames(X, keep);
      return finishUnit(X, keep, { bhk: o.bhk || PP.bedrooms(X, keep), area: o.area }, opt, lg) || gate(X, [keep]);
    };
    let err = null;
    // (two merged apartments are big enough that a far kitchen is the norm)
    for (const far of PP.unitRooms(S, keep).length > 30 ? [true, false] : [false, true]) {
      const X = PP.clone(S), lg = [];
      err = settle(X, far, lg);
      if (!err) { PP.adopt(S, X); log.push(...lg); break; }
    }
    if (err) return { ok: false, msg: err };
    if (taken.length) log.push(taken.join(', ') + ' taken into the flat');
    return { ok: true, units: [keep], log, msg: names.join(' + ') + ' merged → ' + PP.config(S, keep) + ' ' + PP.unitArea(S, keep).toFixed(2) + ' m²' };
  };

  // ------------------------------------------------------ shared lobbies
  // A flat's own entrance lobby can be handed to the core so that two flats
  // open off it (how a 4-to-a-core plate becomes 8), and a dead-end core
  // lobby that only the flats being merged use can be taken back as their
  // private lobby (how it becomes 2). A released lobby remembers its flat.
  const coreUnit = (S) => S.order.find((u) => S.units[u].fixed);
  function corridorAdj(S, T) { // corridor room → { flats: Set(unit), corr: Set(room) }
    const m = new Map();
    const get = (id) => { if (!m.has(id)) m.set(id, { flats: new Set(), corr: new Set() }); return m.get(id); };
    for (const e of T.adj) {
      if (e.len < 0.9) continue;
      for (const [a, b] of [[e.a, e.b], [e.b, e.a]]) {
        const ra = S.rooms[a], rb = S.rooms[b];
        if (!ra || !rb || ra.type !== 'corridor') continue;
        if (rb.type === 'corridor') get(a).corr.add(b);
        else if (!S.units[rb.unit].fixed) get(a).flats.add(rb.unit);
      }
    }
    return m;
  }
  // dead-end corridor rooms used only by flats in `set`
  PP.privateLobbies = function (S, set, T) {
    const out = [];
    for (const [id, a] of corridorAdj(S, T || PP.build(S))) {
      if (a.corr.size <= 1 && a.flats.size && [...a.flats].every((u) => set.includes(u))) out.push({ id, flats: [...a.flats] });
    }
    return out;
  };
  // units joined by a dead-end lobby only they use (candidates for a merge)
  PP.lobbyLinks = function (S, T) {
    return [...corridorAdj(S, T || PP.build(S))].filter(([, a]) => a.corr.size <= 1 && a.flats.size >= 2).map(([id, a]) => ({ id, flats: [...a.flats] }));
  };
  function releaseLobby(S, uid) {
    const T = PP.build(S);
    let best = null;
    for (const e of T.adj) {
      const [a, b] = [S.rooms[e.a], S.rooms[e.b]];
      const mine = a.unit === uid ? a : b.unit === uid ? b : null, other = mine === a ? b : a;
      if (!mine || other.type !== 'corridor' || !['foyer', 'passage'].includes(mine.type)) continue;
      if (!best || e.len > best.len) best = { r: mine, len: e.len };
    }
    if (!best) return null;
    const r = best.r;
    r.released = { unit: uid, type: r.type, name: r.name };
    r.unit = coreUnit(S); r.type = 'corridor'; r.name = 'Shared lobby';
    return r.id;
  }
  function restoreLobby(S, rid) {
    const r = S.rooms[rid], w = r.released;
    r.unit = w.unit; r.type = w.type; r.name = w.name;
    delete r.released;
  }
  function takeLobby(S, rid, uid) {
    const r = S.rooms[rid], w = r.released;
    r.unit = uid; r.type = w ? w.type : 'foyer'; r.name = w ? w.name : 'Private lobby';
    delete r.released;
  }

  // ------------------------------------------- unit count (re-plan a plate)
  // Changing how many flats share the core reuses merge and split:
  //   fewer → the flats are grouped into N groups that touch through demising
  //           walls, and each group of two or more becomes one flat
  //   more  → flats that can be cut in two (a second corridor door and a
  //           toilet for each part) are split
  // The plate's limits (S.limits: min = below this the plate is inefficient,
  // max = most flats the plate is planned for) cap the range, and the max is
  // further capped by what can really be cut.
  const flats = (S) => S.order.filter((u) => !S.units[u].fixed);
  const sigOf = (S, uid) => JSON.stringify(S.cells.filter((c) => S.rooms[c.room].unit === uid).map((c) => [c.x0, c.y0, c.x1, c.y1].map((v) => Math.round(v * 1000))));
  const cutCache = new Map();
  // can this flat be split into two working flats? (simulated, cached by shape)
  PP.canSplit = function (S, uid, opt) {
    const key = (S.plate || '') + ':' + sigOf(S, uid) + ':' + PP.bedrooms(S, uid);
    if (!cutCache.has(key)) {
      const S2 = PP.clone(S);
      cutCache.set(key, PP.splitUnit(S2, uid, [{}, {}], opt).ok);
    }
    return cutCache.get(key);
  };
  const bhkFor = (a) => Math.max(1, Math.min(8, Math.round(a / 50)));

  // range of unit counts for this plate: { now, min, max, why }
  PP.unitRange = function (S, opt) {
    const now = flats(S).length;
    const L = S.limits || { min: Math.max(1, now - 2), max: now + 2 };
    const cuttable = flats(S).filter((u) => PP.canSplit(S, u, opt));
    const fit = now + cuttable.length;
    const max = Math.min(L.max, fit);
    return {
      now, min: Math.min(L.min, now), max: Math.max(max, now), limits: L, cuttable,
      why: { min: L.minWhy || 'fewer flats make the plate inefficient', max: fit < L.max ? 'only ' + (cuttable.length ? cuttable.map((u) => S.units[u].name.split(' - ')[0]).join(' and ') + ' can' : 'no flat can') + ' be cut into two flats with their own door to the corridor' : (L.maxWhy || 'more flats do not fit the plate') },
    };
  };

  // the ways to reach n flats, best first. Each option is a list of rows:
  // { kind: 'keep' | 'merge' | 'split', from: [uids], part, bhk, area }
  PP.unitPlans = function (S, n, opt) {
    const R = PP.unitRange(S, opt), us = flats(S);
    if (n < R.min || n > R.max) return { ok: false, msg: 'this plate takes ' + R.min + '–' + R.max + ' flats (' + (n < R.min ? R.why.min : R.why.max) + ')' };
    const A = Object.fromEntries(us.map((u) => [u, PP.unitArea(S, u)]));
    const keep = (u) => ({ kind: 'keep', from: [u], bhk: PP.bedrooms(S, u), area: A[u] });
    if (n === us.length) return { ok: true, options: [{ label: 'Same flats', rows: us.map(keep) }] };
    if (n > us.length) {
      // split the k largest cuttable flats (other choices offered after)
      const k = n - us.length, cut = R.cuttable.slice().sort((a, b) => A[b] - A[a]);
      const combos = [];
      const pick = (i, sel) => { if (sel.length === k) { combos.push(sel.slice()); return; } for (let j = i; j < cut.length; j++) { sel.push(cut[j]); pick(j + 1, sel); sel.pop(); } };
      pick(0, []);
      const options = combos.slice(0, 6).map((sel) => ({
        label: 'Split ' + sel.map((u) => S.units[u].name.split(' - ')[0]).join(', '),
        rows: us.flatMap((u) => {
          if (!sel.includes(u)) return [keep(u)];
          return [1, 2].map((part) => ({ kind: 'split', from: [u], part, bhk: null, area: A[u] / 2 })); // bedrooms as cut
        }),
      }));
      return { ok: true, options };
    }
    // fewer: partitions of the flats into n groups that are each connected
    const T = PP.build(S), nb = Object.fromEntries(us.map((u) => [u, new Set(PP.unitNeighbours(S, u, T))]));
    const links = PP.lobbyLinks(S, T);
    const conn = (g) => {
      const seen = new Set([g[0]]), q = [g[0]];
      while (q.length) {
        const v = q.pop();
        for (const n of nb[v]) if (g.includes(n) && !seen.has(n)) { seen.add(n); q.push(n); }
        for (const l of links) if (l.flats.includes(v) && l.flats.every((f) => g.includes(f))) for (const n of l.flats) if (!seen.has(n)) { seen.add(n); q.push(n); }
      }
      return seen.size === g.length;
    };
    const parts = [];
    const grow = (i, groups) => {
      if (parts.length > 5000) return;
      if (i === us.length) { if (groups.length === n && groups.every(conn)) parts.push(groups.map((g) => g.slice())); return; }
      if (groups.length + us.length - i < n) return;
      for (const g of groups) { g.push(us[i]); grow(i + 1, groups); g.pop(); }
      if (groups.length < n) { groups.push([us[i]]); grow(i + 1, groups); groups.pop(); }
    };
    grow(0, []);
    if (!parts.length) return { ok: false, msg: 'the flats can\'t be grouped into ' + n + ' — merged flats must share a demising wall' };
    const mean = us.reduce((t, u) => t + A[u], 0) / n;
    const score = (P) => P.reduce((t, g) => t + 2 * (g.length - 1) ** 2, 0) +
      10 * Math.sqrt(P.reduce((t, g) => t + (g.reduce((s, u) => s + A[u], 0) - mean) ** 2, 0) / n) / mean;
    parts.sort((a, b) => score(a) - score(b));
    const options = parts.slice(0, 6).map((P) => ({
      label: P.filter((g) => g.length > 1).map((g) => g.map((u) => S.units[u].name.split(' - ')[0]).join(' + ')).join(', '),
      rows: P.map((g) => {
        if (g.length === 1) return keep(g[0]);
        const a = g.reduce((s, u) => s + A[u], 0);
        const beds = g.map((u) => PP.bedrooms(S, u));
        return { kind: 'merge', from: g.slice().sort((x, y) => us.indexOf(x) - us.indexOf(y)), bhk: Math.min(beds.reduce((t, b) => t + b, 0), Math.max(bhkFor(a), ...beds)), area: a };
      }).sort((x, y) => us.indexOf(x.from[0]) - us.indexOf(y.from[0])),
    }));
    return { ok: true, options };
  };

  // apply one option; specs[i] = { bhk, area } for row i (blank keeps the default)
  PP.setUnitCount = function (S, n, choice, specs, opt) {
    const P = PP.unitPlans(S, n, opt);
    if (!P.ok) return P;
    const o = P.options[choice || 0];
    if (!o) return { ok: false, msg: 'that grouping is no longer available' };
    const given = (i) => specs && specs[i] && specs[i].area > 0;
    // a blank area on a cut flat takes what its twin leaves (splitUnit shares it out)
    const rows = o.rows.map((r, i) => ({ ...r, bhk: (specs && specs[i] && +specs[i].bhk) || r.bhk, area: given(i) ? specs[i].area : r.kind === 'split' ? null : r.area }));
    const log = [], ids = [];
    const nm = (u) => S.units[u].name;
    // merges and splits first (they decide the footprints), then the rest
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.kind === 'merge') {
        const names = r.from.map(nm).join(' + '); // the merge deletes all but one
        const m = PP.mergeUnits(S, r.from, { bhk: r.bhk, area: r.area }, opt);
        if (!m.ok) return { ok: false, msg: 'merging ' + names + ' failed: ' + m.msg };
        ids[i] = m.units[0]; log.push(...m.log);
      } else if (r.kind === 'split' && r.part === 1) {
        const name = nm(r.from[0]);
        const cut = r.area == null && rows[i + 1].area == null;
        const sp = PP.splitUnit(S, r.from[0], [{ bhk: r.bhk, area: cut ? 'cut' : r.area }, { bhk: rows[i + 1].bhk, area: cut ? 'cut' : rows[i + 1].area }], opt);
        if (!sp.ok) return { ok: false, msg: 'splitting ' + name + ' failed: ' + sp.msg };
        ids[i] = sp.units[0]; ids[i + 1] = sp.units[1]; log.push(...sp.log);
      }
    }
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.kind !== 'keep') continue;
      const u = r.from[0];
      ids[i] = u;
      const bhk = r.bhk !== PP.bedrooms(S, u) ? r.bhk : null;
      const area = Math.abs(r.area - PP.unitArea(S, u)) > 0.05 ? r.area : null;
      if (!bhk && !area) continue;
      const err = fitPart(S, u, { bhk, area }, opt, log);
      if (err) return { ok: false, msg: err };
      if (bhk) { const z = PP.organizeUnit(S, u, { beds: bhk, deep: true }); if (z.log.length) log.push(nm(u) + ' re-zoned: ' + z.log.join(', ')); PP.tidyNames(S, u); }
    }
    const bad = gate(S, ids);
    if (bad) return { ok: false, msg: bad };
    return { ok: true, units: ids, log, msg: 'Plate re-planned to ' + ids.length + ' flats: ' + ids.map((u) => PP.config(S, u)).join(', ') };
  };
})(window.PP = window.PP || {});
