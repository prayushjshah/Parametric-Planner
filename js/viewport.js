// Canvas viewport: plan rendering, directional wall handles, wall dragging,
// pan / zoom / pinch, transitions.
(function (PP) {
  'use strict';
  const WALL = {
    open: { w: 0, c: '#56606b' },
    coreint: { w: 0.1, c: '#323c49' },
    partition: { w: 0.11, c: '#8d99a6' },
    demising: { w: 0.2, c: '#ffb347' },
    exterior: { w: 0.23, c: '#e8edf2', cap: 'square' },
    core: { w: 0.3, c: '#5f6b7a', cap: 'square' },
  };
  const ORDER = ['open', 'coreint', 'partition', 'demising', 'exterior', 'core'];
  const OUT = { L: -1, R: 1, B: -1, T: 1 };
  const DIR = { L: 'W', R: 'E', B: 'S', T: 'N' };
  PP.SIDE_DIR = DIR;
  PP.SIDE_OUT = OUT;
  const ABBR = { Bedroom: 'BED', Toilet: 'WC', Kitchen: 'KIT', Balcony: 'BAL', Passage: 'PASS', Utility: 'UTIL', Living: 'LIV', Dining: 'DIN', Foyer: 'FOY', Dress: 'DRS', Gallery: 'GAL', Study: 'STD', Ledge: 'LDG', Deck: 'DECK', Lobby: 'LBY', Shafts: 'SHF', Stair: 'ST', Lift: 'LIFT', Lifts: 'LIFTS' };
  const STATUS_H = 26;
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const reduced = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function rgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }
  const MONO = '"JetBrains Mono", ui-monospace, Consolas, monospace';
  const SANS = 'Inter, system-ui, sans-serif';

  class Viewport {
    constructor(app, cv) {
      this.app = app; this.cv = cv; this.g = cv.getContext('2d');
      this.k = 18; this.vx = 0; this.vy = 0;
      this.hover = null; this.drag = null; this.pan = null; this.pinch = null; this.handles = [];
      this.ptrs = new Map();
      this.anim = null; this.cam = null; this.frame = 0;
      this.tip = document.getElementById('tip');
      new ResizeObserver(() => this.resize()).observe(cv.parentElement);
      cv.addEventListener('pointerdown', (e) => this.down(e));
      cv.addEventListener('pointermove', (e) => this.move(e));
      cv.addEventListener('pointerup', (e) => this.up(e));
      cv.addEventListener('pointercancel', (e) => this.up(e, true));
      cv.addEventListener('pointerleave', () => { if (!this.drag && !this.pan) { this.hover = null; this.showTip(); this.request(); } });
      cv.addEventListener('dblclick', (e) => this.dbl(e));
      cv.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
      cv.addEventListener('contextmenu', (e) => e.preventDefault());
      if (document.fonts) document.fonts.ready.then(() => this.request());
      this.resize(); // don't wait for the observer (it is deferred in background tabs)
    }

    request() { if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); }); }

    resize() {
      const r = this.cv.parentElement.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const dpr = window.devicePixelRatio || 1;
      const first = !this.W;
      const c = first ? null : this.center();
      this.W = r.width; this.H = r.height; this.dpr = dpr;
      this.cv.width = Math.round(r.width * dpr); this.cv.height = Math.round(r.height * dpr);
      if (first) this.fit(null, false);
      else { this.setCenter(c[0], c[1], this.k); this.draw(); }
    }
    get vh() { return this.H - STATUS_H; }
    sx(x) { return (x - this.vx) * this.k; }
    sy(y) { return (this.vy - y) * this.k; }
    wx(px) { return px / this.k + this.vx; }
    wy(py) { return this.vy - py / this.k; }
    center() { return [this.vx + this.W / 2 / this.k, this.vy - this.vh / 2 / this.k]; }
    setCenter(cx, cy, k) { this.k = k; this.vx = cx - this.W / 2 / k; this.vy = cy + this.vh / 2 / k; }

    // ------------------------------------------------------------ camera
    bounds(cells) {
      return {
        x0: Math.min(...cells.map((c) => c.x0)), x1: Math.max(...cells.map((c) => c.x1)),
        y0: Math.min(...cells.map((c) => c.y0)), y1: Math.max(...cells.map((c) => c.y1)),
      };
    }
    fit(b, animate = true) {
      if (!this.W) return;
      b = b || this.worldBounds(this.app.S.cells);
      const pad = Math.min(80, this.W * 0.08);
      const k = Math.max(3, Math.min(400, Math.min((this.W - 2 * pad) / (b.x1 - b.x0), (this.vh - 2 * pad) / (b.y1 - b.y0))));
      const to = { cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, k };
      if (!animate || reduced()) { this.cam = null; this.setCenter(to.cx, to.cy, to.k); this.draw(); return; }
      const [cx, cy] = this.center();
      this.cam = { from: { cx, cy, k: this.k }, to, t0: performance.now(), dur: 420 };
      this.request();
    }
    stepCam(now) {
      const c = this.cam;
      if (!c) return;
      const t = Math.min(1, (now - c.t0) / c.dur), e = ease(t);
      const k = Math.exp(Math.log(c.from.k) + (Math.log(c.to.k) - Math.log(c.from.k)) * e);
      this.setCenter(c.from.cx + (c.to.cx - c.from.cx) * e, c.from.cy + (c.to.cy - c.from.cy) * e, k);
      if (t >= 1) this.cam = null; else this.request();
    }

    // ------------------------------------------------------ transitions
    // tween every cell from its previous rectangle; new cells fade in
    animateFrom(prev) {
      if (reduced() || !prev) return;
      const from = new Map(prev.cells.map((c) => [c.id, [c.x0, c.y0, c.x1, c.y1]]));
      this.anim = { from, t0: performance.now(), dur: 340 };
      this.request();
    }
    frameState(now) {
      const A = this.app;
      if (!this.anim) return A.S;
      const t = Math.min(1, (now - this.anim.t0) / this.anim.dur);
      if (t >= 1) { this.anim = null; return A.S; }
      const e = ease(t), from = this.anim.from;
      this.request();
      return {
        ...A.S, anim: e,
        cells: A.S.cells.map((c) => {
          const f = from.get(c.id);
          if (!f) return { ...c, fade: e };
          return { ...c, x0: f[0] + (c.x0 - f[0]) * e, y0: f[1] + (c.y0 - f[1]) * e, x1: f[2] + (c.x1 - f[2]) * e, y1: f[3] + (c.y1 - f[3]) * e };
        }),
      };
    }
    settle() { if (this.anim) { this.anim = null; this.draw(); } }

    // ------------------------------------------------------------- drawing
    draw() {
      if (!this.W) return;
      const now = performance.now();
      this.stepCam(now);
      const g = this.g, A = this.app;
      const S = this.frameState(now);
      const still = S === A.S && !this.exporting;
      this.reframe();
      g.fillStyle = '#0d1117';
      g.fillRect(0, 0, this.W, this.H);
      this.S = S;
      this.T = PP.build(S);
      this.grid();
      if (A.view.underlay && A.S.plate !== 'generated') this.underlay();
      this.decor();
      this.evals = PP.evaluateAll(S, this.T);
      const selU = A.sel.unit, selR = A.sel.room;
      for (const f of this.frames()) { this.enter(f); this.planPass(S, still); this.leave(); }
      if (selU && A.view.isolate === selU) this.isolateMask(selU);
      for (const f of this.frames()) {
        this.enter(f);
        if (selU) this.unitOutline(selU);
        for (const u of A.mergeSel) if (S.units[u] && u !== selU) this.unitOutline(u, true);
        this.leave();
      }
      if (A.preview && still) this.drawPreview(A.preview);
      // selection overlays, in the selection's own frame
      const selF = selR && S.rooms[selR] ? PP.frameOf(S, PP.roomCells(S, selR)[0]) : selU && S.units[selU] ? PP.unitFrame(S, selU) : null;
      this.handles = [];
      if (selF) {
        this.enter(selF);
        if (selR && S.rooms[selR]) {
          if (A.view.dims) this.dims(PP.roomBox(S, selR), '#3fd0ff', 22);
          if (still) { this.drawHandles(selR); this.handleFrame = selF; }
        } else if (selU && A.view.dims) this.dims(this.bounds(S.cells.filter((c) => S.rooms[c.room].unit === selU)), PP.hue(S, selU), 30);
        this.leave();
      }
      if (this.drag && this.drag.moved) {
        this.enter(this.drag.f); this.dragDims(); this.dragLines(); this.leave();
        this.dragTag();
      }
      if (!this.exporting) this.scaleBar();
    }

    // everything that belongs to the plan itself, drawn in the current frame
    planPass(S, still) {
      const g = this.g, A = this.app, k = this.k;
      const selU = A.sel.unit, selR = A.sel.room;
      const dragW = this.drag && this.drag.w;
      const live = dragW ? new Set(dragW.sides.map((s) => s.cell.room)) : null;
      for (const c of S.cells) {
        const r = S.rooms[c.room], t = PP.TYPES[r.type];
        const X = this.sx(c.x0), Y = this.sy(c.y1), Wd = (c.x1 - c.x0) * k, Ht = (c.y1 - c.y0) * k;
        g.globalAlpha = c.fade === undefined ? 1 : c.fade;
        if (t.fixed) {
          g.fillStyle = '#141a22'; g.fillRect(X, Y, Wd, Ht);
          this.symbol(c, r.type);
          continue;
        }
        const hue = PP.hue(S, r.unit);
        let a = selU ? (r.unit === selU ? 0.15 : 0.045) : 0.1;
        if (r.id === selR) a = 0.3;
        else if (live && live.has(r.id)) a = Math.max(a, 0.22);
        else if (this.hover && this.hover.room === r.id && !this.hover.w && !this.drag) a += 0.07;
        if (t.outdoor) a *= 0.55;
        g.fillStyle = rgba(hue, a); g.fillRect(X, Y, Wd, Ht);
        if (t.wet || t.outdoor) this.hatch(c, rgba(hue, t.wet ? 0.2 : 0.12), t.wet ? 0.3 : 0.6);
      }
      g.globalAlpha = 1;

      const selW = still && A.sel.wall ? this.T.sideWall.get(A.sel.wall) : null;
      const bandW = dragW || (still && this.hover && this.hover.w) || selW;
      if (bandW) this.band(bandW, this.drag ? this.drag.r : A.range(this.T, bandW));

      for (const kind of ORDER) {
        const st = WALL[kind];
        g.strokeStyle = st.c; g.lineCap = st.cap || 'butt';
        g.lineWidth = Math.max(kind === 'open' ? 1 : 1.2, st.w * k);
        g.setLineDash(kind === 'open' ? [4, 4] : []);
        g.beginPath();
        for (const s of this.T.segs) if (s.kind === kind) this.segPath(s);
        g.stroke();
      }
      g.setLineDash([]);
      if (selW && selW !== dragW) this.highlightWall(selW, '#3fd0ff', 0.6);
      const hiW = dragW || (still && this.hover && this.hover.w);
      if (hiW) this.highlightWall(hiW);

      g.fillStyle = '#d9dee5'; g.strokeStyle = '#0d1117'; g.lineWidth = 1;
      for (const q of PP.columns(A.S)) {
        const X = this.sx(q[0]), Y = this.sy(q[3]);
        g.fillRect(X, Y, (q[2] - q[0]) * k, (q[3] - q[1]) * k);
        g.strokeRect(X, Y, (q[2] - q[0]) * k, (q[3] - q[1]) * k);
      }

      if (A.view.ghost) this.ghost();
      if (A.view.flow && k > 7) this.flow();
      if (A.view.graph) this.graph();
      this.labels();
    }

    // ------------------------------------------------------------ frames
    // Angled wings: each frame is drawn with a canvas transform that maps its
    // layout (drawn with sx / sy as usual) onto its place in the world.
    frames() { return PP.framed(this.S || this.app.S) ? (this.S || this.app.S).frames : [PP.IDENTITY]; }
    reframe() { this.g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); this.F = PP.IDENTITY; this.flip = false; }
    matrix(f) {
      const map = (px, py) => {
        const [X, Y] = PP.toWorld(f, px / this.k + this.vx, this.vy - py / this.k);
        return [this.sx(X), this.sy(Y)];
      };
      const o = map(0, 0), ex = map(1, 0), ey = map(0, 1);
      return [ex[0] - o[0], ex[1] - o[1], ey[0] - o[0], ey[1] - o[1], o[0], o[1]];
    }
    straight(f) { return !f.rot && !f.at[0] && !f.at[1] && !f.to[0] && !f.to[1]; }
    enter(f) {
      const g = this.g;
      this.F = f;
      g.save();
      this.flip = false;
      if (!this.straight(f)) {
        g.transform(...this.matrix(f));
        this.flip = Math.cos(f.rot * Math.PI / 180) < -1e-9; // keep text the right way up
      }
      if (isFinite(f.band[0])) { g.beginPath(); g.rect(this.sx(f.band[0]), -1e7, (f.band[1] - f.band[0]) * this.k, 2e7); g.clip(); }
    }
    leave() { this.g.restore(); this.F = PP.IDENTITY; this.flip = false; }
    // screen point → that frame's layout-screen point
    inFrame(f, px, py) {
      if (this.straight(f)) return [px, py];
      const [a, b, c, d, e, h] = this.matrix(f), det = a * d - b * c;
      const x = px - e, y = py - h;
      return [(d * x - c * y) / det, (-b * x + a * y) / det];
    }
    worldBounds(cells) {
      const S = this.app.S, P = [];
      for (const c of cells) P.push(...PP.cellWorld(S, c));
      if (cells.length === S.cells.length) for (const d of S.decor || []) P.push(...d.pts);
      return { x0: Math.min(...P.map((p) => p[0])), x1: Math.max(...P.map((p) => p[0])), y0: Math.min(...P.map((p) => p[1])), y1: Math.max(...P.map((p) => p[1])) };
    }
    // text the right way up at (x, y) of the current frame
    upright(x, y, fn) {
      const g = this.g;
      g.save(); g.translate(x, y); if (this.flip) g.rotate(Math.PI); fn(); g.restore();
    }

    // drawn core shared by the wings (lift lobby, lifts, stairs), in world space
    decor() {
      const S = this.S, g = this.g, k = this.k;
      if (!S.decor) return;
      const path = (pts) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(this.sx(p[0]), this.sy(p[1])) : g.moveTo(this.sx(p[0]), this.sy(p[1])))); g.closePath(); };
      for (const d of S.decor) {
        const hall = d.type === 'corridor';
        path(d.pts);
        g.fillStyle = hall ? '#11161d' : '#141a22'; g.fill();
        g.strokeStyle = hall ? '#2a333f' : '#5f6b7a'; g.lineWidth = Math.max(1.2, (hall ? 0.08 : 0.3) * k); g.stroke();
        if (d.type === 'lift' && d.pts.length === 4) {
          const q = d.pts.map((p) => [this.sx(p[0]), this.sy(p[1])]);
          g.strokeStyle = '#27303c'; g.lineWidth = 1; g.beginPath();
          g.moveTo(...q[0]); g.lineTo(...q[2]); g.moveTo(...q[1]); g.lineTo(...q[3]); g.stroke();
        } else if (d.type === 'stair') { // treads across the longest side
          const n = d.pts.length;
          let i0 = 0, L = 0;
          for (let i = 0; i < n; i++) { const a = d.pts[i], b = d.pts[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > L) { L = l; i0 = i; } }
          const a = d.pts[i0], b = d.pts[(i0 + 1) % n], ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
          g.save(); path(d.pts); g.clip();
          g.strokeStyle = '#27303c'; g.lineWidth = 1; g.beginPath();
          for (let t = 0.28; t < L; t += 0.28) {
            const x = a[0] + ux * t, y = a[1] + uy * t;
            g.moveTo(this.sx(x - uy * 20), this.sy(y + ux * 20)); g.lineTo(this.sx(x + uy * 20), this.sy(y - ux * 20));
          }
          g.stroke(); g.restore();
        }
        if (k > 9 && !hall) {
          const cx = d.pts.reduce((t, p) => t + p[0], 0) / d.pts.length, cy = d.pts.reduce((t, p) => t + p[1], 0) / d.pts.length;
          g.font = '600 ' + Math.max(8.5, Math.min(11, k * 0.3)) + 'px ' + SANS; g.textAlign = 'center'; g.textBaseline = 'middle';
          const tw = g.measureText(d.name.toUpperCase()).width + 6;
          g.fillStyle = '#141a22'; g.fillRect(this.sx(cx) - tw / 2, this.sy(cy) - 7, tw, 14);
          g.fillStyle = '#4b5563'; g.fillText(d.name.toUpperCase(), this.sx(cx), this.sy(cy));
        }
      }
    }

    grid() {
      const g = this.g, k = this.k;
      const step = k > 14 ? 1 : 5;
      const x0 = Math.floor(this.wx(0) / step) * step, x1 = this.wx(this.W);
      const y1 = Math.ceil(this.wy(0) / step) * step, y0 = this.wy(this.H);
      g.lineWidth = 1;
      const line = (major) => (g.strokeStyle = major ? 'rgba(120,140,160,.075)' : 'rgba(120,140,160,.035)');
      for (let x = x0; x <= x1; x += step) {
        line(Math.abs(x / 5 - Math.round(x / 5)) < 1e-6);
        const X = Math.round(this.sx(x)) + 0.5;
        g.beginPath(); g.moveTo(X, 0); g.lineTo(X, this.H); g.stroke();
      }
      for (let y = y1; y >= y0; y -= step) {
        line(Math.abs(y / 5 - Math.round(y / 5)) < 1e-6);
        const Y = Math.round(this.sy(y)) + 0.5;
        g.beginPath(); g.moveTo(0, Y); g.lineTo(this.W, Y); g.stroke();
      }
    }

    underlay() {
      const g = this.g;
      g.strokeStyle = 'rgba(255,120,200,.4)'; g.lineWidth = 1;
      g.beginPath();
      for (const l of PP_UNDERLAY.lines) { g.moveTo(this.sx(l[0]), this.sy(l[1])); g.lineTo(this.sx(l[2]), this.sy(l[3])); }
      g.stroke();
    }

    ghost() {
      const g = this.g, k = this.k;
      g.strokeStyle = 'rgba(195,166,255,.75)'; g.lineWidth = 1; g.setLineDash([6, 4]);
      for (const c of this.app.seed.cells) g.strokeRect(this.sx(c.x0), this.sy(c.y1), (c.x1 - c.x0) * k, (c.y1 - c.y0) * k);
      g.setLineDash([]);
    }

    symbol(c, type) {
      const g = this.g;
      const X0 = this.sx(c.x0), X1 = this.sx(c.x1), Y0 = this.sy(c.y1), Y1 = this.sy(c.y0);
      g.strokeStyle = '#27303c'; g.lineWidth = 1; g.beginPath();
      if (type === 'lift' || type === 'shaft') { g.moveTo(X0, Y0); g.lineTo(X1, Y1); g.moveTo(X1, Y0); g.lineTo(X0, Y1); }
      else if (type === 'stair') {
        const hor = c.x1 - c.x0 > c.y1 - c.y0;
        for (let t = 0.28; t < (hor ? c.x1 - c.x0 : c.y1 - c.y0); t += 0.28) {
          if (hor) { const X = this.sx(c.x0 + t); g.moveTo(X, Y0); g.lineTo(X, Y1); }
          else { const Y = this.sy(c.y0 + t); g.moveTo(X0, Y); g.lineTo(X1, Y); }
        }
      }
      g.stroke();
    }

    hatch(c, col, gap) {
      const g = this.g, k = this.k;
      g.save();
      g.beginPath(); g.rect(this.sx(c.x0), this.sy(c.y1), (c.x1 - c.x0) * k, (c.y1 - c.y0) * k); g.clip();
      g.strokeStyle = col; g.lineWidth = 1; g.beginPath();
      const span = (c.x1 - c.x0) + (c.y1 - c.y0);
      for (let t = 0; t < span; t += gap) {
        g.moveTo(this.sx(c.x0 + t), this.sy(c.y0)); g.lineTo(this.sx(c.x0 + t - (c.y1 - c.y0)), this.sy(c.y1));
      }
      g.stroke(); g.restore();
    }

    segPath(s) {
      const g = this.g;
      if (s.axis === 'x') { g.moveTo(this.sx(s.p), this.sy(s.a)); g.lineTo(this.sx(s.p), this.sy(s.b)); }
      else { g.moveTo(this.sx(s.a), this.sy(s.p)); g.lineTo(this.sx(s.b), this.sy(s.p)); }
    }

    wallPath(w, p) {
      const g = this.g;
      for (const s of w.sides) {
        const [a, b] = PP.sideSpan(s);
        if (w.axis === 'x') { g.moveTo(this.sx(p), this.sy(a)); g.lineTo(this.sx(p), this.sy(b)); }
        else { g.moveTo(this.sx(a), this.sy(p)); g.lineTo(this.sx(b), this.sy(p)); }
      }
    }

    highlightWall(w, col, alpha) {
      const g = this.g, r = this.drag && this.drag.w === w ? this.drag.r : this.app.range(this.T, w);
      col = col || (r.locked ? '#ff5d6c' : '#3fd0ff');
      g.save();
      g.globalAlpha = alpha || 1;
      g.strokeStyle = col; g.shadowColor = col; g.shadowBlur = 10; g.lineCap = 'round';
      g.lineWidth = Math.max(3, 0.12 * this.k);
      g.beginPath(); this.wallPath(w, PP.wallPos(w)); g.stroke();
      g.restore();
    }

    band(w, r) {
      if (r.locked) return;
      const g = this.g, p = PP.wallPos(w);
      const lo = Math.max(r.lo, p - 4), hi = Math.min(r.hi, p + 4);
      g.fillStyle = 'rgba(63,208,255,.07)'; g.strokeStyle = 'rgba(63,208,255,.55)'; g.lineWidth = 1; g.setLineDash([3, 4]);
      for (const s of w.sides) {
        const [a, b] = PP.sideSpan(s);
        if (w.axis === 'x') g.fillRect(this.sx(lo), this.sy(b), (hi - lo) * this.k, (b - a) * this.k);
        else g.fillRect(this.sx(a), this.sy(hi), (b - a) * this.k, (hi - lo) * this.k);
      }
      g.beginPath();
      if (isFinite(r.lo) && r.lo > p - 4) this.wallPath(w, r.lo);
      if (isFinite(r.hi) && r.hi < p + 4) this.wallPath(w, r.hi);
      g.stroke();
      g.setLineDash([]);
    }

    // inferred doors (gap + leaf + swing), the entrance, and problem markers
    flow() {
      const g = this.g, S = this.S, A = this.app, k = this.k;
      const P = (x, y) => [this.sx(x), this.sy(y)];
      const door = (seg, child, entry, col) => {
        const L = seg.b - seg.a, w = Math.min(0.85, L - 0.15);
        if (w < 0.5) return;
        const m = (seg.a + seg.b) / 2, a = m - w / 2, b = m + w / 2;
        const childSide = seg.neg && seg.neg.room === child ? -1 : 1; // swing into the room entered
        const pt = (along, off) => (seg.axis === 'x' ? P(seg.p + off, along) : P(along, seg.p + off));
        // opening
        g.strokeStyle = '#0d1117'; g.lineWidth = Math.max(2, 0.26 * k); g.lineCap = 'butt';
        g.beginPath(); g.moveTo(...pt(a, 0)); g.lineTo(...pt(b, 0)); g.stroke();
        // leaf + swing
        g.strokeStyle = col; g.lineWidth = entry ? 1.6 : 1;
        g.beginPath(); g.moveTo(...pt(a, 0)); g.lineTo(...pt(a, childSide * w)); g.stroke();
        g.setLineDash([2, 2]); g.beginPath();
        for (let i = 0; i <= 10; i++) { const t = (i / 10) * Math.PI / 2; const q = pt(a + w * Math.sin(t), childSide * w * Math.cos(t)); i ? g.lineTo(...q) : g.moveTo(...q); }
        g.stroke(); g.setLineDash([]);
        if (entry) { // arrow from the corridor into the flat
          const c0 = pt(m, -childSide * 0.9), c1 = pt(m, -childSide * 0.2);
          const ang = Math.atan2(c1[1] - c0[1], c1[0] - c0[0]);
          g.fillStyle = col; g.strokeStyle = col; g.lineWidth = 1.6;
          g.beginPath(); g.moveTo(...c0); g.lineTo(...c1); g.stroke();
          g.beginPath(); g.moveTo(c1[0] + 6 * Math.cos(ang), c1[1] + 6 * Math.sin(ang));
          g.lineTo(c1[0] + 6 * Math.cos(ang + 2.4), c1[1] + 6 * Math.sin(ang + 2.4)); g.lineTo(c1[0] + 6 * Math.cos(ang - 2.4), c1[1] + 6 * Math.sin(ang - 2.4)); g.fill();
        }
      };
      const selU = A.sel.unit;
      for (const uid in this.evals) {
        const ev = this.evals[uid];
        const dim = selU && selU !== uid;
        g.globalAlpha = dim ? 0.35 : 1;
        for (const d of ev.doors) door(d.seg, d.b, false, '#aab4c0');
        if (ev.entry) door(ev.entry.seg, ev.entry.room, true, PP.hue(S, uid));
        // problem markers on rooms
        const marks = new Map();
        for (const i of ev.issues) if (i.room && (i.sev === 'error' || selU === uid)) marks.set(i.room, i.sev === 'error' || marks.get(i.room) === true);
        for (const [rid, err] of marks) {
          if (!S.rooms[rid]) continue;
          const b = PP.roomBox(S, rid);
          const [x, y] = P(b.x1, b.y1);
          this.upright(x - 9, y + 9, () => {
            g.beginPath(); g.arc(0, 0, 6.5, 0, 7);
            g.fillStyle = err ? '#ff5d6c' : '#ffb347'; g.fill();
            g.fillStyle = '#0b0e13'; g.font = '700 9px ' + MONO; g.textAlign = 'center'; g.textBaseline = 'middle';
            g.fillText('!', 0, 0.5);
          });
        }
      }
      g.globalAlpha = 1;
    }

    isolateMask(uid) {
      const g = this.g, S = this.S, k = this.k, e = 0.14;
      g.save();
      g.beginPath();
      g.rect(0, 0, this.W, this.H);
      for (const c of S.cells) {
        if (S.rooms[c.room].unit !== uid) continue;
        if (!PP.framed(S)) { g.rect(this.sx(c.x0 - e), this.sy(c.y1 + e), (c.x1 - c.x0 + 2 * e) * k, (c.y1 - c.y0 + 2 * e) * k); continue; }
        // same winding as the full-screen rect, so even-odd cuts the hole
        const P = PP.rectWorld(PP.frameOf(S, c), c.x0 - e, c.y0 - e, c.x1 + e, c.y1 + e).map(([X, Y]) => [this.sx(X), this.sy(Y)]);
        P.forEach((q, i) => (i ? g.lineTo(...q) : g.moveTo(...q)));
        g.closePath();
      }
      g.fillStyle = 'rgba(11,14,19,.72)';
      g.fill('evenodd');
      g.restore();
    }

    unitOutline(uid, dashed, S, T) {
      S = S || this.S; T = T || this.T;
      const g = this.g, hue = PP.hue(S, uid);
      const inU = (c) => !!c && S.rooms[c.room].unit === uid;
      g.save();
      g.strokeStyle = hue; g.shadowColor = hue; g.shadowBlur = 8; g.lineWidth = dashed ? 2.5 : 2; g.lineCap = 'square';
      if (dashed) g.setLineDash([8, 5]);
      g.beginPath();
      for (const s of T.segs) if (inU(s.neg) !== inU(s.pos)) this.segPath(s);
      g.stroke(); g.restore();
    }

    // proposed split / merge drawn over a dimmed plan
    drawPreview(P) {
      const g = this.g, k = this.k, S2 = P.S;
      P.T = P.T || PP.build(S2);
      g.fillStyle = 'rgba(11,14,19,.62)'; g.fillRect(0, 0, this.W, this.H);
      const ids = new Set(P.ids);
      for (const f of this.frames()) {
        this.enter(f);
        for (const id of P.ids) {
          g.fillStyle = rgba(PP.hue(S2, id), 0.2);
          for (const c of S2.cells) if (S2.rooms[c.room].unit === id) g.fillRect(this.sx(c.x0), this.sy(c.y1), (c.x1 - c.x0) * k, (c.y1 - c.y0) * k);
        }
        g.strokeStyle = 'rgba(205,213,223,.75)'; g.lineWidth = 1.2; g.beginPath();
        for (const s of P.T.segs) if ((s.neg && ids.has(S2.rooms[s.neg.room].unit)) || (s.pos && ids.has(S2.rooms[s.pos.room].unit))) this.segPath(s);
        g.stroke();
        for (const id of P.ids) this.unitOutline(id, true, S2, P.T);
        for (const id of P.ids) {
          const cs = S2.cells.filter((c) => S2.rooms[c.room].unit === id);
          if (!cs.length) continue;
          const big = cs.reduce((m, c) => (PP.cellArea(c) > PP.cellArea(m) ? c : m));
          const txt = S2.units[id].name.split(' - ')[0] + '  ' + PP.config(S2, id) + '  ' + this.app.fmtA(PP.unitArea(S2, id)) + ' ' + this.app.unitLabel();
          this.pill(txt, this.sx((big.x0 + big.x1) / 2), this.sy((big.y0 + big.y1) / 2), PP.hue(S2, id), false, '#0b0e13');
        }
        this.leave();
      }
      g.font = '600 11px ' + MONO; g.textAlign = 'left'; g.textBaseline = 'top';
      g.fillStyle = '#ffd45d'; g.fillText('PREVIEW · ' + ({ split: 'split', merge: 'merge', count: 're-plan' }[P.kind] || P.kind) + ' not applied yet', 14, 14);
    }

    graph() {
      const g = this.g, S = this.S;
      const cen = {};
      for (const rid in S.rooms) {
        const cs = S.cells.filter((c) => c.room === rid);
        const A = cs.reduce((t, c) => t + PP.cellArea(c), 0);
        if (!A) continue;
        cen[rid] = [cs.reduce((t, c) => t + PP.cellArea(c) * (c.x0 + c.x1) / 2, 0) / A, cs.reduce((t, c) => t + PP.cellArea(c) * (c.y0 + c.y1) / 2, 0) / A];
      }
      const col = { partition: 'rgba(160,175,190,.55)', demising: 'rgba(255,179,71,.85)', core: 'rgba(255,93,108,.6)', coreint: 'rgba(90,100,115,.4)' };
      for (const e of this.T.adj) {
        const a = cen[e.a], b = cen[e.b];
        if (!a || !b) continue;
        g.strokeStyle = col[e.kind] || col.partition;
        g.lineWidth = Math.min(4, 0.6 + e.len * 0.35);
        g.beginPath(); g.moveTo(this.sx(a[0]), this.sy(a[1])); g.lineTo(this.sx(b[0]), this.sy(b[1])); g.stroke();
      }
      for (const rid in cen) {
        const r = S.rooms[rid], c = cen[rid];
        g.fillStyle = PP.TYPES[r.type].fixed ? '#5f6b7a' : PP.hue(S, r.unit);
        g.beginPath(); g.arc(this.sx(c[0]), this.sy(c[1]), 4, 0, 7); g.fill();
        g.strokeStyle = '#0d1117'; g.lineWidth = 1.5; g.stroke();
      }
    }

    // level-of-detail labels: full name → abbreviation → area only → nothing
    labels() {
      const g = this.g, A = this.app, S = this.S, k = this.k;
      const fs = Math.max(8.5, Math.min(12, k * 0.36));
      g.textAlign = 'center'; g.textBaseline = 'middle';
      for (const rid in S.rooms) {
        const r = S.rooms[rid], t = PP.TYPES[r.type];
        const cs = S.cells.filter((c) => c.room === rid);
        if (!cs.length) continue;
        const c = cs.reduce((m, q) => (PP.cellArea(q) > PP.cellArea(m) ? q : m));
        const w = (c.x1 - c.x0) * k - 8, h = (c.y1 - c.y0) * k;
        if (w < 22 || h < 16) continue;
        const X = this.sx((c.x0 + c.x1) / 2), Y = this.sy((c.y0 + c.y1) / 2);
        const sel = rid === A.sel.room;
        const area = cs.reduce((a, q) => a + PP.cellArea(q), 0);
        g.font = '600 ' + fs + 'px ' + SANS;
        g.letterSpacing = '0.07em';
        let name = r.name.toUpperCase();
        if (g.measureText(name).width > w) name = r.name.split(' ').map((p) => ABBR[p] || p).join(' ').toUpperCase();
        if (g.measureText(name).width > w) name = null;
        g.letterSpacing = '0px';
        g.font = '500 ' + (fs + 1.5) + 'px ' + MONO;
        let areaTxt = A.fmtA(area) + (w > 70 ? ' ' + A.unitLabel() : '');
        if (g.measureText(areaTxt).width > w) areaTxt = null;
        const showDim = A.view.dims && h > fs * 5 && w > 56 && !t.fixed;
        const showDelta = this.drag && this.drag.moved && this.drag.a0[rid] !== undefined;
        const rows = [];
        if (name && h > fs * 2.6) rows.push('name');
        if (areaTxt) rows.push('area');
        if (showDim) rows.push('dim');
        if (showDelta && h > fs * 4) rows.push('delta');
        if (!rows.length) continue;
        const lh = fs + 4;
        let y = -(rows.length - 1) * lh / 2;
        this.upright(X, Y, () => { for (const row of rows) {
          if (row === 'name') {
            g.font = '600 ' + fs + 'px ' + SANS; g.letterSpacing = '0.07em';
            g.fillStyle = t.fixed ? '#4b5563' : sel ? '#ffffff' : '#9aa6b4';
            g.fillText(name, 0, y); g.letterSpacing = '0px';
          } else if (row === 'area') {
            g.font = '500 ' + (fs + 1.5) + 'px ' + MONO;
            g.fillStyle = t.fixed ? '#4b5563' : sel ? '#3fd0ff' : '#e6ebf0';
            g.fillText(areaTxt, 0, y);
          } else if (row === 'dim') {
            const b = PP.roomBox(S, rid);
            g.font = (fs - 0.5) + 'px ' + MONO; g.fillStyle = '#6b7684';
            g.fillText((b.x1 - b.x0).toFixed(2) + ' × ' + (b.y1 - b.y0).toFixed(2), 0, y);
          } else {
            const d = area - this.drag.a0[rid];
            g.font = '600 ' + fs + 'px ' + MONO;
            g.fillStyle = d >= 0 ? '#5dffa0' : '#ffb347';
            g.fillText(A.fmtA(d, true), 0, y);
          }
          y += lh;
        } });
      }
    }

    pill(txt, x, y, col, rot, bg) {
      const g = this.g;
      g.save(); g.translate(x, y); if (this.flip) g.rotate(Math.PI); if (rot) g.rotate(-Math.PI / 2);
      g.font = '600 11px ' + MONO; g.textAlign = 'center'; g.textBaseline = 'middle';
      const w = g.measureText(txt).width + 10;
      g.fillStyle = bg || '#0d1117'; g.fillRect(-w / 2, -8, w, 16);
      g.fillStyle = col; g.fillText(txt, 0, 0.5); g.restore();
    }

    // architectural dimension strings above and left of a box
    dims(b, col, off) {
      const g = this.g;
      const X0 = this.sx(b.x0), X1 = this.sx(b.x1), Y0 = this.sy(b.y1), Y1 = this.sy(b.y0);
      g.strokeStyle = col; g.lineWidth = 1;
      g.setLineDash([5, 4]); g.globalAlpha = 0.8; g.strokeRect(X0, Y0, X1 - X0, Y1 - Y0); g.setLineDash([]); g.globalAlpha = 1;
      const tick = (x, y) => { g.moveTo(x - 4, y + 4); g.lineTo(x + 4, y - 4); };
      g.beginPath();
      g.moveTo(X0, Y0 - 4); g.lineTo(X0, Y0 - off - 5); g.moveTo(X1, Y0 - 4); g.lineTo(X1, Y0 - off - 5);
      g.moveTo(X0 - 6, Y0 - off); g.lineTo(X1 + 6, Y0 - off); tick(X0, Y0 - off); tick(X1, Y0 - off);
      g.moveTo(X0 - 4, Y0); g.lineTo(X0 - off - 5, Y0); g.moveTo(X0 - 4, Y1); g.lineTo(X0 - off - 5, Y1);
      g.moveTo(X0 - off, Y0 - 6); g.lineTo(X0 - off, Y1 + 6); tick(X0 - off, Y0); tick(X0 - off, Y1);
      g.stroke();
      this.pill((b.x1 - b.x0).toFixed(2), (X0 + X1) / 2, Y0 - off, col);
      this.pill((b.y1 - b.y0).toFixed(2), X0 - off, (Y0 + Y1) / 2, col, true);
    }

    // live clear dimensions from the dragged wall to the far wall of each
    // attached room
    dragDims() {
      const g = this.g, d = this.drag, S = this.app.S, p = PP.wallPos(d.w);
      const seen = new Set();
      for (const s of d.w.sides) {
        const c = s.cell;
        if (seen.has(c) || seen.size > 10) continue;
        seen.add(c);
        const far = d.w.axis === 'x' ? (s.sgn > 0 ? c.x1 : c.x0) : (s.sgn > 0 ? c.y1 : c.y0);
        const len = Math.abs(far - p);
        const atMin = len <= PP.cellMin(S, c, d.w.axis) + 0.006;
        const col = atMin ? '#ffb347' : '#3fd0ff';
        let x0, y0, x1, y1;
        if (d.w.axis === 'x') { const y = c.y0 + (c.y1 - c.y0) * 0.2; [x0, y0, x1, y1] = [this.sx(p), this.sy(y), this.sx(far), this.sy(y)]; }
        else { const x = c.x0 + (c.x1 - c.x0) * 0.2; [x0, y0, x1, y1] = [this.sx(x), this.sy(p), this.sx(x), this.sy(far)]; }
        if (Math.hypot(x1 - x0, y1 - y0) < 34) continue;
        g.strokeStyle = col; g.lineWidth = 1; g.beginPath();
        g.moveTo(x0, y0); g.lineTo(x1, y1);
        for (const [x, y] of [[x0, y0], [x1, y1]]) { g.moveTo(x - 4, y + 4); g.lineTo(x + 4, y - 4); }
        g.stroke();
        this.pill(len.toFixed(2) + (atMin ? ' min' : ''), (x0 + x1) / 2, (y0 + y1) / 2, col, d.w.axis === 'y');
      }
    }

    // boundary sides of a room with their wall, range and neighbours
    roomSides(rid) {
      const S = this.app.S, T = this.S === S && this.T ? this.T : PP.build(S), out = [];
      for (const c of S.cells.filter((q) => q.room === rid)) {
        for (const sd of ['T', 'R', 'B', 'L']) {
          const w = T.sideWall.get(c.id + sd);
          if (!w) continue;
          const s = w.sides.find((q) => q.cell === c && q.side === sd);
          const segs = w.segs.filter((g) => (s.sgn < 0 ? g.neg === c : g.pos === c));
          const across = segs.map((g) => (s.sgn < 0 ? g.pos : g.neg));
          if (across.length && across.every((q) => q && q.room === rid)) continue; // internal open edge
          const nb = [...new Set(across.filter((q) => q && q.room !== rid).map((q) => q.room))];
          const r = this.app.range(T, w), p = PP.wallPos(w), o = OUT[sd];
          const expand = o > 0 ? r.hi - p : p - r.lo, contract = o > 0 ? p - r.lo : r.hi - p;
          out.push({ cell: c, sd, key: c.id + sd, w, r, p, nb, expand, contract, exposed: across.some((q) => !q) });
        }
      }
      return out;
    }

    drawHandles(rid) {
      const g = this.g, A = this.app;
      const selW = A.sel.wall ? this.T.sideWall.get(A.sel.wall) : null;
      this.handles = [];
      for (const h of this.roomSides(rid)) {
        const c = h.cell, o = OUT[h.sd];
        const mx = h.w.axis === 'x' ? h.p : (c.x0 + c.x1) / 2, my = h.w.axis === 'x' ? (c.y0 + c.y1) / 2 : h.p;
        const X = this.sx(mx), Y = this.sy(my);
        const nx = h.w.axis === 'x' ? o : 0, ny = h.w.axis === 'x' ? 0 : -o;
        const hot = (this.hover && this.hover.handle && this.hover.handle.key === h.key) || (this.drag && this.drag.w === h.w);
        const chosen = selW === h.w;
        const locked = h.r.locked;
        const canOut = h.expand > 0.005, canIn = h.contract > 0.005;
        const arrow = (dir, on, col) => {
          const d = 15 + (hot ? 2 : 0), tx = X + nx * d * dir, ty = Y + ny * d * dir;
          g.save(); g.translate(tx, ty); g.rotate(Math.atan2(ny * dir, nx * dir));
          g.beginPath(); g.moveTo(6, 0); g.lineTo(-3, -5.5); g.lineTo(-3, 5.5); g.closePath();
          g.fillStyle = on ? col : '#2d3642'; g.fill();
          if (on) { g.strokeStyle = '#0d1117'; g.lineWidth = 1; g.stroke(); }
          g.restore();
        };
        if (!locked) { arrow(1, canOut, '#5dffa0'); arrow(-1, canIn, '#ffb347'); }
        g.beginPath(); g.arc(X, Y, hot || chosen ? 7.5 : 6, 0, 7);
        g.fillStyle = locked ? '#2a1418' : chosen ? '#3fd0ff' : '#0d1117'; g.fill();
        g.lineWidth = 2; g.strokeStyle = locked ? '#ff5d6c' : hot ? '#ffffff' : '#3fd0ff'; g.stroke();
        if (locked) {
          g.fillStyle = '#ff5d6c'; g.fillRect(X - 3, Y - 1, 6, 4.5);
          g.beginPath(); g.arc(X, Y - 1.5, 2.2, Math.PI, 0); g.strokeStyle = '#ff5d6c'; g.lineWidth = 1.2; g.stroke();
        }
        this.handles.push({ ...h, X, Y });
      }
    }

    // the wall's starting line and the snap guide (in the wall's frame)
    dragLines() {
      const g = this.g, d = this.drag;
      g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1; g.setLineDash([2, 3]);
      g.beginPath(); this.wallPath(d.w, d.p0); g.stroke(); g.setLineDash([]);
      if (d.guide !== undefined) {
        const m = (d.w.a + d.w.b) / 2, L = 400;
        g.strokeStyle = 'rgba(255,212,93,.6)'; g.beginPath();
        if (d.w.axis === 'x') { g.moveTo(this.sx(d.guide), this.sy(m - L)); g.lineTo(this.sx(d.guide), this.sy(m + L)); }
        else { g.moveTo(this.sx(m - L), this.sy(d.guide)); g.lineTo(this.sx(m + L), this.sy(d.guide)); }
        g.stroke();
      }
    }

    dragTag() {
      const g = this.g, d = this.drag, p = PP.wallPos(d.w), dp = p - d.p0;
      const atLim = Math.abs(p - d.r.lo) < 1e-6 || Math.abs(p - d.r.hi) < 1e-6;
      const txt = (dp >= 0 ? '+' : '') + dp.toFixed(2) + ' m' + (atLim ? '  limit' : '');
      g.font = '600 11px ' + MONO;
      const w = g.measureText(txt).width + 12;
      const X = Math.min(this.mouse[0] + 14, this.W - w - 6), Y = Math.max(6, this.mouse[1] - 26);
      g.fillStyle = atLim ? '#ffb347' : '#3fd0ff'; g.fillRect(X, Y, w, 18);
      g.fillStyle = '#071018'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(txt, X + 6, Y + 9.5);
    }

    scaleBar() {
      const g = this.g, k = this.k;
      const m = [1, 2, 5, 10, 20, 50].find((v) => v * k > 60) || 50;
      const L = m * k, X = this.W - 20 - L, Y = this.H - STATUS_H - 18;
      g.fillStyle = 'rgba(13,17,23,.8)'; g.fillRect(X - 8, Y - 16, L + 16, 26);
      g.strokeStyle = '#9aa6b4'; g.lineWidth = 1; g.beginPath();
      g.moveTo(X, Y - 4); g.lineTo(X, Y + 4); g.moveTo(X + L, Y - 4); g.lineTo(X + L, Y + 4); g.moveTo(X + L / 2, Y - 2); g.lineTo(X + L / 2, Y + 2);
      g.moveTo(X, Y); g.lineTo(X + L, Y); g.stroke();
      g.fillStyle = '#9aa6b4'; g.font = '10px ' + MONO; g.textAlign = 'center'; g.textBaseline = 'bottom';
      g.fillText(m + ' m', X + L / 2, Y - 3);
      document.getElementById('scale').textContent = '1:' + Math.round(1000 / (k * 0.2646)) + ' @ 96 dpi';
    }

    // ---------------------------------------------------------- interaction
    pick(px, py) {
      const S = this.app.S;
      if (this.handles.length) {
        const [hx, hy] = this.inFrame(this.handleFrame || PP.IDENTITY, px, py);
        for (const h of this.handles) if (Math.hypot(hx - h.X, hy - h.Y) < 12) return { handle: h, w: h.w, room: h.cell.room };
      }
      let best = null, bd = 6, room = null;
      for (const f of this.frames()) {
        const [qx, qy] = this.inFrame(f, px, py);
        const x = this.wx(qx), y = this.wy(qy);
        const mine = (c) => !c || PP.frameOf(S, c) === f;
        for (const s of this.T.segs) {
          if (s.kind === 'coreint' || !mine(s.neg || s.pos)) continue;
          let d;
          if (s.axis === 'x') d = y >= s.a && y <= s.b ? Math.abs(qx - this.sx(s.p)) : 99;
          else d = x >= s.a && x <= s.b ? Math.abs(qy - this.sy(s.p)) : 99;
          if (d < bd) { bd = d; best = s; }
        }
        if (!room) {
          const cell = S.cells.find((c) => x > c.x0 && x < c.x1 && y > c.y0 && y < c.y1 && PP.frameOf(S, c) === f);
          if (cell) room = cell.room;
        }
      }
      return { w: best && best.wall, seg: best, room };
    }

    // pointer position along a wall's axis, in the wall's own frame
    along(w, px, py) {
      const [qx, qy] = this.inFrame(PP.frameOf(this.app.S, w.sides[0].cell), px, py);
      return w.axis === 'x' ? this.wx(qx) : this.wy(qy);
    }

    pos(e) { const r = this.cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

    down(e) {
      this.cv.focus({ preventScroll: true });
      try { this.cv.setPointerCapture(e.pointerId); } catch (_) { /* pointer already gone */ }
      const [px, py] = this.pos(e);
      this.ptrs.set(e.pointerId, [px, py]);
      this.settle();
      this.cam = null;
      if (this.ptrs.size === 2) return this.startPinch();
      if (this.ptrs.size > 2) return;
      this.mouse = [px, py];
      const h = e.button === 0 ? this.pick(px, py) : {};
      if (h.w && !e.shiftKey && !this.app.range(this.T, h.w).locked) {
        const w = h.w, S = this.app.S;
        const a0 = {};
        for (const s of w.sides) a0[s.cell.room] = PP.roomArea(S, s.cell.room);
        const f = PP.frameOf(S, w.sides[0].cell);
        this.drag = { w, f, p0: PP.wallPos(w), r: this.app.range(this.T, w), m0: this.along(w, px, py), a0, before: PP.clone(S), moved: false, hit: h };
        this.others = this.T.walls.filter((q) => q !== w && q.axis === w.axis && PP.frameOf(S, q.sides[0].cell) === f).map((q) => PP.wallPos(q));
        this.showTip();
        return;
      }
      this.pan = { x: px, y: py, vx: this.vx, vy: this.vy, moved: false, hit: h };
      this.cv.classList.add('pan');
    }

    startPinch() {
      if (this.drag) { PP.setWall(this.drag.w, this.drag.p0); this.drag = null; }
      this.pan = null;
      const [a, b] = [...this.ptrs.values()];
      const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      this.pinch = { d0: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, k0: this.k, w: [this.wx(c[0]), this.wy(c[1])] };
      this.showTip();
      this.request();
    }

    move(e) {
      const [px, py] = this.pos(e);
      if (this.ptrs.has(e.pointerId)) this.ptrs.set(e.pointerId, [px, py]);
      this.mouse = [px, py];
      document.getElementById('cursor').textContent = 'x ' + this.wx(px).toFixed(2) + '  y ' + this.wy(py).toFixed(2);
      if (this.pinch) {
        if (this.ptrs.size < 2) return;
        const [a, b] = [...this.ptrs.values()];
        const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const k = Math.min(400, Math.max(3, this.pinch.k0 * Math.hypot(a[0] - b[0], a[1] - b[1]) / this.pinch.d0));
        this.k = k; this.vx = this.pinch.w[0] - c[0] / k; this.vy = this.pinch.w[1] + c[1] / k;
        return this.request();
      }
      if (this.drag) {
        const d = this.drag, snap = this.app.opt.snap;
        const m = this.along(d.w, px, py);
        let p = d.p0 + (snap > 0 ? Math.round((m - d.m0) / snap) * snap : m - d.m0);
        d.guide = undefined;
        for (const q of this.others) if (Math.abs(q - (d.p0 + m - d.m0)) * this.k < 6) { p = q; d.guide = q; break; }
        p = Math.min(d.r.hi, Math.max(d.r.lo, p));
        if (Math.abs(p - d.p0) > 1e-9) d.moved = true;
        PP.setWall(d.w, p);
        this.app.live();
        return;
      }
      if (this.pan) {
        if (Math.hypot(px - this.pan.x, py - this.pan.y) > 3) this.pan.moved = true;
        this.vx = this.pan.vx - (px - this.pan.x) / this.k;
        this.vy = this.pan.vy + (py - this.pan.y) / this.k;
        return this.request();
      }
      if (e.pointerType === 'touch') return;
      const H = this.pick(px, py);
      const same = this.hover && H.w === this.hover.w && H.room === this.hover.room && (H.handle && H.handle.key) === (this.hover.handle && this.hover.handle.key);
      this.hover = H;
      let cls = '';
      if (H.w) {
        // resize cursor along the wall's normal as it lies in the world
        const a = PP.frameOf(this.app.S, H.w.sides[0].cell).rot + (H.w.axis === 'x' ? 0 : 90);
        cls = this.app.range(this.T, H.w).locked ? 'no' : ['ew', 'nesw', 'ns', 'nwse'][((Math.round(a / 45) % 4) + 4) % 4];
      }
      else if (H.room) cls = 'pick';
      this.cv.className = cls;
      this.showTip(H, px, py);
      if (!same) this.request();
    }

    up(e, cancel) {
      this.ptrs.delete(e.pointerId);
      if (this.pinch) { if (this.ptrs.size < 2) this.pinch = null; return; }
      if (this.drag) {
        const d = this.drag;
        this.drag = null;
        if (cancel) { PP.setWall(d.w, d.p0); this.request(); return; }
        if (d.moved) this.app.commitDrag(d.before, d.w, d.p0);
        else if (d.hit.handle) this.app.selectWall(d.hit.handle.key, d.hit.handle.cell.room);
        else this.app.selectWall(d.w.sides[0].cell.id + d.w.sides[0].side, d.hit.room);
        this.request();
        return;
      }
      if (this.pan) {
        const p = this.pan;
        this.pan = null; this.cv.classList.remove('pan');
        if (!p.moved && !cancel) {
          if (e.shiftKey && p.hit.room && !PP.isFixedRoom(this.app.S, p.hit.room)) this.app.toggleMerge(this.app.S.rooms[p.hit.room].unit);
          else if (p.hit.w) this.app.selectWall(p.hit.w.sides[0].cell.id + p.hit.w.sides[0].side, p.hit.room); // locked wall: still inspectable
          else this.app.select(p.hit.room || null);
        }
      }
    }

    dbl(e) {
      const [px, py] = this.pos(e);
      const h = this.pick(px, py);
      if (h.room && !PP.isFixedRoom(this.app.S, h.room)) this.app.isolate(this.app.S.rooms[h.room].unit);
      else { this.app.isolate(null); this.fit(); }
    }

    wheel(e) {
      e.preventDefault();
      this.cam = null;
      const [px, py] = this.pos(e);
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const k = Math.min(400, Math.max(3, this.k * Math.pow(1.0015, -dy)));
      const x = this.wx(px), y = this.wy(py);
      this.k = k;
      this.vx = x - px / k; this.vy = y + py / k;
      this.request();
    }

    showTip(H, px, py) {
      const tip = this.tip, A = this.app, S = A.S;
      if (!H || this.drag || (!H.w && !H.room)) { tip.className = ''; return; }
      const nm = (rid) => S.rooms[rid].name + ' <span class="k">' + S.rooms[rid].unit + '</span>';
      let html;
      if (H.handle || H.w) {
        const w = H.w, r = A.range(this.T, w), p = PP.wallPos(w);
        if (H.handle) {
          const h = H.handle, o = OUT[h.sd];
          html = '<b>' + PP.sideDir(S, h.cell, h.sd) + ' wall</b> <span class="k">of ' + S.rooms[h.cell.room].name + '</span><br>' +
            '<span class="k">across</span> ' + (h.nb.length ? h.nb.map(nm).join(', ') : 'open air') + '<br>';
          if (r.locked) html += '<span class="r">locked · ' + r.loWhy + '</span>';
          else html += '<span class="g">expand ' + (isFinite(h.expand) ? '+' + h.expand.toFixed(2) + ' m' : 'free') + '</span> · <span class="a">contract ' + (isFinite(h.contract) ? '−' + h.contract.toFixed(2) + ' m' : 'free') + '</span>' +
            '<br><span class="k">limits</span> ' + ((o > 0 ? r.hiWhy : r.loWhy) || '—') + ' / ' + ((o > 0 ? r.loWhy : r.hiWhy) || '—');
        } else {
          const rooms = [...new Set(w.sides.map((s) => s.cell.room))];
          html = '<b>' + w.kind + ' wall</b> <span class="k">' + w.axis + ' = ' + p.toFixed(2) + '</span><br>' +
            '<span class="k">binds</span> ' + rooms.slice(0, 4).map(nm).join(', ') + (rooms.length > 4 ? ' +' + (rooms.length - 4) : '') + '<br>' +
            (r.locked ? '<span class="r">locked · ' + r.loWhy + '</span>'
              : '<span class="k">travel</span> ' + (isFinite(r.lo) ? (r.lo - p).toFixed(2) : '−∞') + ' … ' + (isFinite(r.hi) ? '+' + (r.hi - p).toFixed(2) : '+∞') + ' m');
        }
      } else {
        const r = S.rooms[H.room], t = PP.TYPES[r.type], b = PP.roomBox(S, r.id), a = PP.roomArea(S, r.id);
        const d = r.base !== undefined ? a - r.base : null;
        const probs = this.evals && this.evals[r.unit] ? this.evals[r.unit].issues.filter((i) => i.room === r.id) : [];
        html = '<b>' + r.name + '</b> <span class="k">' + (t.fixed ? 'core' : S.units[r.unit].name) + '</span><br>' +
          A.fmtA(a) + ' ' + A.unitLabel() + ' <span class="k">·</span> ' + (b.x1 - b.x0).toFixed(2) + ' × ' + (b.y1 - b.y0).toFixed(2) + ' m' +
          (d !== null && Math.abs(d) > 0.005 ? '<br><span class="' + (d > 0 ? 'g' : 'a') + '">' + A.fmtA(d, true) + '</span> <span class="k">vs drawn</span>' : r.base === undefined ? '<br><span class="g">new room</span>' : '') +
          probs.map((i) => '<br><span class="' + (i.sev === 'error' ? 'r' : 'a') + '">' + (i.sev === 'error' ? '✕ ' : '! ') + i.msg + '</span>').join('');
      }
      tip.innerHTML = html;
      tip.className = 'on';
      const bw = this.cv.clientWidth, bh = this.cv.clientHeight;
      tip.style.left = Math.max(8, Math.min(px + 16, bw - tip.offsetWidth - 8)) + 'px';
      tip.style.top = (py + 18 + tip.offsetHeight > bh - STATUS_H ? py - tip.offsetHeight - 12 : py + 18) + 'px';
    }

    // render without hover / handles for export
    snapshot() {
      return new Promise((res) => {
        const hv = this.hover;
        this.hover = null; this.exporting = true; this.draw();
        this.cv.toBlob((b) => { this.exporting = false; this.hover = hv; this.draw(); res(b); }, 'image/png');
      });
    }
  }
  PP.Viewport = Viewport;
})(window.PP = window.PP || {});
