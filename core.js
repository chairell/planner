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

  // ---------- Working calendar ----------
  // Saturdays, Sundays and holidays are days off. A Holidays row can also mark a
  // weekend date as a working day ("Day off" = No, e.g. a special working Saturday).
  // Scheduling runs on working-day numbers: idx(n) counts the working days before n.
  const weekdayCount = n => { // Mon–Fri days in [0, n)
    const w = Math.floor(n / 7), r = n - w * 7; let c = w * 5;
    for (let i = 0; i < r; i++) { const d = (i + 4) % 7; if (d !== 0 && d !== 6) c++; }
    return c;
  };
  const lowerBound = (arr, x) => { let lo = 0, hi = arr.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < x) lo = mid + 1; else hi = mid; } return lo; };

  function calendar(rows) {
    const off = new Map(), on = new Map();
    for (const r of rows || []) {
      const n = dnum(parseDate(r.Date));
      if (n == null) continue;
      const flag = String(r['Day off'] ?? '').trim();
      const type = String(r.Type || '');
      // Blank "Day off": every type is a day off except a "special working day".
      const dayOff = flag ? isYes(flag) : !(/working day/i.test(type) && !/non-working/i.test(type));
      const nm = String(r.Holiday || r.Name || '').trim() || 'Holiday';
      if (dayOff) { if (!isWeekend(n)) off.set(n, nm); else on.delete(n); }
      else if (isWeekend(n)) on.set(n, nm);
    }
    const offArr = [...off.keys()].sort((a, b) => a - b);
    const onArr = [...on.keys()].sort((a, b) => a - b);
    const isWork = n => on.has(n) || (!isWeekend(n) && !off.has(n));
    const idx = n => weekdayCount(n) - lowerBound(offArr, n) + lowerBound(onArr, n);
    const next = n => { if (n == null) return n; let k = 0; while (!isWork(n) && k++ < 400) n++; return n; };
    const prev = n => { if (n == null) return n; let k = 0; while (!isWork(n) && k++ < 400) n--; return n; };
    // The date of working day number i.
    const date = i => {
      let lo = Math.floor(i * 7 / 5) - 400, hi = Math.floor(i * 7 / 5) + 400;
      while (lo < hi) { const mid = Math.floor((lo + hi) / 2); if (idx(mid + 1) > i) hi = mid; else lo = mid + 1; }
      return lo;
    };
    // Working days from s to e, both included.
    const count = (s, e) => { if (s == null || e == null) return null; const a = idx(next(s)), b = idx(prev(e)); return Math.max(b - a + 1, 0); };
    const name = n => off.get(n) || (isWeekend(n) && !on.has(n) ? 'Weekend' : on.has(n) ? on.get(n) + ' (working day)' : '');
    return { isWork, idx, date, next, prev, count, name, holidays: off, workingWeekends: on, all: false };
  }
  // Every day counts (used by tests and when no calendar is given).
  const ALL_DAYS = {
    isWork: () => true, idx: n => n, date: i => i, next: n => n, prev: n => n,
    count: (s, e) => (s == null || e == null ? null : Math.max(e - s + 1, 0)), name: () => '', holidays: new Map(), workingWeekends: new Map(), all: true
  };

  function model(allTasks, allDeps, planId, cal) {
    cal = cal || ALL_DAYS;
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

    // Working-day positions. A start on a day off counts from the next working day,
    // an end on a day off from the one before.
    const toW = x => {
      if (!x || x.s == null || x.e == null) return { s: null, e: null };
      const s = cal.idx(cal.next(x.s));
      return { s, e: Math.max(s, cal.idx(cal.prev(x.e))) };
    };
    const fromW = x => ({ s: x.s == null ? null : cal.date(x.s), e: x.e == null ? null : cal.date(x.e) });
    const wk = new Map();
    for (const t of tasks) {
      const id = t['Task ID'], x = eff.get(id), w = toW(x);
      if (isYes(t.Milestone) && w.s != null) w.e = w.s;
      wk.set(id, w);
    }

    // Critical path: backward pass from the forecast finish (in working days).
    let PE = null, PEw = null;
    for (const t of tasks) {
      const x = eff.get(t['Task ID']);
      if (!x.summary && x.e != null) { PE = PE == null ? x.e : Math.max(PE, x.e); const we = wk.get(t['Task ID']).e; PEw = PEw == null ? we : Math.max(PEw, we); }
    }
    const LF = new Map();
    for (const id of [...fullOrder].reverse()) {
      const x = wk.get(id);
      if (x.s == null || x.e == null || PEw == null) continue;
      const dP = x.e - x.s + 1;
      let lf = PEw;
      for (const d of succ.get(id) || []) {
        const b = d['Successor task ID'];
        const y = wk.get(b);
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
      if (!LF.has(id) || eff.get(id).summary) continue;
      const f = LF.get(id) - wk.get(id).e;
      float.set(id, f);
      if (f <= 0 && !isDone(t)) critical.add(id);
    }

    return { planId, tasks, byId, deps, children, order, eff, wk, cal, toW, fromW, succ, pred, topo: fullOrder, cycleIds: [...inCycle], critical, float, PE };
  }

  // Tasks to push later so every dependency is respected. Never pulls tasks earlier.
  function proposals(m) {
    const work = new Map();
    for (const t of m.tasks) { const x = m.wk.get(t['Task ID']); work.set(t['Task ID'], { s: x.s, e: x.e }); }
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
        const o = m.eff.get(id);
        out.push({ task: t, oldS: o.s, oldE: o.e, newS: m.cal.date(w.s + delta), newE: m.cal.date(w.e + delta), delta, because: why });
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
      const p = m.wk.get(P['Task ID']), s = m.wk.get(Sx['Task ID']);
      if (p.s != null && p.e != null && s.s != null && s.e != null) {
        const ms = minStart(d, p, s);
        if (s.s < ms) add('high', Sx, `Scheduled too early for its ${TYPE_NAMES[depType(d)].toLowerCase()} link to "${name(P)}". Earliest start is ${fromDnum(m.cal.date(ms))}.`);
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
      if (x.s != null && x.e != null && !m.cal.all) {
        const off = n => m.cal.name(n);
        if (m.cal.count(x.s, x.e) === 0) add('medium', t, `Falls entirely on days off (${off(x.s)})`);
        else {
          if (!m.cal.isWork(x.s)) add('low', t, `Starts on a day off (${fromDnum(x.s)}, ${off(x.s)}). Work counts from ${fromDnum(m.cal.next(x.s))}.`);
          if (!ms && !m.cal.isWork(x.e)) add('low', t, `Ends on a day off (${fromDnum(x.e)}, ${off(x.e)}). Work counts until ${fromDnum(m.cal.prev(x.e))}.`);
        }
      }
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
  function arrowPath(x1, y1, dirOut, x2, y2, dirIn, rowH) {
    // Planner-style routing: leave the bar, turn with rounded corners, and make a
    // tight U-turn along the row line when the arrow has to double back.
    const G = 10; // clearance before turning
    const L = Math.max(dirOut > 0 ? x1 + G : -Infinity, dirIn < 0 ? x2 + G : -Infinity);
    const U = Math.min(dirOut < 0 ? x1 - G : Infinity, dirIn > 0 ? x2 - G : Infinity);
    let pts;
    if (L <= U) {
      const xm = isFinite(L) ? L : U;
      pts = [[x1, y1], [xm, y1], [xm, y2], [x2, y2]];
    } else {
      // Double back in a U just below (or above) the predecessor's row.
      const xa = x1 + dirOut * G, xb = x2 - dirIn * G;
      const ym = y1 + (y2 > y1 ? rowH / 2 : -rowH / 2); // turn on the row line next to the predecessor
      pts = [[x1, y1], [xa, y1], [xa, ym], [xb, ym], [xb, y2], [x2, y2]];
    }
    return roundedPath(pts, 9);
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

  // ---------- What-if scenarios ----------
  // Day number 0 (1970-01-01) was a Thursday.
  const isWeekend = n => { const w = ((n + 4) % 7 + 7) % 7; return w === 0 || w === 6; };
  function weekendDays(s, e) { let c = 0; if (s == null || e == null) return 0; for (let n = s; n <= e; n++) if (isWeekend(n)) c++; return c; }

  // Leaf tasks under id (or id itself when it has no subtasks).
  function leavesOf(m, id) {
    if (!m.children.has(id)) return [id];
    const out = [];
    const stack = [id];
    while (stack.length) {
      const x = stack.pop();
      const kids = m.children.get(x);
      if (kids) for (const k of kids) stack.push(k['Task ID']); else out.push(x);
    }
    return out;
  }

  // Seeds for "move this task (or every subtask of this summary) by delta working days".
  function shiftSeeds(m, id, delta) {
    const seeds = new Map();
    for (const lid of leavesOf(m, id)) {
      const x = m.wk.get(lid);
      if (x.s == null || x.e == null || isDone(m.byId.get(lid))) continue;
      seeds.set(lid, m.fromW({ s: x.s + delta, e: x.e + delta }));
    }
    return seeds;
  }
  // Seeds for "start this task (or summary) on date dt", keeping working-day lengths.
  const startSeeds = (m, id, dt) => shiftSeeds(m, id, m.cal.idx(m.cal.next(dt)) - m.wk.get(id).s);

  // Dependencies broken by a set of dates, limited to links that touch a moved task.
  function brokenLinks(m, w, moved) {
    const out = [];
    for (const d of m.deps) {
      const a = d['Predecessor task ID'], b = d['Successor task ID'];
      if (a === b || (!moved.has(a) && !moved.has(b))) continue;
      if (m.children.has(a) || m.children.has(b)) continue;
      const p = w.get(a), s = w.get(b);
      if (!p || !s || p.s == null || s.s == null) continue;
      const ms = minStart(d, p, s);
      if (s.s < ms) out.push({ pred: m.byId.get(a), succ: m.byId.get(b), type: depType(d), earliest: m.cal.date(ms), over: ms - s.s });
    }
    return out;
  }

  /* Compare ways to absorb a change. seeds: Map of task ID -> {s, e} (new day numbers)
     for the tasks you moved. Returns up to four scenarios:
       slide - everything after moves by the same amount and keeps its length
       push  - later tasks move only as far as a dependency forces them
       hold  - the next milestone (or the finish) stays put; tasks before it get shorter
       only  - nothing else moves; broken links are listed
     Nothing is written: the app applies the one you confirm. */
  function scenarios(m, seeds) {
    // Everything below runs in working days; dates come back out in pack().
    const cal = m.cal;
    const orig = new Map();
    for (const t of m.tasks) { const x = m.wk.get(t['Task ID']); orig.set(t['Task ID'], { s: x.s, e: x.e }); }
    const wSeeds = new Map();
    for (const [k, v] of seeds) { const w = m.toW(v); if (isYes((m.byId.get(k) || {}).Milestone)) w.e = w.s; wSeeds.set(k, w); }
    seeds = wSeeds;
    const asDates = (id, w) => { const o = orig.get(id), n = w.get(id); if (o.s === n.s && o.e === n.e) { const x = m.eff.get(id); return { s: x.s, e: x.e }; } return m.fromW(n); };
    const leaf = id => !m.children.has(id);
    const movable = id => leaf(id) && !isDone(m.byId.get(id)) && orig.get(id).s != null && orig.get(id).e != null;
    const name = id => (m.byId.get(id) || {})['Task name'] || id;

    // Everything downstream of the moved tasks.
    const D = new Set();
    const stack = [...seeds.keys()];
    while (stack.length) {
      const x = stack.pop();
      for (const d of m.succ.get(x) || []) {
        const b = d['Successor task ID'];
        if (!seeds.has(b) && !D.has(b)) { D.add(b); stack.push(b); }
      }
    }
    const topoD = m.topo.filter(id => D.has(id));

    function run(mode, durOver, fixed) {
      const w = new Map([...orig].map(([k, v]) => [k, { s: v.s, e: v.e }]));
      const shift = new Map();
      for (const [k, v] of seeds) { const o = orig.get(k); w.set(k, { s: v.s, e: v.e }); shift.set(k, { s: v.s - o.s, e: v.e - o.e }); }
      if (mode === 'only') return w;
      for (const id of topoD) {
        if (!movable(id) || (fixed && fixed.has(id))) continue;
        const o = orig.get(id);
        const dur = durOver && durOver.has(id) ? durOver.get(id) : o.e - o.s + 1;
        const cur = { s: o.s, e: o.s + dur - 1 };
        let req = -Infinity, inh = null;
        for (const d of m.pred.get(id) || []) {
          const pid = d['Predecessor task ID'];
          const p = w.get(pid);
          if (!p || p.s == null || p.e == null) continue;
          req = Math.max(req, minStart(d, p, cur));
          const sh = shift.get(pid);
          if (sh) { const t = depType(d); const v = t === 'FS' || t === 'FF' ? sh.e : sh.s; inh = inh == null ? v : Math.max(inh, v); }
        }
        let s = mode === 'slide' && inh != null ? o.s + inh : o.s;
        if (req > s) s = req;
        w.set(id, { s, e: s + dur - 1 });
        shift.set(id, { s: s - o.s, e: s + dur - 1 - o.e });
      }
      return w;
    }

    const finishOf = w => { let f = null; for (const t of m.tasks) { const id = t['Task ID']; if (!leaf(id)) continue; const x = w.get(id); if (x.e != null) f = f == null ? x.e : Math.max(f, x.e); } return f; };
    const finishDate = w => { let f = null; for (const t of m.tasks) { const id = t['Task ID']; if (!leaf(id) || w.get(id).e == null) continue; const e = asDates(id, w).e; f = f == null ? e : Math.max(f, e); } return f; };
    const reqStart = (w, id) => {
      const o = orig.get(id);
      let req = -Infinity;
      for (const d of m.pred.get(id) || []) { const p = w.get(d['Predecessor task ID']); if (p && p.s != null && p.e != null) req = Math.max(req, minStart(d, p, o)); }
      return req;
    };

    // Milestone to report on: the first one affected, else the first milestone at all.
    const msIds = id => leaf(id) && isYes((m.byId.get(id) || {}).Milestone);
    const byDate = (a, b) => (orig.get(a).s ?? Infinity) - (orig.get(b).s ?? Infinity);
    const keyPool = [...seeds.keys(), ...topoD].filter(msIds).sort(byDate);
    const allMs = m.tasks.map(t => t['Task ID']).filter(msIds).sort(byDate);

    function pack(key, title, desc, w, extra) {
      const moved = new Set();
      const moves = [];
      for (const t of m.tasks) {
        const id = t['Task ID'];
        if (!leaf(id)) continue;
        const o = orig.get(id), n = w.get(id);
        if (o.s === n.s && o.e === n.e) continue;
        moved.add(id);
        const od = m.eff.get(id), nd = m.fromW(n);
        moves.push({ task: t, oldS: od.s, oldE: od.e, newS: nd.s, newE: nd.e, oldDur: o.s != null ? o.e - o.s + 1 : null, newDur: n.s != null ? n.e - n.s + 1 : null, seed: seeds.has(id) });
      }
      moves.sort((a, b) => (a.newS ?? 0) - (b.newS ?? 0));
      const kid = keyPool[0] || allMs[0] || null;
      const offIn = (a, b) => { let c = 0; if (a == null || b == null) return 0; for (let n = a; n <= b; n++) if (!cal.isWork(n)) c++; return c; };
      const sc = {
        key, title, desc, dates: new Map([...w.keys()].map(id => [id, asDates(id, w)])), moves,
        conflicts: brokenLinks(m, w, moved),
        milestone: kid ? { task: m.byId.get(kid), old: m.eff.get(kid).s, new: asDates(kid, w).s } : null,
        finish: { old: finishDate(orig), new: finishDate(w) },
        shortened: moves.filter(x => !x.seed && x.newDur < x.oldDur).length,
        weekendDelta: moves.reduce((a, x) => a + offIn(x.newS, x.newE) - offIn(x.oldS, x.oldE), 0),
        feasible: true, note: ''
      };
      return Object.assign(sc, extra || {});
    }

    const out = [];
    if (!D.size) return [pack('only', 'Move this task only', 'Nothing depends on it, so nothing else moves.', run('only'))];
    const slide = run('slide');
    const push = run('push');
    const sig = w => topoD.map(id => `${w.get(id).s},${w.get(id).e}`).join('|');
    out.push(pack('slide', 'Slide what follows', 'Every later task moves by the same amount and keeps its length.', slide));
    if (sig(push) !== sig(slide)) out.push(pack('push', 'Push only what’s needed', 'Later tasks move only as far as a dependency forces them. Spare time absorbs the rest.', push));

    // Hold: keep the first milestone that would otherwise move (or the finish date).
    const target = topoD.filter(id => msIds(id) && movable(id) && push.get(id).s > orig.get(id).s).sort(byDate)[0] || null;
    const oldFin = finishOf(orig);
    if (target || (finishOf(push) != null && oldFin != null && finishOf(push) > oldFin)) {
      let region;
      if (target) {
        const anc = new Set();
        const st = [target];
        while (st.length) { const x = st.pop(); for (const d of m.pred.get(x) || []) { const a = d['Predecessor task ID']; if (D.has(a) && !anc.has(a)) { anc.add(a); st.push(a); } } }
        region = [...anc];
      } else region = [...D];
      region = region.filter(id => movable(id) && !msIds(id) && (push.get(id).s !== orig.get(id).s || push.get(id).e !== orig.get(id).e));
      const fixed = target ? new Set([target]) : null;
      const ok = w => target ? reqStart(w, target) <= orig.get(target).s : finishOf(w) <= oldFin;
      const at = f => {
        const over = new Map(region.map(id => { const o = orig.get(id); return [id, Math.max(1, Math.round((o.e - o.s + 1) * f))]; }));
        return run('push', over, fixed);
      };
      const label = target ? `Hold ${name(target)}` : 'Hold the finish date';
      const what = target ? `${name(target)} stays on ${fromDnum(m.eff.get(target).s)}` : `The plan still finishes ${fromDnum(finishDate(orig))}`;
      const w0 = at(0);
      if (region.length && ok(w0)) {
        let lo = 0, hi = 1, best = w0;
        for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; const w = at(mid); if (ok(w)) { lo = mid; best = w; } else hi = mid; }
        out.push(pack('hold', label, `${what}. Tasks before it get shorter to make room.`, best));
      } else {
        const earliest = target ? cal.date(reqStart(w0, target)) : finishDate(w0);
        const how = target ? `Keeping ${name(target)} on ${fromDnum(m.eff.get(target).s)}` : `Keeping the ${fromDnum(finishDate(orig))} finish`;
        out.push(pack('hold', label, `${how} isn't possible, even with every task before it cut to 1 day.`, w0,
          { feasible: false, note: `Earliest possible: ${fromDnum(earliest)}` }));
      }
    }
    out.push(pack('only', 'Move this task only', 'Nothing else moves. Any link it breaks is flagged.', run('only')));
    return out;
  }

  // ---------- Quick commands ----------
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  // Read a date the way you'd type it. ref (day number) picks the nearest year.
  function parseLooseDate(str, ref, todayIso) {
    const s = String(str || '').trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1').replace(/,/g, ' ').replace(/\s+/g, ' ');
    const today = dnum(todayIso || todayISO());
    if (s === 'today') return today;
    if (s === 'tomorrow') return today + 1;
    let y = null, mo = null, d = null, x;
    if ((x = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) { y = +x[1]; mo = +x[2]; d = +x[3]; }
    else if ((x = /^([a-z]{3,})\.? (\d{1,2})(?: (\d{4}))?$/.exec(s))) { mo = MONTHS.indexOf(x[1].slice(0, 3)) + 1; d = +x[2]; y = x[3] ? +x[3] : null; }
    else if ((x = /^(\d{1,2}) ([a-z]{3,})\.?(?: (\d{4}))?$/.exec(s))) { mo = MONTHS.indexOf(x[2].slice(0, 3)) + 1; d = +x[1]; y = x[3] ? +x[3] : null; }
    else if ((x = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(s))) { mo = +x[1]; d = +x[2]; y = x[3] ? (+x[3] < 100 ? 2000 + +x[3] : +x[3]) : null; }
    else return null;
    if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null;
    const mk = yy => dnum(`${yy}-${pad(mo)}-${pad(d)}`);
    if (y != null) return mk(y);
    const base = ref != null ? ref : today;
    const yr = new Date(base * DAY).getUTCFullYear();
    return [yr - 1, yr, yr + 1].map(mk).sort((a, b) => Math.abs(a - base) - Math.abs(b - base))[0];
  }

  // Find a task in the plan by what you typed.
  function findTask(m, q) {
    const norm = s => String(s || '').toLowerCase().replace(/[“”"']/g, '').replace(/\s+/g, ' ').trim();
    const nq = norm(q);
    if (!nq) return { matches: [] };
    const all = m.order.map(o => o.t);
    const tiers = [
      all.filter(t => norm(t['Task name']) === nq || norm(t['Task ID']) === nq),
      all.filter(t => norm(t['Task name']).startsWith(nq)),
      all.filter(t => norm(t['Task name']).includes(nq)),
      all.filter(t => nq.split(' ').every(w => norm(t['Task name']).includes(w)))
    ];
    for (const tier of tiers) if (tier.length) return { matches: tier };
    return { matches: [] };
  }

  /* Turn a short command into seeds for scenarios(). Understands:
       Creative +3 · Key visual -1 · delay Build 2 days · pull in Review by 1
       Creative slips 3 days · Launch 2 days later · Launch → Dec 14 · move Launch to 14 Dec
       Key visual ends Dec 5 · Key visual starts Dec 6 · Email setup takes 2 days
     Returns { seeds, task, label } or { error, candidates }. */
  function parseCommand(m, text, todayIso) {
    let s = String(text || '').trim().replace(/\s+/g, ' ');
    if (!s) return { error: 'Type a change, like “Creative +3” or “Launch → Dec 14”.' };
    let sign = 0;
    const lead = /^(delay|push(?: back| out)?|slip|slide|move|shift|set|pull(?: in| forward)?|bring forward|advance)\s+/i.exec(s);
    if (lead) { const v = lead[1].toLowerCase(); if (/^(delay|push|slip)/.test(v)) sign = 1; else if (/^(pull|bring|advance)/.test(v)) sign = -1; s = s.slice(lead[0].length); }

    const resolve = q => {
      const r = findTask(m, q.replace(/\s+(by|to|on)$/i, '').trim());
      if (!r.matches.length) return { error: `No task matches “${q.trim()}”.` };
      if (r.matches.length > 1) {
        const exact = r.matches.filter(t => m.children.has(t['Task ID']));
        if (exact.length === 1 && r.matches.every(t => t === exact[0] || leavesOf(m, exact[0]['Task ID']).includes(t['Task ID']))) return { task: exact[0] };
        return { error: `“${q.trim()}” matches more than one task. Which one?`, candidates: r.matches.slice(0, 6), query: q.replace(/\s+(by|to|on)$/i, '').trim() };
      }
      return { task: r.matches[0] };
    };
    const nm = t => t['Task name'] || t['Task ID'];
    const dayWord = n => `${n} ${m.cal.all ? '' : 'working '}day${n === 1 ? '' : 's'}`;
    let x;

    // Duration: "X takes 4 days", "X duration 4", "X 4 days long"
    if ((x = /^(.+?)\s+(?:takes|duration|lasts|length)\s+(\d+)(?:\s*d(?:ays?)?)?$/i.exec(s)) || (x = /^(.+?)\s+(\d+)\s*d(?:ays?)?\s+long$/i.exec(s))) {
      const r = resolve(x[1]); if (r.error) return r;
      const id = r.task['Task ID'];
      if (m.children.has(id)) return { error: `“${nm(r.task)}” is a summary task. Set the length on one of its subtasks.` };
      const w0 = m.wk.get(id); const n = +x[2];
      if (w0.s == null) return { error: `“${nm(r.task)}” has no dates yet.` };
      if (n < 1) return { error: 'A task needs at least 1 day.' };
      return { seeds: new Map([[id, m.fromW({ s: w0.s, e: w0.s + n - 1 })]]), task: r.task, label: `${nm(r.task)} takes ${dayWord(n)}` };
    }
    // Start or end on a date: "X ends Dec 5", "X starts Dec 6"
    if ((x = /^(.+?)\s+(ends?|finish(?:es)?|starts?|begins?)\s+(?:on\s+)?(.+)$/i.exec(s))) {
      const r = resolve(x[1]);
      const isEnd = /^(end|finish)/i.test(x[2]);
      if (!r.error) {
        const id = r.task['Task ID'], e0 = m.eff.get(id);
        const dt = parseLooseDate(x[3], isEnd ? e0.e : e0.s, todayIso);
        if (dt != null) {
          if (e0.s == null) return { error: `“${nm(r.task)}” has no dates yet.` };
          if (!isEnd || m.children.has(id) || isYes(r.task.Milestone)) {
            const w0 = m.wk.get(id);
            const delta = isEnd ? m.cal.idx(m.cal.prev(dt)) - w0.e : m.cal.idx(m.cal.next(dt)) - w0.s;
            return { seeds: shiftSeeds(m, id, delta), task: r.task, label: `${nm(r.task)} ${isEnd ? 'ends' : 'starts'} ${fromDnum(dt)}` };
          }
          if (dt < e0.s) return { error: `That's before “${nm(r.task)}” starts (${fromDnum(e0.s)}).` };
          return { seeds: new Map([[id, { s: e0.s, e: dt }]]), task: r.task, label: `${nm(r.task)} ends ${fromDnum(dt)}` };
        }
      }
    }
    // Move to a date: "X → Dec 14", "X to Dec 14", "X: 2026-12-14", "X Dec 14"
    if ((x = /^(.+?)\s*(?:→|->|=>|:|\bto\b|\bon\b)\s*(.+)$/i.exec(s)) || (x = /^(.+?)\s+((?:[a-z]{3,}\.? \d{1,2}|\d{1,2} [a-z]{3,}|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2})(?:,? \d{4})?)$/i.exec(s))) {
      const r = resolve(x[1]);
      if (!r.error) {
        const id = r.task['Task ID'], e0 = m.eff.get(id);
        const dt = parseLooseDate(x[2], e0.s, todayIso);
        if (dt != null) {
          if (e0.s == null) return { error: `“${nm(r.task)}” has no dates yet.` };
          return { seeds: startSeeds(m, id, dt), task: r.task, label: `${nm(r.task)} → ${fromDnum(dt)}` };
        }
      } else if (parseLooseDate(x[2], null, todayIso) != null) return r;
    }
    // Shift by days: "X +3", "X -2d", "X slips 3 days", "X by 2", "X 2 days later/earlier"
    if ((x = /^(.+?)\s*(?:\b(slips?|slides?|moves?|by|later|earlier)\b\s*)?([+-]?)\s*(\d+)\s*(?:d|days?|wk|weeks?|w)?\s*(later|earlier|late|early)?$/i.exec(s))) {
      let n = +x[4];
      if (/w/i.test((s.match(/\d+\s*(wk|weeks?|w)\b/i) || [])[1] || '')) n *= m.cal.all ? 7 : 5;
      let sg = x[3] === '-' ? -1 : x[3] === '+' ? 1 : 0;
      if (!sg && /earl/i.test(x[5] || x[2] || '')) sg = -1;
      if (!sg && (/later|late/i.test(x[5] || '') || /slip|slide/i.test(x[2] || ''))) sg = 1;
      if (!sg) sg = sign;
      if (!sg) return { error: `Add + or − to say which way, like “${x[1].trim()} +${n}”.` };
      const r = resolve(x[1]); if (r.error) return r;
      const seeds = shiftSeeds(m, r.task['Task ID'], sg * n);
      if (!seeds.size) return { error: `“${nm(r.task)}” has nothing left to move (no dates, or already completed).` };
      return { seeds, task: r.task, label: `${nm(r.task)} ${sg > 0 ? '+' : '−'}${dayWord(n)}` };
    }
    return { error: 'I couldn’t read that as a schedule change.' };
  }

  /* One field changed in place (grid cell, board card, Gantt row, issue).
     Applies the same rules as the task panel: dates snap to working days,
     a new start keeps the length, the due date follows the end date when it
     was matching it, milestones are one day, and status and % complete keep
     each other in step. Returns { task, note } or { error }. */
  const EDIT_FIELDS = ['Task name', 'Bucket', 'Owner', 'Start date', 'End date', 'Due date', 'Status', '% complete', 'Priority'];
  function applyEdit(old, field, value, cal) {
    cal = cal || ALL_DAYS;
    if (!EDIT_FIELDS.includes(field)) return { error: `“${field}” can't be edited here.` };
    const t = Object.assign({}, old);
    const v = String(value ?? '').trim();
    const ms = isYes(t.Milestone);
    let note = '';
    const say = (n, to, what) => `${fromDnum(n)} is ${/weekend/i.test(cal.name(n)) ? 'a weekend' : cal.name(n)}, so the ${what} moved to ${fromDnum(to)}.`;
    const oldEnd = t['End date'] || '';
    if (field === 'Task name' && !v) return { error: 'Give the task a name.' };
    if (field === 'Start date' || field === 'End date') {
      const s0 = dnum(t['Start date']), e0 = dnum(t['End date']);
      const dur = s0 != null && e0 != null && e0 >= s0 ? Math.max(1, cal.count(s0, e0)) : null;
      if (v && dnum(v) == null) return { error: 'That isn’t a date.' };
      let n = v ? dnum(v) : null;
      if (field === 'Start date') {
        if (n != null && !cal.isWork(n)) { const to = cal.next(n); note = say(n, to, 'start'); n = to; }
        t['Start date'] = n == null ? '' : fromDnum(n);
        if (n != null) {
          if (ms) t['End date'] = t['Start date'];
          else if (dur != null) t['End date'] = fromDnum(cal.date(cal.idx(n) + dur - 1));
          else if (e0 != null && e0 < n) t['End date'] = t['Start date'];
        }
      } else {
        if (n != null && !cal.isWork(n)) { const to = cal.prev(n); note = say(n, to, 'end'); n = to; }
        t['End date'] = n == null ? '' : fromDnum(n);
        if (n != null) {
          if (ms) t['Start date'] = t['End date'];
          else if (s0 == null ? dur != null : n < s0) t['Start date'] = fromDnum(cal.date(cal.idx(n) - (dur || 1) + 1));
        }
      }
      // The due date follows the end date unless you've set a different one.
      if (t['End date'] !== oldEnd && (!t['Due date'] || t['Due date'] === oldEnd)) t['Due date'] = t['End date'];
    } else if (field === 'Due date') {
      if (v && dnum(v) == null) return { error: 'That isn’t a date.' };
      t['Due date'] = v ? fromDnum(dnum(v)) : '';
    } else if (field === 'Status' || field === '% complete') {
      let pct = field === '% complete' ? (v === '' ? 0 : Number(v)) : (t['% complete'] === '' || t['% complete'] == null ? 0 : Number(t['% complete']));
      if (!isFinite(pct)) return { error: 'Progress is a number from 0 to 100.' };
      pct = Math.max(0, Math.min(100, Math.round(pct)));
      let st = field === 'Status' ? (v || 'Not started') : (t.Status || 'Not started');
      if (field === 'Status') {
        if (st === 'Completed') pct = 100;
        else if (pct === 100 || st === 'Not started') pct = 0;   // reopening a finished task starts it again
      } else if (pct === 100) st = 'Completed';
      else if (pct > 0 && st === 'Not started') st = 'In progress';
      else if (st === 'Completed') st = 'In progress';
      t.Status = st; t['% complete'] = pct;
    } else {
      t[field] = v;
    }
    const s = dnum(t['Start date']), e = dnum(t['End date']);
    if (s != null && e != null && e < s) return { error: 'The end date is before the start date.' };
    t['Duration (days)'] = s != null && e != null ? cal.count(s, e) : '';
    return { task: t, note };
  }

  const api = {
    applyEdit, EDIT_FIELDS,
    DAY, pad, todayISO, nowStamp, parseDate, parseDateTime, dnum, fromDnum, isYes, isDone,
    TYPE_NAMES, depType, lagOf, minStart, model, proposals, createsCycle, issues, summary, arrowPath,
    isWeekend, weekendDays, leavesOf, shiftSeeds, startSeeds, scenarios, parseLooseDate, findTask, parseCommand,
    calendar, ALL_DAYS
  };
  root.PlannerCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
