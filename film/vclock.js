// Virtual clock for frame-exact recording. Injected into every frame (the
// stage and the app iframe) before any page script. Time only moves when the
// recorder calls window.__advance(ms), so animations are perfectly smooth no
// matter how long a frame takes to compute or capture.
(() => {
  let now = 0, id = 1;
  const timers = new Map();
  let rafs = [];
  const base = 1793000000000;
  performance.now = () => now;
  Date.now = () => base + now;
  window.setTimeout = (fn, ms, ...a) => { const i = id++; timers.set(i, { t: now + Math.max(0, +ms || 0), fn: () => fn(...a) }); return i; };
  window.clearTimeout = (i) => { timers.delete(i); };
  window.setInterval = (fn, ms, ...a) => {
    const i = id++;
    const arm = () => timers.set(i, { t: now + Math.max(1, +ms || 1), fn: () => { arm(); fn(...a); } });
    arm();
    return i;
  };
  window.clearInterval = window.clearTimeout;
  window.requestAnimationFrame = (fn) => { const i = id++; rafs.push([i, fn]); return i; };
  window.cancelAnimationFrame = (i) => { rafs = rafs.filter((r) => r[0] !== i); };
  window.__advance = (ms) => {
    const end = now + ms;
    for (let guard = 0; guard < 10000; guard++) {
      let next = null;
      for (const [i, t] of timers) if (t.t <= end && (!next || t.t < next[1].t)) next = [i, t];
      if (!next) break;
      timers.delete(next[0]);
      now = Math.max(now, next[1].t);
      try { next[1].fn(); } catch (e) { console.error(e); }
    }
    now = end;
    const run = rafs;
    rafs = [];
    for (const [, fn] of run) { try { fn(now); } catch (e) { console.error(e); } }
    for (const f of document.querySelectorAll('iframe')) {
      try { if (f.contentWindow.__advance) f.contentWindow.__advance(ms); } catch (e) { /* cross-origin */ }
    }
  };
})();
