// App controller: state, history, operations, persistence, shortcuts.
(function (PP) {
  'use strict';
  const PLAN_KEY = 'parametric-planner:plan:v1';
  const PREF_KEY = 'parametric-planner:prefs:v1';
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* private mode / quota */ } },
    del(k) { try { localStorage.removeItem(k); } catch (_) { /* ignore */ } },
  };
  const $ = (s) => document.querySelector(s);
  // floor plates shipped with the app (seed plan + source linework)
  const PLATES = [
    { id: 'p1', name: 'Plate 1 · para_planner1', seed: () => window.PP_SEED, underlay: window.PP_UNDERLAY },
    { id: 'p2', name: 'Plate 2 · para_planner2', seed: () => window.PP_SEED2, underlay: window.PP_UNDERLAY2 },
    { id: 'p3', name: 'Plate 3 · para_planner3', seed: () => window.PP_SEED3, underlay: window.PP_UNDERLAY3 },
  ].filter((p) => p.seed());
  const planKey = (id) => (id === 'p1' ? PLAN_KEY : PLAN_KEY + ':' + id); // plate 1 keeps the original key

  const A = {
    S: null, seed: null,
    opt: { envTol: 3, snap: 0.05 },
    view: { underlay: false, graph: false, dims: true, ghost: false, flow: true, isolate: null },
    unit: 'm2',
    sel: { unit: null, room: null, wall: null },
    mergeSel: [], preview: null,
    hist: [], fut: [], logs: [],

    init() {
      this.loadPrefs();
      this.usePlate(this.prefPlate);
      this.S = this.restore() || PP.clone(this.seed);
      this.plateLimits(this.S);
      $('#fileName').textContent = this.S.name;
      const sel = $('#plate');
      sel.innerHTML = PLATES.map((p) => '<option value="' + p.id + '">' + p.name + '</option>').join('');
      sel.value = this.plate;
      sel.addEventListener('change', () => this.switchPlate(sel.value));
      this.vp = new PP.Viewport(this, $('#cv'));
      this.ins = new PP.Inspector(this, $('#inspector'));
      this.wire();
      this.schedule();
      if (this.restored) this.toast('Restored your last session.', { kind: 'info', action: { label: 'Start from drawing', fn: () => this.reset() } });
    },

    // ------------------------------------------------------------ plates
    usePlate(id) {
      const P = PLATES.find((p) => p.id === id) || PLATES[0];
      this.plate = P.id;
      window.PP_UNDERLAY = P.underlay;
      this.seed = PP.createState(P.seed());
      PP.build(this.seed, { snap: true });
      this.sig = this.seed.name + ':' + this.seed.cells.length + ':' + this.seed.cells.reduce((t, c) => t + c.x0 + c.y0 + c.x1 + c.y1, 0).toFixed(3);
    },
    // start fresh on another plate; each plate keeps its own autosave
    switchPlate(id, S) {
      if (id === this.plate && !S) return;
      this.save();
      this.usePlate(id);
      this.S = S || this.restore() || PP.clone(this.seed);
      this.plateLimits(this.S);
      this.hist = []; this.fut = []; this._co = null;
      this.sel = { unit: null, room: null, wall: null };
      this.mergeSel = []; this.preview = null; this.view.isolate = null;
      if (this.ins) { this.ins.sp = null; this.ins.mg = null; this.ins.uc = null; }
      $('#plate').value = this.plate;
      $('#fileName').textContent = this.S.name;
      this.savePrefs();
      if (!S) {
        this.save();
        this.log('Switched to ' + PLATES.find((p) => p.id === this.plate).name);
        this.toast('Opened ' + PLATES.find((p) => p.id === this.plate).name + (this.restored ? ' — your last edits on it are restored.' : '.'), { kind: 'info' });
      }
      this.vp.fit(null, false);
      this.schedule();
    },

    planSig(S) { return S.order.join(',') + ':' + S.cells.length + ':' + S.cells.reduce((t, c) => t + c.x0 + 2 * c.y0 + 3 * c.x1 + 5 * c.y1, 0).toFixed(3) + ':' + Object.values(S.rooms).map((r) => r.type[0]).join(''); },
    plateLimits(S) { if (!S.limits && this.seed.limits && (S.plate || 'p1') === this.plate) S.limits = { ...this.seed.limits }; },

    // ------------------------------------------------------------ helpers
    range(T, w) { return PP.wallRange(this.S, T, w, this.opt); },
    unitLabel() { return this.unit === 'ft2' ? 'ft²' : 'm²'; },
    fmtA(a, sign) {
      const v = this.unit === 'ft2' ? a * PP.SQFT : a;
      let s = v.toFixed(this.unit === 'ft2' ? 0 : 2);
      if (/^-0(\.0+)?$/.test(s)) s = s.slice(1);
      return sign && parseFloat(s) > 0 ? '+' + s : s;
    },
    log(msg, err) {
      this.logs.unshift({ t: new Date().toTimeString().slice(0, 8), msg, err });
      this.logs.length = Math.min(this.logs.length, 80);
    },

    schedule() {
      this.vp.request();
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => { this._raf = 0; this.ins.render(); this.chrome(); });
    },
    live() { this.schedule(); },

    chrome() {
      const v = PP.validate(this.S), el = $('#validity');
      const n = v.overlaps.length + v.undersize.length;
      el.className = 'badge ' + (n ? 'bad' : 'ok');
      el.textContent = n ? '✕ ' + n + ' issue' + (n > 1 ? 's' : '') : '✓ Valid';
      el.title = n ? v.overlaps.length + ' overlaps · ' + v.undersize.length + ' rooms under min side' : 'No overlaps · every room at or above its minimum side';
      $('[data-act=undo]').disabled = !this.hist.length;
      $('[data-act=redo]').disabled = !this.fut.length;
      document.querySelectorAll('#topbar [data-toggle]').forEach((b) => { const on = !!this.view[b.dataset.toggle]; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
      document.querySelectorAll('#areaUnit button').forEach((b) => { const on = b.dataset.au === this.unit; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
      const iso = $('[data-act=isolate]');
      iso.disabled = !this.sel.unit && !this.view.isolate;
      iso.classList.toggle('on', !!this.view.isolate);
      iso.setAttribute('aria-pressed', !!this.view.isolate);
    },

    // --------------------------------------------------------- operations
    // every edit goes through commit(): weld, validate, history, save, animate
    commit(before, msg, o) {
      o = o || {};
      PP.build(this.S, { snap: true });
      const v = PP.validate(this.S);
      if (v.overlaps.length) {
        this.S = before;
        this.fail('Rejected: the result would overlap ' + v.overlaps[0].map((r) => before.rooms[r] ? before.rooms[r].name : r).join(' and '));
        return false;
      }
      // function: automated operations may never leave a flat worse off;
      // manual edits may, but say so at once
      const lost = this.functionLost(before, this.S);
      if (lost.length && o.gate) {
        this.S = before;
        this.fail('Not applied — it would break ' + lost.map((l) => l.unit + ' (' + l.msg + ')').slice(0, 2).join('; '));
        return false;
      }
      const now = Date.now();
      const merge = o.coalesce && this._co && this._co.key === o.coalesce && now - this._co.t < 900;
      if (!merge) { this.hist.push(before); if (this.hist.length > 150) this.hist.shift(); }
      this._co = o.coalesce ? { key: o.coalesce, t: now } : null;
      this.fut = [];
      this.preview = null;
      this.mergeSel = this.mergeSel.filter((u) => this.S.units[u]);
      if (o.animate) this.vp.animateFrom(before);
      // the toast keeps to the headline; the detail after ' · ' stays in the log
      if (msg) { this.log(msg); if (o.toast !== false) this.toast(msg.split(' · ')[0], { kind: 'ok', undo: true }); }
      if (lost.length) {
        const l = lost[0];
        this.log(l.unit + ' no longer works: ' + l.msg, true);
        this.toast(l.unit + ' no longer works: ' + l.msg + (lost.length > 1 ? ' (+' + (lost.length - 1) + ' more)' : ''), { kind: 'err', action: { label: 'Fix layout', fn: () => this.fixLayout(l.uid) } });
      }
      this.fixSel();
      this.save();
      this.schedule();
      return true;
    },

    run(fn, o) {
      const before = PP.clone(this.S);
      let res;
      try { res = fn(this.S); } catch (err) {
        this.S = before; console.error(err);
        this.fail('Unexpected error: ' + err.message);
        return;
      }
      if (res && res.ok === false) { this.S = before; this.fail(res.msg); return; }
      this.commit(before, res && res.msg, o);
    },

    // functional errors present after an edit that weren't there before
    functionLost(S0, S1) {
      const e0 = PP.evaluateAll(S0), e1 = PP.evaluateAll(S1), out = [];
      for (const u in e1) {
        const was = new Set(e0[u] ? e0[u].issues.filter((i) => i.sev === 'error').map((i) => i.msg) : []);
        const fresh = e1[u].issues.filter((i) => i.sev === 'error' && !was.has(i.msg));
        if (e1[u].errors > (e0[u] ? e0[u].errors : 0) && fresh.length) out.push({ uid: u, unit: S1.units[u].name, msg: fresh[0].msg });
      }
      return out;
    },

    fixLayout(uid) {
      if (!uid) return;
      this.busy(() => this.run((S) => {
        const before = PP.evaluateUnit(S, uid);
        const z = PP.organizeUnit(S, uid, { beds: PP.bedrooms(S, uid), deep: true });
        if (!z.log.length) return { ok: false, msg: S.units[uid].name + ': no change of room roles improves it' + (before.ok ? ' — it already works' : '; it needs a geometric change (move a wall, grow or split the flat)') };
        return { msg: S.units[uid].name + (z.ok ? ' now works' : ' improved') + ': ' + z.log.join(', ') };
      }, { gate: true }));
    },

    // run a heavier solve after the UI has painted a "working" state
    busy(fn) {
      document.body.classList.add('busy');
      // a timer, not requestAnimationFrame: frames are paused in background tabs
      setTimeout(() => { try { fn(); } finally { document.body.classList.remove('busy'); } }, 30);
    },

    fail(msg) { this.log(msg, true); this.toast(msg, { kind: 'err' }); this.schedule(); },

    commitDrag(before, w, p0) {
      const rooms = [...new Set(w.sides.map((s) => this.S.rooms[s.cell.room].name + ' ' + this.S.rooms[s.cell.room].unit))];
      const d = PP.wallPos(w) - p0;
      this.commit(before, 'Wall ' + (d >= 0 ? '+' : '') + d.toFixed(2) + ' m → ' + rooms.slice(0, 3).join(', ') + (rooms.length > 3 ? ' +' + (rooms.length - 3) : ''), { toast: false });
    },

    toM2(v, mode, uid) { return mode === 'pct' ? PP.unitArea(this.S, uid) * v / 100 : mode === 'ft2' ? v / PP.SQFT : v; },

    scale(uid, v, mode) {
      if (!uid || !v || !isFinite(v)) return;
      const name = this.S.units[uid].name;
      this.busy(() => this.run((S) => {
        const dA = this.toM2(v, mode, uid);
        const r = PP.scaleUnit(S, uid, dA, this.opt);
        if (Math.abs(r.achieved) < 1e-3) return { ok: false, msg: name + ': no eligible wall can move ' + (dA > 0 ? 'out' : 'in') + ' (envelope, columns, neighbours or min sizes).' };
        const capped = Math.abs(r.achieved) < Math.abs(dA) - 0.01;
        return { msg: name + ' ' + this.fmtA(r.achieved, true) + ' ' + this.unitLabel() + (capped ? ' (capped, asked ' + this.fmtA(dA, true) + ')' : '') + ' · ' + r.facade + ' façade + ' + r.demising + ' demising walls, max offset ' + r.offset.toFixed(2) + ' m' };
      }, { animate: true, gate: true }));
    },

    scaleAll(v, mode) {
      if (!v || !isFinite(v)) return;
      this.busy(() => this.run((S) => {
        let got = 0, want = 0;
        const stuck = [];
        for (const u of S.order) {
          if (S.units[u].fixed) continue;
          const dA = this.toM2(v, mode, u);
          const r = PP.scaleUnit(S, u, dA, { ...this.opt, tiers: [1] });
          want += dA; got += r.achieved;
          if (Math.abs(r.achieved) < Math.abs(dA) - 0.05) stuck.push(u);
        }
        if (Math.abs(got) < 1e-3) return { ok: false, msg: 'Global scaling: no façade can move.' };
        return { msg: 'All units ' + this.fmtA(got, true) + ' ' + this.unitLabel() + ' by façade offset' + (stuck.length ? ' · capped: ' + stuck.join(', ') : '') };
      }, { animate: true, gate: true }));
    },

    setBHK(uid, n) {
      if (!uid || PP.bedrooms(this.S, uid) === n) return;
      const from = PP.config(this.S, uid), name = this.S.units[uid].name;
      this.busy(() => this.run((S) => {
        const r = PP.setBedrooms(S, uid, n, this.opt);
        if (!r.ok) return { ok: false, msg: name + ' (' + PP.unitArea(S, uid).toFixed(0) + ' m²) can\'t become ' + n + 'BHK: ' + r.log[r.log.length - 1].replace(/ \(unit grown [^)]*\)$/, '') + '. Nothing was changed — grow the flat, or merge it with a neighbour, first.' };
        return { msg: name + ' ' + from + ' → ' + PP.config(S, uid) + ' · ' + r.log.join('; ') };
      }, { animate: true, gate: true }));
    },

    nudge(cellId, sd, delta, o) {
      this.run((S) => {
        const T = PP.build(S);
        const w = T.sideWall.get(cellId + sd);
        if (!w) return { ok: false, msg: 'Wall not found.' };
        const p = PP.wallPos(w);
        const q = PP.moveWall(S, T, w, p + PP.SIDE_OUT[sd] * delta, this.opt);
        if (Math.abs(q - p) < 1e-6) {
          const r = PP.wallRange(S, T, w, this.opt);
          return { ok: false, msg: 'Wall can\'t move that way: ' + (r[delta * PP.SIDE_OUT[sd] > 0 ? 'hiWhy' : 'loWhy'] || 'limit') + '.' };
        }
        const c = S.cells.find((x) => x.id === cellId), m = (q - p) * PP.SIDE_OUT[sd];
        return { msg: S.rooms[c.room].name + ' ' + PP.sideDir(S, c, sd) + ' wall ' + (m >= 0 ? '+' : '') + m.toFixed(2) + ' m' };
      }, o || { animate: true, toast: false });
    },

    // arrow keys: move the selected wall along its axis (+x / +y)
    nudgeSelected(dir, step) {
      const key = this.sel.wall;
      if (!key) return;
      const sd = key.slice(-1), cell = key.slice(0, -1);
      this.nudge(cell, sd, dir * step * PP.SIDE_OUT[sd], { coalesce: 'nudge:' + key, toast: false });
    },

    setType(rid, type) {
      this.run((S) => {
        const r = S.rooms[rid], old = r.type;
        r.type = type;
        if (r.name.startsWith(PP.TYPES[old].label)) r.name = PP.TYPES[type].label + r.name.slice(PP.TYPES[old].label.length);
        return { msg: r.name + ' re-typed ' + PP.TYPES[old].label + ' → ' + PP.TYPES[type].label };
      });
    },

    rename(rid, name) {
      name = String(name).trim().slice(0, 40);
      if (!rid || !name || this.S.rooms[rid].name === name) return this.schedule();
      this.run((S) => { const old = S.rooms[rid].name; S.rooms[rid].name = name; return { msg: 'Renamed ' + old + ' → ' + name }; }, { toast: false });
    },

    // ------------------------------------------------- unit split / merge
    toggleMerge(uid) {
      if (!this.S.units[uid] || this.S.units[uid].fixed) return;
      const i = this.mergeSel.indexOf(uid);
      if (i >= 0) this.mergeSel.splice(i, 1); else this.mergeSel.push(uid);
      this.preview = null;
      this.ins.tab = 'plan';
      this.schedule();
    },
    clearPreview(quiet) {
      if (!this.preview) { if (!quiet) this.schedule(); return; }
      this.preview = null;
      if (quiet) this.vp.request(); else this.schedule();
    },
    areaIn(v) { const n = parseFloat(v); return n > 0 ? (this.unit === 'ft2' ? n / PP.SQFT : n) : null; },
    // the plate's unit-count range needs simulated cuts: work it out once,
    // behind the busy badge, when the panel is opened
    openCount() {
      this.busy(() => {
        let R;
        try { R = PP.unitRange(this.S, this.opt); } catch (err) { console.error(err); return this.fail('Could not work out the unit range: ' + err.message); }
        this.ins.uc = { R, n: R.now, choice: 0, specs: [], sig: this.planSig(this.S) };
        this.ins.show('plan');
        requestAnimationFrame(() => { const m = document.getElementById('countPanel'); if (m) m.scrollIntoView({ block: 'nearest' }); });
      });
    },
    opArgs(kind) {
      if (kind === 'count') {
        const uc = this.ins.uc;
        return { n: uc.n, choice: uc.choice, specs: uc.specs.map((p) => p && ({ bhk: +p.bhk || null, area: this.areaIn(p.area) })) };
      }
      if (kind === 'split') {
        const sp = this.ins.sp;
        return { uid: this.sel.unit, parts: sp.parts.slice(0, sp.n).map((p) => ({ bhk: +p.bhk || null, area: this.areaIn(p.area) })) };
      }
      const mg = this.ins.mg || {};
      return { uids: this.mergeSel.filter((u) => this.S.units[u]), o: { bhk: +mg.bhk || null, area: this.areaIn(mg.area), name: mg.name || null } };
    },
    runOp(S, kind, a) {
      if (kind === 'count') return PP.setUnitCount(S, a.n, a.choice, a.specs, this.opt);
      return kind === 'split' ? PP.splitUnit(S, a.uid, a.parts, this.opt) : PP.mergeUnits(S, a.uids, a.o, this.opt);
    },
    previewOp(kind) {
      const a = this.opArgs(kind);
      if (kind === 'split' && !a.uid) return;
      this.busy(() => this.previewNow(kind, a));
    },
    previewNow(kind, a) {
      const S2 = PP.clone(this.S);
      let r;
      try { r = this.runOp(S2, kind, a); } catch (err) { console.error(err); return this.fail('Unexpected error: ' + err.message); }
      if (!r.ok) { this.preview = null; return this.fail(r.msg); }
      PP.build(S2, { snap: true });
      if (PP.validate(S2).overlaps.length) return this.fail('That ' + kind + ' would make rooms overlap.');
      const lost = this.functionLost(this.S, S2);
      if (lost.length) return this.fail('That ' + kind + ' would break ' + lost[0].unit + ': ' + lost[0].msg);
      this.preview = { kind, S: S2, ids: r.units, msg: r.msg, log: r.log };
      this.schedule();
    },
    applyOp(kind) {
      const a = this.opArgs(kind);
      if (kind === 'split' && !a.uid) return;
      this.busy(() => this.applyNow(kind, a));
    },
    applyNow(kind, a) {
      let ids = null;
      this.run((S) => {
        const r = this.runOp(S, kind, a);
        if (r.ok) ids = r.units;
        return r.ok ? { msg: r.msg + (r.log.length ? ' · ' + r.log.join('; ') : '') } : r;
      }, { animate: true, gate: true });
      if (ids && this.S.units[ids[0]]) {
        this.mergeSel = [];
        this.ins.sp = null; this.ins.mg = null; this.ins.uc = null; // fresh panels for the new units
        this.view.isolate = null;
        this.select(null, ids[0]);
      }
    },

    reset() {
      const before = PP.clone(this.S);
      this.S = PP.clone(this.seed);
      this.commit(before, 'Reset to the drawn plan', { animate: true });
    },

    undo() { this.step(this.hist, this.fut, 'Undo'); },
    redo() { this.step(this.fut, this.hist, 'Redo'); },
    step(from, to, label) {
      if (!from.length) return;
      const before = PP.clone(this.S);
      to.push(before);
      this.S = from.pop();
      this._co = null;
      this.preview = null;
      this.mergeSel = this.mergeSel.filter((u) => this.S.units[u]);
      if (this.sel.unit && !this.S.units[this.sel.unit]) this.sel = { unit: null, room: null, wall: null };
      if (this.view.isolate && !this.S.units[this.view.isolate]) this.view.isolate = null;
      this.vp.animateFrom(before);
      this.log(label);
      this.fixSel(); this.save(); this.schedule();
    },

    // ---------------------------------------------------------- selection
    select(rid, uid) {
      const S = this.S, prevU = this.sel.unit;
      if (rid && S.rooms[rid]) {
        const r = S.rooms[rid], fixed = PP.TYPES[r.type].fixed;
        if (this.sel.room !== rid) this.sel.wall = null;
        this.sel.room = rid;
        this.sel.unit = fixed ? null : r.unit;
        this.ins.tab = 'room';
      } else {
        this.sel = { unit: uid || null, room: null, wall: null };
        if (uid) this.ins.tab = 'unit';
      }
      if (this.view.isolate && this.view.isolate !== this.sel.unit) this.view.isolate = null;
      if (this.preview && this.preview.kind === 'split' && this.sel.unit !== prevU) this.preview = null;
      this.schedule();
    },
    selectWall(key, rid) {
      if (rid && rid !== this.sel.room) this.select(rid);
      this.sel.wall = key;
      this.ins.tab = 'room';
      this.schedule();
    },
    fixSel() {
      const S = this.S;
      if (this.sel.unit && !S.units[this.sel.unit]) this.sel = { unit: null, room: null, wall: null };
      if (this.view.isolate && !S.units[this.view.isolate]) this.view.isolate = null;
      if (this.sel.room && !S.rooms[this.sel.room]) this.sel.room = null;
      if (this.sel.room && S.rooms[this.sel.room].unit !== this.sel.unit && !PP.isFixedRoom(S, this.sel.room)) this.sel.unit = S.rooms[this.sel.room].unit;
      if (this.sel.wall && !S.cells.some((c) => c.id === this.sel.wall.slice(0, -1))) this.sel.wall = null;
      if (this.sel.wall && this.sel.room && !S.cells.some((c) => c.id === this.sel.wall.slice(0, -1) && c.room === this.sel.room)) {
        // wall stays selected only while it bounds the selected room
        const T = PP.build(S), w = T.sideWall.get(this.sel.wall);
        if (!w || !w.sides.some((s) => s.cell.room === this.sel.room)) this.sel.wall = null;
      }
    },
    cycleWall(dir) {
      if (!this.sel.room) return;
      const sides = this.vp.roomSides(this.sel.room);
      if (!sides.length) return;
      const i = sides.findIndex((s) => s.w.sides.some((q) => q.cell.id + q.side === this.sel.wall));
      this.sel.wall = sides[(i + dir + sides.length) % sides.length].key;
      this.ins.tab = 'room';
      this.schedule();
    },
    isolate(uid) {
      this.view.isolate = uid || null;
      if (uid) {
        if (this.sel.unit !== uid) this.select(null, uid);
        this.vp.fit(this.vp.worldBounds(this.S.cells.filter((c) => this.S.rooms[c.room].unit === uid)));
      } else this.vp.fit();
      this.schedule();
    },

    // -------------------------------------------------------- persistence
    save() { store.set(planKey(this.plate), { sig: this.sig, plan: PP.serialize(this.S) }); },
    restore() {
      this.restored = false;
      const s = store.get(planKey(this.plate));
      if (!s || s.sig !== this.sig) return null;
      try {
        const S = PP.deserialize(s.plan);
        if (PP.validate(S).overlaps.length) return null;
        PP.build(S, { snap: true });
        const same = S.cells.length === this.seed.cells.length && S.order.every((u) => Math.abs(PP.unitArea(S, u) - PP.unitArea(this.seed, u)) < 1e-6);
        this.restored = !same;
        return S;
      } catch (_) { return null; }
    },
    loadPrefs() {
      const p = store.get(PREF_KEY);
      if ((!p || p.legend === undefined) && window.matchMedia('(max-width: 900px)').matches) $('#legend').classList.add('collapsed');
      if (!p) return;
      if (typeof p.plate === 'string') this.prefPlate = p.plate;
      if (p.opt) Object.assign(this.opt, { envTol: +p.opt.envTol || 3, snap: isFinite(p.opt.snap) ? +p.opt.snap : 0.05 });
      if (p.view) ['underlay', 'graph', 'dims', 'ghost', 'flow'].forEach((k) => { if (k in p.view) this.view[k] = !!p.view[k]; });
      if (p.unit === 'ft2' || p.unit === 'm2') this.unit = p.unit;
      if (p.legend === false) $('#legend').classList.add('collapsed');
    },
    savePrefs() {
      store.set(PREF_KEY, { plate: this.plate, opt: this.opt, view: { underlay: this.view.underlay, graph: this.view.graph, dims: this.view.dims, ghost: this.view.ghost, flow: this.view.flow }, unit: this.unit, legend: !$('#legend').classList.contains('collapsed') });
    },

    download(blob, name) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
    fileBase() { return (this.S.name || 'plan').replace(/[^\w-]+/g, '_').replace(/^_|_$/g, '').toLowerCase() || 'plan'; },
    exportJSON() {
      this.download(new Blob([JSON.stringify(PP.serialize(this.S), null, 1)], { type: 'application/json' }), this.fileBase() + '.plan.json');
      this.toast('Plan file exported.', { kind: 'ok' });
    },
    exportPNG() {
      this.vp.snapshot().then((b) => { if (b) { this.download(b, this.fileBase() + '.png'); this.toast('Image exported.', { kind: 'ok' }); } });
    },
    exportDXF() {
      let text;
      try { text = PP.toDXF(this.S); } catch (err) { console.error(err); return this.fail('DXF export failed: ' + err.message); }
      this.download(new Blob([text], { type: 'application/dxf' }), this.fileBase() + '.dxf');
      this.toast('DXF exported (R12, metres, same coordinates as the source drawing).', { kind: 'ok' });
    },
    importJSON() { $('#fileIn').value = ''; $('#fileIn').click(); },
    readFile(file) {
      if (!file) return;
      const isDXF = /\.dxf$/i.test(file.name);
      if (file.size > (isDXF ? 60e6 : 5e6)) return this.fail(file.name + ' is too large (over ' + (isDXF ? 60 : 5) + ' MB).');
      const rd = new FileReader();
      rd.onerror = () => this.fail('Could not read ' + file.name + '.');
      rd.onload = () => {
        const txt = String(rd.result);
        if (isDXF || /^\s*(0|999)\s*\r?\n/.test(txt)) return this.busy(() => this.loadDXF(file.name, txt));
        let S;
        try { S = PP.deserialize(JSON.parse(txt)); } catch (err) { return this.fail(file.name + ': ' + (err instanceof SyntaxError ? 'not valid JSON.' : err.message)); }
        this.loadPlan(S, file.name);
      };
      rd.readAsText(file);
    },
    loadPlan(S, label, how) {
      const v = PP.validate(S);
      if (v.overlaps.length) return this.fail(label + ': rooms overlap (' + v.overlaps[0].join(' / ') + '), not imported.');
      if (S.plate !== this.plate && PLATES.some((p) => p.id === S.plate)) {
        this.switchPlate(S.plate, S);
        this.log('Imported ' + label + (how ? ' (' + how + ')' : '') + ' on ' + PLATES.find((p) => p.id === S.plate).name);
        this.save();
        return this.toast('Imported ' + label + ' — it belongs to ' + PLATES.find((p) => p.id === S.plate).name + ', so that plate is now open.', { kind: 'ok', ms: 6000 });
      }
      const before = PP.clone(this.S);
      this.plateLimits(S);
      this.S = S;
      this.sel = { unit: null, room: null, wall: null };
      this.mergeSel = [];
      this.view.isolate = null;
      if (this.commit(before, 'Imported ' + label + (how ? ' (' + how + ')' : ''), { animate: false })) { $('#fileName').textContent = S.name; this.vp.fit(); }
    },
    loadDXF(name, txt) {
      let D;
      try { D = PP.parseDXF(txt); } catch (err) { return this.fail(name + ': ' + err.message); }
      let plan = null;
      try { plan = PP.planFromDXF(D); } catch (err) { return this.fail(name + ': planner data found but unreadable — ' + err.message); }
      if (plan) return this.loadPlan(plan.S, name, plan.how);
      // not a planner drawing: show it as reference linework
      let U;
      try { U = PP.underlayFromDXF(D, this.S); } catch (err) { return this.fail(name + ': ' + err.message); }
      window.PP_UNDERLAY = { ...(window.PP_UNDERLAY || {}), source: name, lines: U.lines };
      this.view.underlay = true;
      this.log('Loaded ' + name + ' as reference linework (' + U.lines.length + ' lines)');
      this.toast(name + ': ' + U.lines.length + ' lines loaded as reference linework (DXF layer)' + (U.scaled ? ', converted from mm' : '') + (U.aligned ? '' : ', centred on the plan') +
        '. Rooms are not detected from raw linework, so the editable plan is unchanged.', { kind: 'info', ms: 9000 });
      this.vp.fit(); this.schedule();
    },

    // -------------------------------------------------------------- toasts
    toast(msg, o) {
      o = o || {};
      const box = $('#toasts');
      const el = document.createElement('div');
      el.className = 'toast ' + (o.kind || 'info');
      el.setAttribute('role', o.kind === 'err' ? 'alert' : 'status');
      const span = document.createElement('span');
      span.textContent = msg;
      el.appendChild(span);
      const act = o.action || (o.undo ? { label: 'Undo', fn: () => this.undo() } : null);
      if (act) {
        const b = document.createElement('button');
        b.textContent = act.label;
        b.onclick = () => { close(); act.fn(); };
        el.appendChild(b);
      }
      const x = document.createElement('button');
      x.className = 'x'; x.setAttribute('aria-label', 'Dismiss'); x.textContent = '×';
      x.onclick = () => close();
      el.appendChild(x);
      box.appendChild(el);
      while (box.children.length > 3) box.firstChild.remove();
      requestAnimationFrame(() => el.classList.add('in'));
      let timer = setTimeout(close, o.ms || (o.kind === 'err' ? 7000 : 4000));
      el.onmouseenter = () => clearTimeout(timer);
      el.onmouseleave = () => { timer = setTimeout(close, 2000); };
      function close() { clearTimeout(timer); el.classList.remove('in'); setTimeout(() => el.remove(), 200); }
    },

    // ---------------------------------------------------------- wiring
    wire() {
      $('#topbar').addEventListener('click', (e) => this.toolbar(e));
      $('#fileIn').addEventListener('change', (e) => this.readFile(e.target.files[0]));
      $('#legend button').addEventListener('click', () => {
        const l = $('#legend');
        l.classList.toggle('collapsed');
        $('#legend button').setAttribute('aria-expanded', !l.classList.contains('collapsed'));
        this.savePrefs();
      });
      $('#legend button').setAttribute('aria-expanded', !$('#legend').classList.contains('collapsed'));
      $('#validity').addEventListener('click', () => { this.ins.show('plan'); requestAnimationFrame(() => { const c = $('#checks'); if (c) c.scrollIntoView({ block: 'nearest' }); }); });
      document.addEventListener('click', (e) => { if (!e.target.closest('.menu')) document.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open')); });
      window.addEventListener('keydown', (e) => this.key(e));
      const stage = $('#stage');
      stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('drop'); });
      stage.addEventListener('dragleave', () => stage.classList.remove('drop'));
      stage.addEventListener('drop', (e) => { e.preventDefault(); stage.classList.remove('drop'); this.readFile(e.dataTransfer.files[0]); });
      window.addEventListener('error', (e) => this.toast('Something went wrong: ' + (e.message || 'unknown error'), { kind: 'err' }));
      $('#help').addEventListener('click', (e) => { if (e.target === $('#help') || e.target.closest('[data-close]')) $('#help').close(); });
    },

    toolbar(e) {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.toggle) { this.view[b.dataset.toggle] = !this.view[b.dataset.toggle]; this.savePrefs(); return this.schedule(); }
      if (b.dataset.au) { this.unit = b.dataset.au; this.savePrefs(); return this.schedule(); }
      const act = b.dataset.act;
      if (act === 'menu') { b.parentElement.classList.toggle('open'); return; }
      document.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open'));
      if (act === 'undo') this.undo();
      else if (act === 'redo') this.redo();
      else if (act === 'fit') { this.view.isolate = null; this.vp.fit(); this.schedule(); }
      else if (act === 'isolate') this.isolate(this.view.isolate ? null : this.sel.unit);
      else if (act === 'reset') this.reset();
      else if (act === 'export-json') this.exportJSON();
      else if (act === 'export-png') this.exportPNG();
      else if (act === 'export-dxf') this.exportDXF();
      else if (act === 'import') this.importJSON();
      else if (act === 'help') $('#help').showModal();
    },

    key(e) {
      if ($('#help').open) return;
      const t = e.target;
      if (t.matches && t.matches('input, select, textarea')) return;
      const ctrl = e.ctrlKey || e.metaKey, k = e.key;
      if (ctrl && k.toLowerCase() === 'z') { e.preventDefault(); return e.shiftKey ? this.redo() : this.undo(); }
      if (ctrl && k.toLowerCase() === 'y') { e.preventDefault(); return this.redo(); }
      if (ctrl || e.altKey && !k.startsWith('Arrow')) return;
      const onUI = t.closest && t.closest('#inspector, #topbar, .toast');
      if (k.startsWith('Arrow') && this.sel.wall && !onUI) {
        const key = this.sel.wall, axis = 'LR'.includes(key.slice(-1)) ? 'x' : 'y';
        const dir = axis === 'x' ? { ArrowRight: 1, ArrowLeft: -1 }[k] : { ArrowUp: 1, ArrowDown: -1 }[k];
        if (!dir) return;
        e.preventDefault();
        const step = (e.altKey ? 0.01 : this.opt.snap || 0.05) * (e.shiftKey ? 10 : 1);
        return this.nudgeSelected(dir, step);
      }
      if (k === 'Tab' && this.sel.room && !onUI) { e.preventDefault(); return this.cycleWall(e.shiftKey ? -1 : 1); }
      if (onUI) return;
      if (k === 'Escape') {
        if (this.preview) this.preview = null;
        else if (this.sel.wall) this.sel.wall = null;
        else if (this.sel.room) this.select(null, this.sel.unit);
        else { this.view.isolate = null; this.select(null); }
        return this.schedule();
      }
      const map = { f: () => { this.view.isolate = null; this.vp.fit(); }, i: () => this.isolate(this.view.isolate ? null : this.sel.unit), g: 'graph', d: 'dims', x: 'underlay', h: 'ghost', o: 'flow', '?': () => $('#help').showModal() };
      const m = map[k.toLowerCase()] || map[k];
      if (!m) return;
      e.preventDefault();
      if (typeof m === 'string') { this.view[m] = !this.view[m]; this.savePrefs(); }
      else m();
      this.schedule();
    },
  };
  PP.app = A;
  window.addEventListener('DOMContentLoaded', () => A.init());
})(window.PP = window.PP || {});
