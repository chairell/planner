/* Planner core: dates, scheduling, critical path and discrepancy checks.
   No DOM access, so it can be tested in Node. */
(function (root) {
  'use strict';

  const DAY = 86400000;
  const pad = n => String(n).padStart(2, '0');
  const isoFromDate = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function nowStamp() {
    const d = new Date();
    return `${todayISO()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  // Sheets may hand back a date as an ISO string, a serial number or locale text.
  function parseDate(v) {
    if (v === '' || v == null) return '';
    if (typeof v === 'number') return isoFromDate(new Date(Math.round((v - 25569) * DAY)));
    const s = String(v).trim();
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
    const d = new Date(s);
    return isNaN(d) ? s : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function parseDateTime(v) {
    if (v === '' || v == null) return '';
    if (typeof v === 'number') {
      const d = new Date(Math.round((v - 25569) * DAY));
      return `${isoFromDate(d)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
    }
    return String(v);
  }
  // Day number since epoch, or null.
  function dnum(iso) {
    if (!iso) return null;
    const t = Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z');
    return isNaN(t) ? null : Math.round(t / DAY);
  }
  const fromDnum = n => isoFromDate(new Date(n * DAY));
  const isYes = v => /^(yes|true|y|1)$/i.test(String(v ?? '').trim());
  const isDone = t => String(t.Status || '').trim().toLowerCase() === 'completed';

  const TYPE_NAMES = { FS: 'Finish-to-start', SS: 'Start-to-start', FF: 'Finish-to-finish', SF: 'Start-to-finish' };
  function depType(d) {
    const v = String(d['Type (FS/SS/FF/SF)'] || 'FS').trim().toUpperCase();
    if (/^(FS|SS|FF|SF)\b/.test(v)) return v.slice(0, 2);
    const m = v.match(/(START|FINISH)\W*TO\W*(START|FINISH)/);
    return m ? m[1][0] + m[2][0] : 'FS';
  }
  function lagOf(d) {
    const n = Number(d['Lag (days)']);
    return isFinite(n) ? n : 0;
  }
  // Earliest start the successor may have, given predecessor p and successor s ({s,e} day numbers).
  function minStart(d, p, s) {
    const lag = lagOf(d);
    const dur = s.e - s.s + 1;
    switch (depType(d)) {
      case 'SS': return p.s + lag;
      case 'FF': return p.e + lag - dur + 1;
      case 'SF': return p.s + lag - dur + 1;
      default: return p.e + 1 + lag;
    }
  }

  function model(allTasks, allDeps, planId) {
    const tasks = allTasks.filter(t => t['Plan ID'] === planId);
    const byId = new Map(tasks.map(t => [t['Task ID'], t]));
    const deps = allDeps.filter(d => byId.has(d['Predecessor task ID']) && byId.has(d['Successor task ID']));
    const parentOf = t => {
      const p = t['Parent task ID'];
      return p && p !== t['Task ID'] && byId.has(p) ? p : null;
    };

    const children = new Map();
    for (const t of tasks) {
      const p = parentOf(t);
      if (p) { if (!children.has(p)) children.set(p, []); children.get(p).push(t); }
    }

    // Display order: sheet order, children under their parent.
    const order = [];
    const seen = new Set();
    const walk = (t, depth) => {
      const id = t['Task ID'];
      if (seen.has(id)) return;
      seen.add(id);
      order.push({ t, depth });
      for (const c of children.get(id) || []) walk(c, depth + 1);
    };
    for (const t of tasks) if (!parentOf(t)) walk(t, 0);
    for (const t of tasks) if (!seen.has(t['Task ID'])) walk(t, 0);

    // Effective dates and progress (summary tasks roll up their children).
    const eff = new Map();
    const base = t => {
      let s = dnum(t['Start date']);
      let e = dnum(t['End date']);
      if (s == null) s = e;
      if (e == null) e = s;
      if (isYes(t.Milestone) && s != null) e = s;
      const raw = Number(t['% complete']);
      const pct = isDone(t) ? 100 : (isFinite(raw) ? Math.max(0, Math.min(100, raw)) : 0);
      return { s, e, pct, summary: false };
    };
    const calc = (t, stack) => {
      const id = t['Task ID'];
      if (eff.has(id) && !stack.has(id)) return eff.get(id);
      const kids = children.get(id) || [];
      if (!kids.length || stack.has(id)) { const r = base(t); if (!eff.has(id)) eff.set(id, r); return r; }
      stack.add(id);
      let s = null, e = null, w = 0, acc = 0;
      for (const k of kids) {
        const x = calc(k, stack);
        if (x.s != null) s = s == null ? x.s : Math.min(s, x.s);
        if (x.e != null) e = e == null ? x.e : Math.max(e, x.e);
        const dw = x.s != null && x.e != null ? x.e - x.s + 1 : 1;
        w += dw; acc += dw * x.pct;
      }
      stack.delete(id);
      const r = { s, e, pct: w ? acc / w : 0, summary: true };
      eff.set(id, r);
      return r;
    };
    for (const t of tasks) calc(t, new Set());

    // Dependency graph.
    const succ = new Map(), pred = new Map();
    for (const d of deps) {
      const a = d['Predecessor task ID'], b = d['Successor task ID'];
      if (!succ.has(a)) succ.set(a, []);
      if (!pred.has(b)) pred.set(b, []);
      succ.get(a).push(d); pred.get(b).push(d);
    }
    const indeg = new Map(tasks.map(t => [t['Task ID'], 0]));
    for (const d of deps) indeg.set(d['Successor task ID'], indeg.get(d['Successor task ID']) + 1);
    const queue = tasks.filter(t => indeg.get(t['Task ID']) === 0).map(t => t['Task ID']);
    const topo = [];
    while (queue.length) {
      const id = queue.shift();
      topo.push(id);
      for (const d of succ.get(id) || []) {
        const b = d['Successor task ID'];
        indeg.set(b, indeg.get(b) - 1);
        if (indeg.get(b) === 0) queue.push(b);
      }
    }
    const inTopo = new Set(topo);
    const leftover = tasks.map(t => t['Task ID']).filter(id => !inTopo.has(id));
    const rem = new Set(leftover);
    const inCycle = new Set();
    for (const start of rem) {
      const stack = (succ.get(start) || []).map(d => d['Successor task ID']);
      const vis = new Set();
      while (stack.length) {
        const x = stack.pop();
        if (x === start) { inCycle.add(start); break; }
        if (vis.has(x) || !rem.has(x)) continue;
        vis.add(x);
        for (const d of succ.get(x) || []) stack.push(d['Successor task ID']);
      }
    }
    const fullOrder = topo.concat(leftover);

    // Critical path: backward pass from the forecast finish.
    let PE = null;
    for (const t of tasks) {
      const x = eff.get(t['Task ID']);
      if (!x.summary && x.e != null) PE = PE == null ? x.e : Math.max(PE, x.e);
    }
    const LF = new Map();
    for (const id of [...fullOrder].reverse()) {
      const x = eff.get(id);
      if (x.s == null || x.e == null || PE == null) continue;
      const dP = x.e - x.s + 1;
      let lf = PE;
      for (const d of succ.get(id) || []) {
        const b = d['Successor task ID'];
        const y = eff.get(b);
        const lfS = LF.get(b);
        if (lfS == null || y.s == null) continue;
        const dS = y.e - y.s + 1;
        const lsS = lfS - dS + 1;
        const lag = lagOf(d);
        let bound;
        switch (depType(d)) {
          case 'SS': bound = lsS - lag + dP - 1; break;
          case 'FF': bound = lfS - lag; break;
          case 'SF': bound = lfS - lag + dP - 1; break;
          default: bound = lsS - 1 - lag;
        }
        lf = Math.min(lf, bound);
      }
      LF.set(id, lf);
    }
    const float = new Map();
    const critical = new Set();
    for (const t of tasks) {
      const id = t['Task ID'];
      const x = eff.get(id);
      if (!LF.has(id) || x.summary) continue;
      const f = LF.get(id) - x.e;
      float.set(id, f);
      if (f <= 0 && !isDone(t)) critical.add(id);
    }

    return { planId, tasks, byId, deps, children, order, eff, succ, pred, topo: fullOrder, cycleIds: [...inCycle], critical, float, PE };
  }

  // Tasks to push later so every dependency is respected. Never pulls tasks earlier.
  function proposals(m) {
    const work = new Map();
    for (const t of m.tasks) { const x = m.eff.get(t['Task ID']); work.set(t['Task ID'], { s: x.s, e: x.e }); }
    const out = [];
    for (const id of m.topo) {
      const t = m.byId.get(id);
      if (m.children.has(id) || isDone(t)) continue;
      const w = work.get(id);
      if (w.s == null || w.e == null) continue;
      let req = -Infinity;
      const why = [];
      for (const d of m.pred.get(id) || []) {
        const p = work.get(d['Predecessor task ID']);
        if (!p || p.s == null || p.e == null) continue;
        const ms = minStart(d, p, w);
        if (ms > req) req = ms;
        if (ms > w.s) why.push(m.byId.get(d['Predecessor task ID'])['Task name'] || d['Predecessor task ID']);
      }
      if (req > w.s) {
        const delta = req - w.s;
        out.push({ task: t, oldS: w.s, oldE: w.e, newS: w.s + delta, newE: w.e + delta, delta, because: why });
        w.s += delta; w.e += delta;
      }
    }
    return out;
  }

  // Would adding predecessor `from` -> successor `to` create a loop?
  function createsCycle(m, from, to) {
    if (from === to) return true;
    const stack = [to];
    const vis = new Set();
    while (stack.length) {
      const x = stack.pop();
      if (x === from) return true;
      if (vis.has(x)) continue;
      vis.add(x);
      for (const d of m.succ.get(x) || []) stack.push(d['Successor task ID']);
    }
    return false;
  }

  const REVIEW_RE = /review|sign[\s-]?off|approv|\bqa\b|test|uat|validat|check/i;

  function issues(m, todayIso) {
    const out = [];
    const today = dnum(todayIso || todayISO());
    const name = t => t['Task name'] || t['Task ID'];
    const add = (sev, task, msg, extra) => out.push(Object.assign({ sev, task: task || null, msg }, extra || {}));

    for (const id of m.cycleIds) add('high', m.byId.get(id), 'Part of a circular dependency');

    for (const d of m.deps) {
      const P = m.byId.get(d['Predecessor task ID']);
      const Sx = m.byId.get(d['Successor task ID']);
      if (P === Sx) continue;
      const p = m.eff.get(P['Task ID']), s = m.eff.get(Sx['Task ID']);
      if (p.s != null && p.e != null && s.s != null && s.e != null) {
        const ms = minStart(d, p, s);
        if (s.s < ms) add('high', Sx, `Scheduled too early for its ${TYPE_NAMES[depType(d)].toLowerCase()} link to "${name(P)}". Earliest start is ${fromDnum(ms)}.`);
      }
      if (isDone(Sx) && !isDone(P) && depType(d) === 'FS') add('medium', Sx, `Marked completed while "${name(P)}" is still open`);
    }

    const leaves = m.tasks.filter(t => !m.children.has(t['Task ID']));
    for (const t of leaves) {
      const id = t['Task ID'];
      const x = m.eff.get(id);
      const done = isDone(t);
      const ms = isYes(t.Milestone);
      if (!t['Start date'] || (!t['End date'] && !ms)) add('medium', t, 'Missing start or end date');
      else if (!ms && dnum(t['Start date']) > dnum(t['End date'])) add('high', t, 'End date is before start date');
      if (!String(t.Owner || '').trim()) add('low', t, 'No owner');
      const due = dnum(t['Due date']);
      if (due != null && x.e != null && x.e > due && !done) add('high', t, `Scheduled to finish ${x.e - due} day(s) after its due date`);
      if (x.e != null && x.e < today && !done) add('medium', t, 'Overdue: the end date has passed but the task is not completed');
      const be = dnum(t['Baseline end']);
      if (be != null && x.e != null && x.e > be) add('low', t, `Slipped ${x.e - be} day(s) from baseline`);
      const nPred = (m.pred.get(id) || []).length;
      const nSucc = (m.succ.get(id) || []).length;
      if (ms && !nPred) add('medium', t, 'Milestone has no tasks leading to it');
      else if (!ms && !nPred && !nSucc && leaves.length > 2) add('low', t, 'Not linked to any other task');
    }

    const buckets = new Map();
    for (const t of leaves) {
      const b = String(t.Bucket || '').trim();
      if (!b) continue;
      if (!buckets.has(b)) buckets.set(b, []);
      buckets.get(b).push(t);
    }
    for (const [b, ts] of buckets) {
      if (ts.length >= 3 && !ts.some(t => REVIEW_RE.test(t['Task name'] || ''))) {
        add('low', null, `Bucket "${b}" has no review, test or sign-off task`, { bucket: b });
      }
    }
    const rank = { high: 0, medium: 1, low: 2 };
    return out.sort((a, b) => rank[a.sev] - rank[b.sev]);
  }

  function summary(m, todayIso) {
    const today = dnum(todayIso || todayISO());
    const leaves = m.tasks.filter(t => !m.children.has(t['Task ID']));
    let w = 0, acc = 0, done = 0, overdue = 0, slipped = 0;
    for (const t of leaves) {
      const x = m.eff.get(t['Task ID']);
      const dw = x.s != null && x.e != null ? x.e - x.s + 1 : 1;
      w += dw; acc += dw * x.pct;
      if (isDone(t)) done++;
      else if (x.e != null && x.e < today) overdue++;
      const be = dnum(t['Baseline end']);
      if (be != null && x.e != null && x.e > be) slipped++;
    }
    return { total: leaves.length, done, overdue, slipped, pct: w ? acc / w : 0, critical: m.critical.size, finish: m.PE };
  }

  // Elbow path for a dependency arrow. dirOut/dirIn: +1 = travelling right.
  // Smooth curve that leaves and enters horizontally: an S when there is room,
  // a C or U loop when it has to double back.
  function arrowPath(x1, y1, dirOut, x2, y2, dirIn, rowH) {
    const f = n => Math.round(n * 10) / 10;
    const G = 14; // clearance before turning
    // Bars that nearly touch: a short S-curve reads better than a loop.
    if (dirOut === dirIn && Math.abs(x2 - x1) < 2 * G && (x2 - x1) * dirOut > -G) {
      const k = Math.max(12, Math.abs(y2 - y1) * 0.45);
      return `M${f(x1)},${f(y1)}C${f(x1 + dirOut * k)},${f(y1)} ${f(x2 - dirIn * k)},${f(y2)} ${f(x2)},${f(y2)}`;
    }
    const L = Math.max(dirOut > 0 ? x1 + G : -Infinity, dirIn < 0 ? x2 + G : -Infinity);
    const U = Math.min(dirOut < 0 ? x1 - G : Infinity, dirIn > 0 ? x2 - G : Infinity);
    let pts;
    if (L <= U) {
      const xm = isFinite(L) ? L : U;
      pts = [[x1, y1], [xm, y1], [xm, y2], [x2, y2]];
    } else {
      // Double back in a U between the rows.
      const xa = x1 + dirOut * G, xb = x2 - dirIn * G;
      const ym = y2 + (y2 > y1 ? -rowH / 2 : rowH / 2);
      pts = [[x1, y1], [xa, y1], [xa, ym], [xb, ym], [xb, y2], [x2, y2]];
    }
    return roundedPath(pts, 12);
  }

  // Polyline with each corner rounded off by up to R.
  function roundedPath(pts, R) {
    const f = n => Math.round(n * 10) / 10;
    const p = pts.filter((q, i) => i === 0 || q[0] !== pts[i - 1][0] || q[1] !== pts[i - 1][1]);
    let d = `M${f(p[0][0])},${f(p[0][1])}`;
    for (let i = 1; i < p.length - 1; i++) {
      const [ax, ay] = p[i - 1], [cx, cy] = p[i], [bx, by] = p[i + 1];
      const la = Math.hypot(cx - ax, cy - ay), lb = Math.hypot(bx - cx, by - cy);
      if (!la || !lb) continue;
      const r = Math.min(R, la / 2, lb / 2);
      d += `L${f(cx + (ax - cx) / la * r)},${f(cy + (ay - cy) / la * r)}Q${f(cx)},${f(cy)} ${f(cx + (bx - cx) / lb * r)},${f(cy + (by - cy) / lb * r)}`;
    }
    const last = p[p.length - 1];
    return d + `L${f(last[0])},${f(last[1])}`;
  }

  const api = {
    DAY, pad, todayISO, nowStamp, parseDate, parseDateTime, dnum, fromDnum, isYes, isDone,
    TYPE_NAMES, depType, lagOf, minStart, model, proposals, createsCycle, issues, summary, arrowPath
  };
  root.PlannerCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
