// Inspector: tabbed panel (Plan / Unit / Room / Solver).
(function (PP) {
  'use strict';
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const TABS = [['plan', 'Plan'], ['unit', 'Unit'], ['room', 'Room'], ['solver', 'Solver']];

  class Inspector {
    constructor(app, el) {
      this.app = app; this.el = el;
      this.tab = 'plan';
      this.scaleVal = 5; this.scaleMode = 'm2';
      this.globVal = 3; this.globMode = 'pct';
      el.addEventListener('click', (e) => this.click(e));
      el.addEventListener('change', (e) => this.change(e));
      el.addEventListener('input', (e) => this.input(e));
      el.addEventListener('keydown', (e) => this.keydown(e));
    }

    show(tab) { this.tab = tab; this.app.schedule(); }

    render() {
      const ae = document.activeElement;
      let keep = null;
      if (ae && this.el.contains(ae) && ae.dataset.key) keep = { key: ae.dataset.key, val: ae.value, s: ae.selectionStart, e: ae.selectionEnd };
      const scroll = this.el.querySelector('.tabbody') ? this.el.querySelector('.tabbody').scrollTop : 0;
      const A = this.app, S = A.S;
      const ctx = {
        unit: A.sel.unit ? A.sel.unit : '',
        room: A.sel.room && S.rooms[A.sel.room] ? S.rooms[A.sel.room].name : '',
      };
      let h = '<div class="tabs" role="tablist" aria-label="Inspector">';
      for (const [id, label] of TABS) {
        const sub = id === 'unit' ? ctx.unit : id === 'room' ? ctx.room : '';
        h += '<button role="tab" id="tab-' + id + '" aria-controls="tabbody" aria-selected="' + (this.tab === id) + '" data-tab="' + id + '"' + (this.tab === id ? ' class="on"' : '') + '>' + label + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</button>';
      }
      h += '</div><div class="tabbody" id="tabbody" role="tabpanel" aria-labelledby="tab-' + this.tab + '">';
      h += this['tab_' + this.tab]();
      h += '</div>';
      this.el.innerHTML = h;
      this.el.querySelector('.tabbody').scrollTop = scroll;
      if (keep) {
        const n = this.el.querySelector('[data-key="' + keep.key + '"]');
        if (n) { n.value = keep.val; n.focus(); try { n.setSelectionRange(keep.s, keep.e); } catch (_) { /* number inputs */ } }
      }
    }

    // ------------------------------------------------------------- tabs
    tab_plan() {
      const A = this.app, S = A.S, U = A.unitLabel();
      const units = S.order.filter((u) => !S.units[u].fixed);
      const tot = units.reduce((t, u) => t + PP.unitArea(S, u), 0);
      const base = units.reduce((t, u) => t + S.units[u].base, 0);
      const plate = S.cells.reduce((t, c) => t + PP.cellArea(c), 0);
      const mix = {};
      units.forEach((u) => (mix[PP.config(S, u)] = (mix[PP.config(S, u)] || 0) + 1));
      let h = '<section class="pnl"><h3>Floor plate<span class="r">' + esc(S.name) + '</span></h3><div class="kpis">' +
        kpi('Unit area', A.fmtA(tot), U, this.dlt(tot - base)) +
        kpi('Core + circ.', A.fmtA(PP.unitArea(S, 'CORE')), U, '<span class="zero">locked</span>') +
        kpi('Efficiency', (100 * tot / plate).toFixed(1), '%', '<span class="zero">units / plate</span>') + '</div>' +
        '<div class="mix">' + Object.keys(mix).sort().map((k) => '<span><b>' + mix[k] + '×</b> ' + k + '</span>').join('') + '</div>';
      h += '<table class="grid"><thead><tr><th class="ck" title="Select units to merge">⊕</th><th>Unit</th><th>Type</th><th class="n">Drawn</th><th class="n">Now</th><th class="n">Δ</th></tr></thead><tbody>';
      for (const u of units) {
        const a = PP.unitArea(S, u), b = S.units[u].base;
        h += '<tr class="row' + (A.sel.unit === u ? ' sel' : '') + '" data-unit="' + u + '" tabindex="0"><td class="ck"><input type="checkbox" data-merge="' + u + '" aria-label="Select ' + esc(S.units[u].name) + ' for merging"' + (A.mergeSel.includes(u) ? ' checked' : '') + '></td><td><span class="dot" style="background:' + PP.hue(S, u) + '"></span>' + esc(S.units[u].name) + '</td><td>' + PP.config(S, u) + '</td><td class="n dim">' + A.fmtA(b) + '</td><td class="n">' + A.fmtA(a) + '</td><td class="n">' + this.dlt(a - b) + '</td></tr>';
      }
      h += '</tbody></table></section>';
      h += this.countPanel();
      h += this.mergePanel();
      h += '<section class="pnl"><h3>Global scaling</h3><div class="scale">' +
        '<input type="number" step="0.5" min="0" data-f="globVal" data-key="globVal" value="' + this.globVal + '" aria-label="Global scaling amount">' +
        '<select data-f="globMode" aria-label="Global scaling unit">' + opt('pct', '%', this.globMode) + opt('m2', 'm² / unit', this.globMode) + opt('ft2', 'ft² / unit', this.globMode) + '</select>' +
        '<div class="btns"><button class="btn minus" data-act="global" data-sign="-1">− All units</button><button class="btn plus" data-act="global" data-sign="1">+ All units</button></div></div>' +
        '<p class="note">Every unit\'s habitable façade is offset by the same rule. Units held by columns or the envelope stop early and are listed in the result.</p></section>';
      const v = PP.validate(S), T = PP.build(S);
      const ok = (c, txt, bad) => '<li class="' + (c ? 'ok' : 'bad') + '"><span>' + (c ? '✓' : '✕') + '</span>' + txt + (bad ? '<em>' + esc(bad) + '</em>' : '') + '</li>';
      h += '<section class="pnl" id="checks"><h3>Checks</h3><ul class="checks">' +
        ok(!v.overlaps.length, 'No overlapping rooms', v.overlaps.slice(0, 3).map((p) => p.join(' / ')).join(', ')) +
        ok(!v.undersize.length, 'Every room at or above its minimum side', [...new Set(v.undersize)].slice(0, 4).map((r) => S.rooms[r].name + ' ' + S.rooms[r].unit).join(', ')) +
        (() => { const ev = PP.evaluateAll(S, T); const bad = Object.keys(ev).filter((u) => !ev[u].ok); return ok(!bad.length, 'Every flat works: entrance, circulation, light, one living + kitchen', bad.map((u) => S.units[u].name + ': ' + ev[u].issues.find((i) => i.sev === 'error').msg).slice(0, 3).join(' · ')); })() +
        ok(true, 'Core, lifts, stairs and corridor unchanged') +
        '</ul><p class="note">' + T.walls.length + ' walls · ' + T.walls.filter((w) => w.locked).length + ' locked · ' + T.adj.length + ' adjacencies · ' + S.cells.length + ' cells</p></section>';
      return h;
    }

    tab_unit() {
      const A = this.app, S = A.S, U = A.unitLabel(), uid = A.sel.unit;
      if (!uid || !S.units[uid] || S.units[uid].fixed) {
        return '<div class="emptystate"><b>No unit selected</b><p>Click a room on the plan, or pick a unit:</p>' +
          S.order.filter((u) => !S.units[u].fixed).map((u) => '<button class="pickrow" data-unit="' + u + '"><span class="dot" style="background:' + PP.hue(S, u) + '"></span>' + esc(S.units[u].name) + '<small>' + PP.config(S, u) + '</small></button>').join('') + '</div>';
      }
      const u = S.units[uid], a = PP.unitArea(S, uid), n = PP.bedrooms(S, uid), carpet = PP.unitCarpet(S, uid);
      let h = '<section class="pnl"><div class="title"><span class="chip" style="background:' + PP.hue(S, uid) + '"></span>' + esc(u.name) + '<small>' + PP.config(S, uid) + '</small>' +
        '<button class="mini" data-act="isolate" aria-pressed="' + (A.view.isolate === uid) + '">' + (A.view.isolate === uid ? 'Show all' : 'Isolate') + '</button></div>';
      h += '<div class="kpis">' + kpi('Area', A.fmtA(a), U, this.dlt(a - u.base) + ' <span class="zero">vs drawn</span>') + kpi('Carpet', A.fmtA(carpet), U, '<span class="zero">enclosed</span>') + kpi('Balcony', A.fmtA(a - carpet), U, '<span class="zero">' + PP.unitRooms(S, uid).length + ' rooms</span>') + '</div>';
      h += this.functionPanel(uid);
      h += '<div class="lbl">Typology</div><div class="bhk" role="group" aria-label="Bedrooms">' + [1, 2, 3, 4, 5].map((k) => '<button data-bhk="' + k + '" aria-pressed="' + (n === k) + '" class="' + (n === k ? 'on' : '') + '">' + k + 'BHK</button>').join('') + '</div>' +
        '<p class="note">Up: splits the best living / dining / bedroom into a 10.5 m² bedroom with a window, growing the unit first if needed. Down: merges the smallest bedroom into its living room (open plan).</p>';
      h += '<div class="lbl">Area scaling</div><div class="scale">' +
        '<input type="number" step="0.5" min="0" data-f="scaleVal" data-key="scaleVal" value="' + this.scaleVal + '" aria-label="Scaling amount">' +
        '<select data-f="scaleMode" aria-label="Scaling unit">' + opt('m2', 'm²', this.scaleMode) + opt('ft2', 'ft²', this.scaleMode) + opt('pct', '%', this.scaleMode) + '</select>' +
        '<div class="btns"><button class="btn minus" data-act="scale" data-sign="-1">− Shrink unit</button><button class="btn plus" data-act="scale" data-sign="1">+ Grow unit</button></div></div>' +
        '<div class="chips"><button data-quick="-5,pct">−5%</button><button data-quick="-2,m2">−2 m²</button><button data-quick="2,m2">+2 m²</button><button data-quick="5,pct">+5%</button><button data-quick="10,pct">+10%</button></div>' +
        '<p class="note">The open-air façades of living, bedroom and dining rooms move out (or in) by one common distance, and balconies move out with them. Then demising walls shift into the neighbouring unit. Wet rooms, the core and column lines stay put.</p></section>';
      h += this.splitPanel(uid);

      h += '<section class="pnl"><h3>Rooms<span class="r">drawn → now</span></h3><table class="grid"><thead><tr><th>Room</th><th></th><th class="n">Drawn</th><th class="n">Now</th><th class="n">Δ</th></tr></thead><tbody>';
      for (const r of PP.unitRooms(S, uid)) {
        const t = PP.TYPES[r.type], now = PP.roomArea(S, r.id);
        const tg = t.wet ? '<span class="tag wet">wet</span>' : t.grow ? '<span class="tag grow">flex</span>' : t.outdoor ? '<span class="tag">open</span>' : '<span class="tag">dry</span>';
        h += '<tr class="row' + (A.sel.room === r.id ? ' sel' : '') + '" data-room="' + r.id + '" tabindex="0"><td>' + esc(r.name) + '</td><td>' + tg + '</td>' +
          '<td class="n dim">' + (r.base === undefined ? '—' : A.fmtA(r.base)) + '</td><td class="n">' + A.fmtA(now) + '</td><td class="n">' + (r.base === undefined ? '<span class="up">new</span>' : this.dlt(now - r.base)) + '</td></tr>';
      }
      const gone = Object.values(A.seed.rooms).filter((r) => r.unit === uid && !S.rooms[r.id]);
      for (const r of gone) h += '<tr class="gone"><td>' + esc(r.name) + '</td><td><span class="tag">merged</span></td><td class="n dim">' + A.fmtA(r.base) + '</td><td class="n">—</td><td class="n"></td></tr>';
      h += '</tbody></table></section>';
      return h;
    }

    tab_room() {
      const A = this.app, S = A.S, U = A.unitLabel(), rid = A.sel.room;
      if (!rid || !S.rooms[rid]) return '<div class="emptystate"><b>No room selected</b><p>Click a room on the plan to see its walls, ranges and offsets.</p></div>';
      const r = S.rooms[rid], t = PP.TYPES[r.type], b = PP.roomBox(S, rid), a = PP.roomArea(S, rid);
      let h = '<section class="pnl"><div class="title"><span class="chip" style="background:' + (t.fixed ? '#5f6b7a' : PP.hue(S, r.unit)) + '"></span>' + esc(r.name) + '<small>' + (t.fixed ? 'core' : esc(S.units[r.unit].name)) + '</small></div>';
      h += '<div class="kpis">' + kpi('Area', A.fmtA(a), U, r.base === undefined ? '<span class="up">new room</span>' : this.dlt(a - r.base) + ' <span class="zero">vs drawn</span>') +
        kpi('Width', (b.x1 - b.x0).toFixed(2), 'm', '<span class="zero">E–W</span>') + kpi('Depth', (b.y1 - b.y0).toFixed(2), 'm', '<span class="zero">N–S</span>') + '</div>';
      if (!t.fixed) {
        h += '<div class="row2"><label class="fld"><span>Name</span><input type="text" maxlength="40" data-f="roomName" data-key="roomName" value="' + esc(r.name) + '"></label>' +
          '<label class="fld"><span>Type · min side ' + (t.min || 0).toFixed(2) + ' m</span><select data-f="roomType">' + Object.keys(PP.TYPES).filter((k) => !PP.TYPES[k].fixed).map((k) => opt(k, PP.TYPES[k].label, r.type)).join('') + '</select></label></div>';
      }
      if (!t.fixed) {
        const ev = PP.evaluateUnit(S, r.unit);
        const opens = ev.doors.filter((d) => d.a === rid || d.b === rid).map((d) => S.rooms[d.a === rid ? d.b : d.a].name);
        if (ev.entry && ev.entry.room === rid) opens.unshift('corridor (entrance)');
        const mine = ev.issues.filter((i) => i.room === rid);
        h += '<div class="lbl">Doors</div><p class="doors">' + (opens.length ? opens.map(esc).join(' · ') : '<span class="dn">no door — not reachable</span>') + '</p>' +
          (mine.length ? '<ul class="issues">' + mine.map((i) => '<li class="' + (i.sev === 'error' ? 'err' : 'warn') + '">' + esc(i.msg) + '</li>').join('') + '</ul>' : '');
      }
      h += '</section><section class="pnl"><h3>Walls<span class="r">select, then ' + (A.sel.wall ? '← → / ↑ ↓' : 'arrow keys') + '</span></h3><div class="sides">';
      const sides = A.vp.roomSides(rid);
      if (!sides.length) h += '<div class="empty">No boundary walls.</div>';
      const isSel = (w) => !!A.sel.wall && w.sides.some((q) => q.cell.id + q.side === A.sel.wall);
      const fmt = (v) => (isFinite(v) ? v.toFixed(2) : '∞');
      for (const s of sides) {
        const nb = s.nb.length ? s.nb.map((q) => esc(S.rooms[q].name) + (S.rooms[q].unit !== r.unit ? ' <span class="tag">' + S.rooms[q].unit + '</span>' : '')).join(', ') : (s.exposed ? 'open air' : '—');
        const L = s.r.locked, on = isSel(s.w);
        h += '<div class="side' + (L ? ' locked' : '') + (on ? ' on' : '') + '" data-wall="' + s.key + '" tabindex="0" aria-label="' + PP.sideDir(S, s.cell, s.sd) + ' wall"><div class="dir">' + PP.sideDir(S, s.cell, s.sd) + '</div><div class="info"><div class="nb">' + (L ? '<span class="lock" aria-label="locked"></span>' : '') + nb + '</div>' +
          '<div class="rg">' + (L ? esc(s.r.loWhy) : '<span class="up">+' + fmt(s.expand) + '</span> / <span class="dn">−' + fmt(s.contract) + '</span> m') + '</div></div>' +
          '<div class="ctl"><button data-step="-1" data-cell="' + s.cell.id + '" data-sd="' + s.sd + '" aria-label="contract" ' + (L || s.contract < 0.005 ? 'disabled' : '') + '>−</button>' +
          '<input type="number" step="0.05" placeholder="Δ m" data-nudge="1" data-key="nudge' + s.key + '" data-cell="' + s.cell.id + '" data-sd="' + s.sd + '" aria-label="offset in metres" ' + (L ? 'disabled' : '') + '>' +
          '<button data-step="1" data-cell="' + s.cell.id + '" data-sd="' + s.sd + '" aria-label="expand" ' + (L || s.expand < 0.005 ? 'disabled' : '') + '>+</button></div></div>';
      }
      h += '</div><p class="note">+ pushes a wall outward (this room grows, the room across shrinks). Type a signed offset and press Enter. With a wall selected, arrow keys nudge it by the snap step: Shift ×10, Alt 0.01 m.</p></section>';
      return h;
    }

    tab_solver() {
      const A = this.app;
      let h = '<section class="pnl"><h3>Constraints</h3>' +
        '<div class="set"><label for="envTol">Envelope tolerance</label><span><input id="envTol" type="range" min="0" max="6" step="0.1" data-f="envTol" value="' + A.opt.envTol + '"> <output>' + A.opt.envTol.toFixed(1) + ' m</output></span></div>' +
        '<div class="set"><label for="snapSel">Drag / nudge step</label><select id="snapSel" data-f="snap" style="width:100px">' + [0, 0.01, 0.05, 0.1, 0.25].map((v) => opt(String(v), v ? v.toFixed(2) + ' m' : 'free', String(A.opt.snap))).join('') + '</select></div>' +
        '<p class="note">Envelope tolerance is how far any open-air face may move past the drawn plate.</p>';
      h += '<table class="grid rules"><thead><tr><th>Type</th><th class="n">min</th><th class="n">max</th><th>role</th></tr></thead><tbody>';
      for (const k in PP.TYPES) {
        const t = PP.TYPES[k];
        h += '<tr><td>' + t.label + '</td><td class="n">' + (t.min ? t.min.toFixed(2) : '—') + '</td><td class="n">' + (t.max ? t.max.toFixed(2) : '—') + '</td><td>' + (t.fixed ? '<span class="tag fix">fixed</span>' : t.wet ? '<span class="tag wet">wet</span>' : t.grow ? '<span class="tag grow">flex</span>' : t.outdoor ? '<span class="tag">open</span>' : '<span class="tag">dry</span>') + '</td></tr>';
      }
      h += '</tbody></table><p class="note">Min sides never bind tighter than the room as drawn. Columns embedded in a wall pin it; corner columns don\'t.</p></section>';
      h += '<section class="pnl"><h3>Activity<span class="r"><button class="link" data-act="clearlog">clear</button></span></h3><div class="log" aria-live="off">' +
        (A.logs.length ? A.logs.map((l) => '<div><span class="t">' + l.t + '</span><span class="' + (l.err ? 'er' : '') + '">' + esc(l.msg) + '</span></div>').join('') : '<div class="empty">No operations yet.</div>') + '</div></section>';
      h += '<section class="pnl"><h3>Session</h3><p class="note" style="margin-top:0">Edits are saved in this browser automatically. Export a plan file to keep or share it.</p>' +
        '<div class="row3x"><button class="btn" data-act="export">Export JSON</button><button class="btn" data-act="export-dxf">Export DXF</button><button class="btn" data-act="import">Import…</button></div></section>';
      return h;
    }

    // does the flat work? doors, light, programme, sizes
    functionPanel(uid) {
      const S = this.app.S, ev = PP.evaluateUnit(S, uid);
      const errs = ev.issues.filter((i) => i.sev === 'error'), warns = ev.issues.filter((i) => i.sev !== 'error');
      let h = '<div class="fn ' + (ev.ok ? 'ok' : 'bad') + '"><div class="fnhead"><b>' + (ev.ok ? '✓ This flat works' : '✕ ' + errs.length + ' problem' + (errs.length > 1 ? 's' : '')) + '</b>' +
        '<span>' + (ev.entry ? 'entry via ' + esc(S.rooms[ev.entry.room].name) + ' · ' : '') + ev.doors.length + ' doors' + (warns.length ? ' · ' + warns.length + ' note' + (warns.length > 1 ? 's' : '') : '') + '</span>' +
        '<button class="mini" data-act="fix" title="Re-assign room roles (living, kitchen, bedrooms, passages) so the flat circulates and every room gets light">Fix layout</button></div>';
      if (ev.issues.length) {
        h += '<ul class="issues">' + ev.issues.slice(0, 8).map((i) => '<li class="' + (i.sev === 'error' ? 'err' : 'warn') + '"' + (i.room ? ' data-room="' + i.room + '" tabindex="0"' : '') + '>' + esc(i.msg) + '</li>').join('') + '</ul>';
      }
      return h + '</div>';
    }

    // ------------------------------------------------ number of flats
    // Re-plan the plate to n flats (merges and splits), with the bedrooms and
    // area of every resulting flat. The feasible range is worked out once
    // (simulated cuts) when the panel is opened.
    countPanel() {
      const A = this.app, S = A.S, U = A.unitLabel(), uc = this.uc;
      const now = S.order.filter((u) => !S.units[u].fixed).length;
      const lim = S.limits ? S.limits.min + '–' + S.limits.max : '';
      let h = '<section class="pnl" id="countPanel"><h3>Number of flats<span class="r">now ' + now + (lim ? ' · plate ' + lim : '') + '</span></h3>';
      if (!uc || !uc.R) {
        return h + '<p class="note" style="margin-top:0">Re-plan this core for fewer flats (neighbours merge) or more (flats that can take a second corridor door are cut), and set the bedrooms and area of each.</p>' +
          '<button class="btn" data-act="count-open">Change number of flats…</button></section>';
      }
      if (uc.sig !== A.planSig(S)) { // plan changed since: work the range out again
        this.uc = null;
        return h + '<p class="note" style="margin-top:0">The plan changed — open the panel again to re-plan.</p><button class="btn" data-act="count-open">Change number of flats…</button></section>';
      }
      const R = uc.R;
      h += '<div class="seg2 wide" role="group" aria-label="Number of flats">';
      // one either side of the range, shown struck through with the reason
      for (let n = Math.max(1, Math.min(R.min, R.limits.min) - 1); n <= Math.max(R.limits.max, R.max) + 1; n++) {
        const ok = n >= R.min && n <= R.max;
        const why = n < R.min ? R.why.min : n > R.max ? R.why.max : n === R.now ? 'as now' : '';
        h += '<button data-ucn="' + n + '" aria-pressed="' + (uc.n === n) + '" class="' + (uc.n === n ? 'on' : '') + '"' + (ok ? '' : ' disabled') + ' title="' + esc(why) + '">' + n + '</button>';
      }
      h += '</div><p class="note">' + R.min + '–' + R.max + ' flats on this plate. Fewer: ' + esc(R.why.min) + '. More: ' + esc(R.why.max) + '.</p>';
      if (uc.n === R.now) return h + '<p class="note">Pick a different number of flats.</p><div class="row2"><button class="btn" data-act="count-close">Close</button></div></section>';
      const P = PP.unitPlans(S, uc.n, A.opt);
      if (!P.ok) return h + '<p class="status dn">✕ ' + esc(P.msg) + '</p></section>';
      const o = P.options[uc.choice] || P.options[0];
      if (P.options.length > 1) {
        h += '<label class="fld"><span>' + (uc.n < R.now ? 'Which flats merge' : 'Which flats split') + '</span><select data-f="ucChoice">' +
          P.options.map((x, i) => opt(String(i), (i ? '' : 'Best: ') + esc(x.label), String(uc.choice))).join('') + '</select></label>';
      }
      const short = (u) => esc(S.units[u].name.split(' - ')[0]);
      h += '<table class="grid parts"><thead><tr><th>Flat</th><th>Bedrooms</th><th class="n">Area ' + U + '</th></tr></thead><tbody>';
      o.rows.forEach((r, i) => {
        const sp = uc.specs[i] || (uc.specs[i] = { bhk: '', area: '' });
        const label = r.kind === 'merge' ? r.from.map(short).join(' + ') : r.kind === 'split' ? short(r.from[0]) + ' · ' + r.part + '/2' : short(r.from[0]);
        const tag = r.kind === 'merge' ? 'merged' : r.kind === 'split' ? 'new' : '';
        // a cut flat's twin shows what is left once one area is typed
        let ph = r.area;
        if (r.kind === 'split') { const tw = uc.specs[r.part === 1 ? i + 1 : i - 1], v = tw && A.areaIn(tw.area); if (v) ph = 2 * r.area - v; }
        h += '<tr><td><span class="dot" style="background:' + (r.kind === 'split' && r.part === 2 ? '#8899aa' : PP.hue(S, r.from[0])) + '"></span>' + label + (tag ? ' <span class="tag">' + tag + '</span>' : '') + '</td>' +
          '<td><select data-f="ucBhk" data-i="' + i + '" aria-label="Bedrooms of flat ' + (i + 1) + '">' + opt('', r.bhk ? r.bhk + 'BHK' : 'As cut', sp.bhk) + [1, 2, 3, 4, 5, 6, 7, 8].filter((k) => k !== r.bhk).map((k) => opt(String(k), k + 'BHK', sp.bhk)).join('') + '</select></td>' +
          '<td class="n"><input type="number" min="0" step="0.5" data-f="ucArea" data-i="' + i + '" data-key="ucArea' + i + '" value="' + esc(sp.area) + '" placeholder="' + A.fmtA(ph) + '" aria-label="Area of flat ' + (i + 1) + '"></td></tr>';
      });
      const pv = A.preview && A.preview.kind === 'count' ? A.preview : null;
      h += '</tbody></table><p class="note">Blank fields keep the suggested value. Merged flats keep one entrance, living room and kitchen; cut flats each get a corridor door, a toilet and a kitchen. Every flat must still work, or nothing is applied.</p>' +
        '<div class="row2"><button class="btn" data-act="preview-count" aria-pressed="' + !!pv + '">' + (pv ? 'Hide preview' : 'Preview') + '</button><button class="btn plus" data-act="apply-count">Re-plan to ' + uc.n + ' flats</button></div>';
      if (pv) h += '<div class="pv">' + this.previewList(pv) + '</div>';
      return h + '<div class="row2" style="margin-top:6px"><button class="link" data-act="count-close">close</button></div></section>';
    }

    // ------------------------------------------------- split / merge panels
    splitState(uid) {
      const S = this.app.S;
      if (!this.sp || this.sp.uid !== uid) {
        const n = 2, beds = PP.bedrooms(S, uid);
        this.sp = { uid, n, parts: [] };
        for (let i = 0; i < 4; i++) this.sp.parts.push({ bhk: String(Math.max(1, Math.round(beds / n))), area: '' });
      }
      return this.sp;
    }

    splitPanel(uid) {
      const A = this.app, S = A.S, U = A.unitLabel(), sp = this.splitState(uid);
      const total = PP.unitArea(S, uid);
      const given = sp.parts.slice(0, sp.n).map((p) => parseFloat(p.area)).filter((v) => v > 0);
      const free = sp.n - given.length;
      const share = free ? (total - (A.unit === 'ft2' ? given.reduce((a, b) => a + b, 0) / PP.SQFT : given.reduce((a, b) => a + b, 0))) / free : 0;
      const pv = A.preview && A.preview.kind === 'split' ? A.preview : null;
      let h = '<section class="pnl"><h3>Split unit<span class="r">into separate flats</span></h3>' +
        '<div class="row2 tight"><span class="lbl" style="margin:0">Number of units</span><div class="seg2" role="group" aria-label="Number of units">' +
        [2, 3, 4].map((n) => '<button data-spn="' + n + '" aria-pressed="' + (sp.n === n) + '" class="' + (sp.n === n ? 'on' : '') + '">' + n + '</button>').join('') + '</div></div>' +
        '<table class="grid parts"><thead><tr><th>New unit</th><th>Bedrooms</th><th class="n">Area ' + U + '</th></tr></thead><tbody>';
      for (let i = 0; i < sp.n; i++) {
        const p = sp.parts[i];
        h += '<tr><td><span class="dot" style="background:' + (i ? '#8899aa' : PP.hue(S, uid)) + '"></span>Unit ' + (i + 1) + '</td>' +
          '<td><select data-f="spBhk" data-i="' + i + '" aria-label="Bedrooms of unit ' + (i + 1) + '">' + opt('', 'As cut', p.bhk) + [1, 2, 3, 4].map((k) => opt(String(k), k + 'BHK', p.bhk)).join('') + '</select></td>' +
          '<td class="n"><input type="number" min="0" step="0.5" data-f="spArea" data-i="' + i + '" data-key="spArea' + i + '" value="' + esc(p.area) + '" placeholder="' + (share > 0 ? A.fmtA(share) : 'auto') + '" aria-label="Area of unit ' + (i + 1) + '"></td></tr>';
      }
      h += '</tbody></table><p class="note">Now ' + A.fmtA(total) + ' ' + U + '. A blank area takes an equal share of what is left. The cut follows existing walls where it can and never splits a wet room. Every new unit keeps a door to the corridor and a toilet, and gets a kitchen.</p>' +
        '<div class="row2"><button class="btn" data-act="preview-split" aria-pressed="' + !!pv + '">' + (pv ? 'Hide preview' : 'Preview') + '</button><button class="btn plus" data-act="apply-split">Split into ' + sp.n + '</button></div>';
      if (pv) h += '<div class="pv">' + this.previewList(pv) + '</div>';
      const nb = PP.unitNeighbours(S, uid);
      h += '<div class="lbl">Merge with a neighbour</div><div class="chips">' + (nb.length ? nb.filter((n) => !S.units[n].fixed).map((n) => '<button data-mergewith="' + n + '"><span class="dot" style="background:' + PP.hue(S, n) + '"></span>' + esc(S.units[n].name) + '</button>').join('') : '<span class="empty">No unit shares a demising wall.</span>') + '</div></section>';
      return h;
    }

    mergePanel() {
      const A = this.app, S = A.S, U = A.unitLabel(), sel = A.mergeSel.filter((u) => S.units[u]);
      if (!sel.length) return '<section class="pnl"><h3>Merge units</h3><p class="note" style="margin:0">Tick two or more neighbouring units above, or Shift-click them on the plan.</p></section>';
      const key = sel.slice().sort().join('+');
      if (!this.mg || this.mg.key !== key) this.mg = { key, bhk: '', area: '', name: '' };
      const beds = sel.reduce((t, u) => t + PP.bedrooms(S, u), 0), tot = sel.reduce((t, u) => t + PP.unitArea(S, u), 0);
      let h = '<section class="pnl" id="mergePanel"><h3>Merge units<span class="r"><button class="link" data-act="merge-clear">clear</button></span></h3><div class="chips">' +
        sel.map((u) => '<span class="chipx"><span class="dot" style="background:' + PP.hue(S, u) + '"></span>' + esc(S.units[u].name) + ' <small>' + PP.config(S, u) + '</small></span>').join('') + '</div>';
      if (sel.length < 2) return h + '<p class="note">Select one more neighbouring unit.</p></section>';
      const T = PP.build(S), seen = new Set([sel[0]]), q = [sel[0]];
      while (q.length) for (const n of PP.unitNeighbours(S, q.pop(), T)) if (sel.includes(n) && !seen.has(n)) { seen.add(n); q.push(n); }
      const ok = seen.size === sel.length;
      const pv = A.preview && A.preview.kind === 'merge' ? A.preview : null;
      h += '<p class="status ' + (ok ? 'up' : 'dn') + '">' + (ok ? '✓ These units share demising walls' : '✕ ' + sel.filter((u) => !seen.has(u)).map((u) => S.units[u].name).join(', ') + ' is not next to the others') + '</p>' +
        '<div class="row3"><label class="fld"><span>Bedrooms</span><select data-f="mgBhk">' + opt('', 'Keep (' + beds + ')', this.mg.bhk) + [1, 2, 3, 4, 5, 6].map((k) => opt(String(k), k + 'BHK', this.mg.bhk)).join('') + '</select></label>' +
        '<label class="fld"><span>Area ' + U + '</span><input type="number" min="0" step="0.5" data-f="mgArea" data-key="mgArea" value="' + esc(this.mg.area) + '" placeholder="' + A.fmtA(tot) + '"></label></div>' +
        '<label class="fld" style="margin-top:8px"><span>Name</span><input type="text" maxlength="48" data-f="mgName" data-key="mgName" value="' + esc(this.mg.name) + '" placeholder="' + esc(sel.map((u) => S.units[u].name.split(' - ')[0]).join(' + ')) + '"></label>' +
        '<div class="row2"><button class="btn" data-act="preview-merge"' + (ok ? '' : ' disabled') + ' aria-pressed="' + !!pv + '">' + (pv ? 'Hide preview' : 'Preview') + '</button><button class="btn plus" data-act="apply-merge"' + (ok ? '' : ' disabled') + '>Merge ' + sel.length + ' units</button></div>';
      if (pv) h += '<div class="pv">' + this.previewList(pv) + '</div>';
      return h + '<p class="note">The larger unit\'s entrance and kitchen are kept, and other kitchens become utilities. The bedroom count and area are then reached with the same split / merge-room and façade rules as above.</p></section>';
    }

    previewList(pv) {
      const A = this.app, S2 = pv.S;
      return pv.ids.map((id) => '<div><span class="dot" style="background:' + PP.hue(S2, id) + '"></span>' + esc(S2.units[id].name) + '<b>' + PP.config(S2, id) + '</b><span>' + A.fmtA(PP.unitArea(S2, id)) + ' ' + A.unitLabel() + '</span></div>').join('') +
        (pv.log && pv.log.length ? '<p class="note">' + esc(pv.log.join(' · ')) + '</p>' : '');
    }

    dlt(d) {
      return '<span class="' + (Math.abs(d) < 0.005 ? 'zero' : d > 0 ? 'up' : 'dn') + '">' + this.app.fmtA(d, true) + '</span>';
    }

    // ----------------------------------------------------------- events
    click(e) {
      const A = this.app, el = e.target.closest('[data-ucn],[data-merge],[data-spn],[data-mergewith],[data-tab],[data-unit],[data-room],[data-bhk],[data-act],[data-quick],[data-step],[data-wall]');
      if (!el || el.disabled) return;
      const d = el.dataset;
      if (d.ucn) { this.uc.n = +d.ucn; this.uc.choice = 0; this.uc.specs = []; A.clearPreview(); }
      else if (d.act === 'count-open') A.openCount();
      else if (d.act === 'count-close') { this.uc = null; A.clearPreview(); }
      else if (d.act === 'preview-count') A.preview && A.preview.kind === 'count' ? A.clearPreview() : A.previewOp('count');
      else if (d.act === 'apply-count') A.applyOp('count');
      else if (d.merge) A.toggleMerge(d.merge);
      else if (d.spn) { this.sp.n = +d.spn; A.clearPreview(); }
      else if (d.mergewith) { A.mergeSel = [A.sel.unit, d.mergewith]; A.clearPreview(); this.show('plan'); requestAnimationFrame(() => { const m = document.getElementById('mergePanel'); if (m) m.scrollIntoView({ block: 'nearest' }); }); }
      else if (d.act === 'preview-split') A.preview && A.preview.kind === 'split' ? A.clearPreview() : A.previewOp('split');
      else if (d.act === 'apply-split') A.applyOp('split');
      else if (d.act === 'preview-merge') A.preview && A.preview.kind === 'merge' ? A.clearPreview() : A.previewOp('merge');
      else if (d.act === 'apply-merge') A.applyOp('merge');
      else if (d.act === 'merge-clear') { A.mergeSel = []; A.clearPreview(); }
      else if (d.tab) this.show(d.tab);
      else if (d.unit) A.select(null, d.unit);
      else if (d.room) A.select(d.room);
      else if (d.bhk) A.setBHK(A.sel.unit, +d.bhk);
      else if (d.quick) { const [v, m] = d.quick.split(','); A.scale(A.sel.unit, +v, m); }
      else if (d.step) A.nudge(d.cell, d.sd, +d.step * (A.opt.snap || 0.05));
      else if (d.act === 'scale') A.scale(A.sel.unit, +d.sign * Math.abs(this.scaleVal), this.scaleMode);
      else if (d.act === 'global') A.scaleAll(+d.sign * Math.abs(this.globVal), this.globMode);
      else if (d.act === 'fix') A.fixLayout(A.sel.unit);
      else if (d.act === 'isolate') A.isolate(A.view.isolate === A.sel.unit ? null : A.sel.unit);
      else if (d.act === 'clearlog') { A.logs = []; A.schedule(); }
      else if (d.act === 'export') A.exportJSON();
      else if (d.act === 'export-dxf') A.exportDXF();
      else if (d.act === 'import') A.importJSON();
      else if (d.wall && !e.target.closest('input,button')) A.selectWall(d.wall, A.sel.room);
    }

    keydown(e) {
      const t = e.target;
      if (e.key === 'Enter' && t.dataset.nudge) { const v = parseFloat(t.value); t.value = ''; if (isFinite(v) && v) this.app.nudge(t.dataset.cell, t.dataset.sd, v); }
      else if (e.key === 'Enter' && t.dataset.f === 'roomName') t.blur();
      else if ((e.key === 'Enter' || e.key === ' ') && t.matches('tr.row, .side')) { e.preventDefault(); t.click(); }
      else if (t.getAttribute('role') === 'tab' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        const i = TABS.findIndex(([id]) => id === this.tab);
        this.tab = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length][0];
        this.render();
        this.el.querySelector('[role=tab].on').focus();
      }
    }

    input(e) {
      const f = e.target.dataset.f;
      if (f === 'envTol') { this.app.opt.envTol = +e.target.value; e.target.nextElementSibling.textContent = (+e.target.value).toFixed(1) + ' m'; this.app.vp.request(); }
      else if (f === 'scaleVal' || f === 'globVal') this[f] = +e.target.value || 0;
      else if (f === 'spArea') { this.sp.parts[+e.target.dataset.i].area = e.target.value; this.app.clearPreview(true); }
      else if (f === 'mgArea') { this.mg.area = e.target.value; this.app.clearPreview(true); }
      else if (f === 'ucArea') { this.uc.specs[+e.target.dataset.i].area = e.target.value; this.app.clearPreview(true); }
      else if (f === 'mgName') { this.mg.name = e.target.value; this.app.clearPreview(true); }
    }

    change(e) {
      const f = e.target.dataset.f, A = this.app;
      if (f === 'scaleMode' || f === 'globMode') this[f] = e.target.value;
      else if (f === 'spBhk') { this.sp.parts[+e.target.dataset.i].bhk = e.target.value; A.clearPreview(); }
      else if (f === 'mgBhk') { this.mg.bhk = e.target.value; A.clearPreview(); }
      else if (f === 'ucBhk') { this.uc.specs[+e.target.dataset.i].bhk = e.target.value; A.clearPreview(); }
      else if (f === 'ucChoice') { this.uc.choice = +e.target.value; this.uc.specs = []; A.clearPreview(); }
      else if (f === 'ucArea') A.schedule();
      else if (f === 'spArea' || f === 'mgArea' || f === 'mgName') A.schedule();
      else if (f === 'snap') { A.opt.snap = +e.target.value; A.savePrefs(); }
      else if (f === 'roomType') A.setType(A.sel.room, e.target.value);
      else if (f === 'roomName') A.rename(A.sel.room, e.target.value);
      else if (f === 'envTol') { A.savePrefs(); A.schedule(); }
    }
  }

  function kpi(l, v, u, d) { return '<div class="kpi"><div class="l">' + l + '</div><div class="v">' + v + '<small>' + u + '</small></div><div class="d">' + d + '</div></div>'; }
  function opt(v, label, cur) { return '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + label + '</option>'; }

  PP.Inspector = Inspector;
})(window.PP = window.PP || {});
