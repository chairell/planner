/* Planner app: Google sign-in, Google Sheets sync and the views. */
(() => {
  'use strict';

  const C = window.PlannerCore;
  const CFG = window.PLANNER_CONFIG || {};
  const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
  const BASE = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(CFG.SPREADSHEET_ID || '')}`;
  const TABS = ['Plans', 'Tasks', 'Dependencies', 'Change log', 'Comments', 'People'];
  const OPTIONAL_TABS = ['Holidays'];   // read when present; the app offers to create it
  const HOLIDAY_HEADERS = ['Holiday ID', 'Date', 'Holiday', 'Type', 'Day off'];
  const HOLIDAY_TYPES = ['Regular holiday', 'Special non-working day', 'Special working day', 'Company day off', 'Local holiday'];
  const ID_FIELD = { Plans: 'Plan ID', Tasks: 'Task ID', Dependencies: 'Dependency ID', 'Change log': 'Change ID', Comments: 'Comment ID', People: 'Person ID', Holidays: 'Holiday ID' };
  const PREFIX = { Plans: 'P', Tasks: 'T', Dependencies: 'D', 'Change log': 'CH', Comments: 'CM', People: 'U', Holidays: 'H' };
  const DATE_FIELDS = new Set(['Start date', 'End date', 'Due date', 'Baseline start', 'Baseline end', 'Date created', 'Date']);
  const DATETIME_FIELDS = new Set(['Changed at', 'Date and time', 'Last updated']);
  const NUM_FIELDS = new Set(['% complete', 'Effort (hours)', 'Lag (days)', 'Duration (days)']);
  const STATUSES = ['Not started', 'In progress', 'Blocked', 'Completed'];
  const PRIORITIES = ['Urgent', 'Important', 'Medium', 'Low'];
  const PLAN_STATUSES = ['Active', 'On hold', 'Completed', 'Archived'];
  const ME = CFG.OWNER_NAME || 'Winston';
  const DAYMS = C.DAY;

  const S = {
    rows: {}, headers: {}, sheetIds: {}, loadedAt: 0,
    planId: null, view: 'grid', zoom: 'week', boardBy: 'Status', collapsed: new Set(), newParent: '',
    hideDone: false, showArchived: false, panelTask: null, m: null,
    cmd: '', cmdMsg: '', gpx: 12, cal: C.ALL_DAYS
  };

  // ---------- small helpers ----------
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const opt = (v, cur, label) => `<option value="${esc(v)}"${String(v) === String(cur ?? '') ? ' selected' : ''}>${esc(label ?? v)}</option>`;
  const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const colLetter = i => { let s = ''; i++; while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; };
  const newId = tab => `${PREFIX[tab]}-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

  function fmtDate(iso) {
    const n = C.dnum(iso);
    if (n == null) return iso || '—';
    const d = new Date(n * DAYMS);
    const o = { timeZone: 'UTC', day: 'numeric', month: 'short' };
    if (d.getUTCFullYear() !== new Date().getFullYear()) o.year = 'numeric';
    return d.toLocaleDateString('en-PH', o);
  }
  const fmtN = n => (n == null ? '—' : fmtDate(C.fromDnum(n)));

  function setStatus(t) { $('#status').textContent = t || ''; }
  let toastTimer;
  function toast(msg, bad) {
    const el = $('#toast');
    el.textContent = msg;
    el.className = 'toast' + (bad ? ' bad' : '');
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, bad ? 7000 : 3500);
  }

  // ---------- Google sign-in ----------
  // Google gives a browser app an access token that lasts about an hour and no
  // refresh token. To keep you signed in, the token is kept in this browser,
  // renewed on your next tap before it runs out, and if it does run out the app
  // asks you to reconnect in place instead of signing you out.
  const AUTH_KEY = 'planner.auth';
  const RENEW_BEFORE = 10 * 60 * 1000;
  let token = null, tokenExp = 0, tokenClient = null, pending = null, hint = '';
  let waiters = [];
  const store = {
    get() { try { return JSON.parse(localStorage.getItem(AUTH_KEY) || 'null'); } catch (_) { return null; } },
    set(v) { try { localStorage.setItem(AUTH_KEY, JSON.stringify(v)); } catch (_) { /* private mode */ } },
    clear() { try { localStorage.removeItem(AUTH_KEY); } catch (_) { /* ignore */ } }
  };
  (() => {
    const a = store.get();
    if (!a) return;
    hint = a.hint || '';
    if (a.token && a.exp > Date.now() + 5000) { token = a.token; tokenExp = a.exp; }
  })();
  const tokenValid = () => !!token && Date.now() < tokenExp;
  const persist = () => store.set({ token, exp: tokenExp, hint });

  function setSigninMsg(t) { $('#signin-msg').textContent = t; }
  function showSignin(msg) {
    $('#signin').hidden = false;
    $('#app').hidden = true;
    $('#panel').hidden = true;
    $('#reconnect').hidden = true;
    if (msg) setSigninMsg(msg);
    $('#signin-btn').textContent = hint ? `Continue as ${hint}` : 'Sign in with Google';
  }
  function showReconnect() {
    if ($('#app').hidden) return;
    const bar = $('#reconnect');
    // An open dialog blocks taps everywhere else, so show the bar inside it.
    const host = $('#dlg').open ? $('#dlg') : document.body;
    if (bar.parentNode !== host) host.appendChild(bar);
    bar.hidden = false;
    $('#reconnect-btn').disabled = !tokenClient;
  }
  $('#dlg').addEventListener('close', () => { const bar = $('#reconnect'); if (bar.parentNode !== document.body) document.body.appendChild(bar); });

  function gisReady() {
    if (!CFG.CLIENT_ID || CFG.CLIENT_ID.startsWith('YOUR_')) {
      setSigninMsg('Add your Google OAuth client ID to config.js first. The README explains how.');
      return;
    }
    if (!CFG.SPREADSHEET_ID) { setSigninMsg('Add your spreadsheet ID to config.js.'); return; }
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: CFG.CLIENT_ID,
      scope: SCOPE + ' openid email',
      login_hint: hint || undefined,
      callback: r => {
        const p = pending; pending = null;
        if (r.error) { if (p) p.rej(new Error(r.error_description || r.error)); return; }
        token = r.access_token;
        tokenExp = Date.now() + (Number(r.expires_in || 3600) - 120) * 1000;
        persist();
        $('#reconnect').hidden = true;
        const w = waiters; waiters = [];
        w.forEach(f => f(token));
        if (!hint) rememberAccount();
        if (p) p.res(token);
      },
      error_callback: e => {
        const p = pending; pending = null;
        const msg = e && e.type === 'popup_closed' ? 'The Google window was closed.'
          : e && e.type === 'popup_failed_to_open' ? 'Your browser blocked the Google window. Allow pop-ups for this site.'
          : (e && (e.message || e.type)) || 'Sign-in failed.';
        if (p) p.rej(new Error(msg));
      }
    });
    $('#signin-btn').disabled = false;
    $('#reconnect-btn').disabled = false;
  }
  async function rememberAccount() {
    try {
      const r = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: 'Bearer ' + token } });
      if (r.ok) { const j = await r.json(); if (j.email) { hint = j.email; persist(); } }
    } catch (_) { /* not needed to work */ }
  }
  function requestToken() {
    if (!tokenClient) return Promise.reject(new Error('Google sign-in is still loading. Try again in a moment.'));
    if (pending) return new Promise((res, rej) => { const p = pending; pending = { res: t => { p.res(t); res(t); }, rej: e => { p.rej(e); rej(e); } }; });
    return new Promise((res, rej) => {
      pending = { res, rej };
      const o = { prompt: '' };
      if (hint) { o.login_hint = hint; o.hint = hint; }
      tokenClient.requestAccessToken(o);
    });
  }
  // Resolves with a valid token, waiting for you to reconnect if it has run out.
  function ensureToken() {
    if (tokenValid()) return Promise.resolve(token);
    token = null;
    showReconnect();
    return new Promise(res => waiters.push(res));
  }

  async function api(url, opts = {}, retried) {
    const t = await ensureToken();
    const r = await fetch(url, Object.assign({}, opts, {
      headers: Object.assign({ Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, opts.headers || {})
    }));
    if (r.status === 401 && !retried) { token = null; tokenExp = 0; persist(); return api(url, opts, true); }
    if (!r.ok) {
      let msg = r.statusText;
      try { const j = await r.json(); msg = (j.error && j.error.message) || msg; } catch (_) { /* ignore */ }
      if (r.status === 403 || r.status === 404) msg = `Can't open the planner sheet with this Google account. (${msg})`;
      throw new Error(msg);
    }
    return r.status === 204 ? {} : r.json();
  }

  // Renew quietly on a tap shortly before the token runs out (browsers only let
  // the Google window open in response to a tap or click).
  document.addEventListener('click', e => {
    if (!tokenClient || pending || !token || $('#app').hidden) return;
    if (e.target.closest && e.target.closest('#signin-btn, #reconnect-btn')) return;
    if (tokenExp - Date.now() < RENEW_BEFORE) requestToken().catch(() => {});
  }, true);
  setInterval(() => { if (!$('#app').hidden && token && !tokenValid()) { token = null; showReconnect(); } }, 30000);

  // ---------- Sheets data layer ----------
  function fromCell(h, v) {
    if (DATE_FIELDS.has(h)) return C.parseDate(v);
    if (DATETIME_FIELDS.has(h)) return C.parseDateTime(v);
    if (NUM_FIELDS.has(h)) return v === '' || v == null ? '' : (isFinite(+v) ? +v : String(v));
    if (v == null) return '';
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    return String(v);
  }
  function toCell(h, v) {
    if (v == null) return '';
    if (NUM_FIELDS.has(h) && v !== '' && isFinite(+v)) return +v;
    return v;
  }
  const rowValues = (tab, o) => S.headers[tab].map(h => toCell(h, o[h]));

  async function loadAll() {
    setStatus('Loading…');
    const meta = await api(`${BASE}?fields=sheets.properties(sheetId,title)`);
    S.sheetIds = {};
    for (const s of meta.sheets || []) S.sheetIds[s.properties.title] = s.properties.sheetId;
    const missing = TABS.filter(t => !(t in S.sheetIds));
    if (missing.length) throw new Error(`The sheet is missing these tabs: ${missing.join(', ')}`);
    const tabs = TABS.concat(OPTIONAL_TABS.filter(t => t in S.sheetIds));
    S.rows.Holidays = [];
    const q = tabs.map(t => 'ranges=' + encodeURIComponent(`'${t}'!A1:Z`)).join('&');
    const res = await api(`${BASE}/values:batchGet?${q}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
    const fixes = {};
    res.valueRanges.forEach((vr, i) => {
      const tab = tabs[i];
      const vals = vr.values || [];
      const hdr = (vals[0] || []).map(h => String(h ?? '').trim());
      const idf = ID_FIELD[tab];
      if (!hdr.includes(idf)) throw new Error(`The ${tab} tab has no "${idf}" column.`);
      S.headers[tab] = hdr;
      const list = [];
      for (let r = 1; r < vals.length; r++) {
        const row = vals[r] || [];
        if (row.every(v => v === '' || v == null)) continue;
        const o = { _row: r + 1 };
        hdr.forEach((h, c) => { if (h) o[h] = fromCell(h, row[c]); });
        if (!o[idf]) { o[idf] = newId(tab); (fixes[tab] = fixes[tab] || []).push(o); }
        list.push(o);
      }
      S.rows[tab] = list;
    });
    S.cal = C.calendar(S.rows.Holidays);
    // Rows added by hand without an ID get one written back.
    for (const [tab, objs] of Object.entries(fixes)) {
      const col = colLetter(S.headers[tab].indexOf(ID_FIELD[tab]));
      await api(`${BASE}/values:batchUpdate`, {
        method: 'POST',
        body: JSON.stringify({ valueInputOption: 'RAW', data: objs.map(o => ({ range: `'${tab}'!${col}${o._row}`, values: [[o[ID_FIELD[tab]]]] })) })
      });
    }
    S.loadedAt = Date.now();
    setStatus('Synced ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  }

  async function appendRows(tab, objs) {
    if (!objs.length) return;
    const values = objs.map(o => rowValues(tab, o));
    await api(`${BASE}/values/${encodeURIComponent(`'${tab}'!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
      method: 'POST', body: JSON.stringify({ values })
    });
  }

  // Make sure each object still points at its own row (the sheet may have changed).
  async function verifyRows(tab, objs) {
    const idf = ID_FIELD[tab];
    const col = colLetter(S.headers[tab].indexOf(idf));
    const q = objs.map(o => 'ranges=' + encodeURIComponent(`'${tab}'!${col}${o._row}`)).join('&');
    const r = await api(`${BASE}/values:batchGet?${q}`);
    const bad = (r.valueRanges || []).some((vr, i) => String((vr.values && vr.values[0] && vr.values[0][0]) ?? '') !== String(objs[i][idf]));
    if (!bad) return;
    const ids = objs.map(o => o[idf]);
    await loadAll();
    ids.forEach((id, i) => {
      const fresh = S.rows[tab].find(x => x[idf] === id);
      if (!fresh) throw new Error('That row was removed in the sheet. Refresh and try again.');
      objs[i]._row = fresh._row;
    });
  }

  async function updateRows(tab, objs) {
    if (!objs.length) return;
    await verifyRows(tab, objs);
    await api(`${BASE}/values:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ valueInputOption: 'RAW', data: objs.map(o => ({ range: `'${tab}'!A${o._row}`, values: [rowValues(tab, o)] })) })
    });
  }

  async function deleteRows(tab, objs) {
    if (!objs.length) return;
    await verifyRows(tab, objs);
    const requests = [...objs].sort((a, b) => b._row - a._row).map(o => ({
      deleteDimension: { range: { sheetId: S.sheetIds[tab], dimension: 'ROWS', startIndex: o._row - 1, endIndex: o._row } }
    }));
    await api(`${BASE}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests }) });
  }

  // Run a write, then reload so the screen matches the sheet.
  async function save(fn, okMsg) {
    setStatus('Saving…');
    try {
      await fn();
      await loadAll();
      render();
      if (okMsg) toast(okMsg);
      return true;
    } catch (e) {
      setStatus('');
      if (e.message !== 'Session expired') toast(e.message, true);
      return false;
    }
  }

  const changeRow = (task, field, oldV, newV, reason) => ({
    'Change ID': newId('Change log'), 'Task ID': task['Task ID'], 'Field changed': field,
    'Old value': oldV || '', 'New value': newV || '', 'Changed at': C.nowStamp(),
    'Changed by': `${ME} (app)`, Reason: reason || ''
  });

  // ---------- routing ----------
  function readHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    S.planId = h.get('plan') || null;
    if (['grid', 'board', 'gantt', 'issues'].includes(h.get('view'))) S.view = h.get('view');
  }
  function writeHash() {
    const h = S.planId ? `#plan=${encodeURIComponent(S.planId)}&view=${S.view}` : '#';
    if (location.hash !== h && !(h === '#' && !location.hash)) history.replaceState(null, '', h);
  }

  const plan = () => S.rows.Plans.find(p => p['Plan ID'] === S.planId);
  const task = id => S.rows.Tasks.find(t => t['Task ID'] === id);
  const defaultOwner = () => { try { return localStorage.getItem('planner.defaultOwner') || ME; } catch (_) { return ME; } };
  const setDefaultOwner = n => { try { localStorage.setItem('planner.defaultOwner', n); } catch (_) { /* ignore */ } };
  const people = () => {
    const names = new Set(S.rows.People.map(p => p.Nickname).filter(Boolean));
    S.rows.Tasks.forEach(t => { if (t.Owner) names.add(t.Owner); });
    return [...names].sort();
  };

  // ---------- rendering ----------
  function render() {
    writeHash();
    if (S.planId && !plan()) S.planId = null;
    if (S.planId) renderPlan(); else renderHome();
    if (!$('#panel').hidden) {
      if (S.panelTask === 'new' || task(S.panelTask)) renderPanel(); else closePanel();
    }
  }

  function renderHome() {
    S.m = null;
    $('#crumb').textContent = '';
    const plans = S.rows.Plans.filter(p => S.showArchived || String(p.Status).toLowerCase() !== 'archived');
    const cards = plans.map(p => {
      const m = C.model(S.rows.Tasks, S.rows.Dependencies, p['Plan ID'], S.cal);
      const sm = C.summary(m);
      const hi = C.issues(m).filter(i => i.sev === 'high').length;
      return `<button class="plan-card" data-action="open-plan" data-id="${esc(p['Plan ID'])}">
        <div class="pc-top"><span class="pc-name">${esc(p['Plan name'] || 'Untitled plan')}</span><span class="chip s-${slug(p.Status || 'Active')}">${esc(p.Status || 'Active')}</span></div>
        <div class="pc-desc">${esc(p.Description || '')}</div>
        <div class="bar"><span style="width:${sm.pct.toFixed(0)}%"></span></div>
        <div class="pc-meta"><span>${sm.pct.toFixed(0)}% complete</span><span>${sm.done}/${sm.total} tasks</span>${sm.overdue ? `<span class="warn">${sm.overdue} overdue</span>` : ''}${hi ? `<span class="bad">${hi} issue${hi > 1 ? 's' : ''}</span>` : ''}</div>
        <div class="pc-dates">${esc(fmtDate(p['Start date']))} → ${esc(fmtDate(p['End date']))}</div>
      </button>`;
    }).join('');
    $('#main').innerHTML = `<div class="home">
      <div class="home-head"><h1>My plans</h1><div class="spacer"></div>
        <label class="check"><input type="checkbox" data-change="archived" ${S.showArchived ? 'checked' : ''}> Show archived</label>
        <button class="btn primary" data-action="new-plan">+ New plan</button></div>
      ${cards ? `<div class="plan-grid">${cards}</div>` : `<div class="empty"><p>No plans yet.</p><button class="btn primary" data-action="new-plan">Create your first plan</button></div>`}
    </div>
    <div class="mbar"><button class="btn primary big" data-action="new-plan">+ New plan</button><button class="btn" data-action="more">More</button></div>`;
  }

  function renderPlan() {
    const p = plan();
    const m = C.model(S.rows.Tasks, S.rows.Dependencies, p['Plan ID'], S.cal);
    S.m = m;
    const sm = C.summary(m);
    const iss = C.issues(m);
    const props = C.proposals(m);
    const targetEnd = C.dnum(p['End date']);
    const late = targetEnd != null && sm.finish != null && sm.finish > targetEnd;
    $('#crumb').innerHTML = `<span class="sep">›</span><strong>${esc(p['Plan name'] || 'Untitled plan')}</strong>`;
    const tabs = [['grid', 'Grid'], ['board', 'Board'], ['gantt', 'Gantt'], ['issues', 'Issues']].map(([k, l]) =>
      `<button class="tab${S.view === k ? ' on' : ''}" data-action="view" data-view="${k}">${l}${k === 'issues' && iss.length ? ` <b class="count">${iss.length}</b>` : ''}</button>`).join('');
    let body = '';
    if (S.view === 'board') body = viewBoard(m);
    else if (S.view === 'gantt') body = viewGantt(m);
    else if (S.view === 'issues') body = viewIssues(iss, m);
    else body = viewGrid(m, iss);
    $('#main').innerHTML = `<div class="plan">
      <div class="plan-head">
        <div><h1>${esc(p['Plan name'] || 'Untitled plan')} <span class="chip s-${slug(p.Status || 'Active')}">${esc(p.Status || 'Active')}</span></h1>
          ${p.Description ? `<p class="muted">${esc(p.Description)}</p>` : ''}</div>
        <div class="spacer"></div>
        <span class="desk-actions">
        <button class="btn primary" data-action="new-task">+ Add task</button>
        <button class="btn" data-action="check-schedule">Check schedule${props.length ? ` <b class="count warn">${props.length}</b>` : ''}</button>
        <button class="btn" data-action="baseline">Set baseline</button>
        <button class="btn" data-action="edit-plan">Edit plan</button></span>
      </div>
      <div class="metrics">
        <div class="metric"><span>Progress</span><b>${sm.pct.toFixed(0)}%</b><div class="bar"><span style="width:${sm.pct.toFixed(0)}%"></span></div></div>
        <div class="metric"><span>Tasks done</span><b>${sm.done} / ${sm.total}</b></div>
        <div class="metric${sm.overdue ? ' warn' : ''}"><span>Overdue</span><b>${sm.overdue}</b></div>
        <div class="metric${sm.slipped ? ' warn' : ''}"><span>Slipped vs baseline</span><b>${sm.slipped}</b></div>
        <div class="metric"><span>On critical path</span><b>${sm.critical}</b></div>
        <div class="metric${late ? ' bad' : ''}"><span>Forecast finish</span><b>${esc(fmtN(sm.finish))}</b>${targetEnd != null ? `<small>Target ${esc(fmtN(targetEnd))}</small>` : ''}</div>
      </div>
      <form class="cmd" id="cmd-form" autocomplete="off">
        <input id="cmd" name="cmd" value="${esc(S.cmd)}" placeholder="What changed? e.g. Creative +3 · Launch → Dec 14 · Key visual ends Dec 5" enterkeyhint="go" aria-label="Schedule change or question">
        <button class="btn primary" value="preview" title="Compare scenarios for this change">Compare</button>
        <button class="btn" value="claude" title="Open Claude with this request and the plan's details">✦ Ask Claude</button>
      </form>
      ${S.cmdMsg ? `<div class="cmd-msg">${S.cmdMsg}</div>` : ''}
      <nav class="tabs">${tabs}</nav>
      <section class="view">${body}</section>
    </div>
    <div class="mbar"><button class="btn primary big" data-action="new-task">+ Add task</button>
      <button class="btn" data-action="check-schedule">Schedule${props.length ? ` <b class="count warn">${props.length}</b>` : ''}</button>
      <button class="btn" data-action="more">More</button></div>`;
  }

  function issueCounts(iss) {
    const c = new Map();
    for (const i of iss) if (i.task) { const id = i.task['Task ID']; const x = c.get(id) || { n: 0, sev: 'low', msgs: [] }; x.n++; x.msgs.push(i.msg); if (i.sev === 'high' || (i.sev === 'medium' && x.sev === 'low')) x.sev = i.sev; c.set(id, x); }
    return c;
  }

  // Rows to show, skipping the subtasks of collapsed parents.
  function visibleRows(m) {
    const hidden = t => {
      let p = t['Parent task ID'], guard = 0;
      while (p && m.byId.has(p) && guard++ < 50) { if (S.collapsed.has(p)) return true; p = m.byId.get(p)['Parent task ID']; }
      return false;
    };
    return m.order.filter(({ t }) => !hidden(t));
  }
  const chevron = (m, id) => m.children.has(id)
    ? `<button class="chev" data-action="toggle" data-id="${esc(id)}" title="${S.collapsed.has(id) ? 'Expand' : 'Collapse'}">${S.collapsed.has(id) ? '▸' : '▾'}</button>`
    : '<span class="chev-sp"></span>';

  function viewGrid(m, iss) {
    const counts = issueCounts(iss);
    const rows = visibleRows(m).filter(({ t }) => !S.hideDone || !C.isDone(t)).map(({ t, depth }) => {
      const id = t['Task ID'];
      const x = m.eff.get(id);
      const isSum = m.children.has(id);
      const ms = C.isYes(t.Milestone);
      const ic = counts.get(id);
      return `<tr data-action="open-task" data-id="${esc(id)}" data-name="${esc(String(t['Task name'] || '').toLowerCase())}" class="${isSum ? 'sum' : ''}${m.critical.has(id) ? ' crit' : ''}">
        <td class="name" style="padding-left:${6 + depth * 20}px"><div class="name-cell">${chevron(m, id)}${ms ? '<span class="dia">◆</span> ' : ''}${ed(id, 'Task name', esc(t['Task name']), 'grow')}${openBtn(id)}</div></td>
        <td>${ed(id, 'Bucket', esc(t.Bucket))}</td><td>${ed(id, 'Owner', esc(t.Owner))}</td>
        ${isSum ? `<td>${esc(fmtN(x.s))}</td><td>${esc(fmtN(x.e))}</td>`
          : `<td>${ed(id, 'Start date', x.s == null ? '' : esc(fmtN(x.s)))}</td><td>${ed(id, 'End date', x.e == null ? '' : esc(fmtN(x.e)))}</td>`}
        <td>${ed(id, 'Due date', t['Due date'] ? esc(fmtDate(t['Due date'])) : '')}</td>
        <td>${isSum ? '' : ed(id, 'Status', `<span class="chip s-${slug(t.Status || 'Not started')}">${esc(t.Status || 'Not started')}</span>`)}</td>
        <td>${isSum ? `<div class="bar sm"><span style="width:${x.pct.toFixed(0)}%"></span></div>`
          : ed(id, '% complete', `<span class="pct"><span class="bar sm"><span style="width:${x.pct.toFixed(0)}%"></span></span><small>${x.pct.toFixed(0)}%</small></span>`)}</td>
        <td>${isSum ? '' : ed(id, 'Priority', `<span class="pri p-${slug(t.Priority)}">${esc(t.Priority)}</span>`)}</td>
        <td class="row-end">${ic ? `<span class="flag ${ic.sev}" title="${esc(ic.msgs.join('\n'))}">${ic.n}</span>` : ''}
          <span class="row-tools"><button class="icon" data-action="outdent" data-id="${esc(id)}" title="Outdent">⇤</button><button class="icon" data-action="indent" data-id="${esc(id)}" title="Indent under the task above">⇥</button><button class="icon" data-action="add-subtask" data-id="${esc(id)}" title="Add subtask">＋</button></span></td>
      </tr>`;
    }).join('');
    return `<div class="toolbar">
        <input type="search" placeholder="Search tasks" data-input="search" class="search">
        <label class="check"><input type="checkbox" data-change="hidedone" ${S.hideDone ? 'checked' : ''}> Hide completed</label>
        <span class="muted small">Click any cell to edit it. ⤢ opens the full task.</span>
      </div>
      ${rows ? `<div class="table-wrap"><table class="grid"><thead><tr><th>Task</th><th>Bucket</th><th>Owner</th><th>Start</th><th>End</th><th>Due</th><th>Status</th><th>Progress</th><th>Priority</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : `<div class="empty"><p>No tasks yet.</p><button class="btn primary" data-action="new-task">Add the first task</button></div>`}`;
  }

  function viewBoard(m) {
    const by = S.boardBy;
    const leaves = m.order.map(o => o.t).filter(t => !m.children.has(t['Task ID']));
    const keyOf = t => by === 'Status' ? (t.Status || 'Not started') : String(t[by] || '');
    let keys = by === 'Status' ? STATUSES.slice() : by === 'Priority' ? PRIORITIES.slice() : [...new Set(leaves.map(keyOf).filter(Boolean))].sort();
    leaves.forEach(t => { const k = keyOf(t); if (!keys.includes(k)) keys.push(k); });
    if (!keys.length) keys = [''];
    const cols = keys.map(k => {
      const cards = leaves.filter(t => keyOf(t) === k).map(t => {
        const x = m.eff.get(t['Task ID']);
        const id = t['Task ID'];
        return `<div class="card${m.critical.has(id) ? ' crit' : ''}" draggable="true" data-drag="${esc(id)}" data-action="open-task" data-id="${esc(id)}">
          <div class="card-name">${C.isYes(t.Milestone) ? '<span class="dia">◆</span> ' : ''}${ed(id, 'Task name', esc(t['Task name']), 'grow')}${openBtn(id)}</div>
          ${ed(id, '% complete', `<span class="pct"><span class="bar sm"><span style="width:${x.pct.toFixed(0)}%"></span></span><small>${x.pct.toFixed(0)}%</small></span>`, 'block')}
          <div class="card-meta">${by !== 'Owner' ? `<span>👤 ${ed(id, 'Owner', esc(t.Owner))}</span>` : ''}<span>${ed(id, 'Start date', t['Start date'] ? esc(fmtDate(t['Start date'])) : '')} → ${ed(id, 'End date', t['End date'] ? esc(fmtDate(t['End date'])) : '')}</span>${by !== 'Priority' ? ed(id, 'Priority', `<span class="pri p-${slug(t.Priority)}">${esc(t.Priority || 'Medium')}</span>`) : ''}${by !== 'Status' ? ed(id, 'Status', `<span class="chip s-${slug(t.Status || 'Not started')}">${esc(t.Status || 'Not started')}</span>`) : ''}${by !== 'Bucket' ? ed(id, 'Bucket', esc(t.Bucket)) : ''}</div>
        </div>`;
      }).join('');
      return `<div class="col" data-drop="${esc(k)}"><div class="col-head">${esc(k || '(none)')}<span>${leaves.filter(t => keyOf(t) === k).length}</span></div>${cards}</div>`;
    }).join('');
    return `<div class="toolbar"><span class="muted">Group by</span>
      <select data-change="boardby">${['Status', 'Bucket', 'Owner', 'Priority'].map(o => opt(o, by)).join('')}</select>
      <span class="muted small">Drag cards between columns to update them. Click a name, date or other detail to edit it in place.</span></div>
      <div class="board">${cols}</div>`;
  }

  function viewGantt(m) {
    const rows = visibleRows(m);
    if (!rows.length) return `<div class="empty"><p>No tasks yet.</p><button class="btn primary" data-action="new-task">Add the first task</button></div>`;
    const RH = 34, HEAD = 46;
    const px = { day: 30, week: 12, month: 4 }[S.zoom];
    S.gpx = px;
    let min = Infinity, max = -Infinity;
    for (const { t } of rows) {
      const x = m.eff.get(t['Task ID']);
      for (const v of [x.s, x.e, C.dnum(t['Baseline start']), C.dnum(t['Baseline end']), C.dnum(t['Due date'])]) {
        if (v != null) { min = Math.min(min, v); max = Math.max(max, v); }
      }
    }
    const today = C.dnum(C.todayISO());
    if (!isFinite(min)) { min = today; max = today + 30; }
    min -= 4; max += 10;
    if (S.zoom !== 'day') { const dow = new Date(min * DAYMS).getUTCDay(); min -= (dow + 6) % 7; }
    const W = (max - min + 1) * px;
    const H = HEAD + rows.length * RH;
    const X = n => (n - min) * px;
    const idx = new Map(rows.map(({ t }, i) => [t['Task ID'], i]));
    let g = '';

    // header + grid
    for (let n = min; n <= max; n++) {
      const d = new Date(n * DAYMS);
      const dom = d.getUTCDate(), dow = d.getUTCDay();
      if (dom === 1 || n === min) g += `<text x="${X(n) + 4}" y="16" class="g-month">${esc(d.toLocaleDateString('en-PH', { timeZone: 'UTC', month: 'short', year: 'numeric' }))}</text><line x1="${X(n)}" y1="0" x2="${X(n)}" y2="${H}" class="g-mline"/>`;
      if (S.zoom !== 'month' && !S.cal.isWork(n)) {
        const hol = S.cal.holidays.has(n);
        g += `<rect x="${X(n)}" y="${HEAD}" width="${px}" height="${H - HEAD}" class="g-wkend${hol ? ' g-hol' : ''}"><title>${esc(fmtN(n))}: ${esc(S.cal.name(n))}</title></rect>`;
      }
      if (S.zoom === 'day') {
        g += `<text x="${X(n) + px / 2}" y="38" class="g-day" text-anchor="middle">${dom}</text>`;
      } else if (S.zoom === 'week' && dow === 1) {
        g += `<line x1="${X(n)}" y1="${HEAD - 14}" x2="${X(n)}" y2="${H}" class="g-wline"/><text x="${X(n) + 3}" y="38" class="g-day">${dom}</text>`;
      }
    }
    g += `<line x1="0" y1="${HEAD}" x2="${W}" y2="${HEAD}" class="g-mline"/>`;
    rows.forEach((_, i) => { if (i % 2) g += `<rect x="0" y="${HEAD + i * RH}" width="${W}" height="${RH}" class="g-alt"/>`; });
    if (today >= min && today <= max) g += `<line x1="${X(today) + px / 2}" y1="${HEAD - 6}" x2="${X(today) + px / 2}" y2="${H}" class="g-today"/>`;

    // dependency arrows (drawn under the bars)
    let arrows = '';
    for (const d of m.deps) {
      const a = d['Predecessor task ID'], b = d['Successor task ID'];
      const pa = m.eff.get(a), pb = m.eff.get(b);
      if (a === b || pa.s == null || pb.s == null || !idx.has(a) || !idx.has(b)) continue;
      const ya = HEAD + idx.get(a) * RH + RH / 2, yb = HEAD + idx.get(b) * RH + RH / 2;
      const type = C.depType(d);
      const fromEnd = type === 'FS' || type === 'FF';
      const toStart = type === 'FS' || type === 'SS';
      const x1 = fromEnd ? X(pa.e + 1) : X(pa.s);
      const x2 = toStart ? X(pb.s) : X(pb.e + 1);
      const bad = pb.s < C.minStart(d, pa, pb);
      const pd = C.arrowPath(x1, ya, fromEnd ? 1 : -1, x2, yb, toStart ? 1 : -1, RH);
      arrows += `<path d="${pd}" class="g-arrow${bad ? ' bad' : ''}" marker-end="url(#${bad ? 'ahb' : 'ah'})"/>
        <path d="${pd}" class="g-arrow-hit" data-action="edit-dep" data-id="${esc(d['Dependency ID'])}"><title>${esc(C.TYPE_NAMES[type])}${C.lagOf(d) ? `, lag ${C.lagOf(d)}d` : ''}. Tap to edit or remove.</title></path>`;
    }

    // bars
    let bars = '';
    rows.forEach(({ t }, i) => {
      const id = t['Task ID'];
      const x = m.eff.get(id);
      const y = HEAD + i * RH;
      const tip = `${t['Task name'] || ''}\n${fmtN(x.s)} → ${fmtN(x.e)}${t.Owner ? `\nOwner: ${t.Owner}` : ''}\n${x.pct.toFixed(0)}% complete`;
      const bs = C.dnum(t['Baseline start']), be = C.dnum(t['Baseline end']);
      if (bs != null && be != null && !m.children.has(id) && (bs !== x.s || be !== x.e)) {
        bars += `<rect x="${X(bs)}" y="${y + 25}" width="${Math.max(px, (be - bs + 1) * px)}" height="4" rx="2" class="g-base"><title>Baseline ${esc(fmtN(bs))} → ${esc(fmtN(be))}</title></rect>`;
      }
      const due = C.dnum(t['Due date']);
      if (due != null) bars += `<path d="M${X(due + 1)},${y + 5}l-4,-4h8z" class="g-due"><title>Due ${esc(fmtN(due))}</title></path>`;
      if (x.s == null) return;
      const bx = X(x.s), bw = Math.max(px, (x.e - x.s + 1) * px);
      const crit = m.critical.has(id);
      const cls = C.isDone(t) ? 'done' : crit ? 'crit' : '';
      const cy = y + RH / 2;
      let hs = bx, he = bx + bw;
      if (C.isYes(t.Milestone)) {
        const cx = bx + px / 2;
        hs = cx - 13; he = cx + 13;
        bars += `<path d="M${cx},${cy - 8}L${cx + 8},${cy}L${cx},${cy + 8}L${cx - 8},${cy}Z" class="g-ms ${cls}" data-action="open-task" data-id="${esc(id)}" data-link="${esc(id)}"><title>${esc(tip)}</title></path>`;
      } else if (m.children.has(id)) {
        bars += `<path d="M${bx},${y + 10}h${bw}v10l-5,-4h${-(bw - 10)}l-5,4z" class="g-sum" data-action="open-task" data-id="${esc(id)}"><title>${esc(tip)}</title></path>`;
      } else {
        bars += `<g data-action="open-task" data-id="${esc(id)}" data-link="${esc(id)}" class="g-task ${cls}"><title>${esc(tip)}</title>
          <rect x="${bx}" y="${y + 7}" width="${bw}" height="18" rx="4" class="g-bar"/>
          <rect x="${bx}" y="${y + 7}" width="${bw * x.pct / 100}" height="18" rx="4" class="g-prog"/></g>`;
      }
      if (t.Owner) bars += `<text x="${he + 12}" y="${y + 21}" class="g-label">${esc(t.Owner)}</text>`;
      // Link handles: drag from one of these dots to another bar to add a dependency.
      if (!m.children.has(id)) {
        for (const [side, hx] of [['start', hs], ['end', he]]) {
          // The touch target sits outside the bar so the bar itself stays draggable.
          const hx0 = side === 'start' ? hx - 18 : hx - 3;
          bars += `<g class="g-handle" data-handle="${side}" data-id="${esc(id)}"><rect x="${hx0}" y="${cy - 13}" width="21" height="26" class="g-hhit"/><circle cx="${hx}" cy="${cy}" r="4.5" class="g-hdot"/><title>Drag to another task to link from its ${side}</title></g>`;
        }
      }
    });

    const left = rows.map(({ t, depth }) => {
      const id = t['Task ID'], x = m.eff.get(id), leaf = !m.children.has(id);
      return `<div class="g-row${leaf ? '' : ' sum'}${m.critical.has(id) ? ' crit' : ''}" style="padding-left:${4 + depth * 16}px" data-action="open-task" data-id="${esc(id)}" title="${esc(t['Task name'])}">${chevron(m, id)}${C.isYes(t.Milestone) ? '◆ ' : ''}${ed(id, 'Task name', esc(t['Task name']), 'grow')}${openBtn(id)}
        <span class="g-dates">${leaf ? `${ed(id, 'Start date', x.s == null ? '' : esc(fmtN(x.s)))}${C.isYes(t.Milestone) ? '<span class="ie-sp"></span>' : ed(id, 'End date', x.e == null ? '' : esc(fmtN(x.e)))}` : `<span>${esc(fmtN(x.s))}</span><span>${esc(fmtN(x.e))}</span>`}</span></div>`;
    }).join('');

    return `<div class="toolbar"><span class="muted">Zoom</span>
        ${['day', 'week', 'month'].map(z => `<button class="btn sm${S.zoom === z ? ' on' : ''}" data-action="zoom" data-zoom="${z}">${z[0].toUpperCase() + z.slice(1)}</button>`).join('')}
        <span class="muted small hint">Drag a bar to move it and compare scenarios (on a phone, press and hold first). Drag from a dot onto another bar to link them. Tap an arrow to edit or remove it. Click a name or date on the left to edit it.</span>
        <span class="legend"><i class="lg-bar"></i>Task <i class="lg-crit"></i>Critical path <i class="lg-base"></i>Baseline <i class="lg-due"></i>Due date <i class="lg-today"></i>Today <i class="lg-wk"></i>Weekend <i class="lg-hol"></i>Holiday</span></div>
      <div class="gantt"><div class="g-left"><div class="g-lhead" style="height:${HEAD}px"><span class="grow">Task</span><span class="g-dates"><span>Start</span><span>End</span></span></div>${left}</div>
        <svg class="g-chart" id="g-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
          <defs><marker id="ah" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L8,4L0,8z" class="g-ahead"/></marker>
          <marker id="ahb" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L8,4L0,8z" class="g-ahead bad"/></marker></defs>
          ${g}${arrows}${bars}</svg></div>`;
  }

  function viewIssues(iss, m) {
    if (!iss.length) return `<div class="empty ok"><p>✓ No problems found. Dependencies, dates and owners all check out.</p></div>`;
    const label = { high: 'Needs attention', medium: 'Worth checking', low: 'Minor' };
    return ['high', 'medium', 'low'].map(sev => {
      const list = iss.filter(i => i.sev === sev);
      if (!list.length) return '';
      return `<h3 class="iss-h ${sev}">${label[sev]} <span>${list.length}</span></h3><ul class="issues">${list.map(i => {
        if (!i.task) return `<li class="${sev}"><b>Plan</b><span>${esc(i.msg)}</span></li>`;
        const t = i.task, id = t['Task ID'], leaf = !m || !m.children.has(id);
        const f = (k, field, val) => `<span class="iss-f"><span class="muted">${k}</span> ${ed(id, field, val)}</span>`;
        return `<li class="${sev}" data-action="open-task" data-id="${esc(id)}"><div class="iss-top">${ed(id, 'Task name', `<b>${esc(t['Task name'])}</b>`, 'grow')}${openBtn(id)}</div><span class="iss-msg">${esc(i.msg)}</span>
          <div class="iss-fields">${f('Owner', 'Owner', esc(t.Owner))}${leaf ? `${f('Start', 'Start date', t['Start date'] ? esc(fmtDate(t['Start date'])) : '')}${C.isYes(t.Milestone) ? '' : f('End', 'End date', t['End date'] ? esc(fmtDate(t['End date'])) : '')}` : ''}${f('Due', 'Due date', t['Due date'] ? esc(fmtDate(t['Due date'])) : '')}${leaf ? f('Status', 'Status', esc(t.Status || 'Not started')) : ''}</div></li>`;
      }).join('')}</ul>`;
    }).join('');
  }

  // ---------- task panel ----------
  function openPanel(id) { S.panelTask = id; S.freshPanel = true; $('#panel').hidden = false; renderPanel(); }
  function closePanel() { S.panelTask = null; $('#panel').hidden = true; $('#panel').innerHTML = ''; }

  function descendants(m, id) {
    const out = new Set();
    const stack = [id];
    while (stack.length) { const x = stack.pop(); for (const c of m.children.get(x) || []) if (!out.has(c['Task ID'])) { out.add(c['Task ID']); stack.push(c['Task ID']); } }
    return out;
  }

  function ownerOptions(cur) {
    const def = defaultOwner();
    const names = people();
    if (def && !names.includes(def)) names.unshift(def);
    if (cur && !names.includes(cur)) names.push(cur);
    return `<option value="">(no owner)</option>${names.map(n => opt(n, cur || '', n === def ? `${n} (default)` : n)).join('')}<option value="__new">+ Add someone new…</option>`;
  }

  function renderPanel() {
    const prev = $('#task-form');
    const keep = prev && prev.dataset.for === String(S.panelTask) && !S.freshPanel
      ? $$('[name]', prev).map(el => [el.name, el.type === 'checkbox' ? el.checked : el.value]) : null;
    S.freshPanel = false;
    const m = S.m || C.model(S.rows.Tasks, S.rows.Dependencies, S.planId, S.cal);
    const isNew = S.panelTask === 'new';
    const t = isNew ? { Status: 'Not started', Priority: 'Medium', '% complete': 0, 'Parent task ID': S.newParent || '' } : task(S.panelTask);
    const id = t['Task ID'];
    const isSum = !isNew && m.children.has(id);
    const blocked = isNew ? new Set() : descendants(m, id);
    const parents = m.order.map(o => o.t).filter(x => x['Task ID'] !== id && !blocked.has(x['Task ID']));
    const buckets = [...new Set(m.tasks.map(x => x.Bucket).filter(Boolean))].sort();

    let depHtml = '', comHtml = '', histHtml = '';
    if (!isNew) {
      const preds = m.pred.get(id) || [];
      const succs = m.succ.get(id) || [];
      const existing = new Set(preds.map(d => d['Predecessor task ID']));
      const choices = m.order.map(o => o.t).filter(x => x['Task ID'] !== id && !existing.has(x['Task ID']));
      depHtml = `<section class="p-sec"><h3>Depends on</h3>
        ${preds.length ? `<ul class="deps">${preds.map(d => {
          const p = task(d['Predecessor task ID']);
          return `<li><span class="dep-name">${esc(p ? p['Task name'] : d['Predecessor task ID'])}</span>
            <select data-dep="${esc(d['Dependency ID'])}" data-depfield="Type (FS/SS/FF/SF)">${Object.entries(C.TYPE_NAMES).map(([k, v]) => opt(k, C.depType(d), v)).join('')}</select>
            <input type="number" step="1" value="${esc(C.lagOf(d))}" data-dep="${esc(d['Dependency ID'])}" data-depfield="Lag (days)" title="Lag in days (negative = lead)" class="lag">
            <button class="icon" data-action="del-dep" data-id="${esc(d['Dependency ID'])}" title="Remove">✕</button></li>`;
        }).join('')}</ul>` : '<p class="muted small">No predecessors.</p>'}
        ${choices.length ? `<div class="dep-add"><select id="dep-pred"><option value="">Add a predecessor…</option>${choices.map(x => opt(x['Task ID'], '', x['Task name'] || x['Task ID'])).join('')}</select>
          <select id="dep-type">${Object.entries(C.TYPE_NAMES).map(([k, v]) => opt(k, 'FS', v)).join('')}</select>
          <input id="dep-lag" type="number" step="1" value="0" class="lag" title="Lag in days">
          <button class="btn sm" data-action="add-dep">Add</button></div>` : ''}
        ${succs.length ? `<p class="muted small">Needed by: ${succs.map(d => esc((task(d['Successor task ID']) || {})['Task name'] || d['Successor task ID'])).join(', ')}</p>` : ''}
      </section>`;

      const comments = S.rows.Comments.filter(c => c['Task ID'] === id).sort((a, b) => String(b['Date and time']).localeCompare(String(a['Date and time'])));
      comHtml = `<section class="p-sec"><h3>Updates & comments</h3>
        <div class="com-add"><textarea id="com-text" rows="2" placeholder="Post an update"></textarea><button class="btn sm primary" data-action="add-comment">Post</button></div>
        ${comments.length ? `<ul class="comments">${comments.map(c => `<li><div class="com-meta"><b>${esc(c.Author)}</b> · ${esc(c['Date and time'])}</div><div class="com-body">${esc(c.Comment)}</div></li>`).join('')}</ul>` : '<p class="muted small">No updates yet.</p>'}
      </section>`;

      const hist = S.rows['Change log'].filter(c => c['Task ID'] === id).sort((a, b) => String(b['Changed at']).localeCompare(String(a['Changed at'])));
      histHtml = `<section class="p-sec"><h3>Schedule history</h3>
        ${hist.length ? `<ul class="hist">${hist.map(h => `<li><div><b>${esc(h['Field changed'])}</b>: ${esc(fmtDate(h['Old value']) === '—' ? '(blank)' : fmtDate(h['Old value']))} → ${esc(fmtDate(h['New value']) === '—' ? '(blank)' : fmtDate(h['New value']))}</div>
          <div class="muted small">${esc(h['Changed at'])} · ${esc(h['Changed by'])}${h.Reason ? ` · ${esc(h.Reason)}` : ''}</div></li>`).join('')}</ul>` : '<p class="muted small">Dates haven\'t moved yet.</p>'}
        ${t['Baseline start'] || t['Baseline end'] ? `<p class="muted small">Baseline: ${esc(fmtDate(t['Baseline start']))} → ${esc(fmtDate(t['Baseline end']))}</p>` : ''}
      </section>`;
    }

    $('#panel').innerHTML = `<div class="p-head"><h2>${isNew ? (t['Parent task ID'] && task(t['Parent task ID']) ? `New subtask of “${esc(task(t['Parent task ID'])['Task name'])}”` : 'New task') : 'Task'}</h2><button class="icon" data-action="close-panel" title="Close">✕</button></div>
      <form id="task-form" class="p-body" autocomplete="off" data-for="${esc(S.panelTask)}">
        <label class="fld"><span>Task name</span><input name="name" required value="${esc(t['Task name'])}"></label>
        <div class="row2"><label class="fld"><span>Bucket</span><input name="bucket" list="dl-buckets" value="${esc(t.Bucket)}"></label>
          <label class="fld"><span>Owner</span><div class="owner-row"><select name="owner" id="owner-sel">${ownerOptions(isNew ? defaultOwner() : t.Owner)}</select>
            <button type="button" class="icon" data-action="people" title="Manage people">⚙</button></div>
            <input name="owner_new" id="owner-new" placeholder="First-name nickname" hidden></label></div>
        <datalist id="dl-buckets">${buckets.map(b => `<option value="${esc(b)}">`).join('')}</datalist>
        ${isSum ? `<p class="muted small">Summary task: dates and progress roll up from its subtasks (${esc(fmtN(m.eff.get(id).s))} → ${esc(fmtN(m.eff.get(id).e))}).</p>` : ''}
        <div class="row4"><label class="fld"><span>Start</span><input type="date" name="start" value="${esc(t['Start date'])}"></label>
          <label class="fld"><span>Duration (working days)</span><input type="number" name="dur" min="1" step="1" inputmode="numeric"></label>
          <label class="fld"><span>End</span><input type="date" name="end" value="${esc(t['End date'])}"></label>
          <label class="fld"><span>Due</span><input type="date" name="due" value="${esc(t['Due date'])}"></label></div>
        <p class="muted small fld-hint" id="date-hint">Change the start or the duration and the end follows. Change the end and the duration updates. Weekends and holidays don't count.</p>
        <div class="row3"><label class="fld"><span>Status</span><select name="status">${STATUSES.map(s => opt(s, t.Status || 'Not started')).join('')}</select></label>
          <label class="fld"><span>% complete</span><input type="number" name="pct" min="0" max="100" step="5" value="${esc(t['% complete'] === '' ? 0 : t['% complete'])}"></label>
          <label class="fld"><span>Priority</span><select name="priority">${PRIORITIES.map(s => opt(s, t.Priority || 'Medium')).join('')}</select></label></div>
        <div class="row3"><label class="fld"><span>Parent task</span><select name="parent"><option value="">(none)</option>${parents.map(x => opt(x['Task ID'], t['Parent task ID'], x['Task name'] || x['Task ID'])).join('')}</select></label>
          <label class="fld"><span>Effort (hours)</span><input type="number" name="effort" min="0" step="0.5" value="${esc(t['Effort (hours)'])}"></label>
          <label class="check fld-check"><input type="checkbox" name="milestone" ${C.isYes(t.Milestone) ? 'checked' : ''}> Milestone</label></div>
        <label class="fld"><span>Notes</span><textarea name="notes" rows="3">${esc(t.Notes)}</textarea></label>
        ${isNew ? '' : `<label class="fld"><span>Reason, if you changed any dates</span><input name="reason" placeholder="e.g. Vendor demo moved"></label>
          <label class="check"><input type="checkbox" name="rebaseline"> Make these dates the new baseline</label>`}
        <div class="p-actions"><button class="btn primary" type="submit">${isNew ? 'Create task' : 'Save changes'}</button>
          ${isNew ? '' : '<button class="btn danger" type="button" data-action="del-task">Delete</button>'}</div>
        ${isNew ? '' : `<div class="nest-tools"><span class="muted small">Nesting</span>
          <button class="btn sm" type="button" data-action="add-subtask" data-id="${esc(id)}">＋ Subtask</button>
          <button class="btn sm" type="button" data-action="indent" data-id="${esc(id)}">⇥ Indent</button>
          <button class="btn sm" type="button" data-action="outdent" data-id="${esc(id)}">⇤ Outdent</button></div>`}
      </form>
      ${depHtml}${comHtml}${histHtml}`;
    $('#task-form').onsubmit = e => { e.preventDefault(); saveTask(e.target); };
    const oSel = $('#owner-sel'), oNew = $('#owner-new');
    if (keep) for (const [n, v] of keep) {
      const el = $(`#task-form [name="${n}"]`);
      if (!el) continue;
      if (el.type === 'checkbox') el.checked = v;
      else if (el.tagName === 'SELECT' && ![...el.options].some(o => o.value === v)) continue;
      else el.value = v;
    }
    const syncOwner = () => { oNew.hidden = oSel.value !== '__new'; if (!oNew.hidden) oNew.focus(); };
    oSel.addEventListener('change', syncOwner);
    oNew.hidden = oSel.value !== '__new';
    // Due date follows the end date unless you've set a different one.
    const fEnd = $('#task-form [name=end]'), fDue = $('#task-form [name=due]'), fStart = $('#task-form [name=start]'), fMs = $('#task-form [name=milestone]');
    let lastEnd = fEnd.value;
    const syncDue = () => {
      const end = fMs.checked ? (fStart.value || fEnd.value) : fEnd.value;
      if (!fDue.value || fDue.value === lastEnd) fDue.value = end;
      lastEnd = end;
    };
    // Start, duration and end keep each other in step, counting working days only.
    const fDur = $('#task-form [name=dur]'), hint = $('#date-hint');
    const cal = S.cal;
    const dn = v => C.dnum(v);
    const iso = n => C.fromDnum(n);
    const D = i => C.fromDnum(cal.date(i));          // working-day number -> ISO date
    const W = n => cal.idx(n);                        // working day -> working-day number
    const spanOf = () => { const a = dn(fStart.value), b = dn(fEnd.value); return a != null && b != null && b >= a ? Math.max(1, cal.count(a, b)) : null; };
    const baseHint = hint.textContent;
    const note = msg => { hint.textContent = msg || baseHint; hint.classList.toggle('warn', !!msg); };
    // Move a date that falls on a day off to the next (start) or previous (end) working day.
    const snap = (el, dir) => {
      const n = dn(el.value);
      if (n == null || cal.isWork(n)) return '';
      const to = dir > 0 ? cal.next(n) : cal.prev(n);
      el.value = iso(to);
      return `${fmtN(n)} is ${/weekend/i.test(cal.name(n)) ? 'a weekend' : cal.name(n)}, so the ${dir > 0 ? 'start' : 'end'} moved to ${fmtN(to)}.`;
    };
    let dur = spanOf();
    const showDur = () => { fDur.value = dur == null ? '' : dur; };
    const lockMs = () => {
      fDur.disabled = fMs.checked;
      fEnd.disabled = fMs.checked;
      if (fMs.checked) { dur = 1; if (fStart.value || fEnd.value) { fStart.value = fStart.value || fEnd.value; fEnd.value = fStart.value; } }
      showDur();
    };
    const onStart = () => {
      if (!fStart.value) { dur = spanOf(); showDur(); note(); return; }
      const msg = snap(fStart, 1);
      const a = dn(fStart.value);
      if (fMs.checked) fEnd.value = fStart.value;
      else if (dur != null) fEnd.value = D(W(a) + dur - 1);
      else if (fEnd.value) dur = spanOf();
      showDur(); syncDue(); note(msg);
    };
    const onEnd = () => {
      if (!fEnd.value) { dur = null; showDur(); syncDue(); note(); return; }
      const msg = snap(fEnd, -1);
      const a = dn(fStart.value), b = dn(fEnd.value);
      if (a == null) { if (dur != null) fStart.value = D(W(b) - dur + 1); }
      else if (b < a) fStart.value = D(W(b) - (dur || 1) + 1);   // ending before it starts: keep the length, move the start back
      else dur = spanOf();
      showDur(); syncDue(); note(msg);
    };
    const onDur = () => {
      const n = Math.floor(Number(fDur.value));
      if (!(n >= 1)) return;
      dur = n;
      let msg = '';
      if (fStart.value) { msg = snap(fStart, 1); fEnd.value = D(W(dn(fStart.value)) + n - 1); }
      else if (fEnd.value) { msg = snap(fEnd, -1); fStart.value = D(W(dn(fEnd.value)) - n + 1); }
      syncDue(); note(msg);
    };
    fStart.addEventListener('change', onStart);
    fEnd.addEventListener('change', onEnd);
    fDur.addEventListener('input', onDur);
    fDur.addEventListener('change', () => { if (!(Number(fDur.value) >= 1)) showDur(); });
    fMs.addEventListener('change', () => { lockMs(); syncDue(); });
    lockMs();
  }

  async function saveTask(f) {
    const fd = new FormData(f);
    const get = k => String(fd.get(k) ?? '').trim();
    const isNew = S.panelTask === 'new';
    const old = isNew ? null : task(S.panelTask);
    const t = isNew ? {} : Object.assign({}, old);
    t['Task name'] = get('name');
    if (!t['Task name']) return toast('Give the task a name.', true);
    t['Plan ID'] = S.planId;
    t.Bucket = get('bucket');
    t.Owner = get('owner') === '__new' ? get('owner_new') : get('owner');
    const newPerson = t.Owner && !S.rows.People.some(p => String(p.Nickname).toLowerCase() === t.Owner.toLowerCase())
      ? { 'Person ID': newId('People'), Nickname: t.Owner, Role: '' } : null;
    t['Start date'] = get('start'); t['End date'] = String(f.elements.end.value || '').trim(); t['Due date'] = get('due');
    t.Status = get('status') || 'Not started'; t.Priority = get('priority');
    t.Milestone = fd.get('milestone') ? 'Yes' : 'No';
    t['Parent task ID'] = get('parent'); t['Effort (hours)'] = get('effort'); t.Notes = get('notes');
    if (t.Milestone === 'Yes' && t['Start date']) t['End date'] = t['Start date'];
    if (t.Milestone === 'Yes' && !t['Start date'] && t['End date']) t['Start date'] = t['End date'];
    if (isNew && !t['Due date'] && t['End date']) t['Due date'] = t['End date'];
    const s = C.dnum(t['Start date']), e = C.dnum(t['End date']);
    if (s != null && e != null && e < s) return toast('The end date is before the start date.', true);
    let pct = get('pct') === '' ? 0 : Math.max(0, Math.min(100, Number(get('pct')) || 0));
    if (t.Status === 'Completed') pct = 100;
    else if (pct === 100) t.Status = 'Completed';
    else if (pct > 0 && t.Status === 'Not started') t.Status = 'In progress';
    t['% complete'] = pct;
    t['Duration (days)'] = s != null && e != null ? S.cal.count(s, e) : '';
    t['Last updated'] = C.nowStamp();
    if (fd.get('rebaseline') || (!t['Baseline start'] && !t['Baseline end'])) { t['Baseline start'] = t['Start date']; t['Baseline end'] = t['End date']; }

    return commitTask(old, t, { isNew, reason: get('reason'), newPerson, fromPanel: true });
  }

  /* Write one task, from the panel or an inline edit. A date change on a task
     that others depend on opens the scenario comparison instead of saving. */
  async function commitTask(old, t, o = {}) {
    const isNew = !!o.isNew;
    const s = C.dnum(t['Start date']), e = C.dnum(t['End date']);
    const extra = o.newPerson ? () => appendRows('People', [o.newPerson]) : null;
    if (!isNew && s != null && e != null && S.m && !S.m.children.has(old['Task ID']) && (S.m.succ.get(old['Task ID']) || []).length) {
      const x = S.m.eff.get(old['Task ID']);
      const effE = C.isYes(t.Milestone) ? s : e;
      if (x.s !== s || x.e !== effE) {
        const nm = t['Task name'];
        const label = x.s != null && s - x.s === effE - x.e ? `${nm} ${signed(s - x.s)} day${Math.abs(s - x.s) === 1 ? '' : 's'}` : `${nm}: ${range(s, effE)}`;
        scenarioDialog(new Map([[old['Task ID'], { s, e: effE }]]), label, { base: t, reason: o.reason, extra });
        return false;
      }
    }
    const logs = [];
    if (!isNew) {
      for (const fld of ['Start date', 'End date', 'Due date']) {
        if ((old[fld] || '') !== (t[fld] || '')) logs.push(changeRow(t, fld, old[fld], t[fld], o.reason));
      }
    } else {
      t['Task ID'] = newId('Tasks');
    }
    if (o.fromPanel || S.panelTask === t['Task ID']) S.freshPanel = true;
    // Inline edits only raise the reschedule prompt for problems they caused.
    const before = o.fromPanel || !S.m ? null : new Set(C.proposals(S.m).map(x => x.task['Task ID'] + ':' + x.newS));
    const ok = await save(async () => {
      if (isNew) await appendRows('Tasks', [t]); else await updateRows('Tasks', [t]);
      await appendRows('Change log', logs);
      if (extra) await extra();
    }, o.okMsg || (isNew ? 'Task created' : 'Saved'));
    if (!ok) return false;
    if (isNew) { S.newParent = ''; openPanel(t['Task ID']); }
    const props = C.proposals(S.m || C.model(S.rows.Tasks, S.rows.Dependencies, S.planId, S.cal));
    if (props.length && (!before || props.some(x => !before.has(x.task['Task ID'] + ':' + x.newS)))) scheduleDialog(props, 'Some tasks now start before their dependencies allow.');
    return true;
  }

  async function deleteTask() {
    const t = task(S.panelTask);
    if (!t || !confirm(`Delete "${t['Task name']}"? Its dependency links are removed too.`)) return;
    const id = t['Task ID'];
    const kids = S.rows.Tasks.filter(x => x['Parent task ID'] === id).map(x => Object.assign({}, x, { 'Parent task ID': t['Parent task ID'] || '' }));
    const deps = S.rows.Dependencies.filter(d => d['Predecessor task ID'] === id || d['Successor task ID'] === id);
    closePanel();
    await save(async () => {
      await updateRows('Tasks', kids);
      await deleteRows('Dependencies', deps);
      await deleteRows('Tasks', [t]);
    }, 'Task deleted');
  }

  // ---------- inline editing ----------
  // Any spot marked with ed() can be changed in place: click it (or focus it and
  // press Enter), then Enter or click away to save, Esc to cancel. The same rules
  // as the task panel apply (working days, due date follows end, change log, and
  // the scenario comparison when other tasks depend on a moved task).
  const PH = { 'Task name': 'Name', Bucket: 'Bucket', Owner: 'Owner', 'Start date': 'Start', 'End date': 'End', 'Due date': 'Due', Status: 'Status', '% complete': '0%', Priority: 'Priority' };
  const ed = (id, field, inner, cls = '') =>
    `<span class="ie${cls ? ' ' + cls : ''}" data-edit="${esc(field)}" data-id="${esc(id)}" data-ph="${esc(PH[field] || '')}" tabindex="0" role="button" title="Edit ${esc((PH[field] || field).toLowerCase())}">${inner}</span>`;
  const openBtn = id => `<button class="icon open-btn" data-action="open-task" data-id="${esc(id)}" title="Open details" aria-label="Open details">⤢</button>`;
  let editing = null;

  function startEdit(host) {
    if (editing && editing.host === host) return;
    if (editing) endEdit(true);
    const id = host.dataset.id, field = host.dataset.edit, t = task(id);
    if (!t) return;
    const cur = field === '% complete' ? String(t[field] === '' || t[field] == null ? 0 : t[field])
      : field === 'Status' ? (t.Status || 'Not started') : field === 'Priority' ? (t.Priority || 'Medium') : String(t[field] ?? '');
    let ctl;
    if (field === 'Status') ctl = `<select>${STATUSES.map(v => opt(v, cur)).join('')}</select>`;
    else if (field === 'Priority') ctl = `<select>${PRIORITIES.map(v => opt(v, cur)).join('')}</select>`;
    else if (DATE_FIELDS.has(field)) ctl = `<input type="date" value="${esc(cur)}">`;
    else if (field === '% complete') ctl = `<input type="number" min="0" max="100" step="5" inputmode="numeric" value="${esc(cur)}">`;
    else if (field === 'Owner' || field === 'Bucket') {
      const list = field === 'Owner' ? people() : [...new Set(S.rows.Tasks.filter(x => x['Plan ID'] === S.planId).map(x => x.Bucket).filter(Boolean))].sort();
      ctl = `<input value="${esc(cur)}" list="ie-dl" placeholder="${field === 'Owner' ? 'First-name nickname' : 'Bucket'}" autocomplete="off"><datalist id="ie-dl">${list.map(n => `<option value="${esc(n)}">`).join('')}</datalist>`;
    } else ctl = `<input value="${esc(cur)}" autocomplete="off">`;
    const drag = host.closest('[draggable="true"]');
    editing = { host, id, field, cur, html: host.innerHTML, drag };
    if (drag) drag.draggable = false;
    host.classList.add('editing');
    host.removeAttribute('tabindex');
    host.innerHTML = ctl;
    const input = host.querySelector('input, select');
    editing.input = input;
    input.focus();
    if (input.select && input.type !== 'date' && input.type !== 'number') input.select();
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); endEdit(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endEdit(false); }
    });
    if (input.tagName === 'SELECT') input.addEventListener('change', () => endEdit(true));
    input.addEventListener('blur', () => { if (editing && editing.input === input) endEdit(true); });
  }

  async function endEdit(commit) {
    const E = editing;
    if (!E) return;
    editing = null;
    const v = String(E.input.value ?? '').trim();
    E.host.classList.remove('editing');
    E.host.setAttribute('tabindex', '0');
    E.host.innerHTML = E.html;
    if (E.drag) E.drag.draggable = true;
    if (!commit || v === E.cur.trim()) return;
    const old = task(E.id);
    if (!old) return;
    const r = C.applyEdit(old, E.field, v, S.cal);
    if (r.error) { toast(r.error, true); return; }
    const t = r.task;
    t['Last updated'] = C.nowStamp();
    if (!t['Baseline start'] && !t['Baseline end']) { t['Baseline start'] = t['Start date']; t['Baseline end'] = t['End date']; }
    const newPerson = E.field === 'Owner' && t.Owner && !S.rows.People.some(p => String(p.Nickname).toLowerCase() === t.Owner.toLowerCase())
      ? { 'Person ID': newId('People'), Nickname: t.Owner, Role: '' } : null;
    // Show the new value while it saves.
    E.host.classList.add('saving');
    E.host.textContent = DATE_FIELDS.has(E.field) ? fmtDate(t[E.field]) : E.field === '% complete' ? `${t[E.field]}%` : t[E.field];
    const where = { grid: 'grid', board: 'board', gantt: 'Gantt chart', issues: 'issues list' }[S.view] || 'plan';
    const ok = await commitTask(old, t, { reason: `Edited in the ${where}`, newPerson, okMsg: r.note ? `Saved. ${r.note}` : 'Saved' });
    if (!ok && E.host.isConnected) { E.host.classList.remove('saving'); E.host.innerHTML = E.html; }
  }

  // ---------- dialogs ----------
  function openDialog(html, onSubmit) {
    const d = $('#dlg');
    d.innerHTML = html;
    d.showModal();
    const f = d.querySelector('form');
    if (f) f.onsubmit = async e => {
      e.preventDefault();
      if (e.submitter && e.submitter.value === 'cancel') { d.close(); return; }
      try { const keep = await onSubmit(new FormData(f), f, e.submitter); if (keep !== false) d.close(); } catch (err) { toast(err.message, true); }
    };
  }

  function planDialog(p) {
    const isNew = !p;
    p = p || { Status: 'Active' };
    openDialog(`<form class="dlg"><h2>${isNew ? 'New plan' : 'Edit plan'}</h2>
      <label class="fld"><span>Plan name</span><input name="name" required value="${esc(p['Plan name'])}"></label>
      <label class="fld"><span>Description</span><textarea name="desc" rows="2">${esc(p.Description)}</textarea></label>
      <div class="row2"><label class="fld"><span>Start</span><input type="date" name="start" value="${esc(p['Start date'])}"></label>
        <label class="fld"><span>Target end</span><input type="date" name="end" value="${esc(p['End date'])}"></label></div>
      ${isNew ? '' : `<label class="fld"><span>Status</span><select name="status">${PLAN_STATUSES.map(s => opt(s, p.Status || 'Active')).join('')}</select></label>`}
      <p class="muted small">Use project names and general activity names only. No confidential details or personal data.</p>
      <div class="dlg-actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary">${isNew ? 'Create plan' : 'Save'}</button></div></form>`,
      async fd => {
        const o = Object.assign({}, p, {
          'Plan name': String(fd.get('name')).trim(), Description: String(fd.get('desc') || '').trim(),
          'Start date': fd.get('start') || '', 'End date': fd.get('end') || ''
        });
        if (isNew) { o['Plan ID'] = newId('Plans'); o['Date created'] = C.todayISO(); o.Status = 'Active'; } else o.Status = fd.get('status');
        const ok = await save(() => isNew ? appendRows('Plans', [o]) : updateRows('Plans', [o]), isNew ? 'Plan created' : 'Plan saved');
        if (ok && isNew) { S.planId = o['Plan ID']; S.view = 'grid'; render(); }
      });
  }

  function scheduleDialog(props, intro) {
    if (!props.length) { toast('Every task respects its dependencies.'); return; }
    openDialog(`<form class="dlg wide"><h2>Reschedule to respect dependencies</h2>
      <p class="muted">${esc(intro || 'These tasks start before their dependencies allow.')} Tick the moves you approve. Durations stay the same.</p>
      <ul class="props">${props.map((p, i) => `<li><label class="check"><input type="checkbox" name="p${i}" checked>
        <span><b>${esc(p.task['Task name'])}</b><br><span class="muted small">${esc(fmtN(p.oldS))} → ${esc(fmtN(p.oldE))} &nbsp;⇒&nbsp; <b>${esc(fmtN(p.newS))} → ${esc(fmtN(p.newE))}</b> (+${p.delta} working day${p.delta > 1 ? 's' : ''})${p.because.length ? ` · waits for ${esc(p.because.join(', '))}` : ''}</span></span></label></li>`).join('')}</ul>
      <label class="fld"><span>Reason for the change log</span><input name="reason" value="Rescheduled to respect dependencies"></label>
      <div class="dlg-actions"><button class="btn" value="cancel" formnovalidate>Not now</button><button class="btn primary">Apply selected</button></div></form>`,
      async fd => {
        const chosen = props.filter((_, i) => fd.get('p' + i));
        if (!chosen.length) return;
        const reason = String(fd.get('reason') || '');
        const upd = [], logs = [];
        for (const p of chosen) {
          const t = Object.assign({}, task(p.task['Task ID']));
          const ns = C.fromDnum(p.newS), ne = C.fromDnum(p.newE);
          logs.push(changeRow(t, 'Start date', t['Start date'], ns, reason));
          if (!C.isYes(t.Milestone)) logs.push(changeRow(t, 'End date', t['End date'], ne, reason));
          t['Start date'] = ns; t['End date'] = C.isYes(t.Milestone) ? ns : ne; t['Last updated'] = C.nowStamp();
          upd.push(t);
        }
        await save(async () => { await updateRows('Tasks', upd); await appendRows('Change log', logs); }, `Moved ${upd.length} task${upd.length > 1 ? 's' : ''}`);
      });
  }

  // ---------- what-if scenarios ----------
  const signed = n => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');
  const dayWord = n => `${Math.abs(n)} day${Math.abs(n) === 1 ? '' : 's'}`;
  const isoToNice = t => String(t).replace(/\d{4}-\d{2}-\d{2}/g, fmtDate);
  const range = (s, e) => (s === e ? fmtN(s) : `${fmtN(s)} → ${fmtN(e)}`);

  // Small before/after Gantt for one scenario: grey ghost = now, colour = scenario.
  function scenarioPreview(sc) {
    const rows = sc.moves.slice(0, 40);
    if (sc.milestone && !rows.some(r => r.task === sc.milestone.task)) {
      const x = sc.milestone;
      rows.push({ task: x.task, oldS: x.old, oldE: x.old, newS: x.new, newE: x.new, oldDur: 1, newDur: 1, held: true });
    }
    if (!rows.length) return '<p class="muted small">No dates change.</p>';
    let min = Infinity, max = -Infinity;
    for (const r of rows) for (const v of [r.oldS, r.oldE, r.newS, r.newE]) if (v != null) { min = Math.min(min, v); max = Math.max(max, v); }
    min -= 1; max += 1;
    const avail = (($('#dlg') || {}).clientWidth || 640) - 64;
    const W = Math.max(300, Math.min(600, avail)), LW = W < 420 ? 112 : 150, RH = 22, HEAD = 22;
    const px = Math.max(4, Math.min(26, (W - LW) / (max - min + 1)));
    const X = n => LW + (n - min) * px;
    const H = HEAD + rows.length * RH + 4;
    let g = '';
    for (let n = min; n <= max; n++) {
      const d = new Date(n * DAYMS);
      if (!S.cal.isWork(n) && px >= 5) g += `<rect x="${X(n)}" y="${HEAD}" width="${px}" height="${H - HEAD}" class="sv-wk${S.cal.holidays.has(n) ? ' sv-hol' : ''}"><title>${esc(S.cal.name(n))}</title></rect>`;
      const firstMon = min + ((8 - new Date(min * DAYMS).getUTCDay()) % 7);
      if (d.getUTCDay() === 1 || (n === min + 1 && (firstMon - n) * px > 56)) g += `<text x="${X(n) + 2}" y="14" class="sv-d">${esc(fmtN(n))}</text><line x1="${X(n)}" y1="${HEAD - 4}" x2="${X(n)}" y2="${H}" class="sv-l"/>`;
    }
    const today = C.dnum(C.todayISO());
    if (today > min && today < max) g += `<line x1="${X(today) + px / 2}" y1="${HEAD}" x2="${X(today) + px / 2}" y2="${H}" class="g-today"/>`;
    const bad = new Set(sc.conflicts.map(c => c.succ['Task ID']));
    rows.forEach((r, i) => {
      const y = HEAD + i * RH;
      const nm = String(r.task['Task name'] || '');
      const cap = LW < 150 ? 16 : 22;
      g += `<text x="4" y="${y + 15}" class="sv-n">${esc(nm.length > cap ? nm.slice(0, cap - 1) + '…' : nm)}</text>`;
      const ms = C.isYes(r.task.Milestone);
      const cls = bad.has(r.task['Task ID']) ? 'bad' : r.seed ? 'seed' : r.newDur < r.oldDur ? 'short' : r.held ? 'held' : '';
      if (ms) {
        const dia = (n, c) => { const cx = X(n) + px / 2, cy = y + RH / 2; return `<path d="M${cx},${cy - 6}L${cx + 6},${cy}L${cx},${cy + 6}L${cx - 6},${cy}Z" class="${c}"/>`; };
        if (r.oldS !== r.newS) g += dia(r.oldS, 'sv-old');
        g += dia(r.newS, `sv-ms ${cls}`);
      } else {
        if (r.oldS != null) g += `<rect x="${X(r.oldS)}" y="${y + 5}" width="${(r.oldE - r.oldS + 1) * px}" height="12" rx="3" class="sv-old"/>`;
        if (r.newS != null) g += `<rect x="${X(r.newS)}" y="${y + 7}" width="${(r.newE - r.newS + 1) * px}" height="8" rx="3" class="sv-new ${cls}"><title>${esc(nm)}: ${esc(range(r.newS, r.newE))}</title></rect>`;
      }
    });
    const more = sc.moves.length > 40 ? `<p class="muted small">Showing 40 of ${sc.moves.length} tasks.</p>` : '';
    return `<svg class="sv" viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMinYMin meet">${g}</svg>
      <div class="sv-key"><span><i class="k-old"></i>Now</span><span><i class="k-new"></i>Scenario</span><span><i class="k-seed"></i>Your change</span><span><i class="k-short"></i>Shortened</span><span><i class="k-bad"></i>Broken link</span></div>${more}`;
  }

  function scenarioDetails(sc) {
    const conf = sc.conflicts.length ? `<div class="sc-warn"><b>${sc.conflicts.length} broken link${sc.conflicts.length > 1 ? 's' : ''}</b><ul>${sc.conflicts.map(c =>
      `<li>“${esc(c.succ['Task name'])}” would start ${dayWord(c.over)} before “${esc(c.pred['Task name'])}” allows (earliest ${esc(fmtN(c.earliest))})</li>`).join('')}</ul></div>` : '';
    const rows = sc.moves.map(x => `<tr${x.seed ? ' class="seed"' : ''}><td>${esc(x.task['Task name'])}</td><td>${esc(range(x.oldS, x.oldE))}</td><td><b>${esc(range(x.newS, x.newE))}</b></td>
      <td>${x.newS !== x.oldS ? signed(S.cal.idx(S.cal.next(x.newS)) - S.cal.idx(S.cal.next(x.oldS))) + 'd' : ''}${x.newDur !== x.oldDur ? ` <span class="warn">${x.oldDur}→${x.newDur} days</span>` : ''}</td></tr>`).join('');
    return `${conf}<details class="sc-list"><summary>All ${sc.moves.length} date change${sc.moves.length === 1 ? '' : 's'}</summary>
      <table class="grid"><thead><tr><th>Task</th><th>Now</th><th>Scenario</th><th>Change</th></tr></thead><tbody>${rows}</tbody></table></details>`;
  }

  function scenarioCard(sc, i, on) {
    const L = 'ABCD'[i];
    const ms = sc.milestone;
    const wd = (a, b) => (a == null || b == null ? 0 : S.cal.idx(S.cal.prev(b)) - S.cal.idx(S.cal.prev(a)));
    const md = ms ? wd(ms.old, ms.new) : 0;
    const fd = sc.finish.old != null && sc.finish.new != null ? wd(sc.finish.old, sc.finish.new) : 0;
    const stat = (k, v, cls) => `<div class="${cls || ''}"><dt>${k}</dt><dd>${v}</dd></div>`;
    return `<label class="sc-card${on ? ' on' : ''}${sc.feasible ? '' : ' off'}">
      <input type="radio" name="sc" value="${i}"${on ? ' checked' : ''}${sc.feasible ? '' : ' disabled'}>
      <div class="sc-title"><span class="sc-letter">${L}</span>${esc(sc.title)}</div>
      <div class="sc-desc">${esc(isoToNice(sc.desc))}</div>
      <dl class="sc-stats">
        ${ms ? stat(esc(ms.task['Task name']), `${esc(fmtN(ms.new))}${md ? ` <span class="${md > 0 ? 'bad' : 'good'}">${signed(md)}d</span>` : ' <span class="good">no change</span>'}`) : ''}
        ${stat('Finish', `${esc(fmtN(sc.finish.new))}${fd ? ` <span class="${fd > 0 ? 'bad' : 'good'}">${signed(fd)}d</span>` : ''}`)}
        ${stat('Tasks moved', sc.moves.length)}
        ${stat('Shortened', sc.shortened, sc.shortened ? 'warn' : '')}
        ${stat('Broken links', sc.conflicts.length, sc.conflicts.length ? 'bad' : '')}
      </dl>
      ${sc.note ? `<div class="sc-note">${esc(isoToNice(sc.note))}</div>` : ''}
    </label>`;
  }

  /* Compare ways to absorb a change and apply the one you confirm.
     opts.base: the full task row from the task form (other edits ride along).
     opts.extra: more writes to make when applying (e.g. a new person). */
  function scenarioDialog(seeds, label, opts = {}) {
    const m = S.m;
    label = isoToNice(label);
    const list = C.scenarios(m, seeds);
    let sel = Math.max(0, list.findIndex(s => s.feasible && !s.conflicts.length));
    const applyLabel = sc => {
      const ms = sc.milestone;
      const bits = [];
      if (ms && ms.new !== ms.old) bits.push(`${ms.task['Task name']} ${fmtN(ms.old)} → ${fmtN(ms.new)}`);
      bits.push(`${sc.moves.length} task${sc.moves.length === 1 ? '' : 's'}`);
      return `Apply ${'ABCD'[list.indexOf(sc)]}: ${bits.join(', ')}`;
    };
    openDialog(`<form class="dlg wide scen"><h2>Compare scenarios</h2>
      <p class="muted">Change: <b>${esc(label)}</b>. Nothing is saved until you apply one.</p>
      <div class="sc-cards">${list.map((sc, i) => scenarioCard(sc, i, i === sel)).join('')}</div>
      <div id="sc-preview" class="sc-preview"></div>
      <label class="fld"><span>Reason for the change log</span><input name="reason" value="${esc(opts.reason || label)}"></label>
      <div class="dlg-actions"><button type="button" class="btn" data-action="ask-claude" data-text="${esc(label)}" style="margin-right:auto">✦ Ask Claude</button>
        <button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" id="sc-apply" value="apply"></button></div></form>`,
      async fd => {
        const sc = list[Number(fd.get('sc'))];
        if (!sc || !sc.feasible) return false;
        if (sc.conflicts.length && !confirm(`Scenario ${'ABCD'[list.indexOf(sc)]} leaves ${sc.conflicts.length} broken dependency link${sc.conflicts.length > 1 ? 's' : ''}. Apply it anyway?`)) return false;
        const reason = String(fd.get('reason') || '').trim() || label;
        await applyScenario(sc, `${reason} (scenario: ${sc.title})`, opts);
      });
    const dlg = $('#dlg');
    const show = () => {
      const sc = list[sel];
      $$('.sc-card', dlg).forEach((c, i) => c.classList.toggle('on', i === sel));
      $('#sc-preview', dlg).innerHTML = scenarioPreview(sc) + scenarioDetails(sc);
      $('#sc-apply', dlg).textContent = applyLabel(sc);
    };
    dlg.querySelector('form').addEventListener('change', e => { if (e.target.name === 'sc') { sel = Number(e.target.value); show(); } });
    show();
  }

  async function applyScenario(sc, reason, opts = {}) {
    const base = opts.base || null;
    const upd = [], logs = [];
    for (const x of sc.moves) {
      const id = x.task['Task ID'];
      const old = task(id);
      if (!old) continue;
      const isBase = base && base['Task ID'] === id;
      const t = Object.assign({}, isBase ? base : old);
      const ns = C.fromDnum(x.newS), ne = C.fromDnum(x.newE);
      // The due date follows the end date when it was matching it.
      if (!isBase && old['Due date'] && old['Due date'] === old['End date']) t['Due date'] = C.isYes(t.Milestone) ? ns : ne;
      t['Start date'] = ns;
      t['End date'] = C.isYes(t.Milestone) ? ns : ne;
      t['Duration (days)'] = S.cal.count(x.newS, C.dnum(t['End date']));
      t['Last updated'] = C.nowStamp();
      for (const f of ['Start date', 'End date', 'Due date']) if ((old[f] || '') !== (t[f] || '')) logs.push(changeRow(t, f, old[f], t[f], reason));
      upd.push(t);
    }
    if (base && !upd.some(t => t['Task ID'] === base['Task ID'])) upd.push(base);
    S.freshPanel = true;
    const ok = await save(async () => {
      await updateRows('Tasks', upd);
      await appendRows('Change log', logs);
      if (opts.extra) await opts.extra();
    }, `Applied: ${sc.title} · ${upd.length} task${upd.length === 1 ? '' : 's'} updated`);
    if (ok) { S.cmd = ''; S.cmdMsg = ''; render(); }
    return ok;
  }

  function runCommand(text) {
    S.cmd = text;
    const r = C.parseCommand(S.m, text);
    if (r.error) {
      const picks = (r.candidates || []).map(t => `<button type="button" class="btn sm" data-action="cmd-pick" data-q="${esc(r.query)}" data-name="${esc(t['Task name'])}">${esc(t['Task name'])}</button>`).join('');
      S.cmdMsg = `<span>${esc(r.error)}</span>${picks ? `<span class="cmd-picks">${picks}</span>` : ''}
        <span class="cmd-alt">${picks ? '' : '<span class="muted">Try “Creative +3”, “Launch → Dec 14” or “Key visual ends Dec 5”. Or</span>'}
        <button type="button" class="btn sm" data-action="ask-claude" data-text="${esc(text)}">✦ Ask Claude</button></span>`;
      render();
      return;
    }
    S.cmdMsg = '';
    render();
    scenarioDialog(r.seeds, r.label);
  }

  // Hand a request to Claude with the plan's details filled in. Claude reads and
  // updates the sheet through its Google Sheets connection; the app reloads when
  // you come back.
  function askClaude(text) {
    const p = plan();
    const t = S.panelTask && S.panelTask !== 'new' ? task(S.panelTask) : null;
    const lines = [];
    lines.push(`In my Planner app (Google Sheet "Planner App Data", ID ${CFG.SPREADSHEET_ID})${p ? `, plan "${p['Plan name']}" (Plan ID ${p['Plan ID']})` : ''}.`);
    lines.push(`Today is ${C.todayISO()}.`);
    if (t) lines.push(`I have the task "${t['Task name']}" (${t['Task ID']}) open: ${t['Start date'] || '?'} to ${t['End date'] || '?'}.`);
    lines.push('', text ? text : '[Type your request here]', '');
    lines.push('If this changes dates, compare the options (slide what follows, push only what\'s needed, hold the launch, move only this task) with the effect on the launch and finish dates, and ask me which to apply before changing the sheet. Count durations and shifts in working days, skipping weekends and the days off in the Holidays tab. Log every date change in the Change log tab with the reason.');
    const prompt = lines.join('\n');
    const w = window.open('https://claude.ai/new?q=' + encodeURIComponent(prompt), '_blank');
    if (w) { try { w.opener = null; } catch (_) { /* ignore */ } }
    const done = copied => toast(!w
      ? (copied ? 'Your browser blocked the new tab. The request is on your clipboard: open Claude and paste it.' : 'Your browser blocked the new tab. Allow pop-ups for this site.')
      : 'Opened Claude with your request. It’s also on your clipboard if you need to paste it.', !w && !copied);
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(prompt).then(() => done(true), () => done(false));
    else done(false);
  }

  function peopleDialog() {
    const list = S.rows.People;
    const def = defaultOwner();
    const known = new Set(list.map(p => String(p.Nickname).toLowerCase()));
    const past = [...new Set(S.rows.Tasks.map(t => t.Owner).filter(n => n && !known.has(String(n).toLowerCase())))].sort();
    const row = (name, extra, actions) => `<li><span><b>${esc(name)}</b>${name === def ? ' <span class="chip s-active">Default</span>' : ''}</span><span class="muted">${esc(extra)}</span>
      <span class="p-acts">${name === def ? '' : `<button type="button" class="btn sm" data-action="set-default-owner" data-name="${esc(name)}">Make default</button>`}${actions}</span></li>`;
    openDialog(`<form class="dlg"><h2>People</h2>
      <p class="muted small">First-name nicknames only. These are the owner choices on every task. The default owner is filled in on new tasks.</p>
      ${list.length ? `<ul class="people">${list.map(p => row(p.Nickname, p.Role, `<button type="button" class="icon" data-action="del-person" data-id="${esc(p['Person ID'])}" title="Remove">✕</button>`)).join('')}</ul>` : ''}
      ${!list.some(p => p.Nickname === def) && !past.includes(def) ? `<ul class="people">${row(def, 'You', `<button type="button" class="btn sm" data-action="adopt-person" data-name="${esc(def)}">Add to list</button>`)}</ul>` : ''}
      ${past.length ? `<h3>From past tasks</h3><ul class="people">${past.map(n => row(n, '', `<button type="button" class="btn sm" data-action="adopt-person" data-name="${esc(n)}">Add to list</button>`)).join('')}</ul>` : ''}
      <div class="row2"><label class="fld"><span>Nickname</span><input name="nick" required></label><label class="fld"><span>Role</span><input name="role"></label></div>
      <div class="dlg-actions"><button class="btn" value="cancel" formnovalidate>Close</button><button class="btn primary">Add person</button></div></form>`,
      async fd => {
        const o = { 'Person ID': newId('People'), Nickname: String(fd.get('nick')).trim(), Role: String(fd.get('role') || '').trim() };
        if (await save(() => appendRows('People', [o]), 'Added')) peopleDialog();
        return false;
      });
  }

  // ---------- holidays ----------
  async function createHolidaysTab() {
    await api(`${BASE}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: [{ addSheet: { properties: { title: 'Holidays', gridProperties: { frozenRowCount: 1 } } } }] }) });
    await api(`${BASE}/values/${encodeURIComponent("'Holidays'!A1")}?valueInputOption=RAW`, { method: 'PUT', body: JSON.stringify({ values: [HOLIDAY_HEADERS] }) });
  }

  function holidaysDialog() {
    const has = 'Holidays' in S.sheetIds;
    const list = [...S.rows.Holidays].sort((a, b) => String(a.Date).localeCompare(String(b.Date)));
    const today = C.todayISO();
    const years = [...new Set(list.map(h => String(h.Date).slice(0, 4)))];
    const wd = v => { const n = C.dnum(v); return n == null ? '' : new Date(n * DAYMS).toLocaleDateString('en-PH', { timeZone: 'UTC', weekday: 'short' }); };
    const off = h => { const n = C.dnum(h.Date); return n != null && !S.cal.isWork(n); };
    const row = h => `<li class="${String(h.Date) < today ? 'past' : ''}"><span class="h-date"><b>${esc(fmtDate(h.Date))}</b> <span class="muted">${esc(wd(h.Date))}</span></span>
      <span class="h-name">${esc(h.Holiday)}<br><span class="muted small">${esc(h.Type || '')}</span></span>
      <span class="chip ${off(h) ? 's-blocked' : 's-active'}">${off(h) ? 'Day off' : 'Working'}</span>
      <button type="button" class="icon" data-action="del-holiday" data-id="${esc(h['Holiday ID'])}" title="Remove">✕</button></li>`;
    openDialog(`<form class="dlg wide"><h2>Holidays</h2>
      <p class="muted small">Saturdays, Sundays and the days off below don't count toward task durations, lags or schedule moves. Add company days off or local holidays here. A “Special working day” on a weekend makes that day count.</p>
      ${has ? (list.length ? years.map(y => `<h3>${esc(y)}</h3><ul class="people hol">${list.filter(h => String(h.Date).startsWith(y)).map(row).join('')}</ul>`).join('') : '<p class="muted">No holidays yet.</p>')
        : `<p>Your sheet doesn't have a Holidays tab yet.</p><button type="button" class="btn primary" data-action="create-holidays">Create the Holidays tab</button>`}
      ${has ? `<div class="row2"><label class="fld"><span>Date</span><input type="date" name="date" required></label><label class="fld"><span>Name</span><input name="name" required placeholder="e.g. Company outing"></label></div>
      <div class="row2"><label class="fld"><span>Type</span><select name="type">${HOLIDAY_TYPES.map(t => opt(t, 'Company day off')).join('')}</select></label>
        <label class="fld"><span>Counts as</span><select name="off"><option value="Yes">Day off</option><option value="No">Working day</option></select></label></div>` : ''}
      <div class="dlg-actions"><button class="btn" value="cancel" formnovalidate>Close</button>${has ? '<button class="btn primary">Add holiday</button>' : ''}</div></form>`,
      async fd => {
        const o = { 'Holiday ID': newId('Holidays'), Date: String(fd.get('date')), Holiday: String(fd.get('name')).trim(), Type: String(fd.get('type')), 'Day off': String(fd.get('off')) };
        if (await save(() => appendRows('Holidays', [o]), 'Added')) holidaysDialog();
        return false;
      });
    const f = $('#dlg form');
    const ty = f.elements.type, of = f.elements.off;
    if (ty) ty.addEventListener('change', () => { of.value = ty.value === 'Special working day' ? 'No' : 'Yes'; });
  }

  const parentIn = (m, t) => { const p = t['Parent task ID']; return p && m.byId.has(p) ? p : ''; };
  async function nestTask(id, dir) {
    const m = S.m, t = task(id);
    if (!t) return;
    let np;
    if (dir === 'in') {
      const p = parentIn(m, t);
      const sibs = m.order.map(o => o.t).filter(x => parentIn(m, x) === p);
      const i = sibs.findIndex(x => x['Task ID'] === id);
      if (i <= 0) { toast('There is no task above at this level to nest under.', true); return; }
      np = sibs[i - 1]['Task ID'];
      S.collapsed.delete(np);
    } else {
      const p = parentIn(m, t);
      if (!p) { toast('This task is already at the top level.', true); return; }
      np = parentIn(m, task(p));
    }
    const o = Object.assign({}, t, { 'Parent task ID': np, 'Last updated': C.nowStamp() });
    const label = np ? `Nested under “${task(np)['Task name']}”` : 'Moved to the top level';
    await save(() => updateRows('Tasks', [o]), label);
  }

  async function addDependency(pred, succ, type, lag) {
    const m = S.m;
    if (pred === succ) return;
    const name = id => (task(id) || {})['Task name'] || id;
    if ((m.succ.get(pred) || []).some(d => d['Successor task ID'] === succ)) { toast(`"${name(succ)}" is already linked to "${name(pred)}".`, true); return; }
    if (C.createsCycle(m, pred, succ)) { toast('That link would create a circular dependency.', true); return; }
    const d = { 'Dependency ID': newId('Dependencies'), 'Predecessor task ID': pred, 'Successor task ID': succ, 'Type (FS/SS/FF/SF)': type, 'Lag (days)': lag || 0 };
    if (await save(() => appendRows('Dependencies', [d]), `Linked: ${name(pred)} → ${name(succ)} (${C.TYPE_NAMES[type].toLowerCase()})`)) {
      const props = C.proposals(S.m);
      if (props.length) scheduleDialog(props, 'This link means some tasks now start too early.');
    }
  }

  function depDialog(depId) {
    const d = S.rows.Dependencies.find(x => x['Dependency ID'] === depId);
    if (!d) return;
    const a = task(d['Predecessor task ID']) || {}, b = task(d['Successor task ID']) || {};
    openDialog(`<form class="dlg"><h2>Dependency</h2>
      <p><b>${esc(b['Task name'])}</b> depends on <b>${esc(a['Task name'])}</b></p>
      <div class="row2"><label class="fld"><span>Type</span><select name="type">${Object.entries(C.TYPE_NAMES).map(([k, v]) => opt(k, C.depType(d), v)).join('')}</select></label>
        <label class="fld"><span>Lag in days (negative = lead)</span><input type="number" step="1" name="lag" value="${esc(C.lagOf(d))}"></label></div>
      <div class="dlg-actions"><button class="btn danger" value="remove" formnovalidate style="margin-right:auto">Remove link</button>
        <button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Save</button></div></form>`,
      async (fd, f, submitter) => {
        if (submitter && submitter.value === 'remove') { await save(() => deleteRows('Dependencies', [d]), 'Link removed'); return; }
        const o = Object.assign({}, d, { 'Type (FS/SS/FF/SF)': fd.get('type'), 'Lag (days)': Number(fd.get('lag')) || 0 });
        if (await save(() => updateRows('Dependencies', [o]), 'Dependency updated')) {
          const props = C.proposals(S.m);
          if (props.length) scheduleDialog(props, 'This change means some tasks now start too early.');
        }
      });
  }

  // ---------- Gantt drag-to-link ----------
  let link = null, suppressClick = 0;
  const svgPoint = (svg, e) => { const r = svg.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  document.addEventListener('pointerdown', e => {
    const h = e.target.closest && e.target.closest('.g-handle');
    if (!h || e.button > 0) return;
    e.preventDefault();
    const svg = $('#g-svg');
    const dot = h.querySelector('.g-hdot');
    const x0 = +dot.getAttribute('cx'), y0 = +dot.getAttribute('cy');
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('class', 'g-temp');
    line.setAttribute('x1', x0); line.setAttribute('y1', y0); line.setAttribute('x2', x0); line.setAttribute('y2', y0);
    svg.appendChild(line);
    svg.classList.add('linking');
    link = { from: h.dataset.id, side: h.dataset.handle, line, svg, target: null };
  });
  document.addEventListener('pointermove', e => {
    if (!link) return;
    e.preventDefault();
    // Scroll the chart when dragging near its edges.
    const box = link.svg.closest('.gantt');
    const r = box.getBoundingClientRect(), leftW = (box.querySelector('.g-left') || {}).offsetWidth || 0;
    if (e.clientX > r.right - 36) box.scrollLeft += 14;
    else if (e.clientX < r.left + leftW + 36) box.scrollLeft -= 14;
    if (e.clientY > r.bottom - 30) box.scrollTop += 10;
    else if (e.clientY < r.top + 50) box.scrollTop -= 10;
    const [x, y] = svgPoint(link.svg, e);
    link.line.setAttribute('x2', x); link.line.setAttribute('y2', y);
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const tgt = el && (el.closest('.g-handle') || el.closest('[data-link]'));
    const tid = tgt && (tgt.dataset.id || tgt.dataset.link);
    $$('.g-target', link.svg).forEach(n => n.classList.remove('g-target'));
    if (tgt && tid !== link.from) { tgt.classList.add('g-target'); link.line.classList.add('ok'); } else link.line.classList.remove('ok');
  }, { passive: false });
  const endLink = e => {
    if (!link) return;
    const L = link; link = null;
    L.line.remove(); L.svg.classList.remove('linking');
    $$('.g-target', L.svg).forEach(n => n.classList.remove('g-target'));
    suppressClick = Date.now();
    if (e.type === 'pointercancel') return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const h = el && el.closest('.g-handle');
    const bar = el && el.closest('[data-link]');
    const to = h ? h.dataset.id : bar ? bar.dataset.link : null;
    if (!to || to === L.from) return;
    const toSide = h ? h.dataset.handle : 'start';
    const type = (L.side === 'end' ? 'F' : 'S') + (toSide === 'start' ? 'S' : 'F');
    addDependency(L.from, to, type, 0);
  };
  // On phones, stop the drag from scrolling the chart instead.
  document.addEventListener('touchstart', e => { if (e.target.closest && e.target.closest('.g-handle')) e.preventDefault(); }, { passive: false });
  document.addEventListener('touchmove', e => { if (link) e.preventDefault(); }, { passive: false });
  document.addEventListener('pointerup', endLink);
  document.addEventListener('pointercancel', endLink);
  // Ignore the click that follows a drag.
  document.addEventListener('click', e => { if (Date.now() - suppressClick < 300) { e.stopPropagation(); e.preventDefault(); } }, true);

  // ---------- Gantt drag-to-move (opens the scenario comparison) ----------
  // Mouse: drag a bar sideways. Touch: press and hold a bar, then drag.
  let mover = null;
  const endMove = (e, cancel) => {
    if (!mover) return;
    const M = mover; mover = null;
    clearTimeout(M.timer);
    if (M.label) M.label.remove();
    M.el.removeAttribute('transform');
    M.el.classList.remove('g-dragging');
    if (!M.active) return;
    suppressClick = Date.now();
    if (cancel || !M.delta) return;
    const t = task(M.id), x = S.m.eff.get(M.id);
    if (!t || x.s == null) return;
    const seeds = C.startSeeds(S.m, M.id, x.s + M.delta);
    scenarioDialog(seeds, `${t['Task name']} → ${fmtN(seeds.get(M.id).s)}`);
  };
  document.addEventListener('pointerdown', e => {
    if (link || mover || e.button > 0 || !e.target.closest) return;
    if (e.target.closest('.g-handle')) return;
    const el = e.target.closest('#g-svg [data-link]');
    if (!el) return;
    const id = el.dataset.link, t = task(id);
    if (!t || C.isDone(t) || S.m.eff.get(id).s == null) return;
    mover = { id, el, x0: e.clientX, y0: e.clientY, active: false, delta: 0, touch: e.pointerType === 'touch', timer: null, label: null };
    if (mover.touch) {
      const M = mover;
      M.timer = setTimeout(() => { if (mover === M && !M.active) { M.active = true; el.classList.add('g-dragging'); if (navigator.vibrate) navigator.vibrate(10); } }, 380);
    }
  });
  document.addEventListener('pointermove', e => {
    if (!mover) return;
    const M = mover;
    const dx = e.clientX - M.x0, dy = e.clientY - M.y0;
    if (!M.active) {
      if (M.touch) { if (Math.hypot(dx, dy) > 8) { clearTimeout(M.timer); mover = null; } return; }
      if (Math.abs(dx) < 6) return;
      M.active = true; M.el.classList.add('g-dragging');
    }
    e.preventDefault();
    const delta = Math.round(dx / S.gpx);
    if (delta === M.delta && M.label) return;
    M.delta = delta;
    M.el.setAttribute('transform', `translate(${delta * S.gpx},0)`);
    const x = S.m.eff.get(M.id);
    const bb = M.el.getBBox();
    if (!M.label) { M.label = document.createElementNS('http://www.w3.org/2000/svg', 'text'); M.label.setAttribute('class', 'g-movelabel'); $('#g-svg').appendChild(M.label); }
    M.label.setAttribute('x', bb.x + bb.width + delta * S.gpx + 8);
    M.label.setAttribute('y', bb.y - 2);
    const sd = delta ? C.startSeeds(S.m, M.id, x.s + delta).get(M.id) : null;
    M.label.textContent = sd ? range(sd.s, sd.e) : 'No change';
  }, { passive: false });
  document.addEventListener('pointerup', e => endMove(e, false));
  document.addEventListener('pointercancel', e => endMove(e, true));
  document.addEventListener('touchmove', e => { if (mover && mover.active) e.preventDefault(); }, { passive: false });
  document.addEventListener('contextmenu', e => { if (e.target.closest && e.target.closest('#g-svg [data-link]')) e.preventDefault(); });

  // ---------- events ----------
  document.addEventListener('click', async e => {
    const host = e.target.closest('[data-edit]');
    if (host) { if (!host.classList.contains('editing') && !host.classList.contains('saving')) startEdit(host); return; }
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    const id = el.dataset.id;
    if (el.dataset.closedlg && $('#dlg').open) $('#dlg').close();
    switch (a) {
      case 'home': S.planId = null; S.cmd = ''; S.cmdMsg = ''; closePanel(); render(); break;
      case 'open-plan': S.planId = id; S.view = 'grid'; S.cmd = ''; S.cmdMsg = ''; render(); break;
      case 'ask-claude': askClaude(el.dataset.text != null ? el.dataset.text : (($('#cmd') || {}).value || '').trim()); break;
      case 'cmd-pick': {
        const q = el.dataset.q, name = el.dataset.name;
        const i = S.cmd.toLowerCase().indexOf(q.toLowerCase());
        runCommand(i >= 0 ? S.cmd.slice(0, i) + name + S.cmd.slice(i + q.length) : S.cmd);
        break;
      }
      case 'view': S.view = el.dataset.view; render(); break;
      case 'zoom': S.zoom = el.dataset.zoom; render(); break;
      case 'new-plan': planDialog(null); break;
      case 'edit-plan': planDialog(plan()); break;
      case 'new-task': S.newParent = ''; openPanel('new'); break;
      case 'add-subtask': S.newParent = id; S.collapsed.delete(id); S.freshPanel = true; openPanel('new'); break;
      case 'toggle': if (S.collapsed.has(id)) S.collapsed.delete(id); else S.collapsed.add(id); render(); break;
      case 'indent': await nestTask(id, 'in'); break;
      case 'outdent': await nestTask(id, 'out'); break;
      case 'open-task': openPanel(id); break;
      case 'close-panel': closePanel(); break;
      case 'del-task': deleteTask(); break;
      case 'people': peopleDialog(); break;
      case 'check-schedule': scheduleDialog(C.proposals(S.m)); break;
      case 'refresh': try { await loadAll(); render(); toast('Up to date'); } catch (err) { toast(err.message, true); } break;
      case 'signout':
        if (token && window.google && google.accounts.oauth2.revoke) google.accounts.oauth2.revoke(token, () => {});
        token = null; tokenExp = 0; hint = ''; store.clear(); waiters = [];
        S.rows = {}; closePanel(); showSignin('Signed out.'); $('#main').innerHTML = ''; break;
      case 'baseline': {
        const tasks = S.m.tasks.filter(t => !S.m.children.has(t['Task ID']));
        if (!tasks.length || !confirm('Set the baseline for every task in this plan to its current dates?')) break;
        await save(() => updateRows('Tasks', tasks.map(t => Object.assign({}, t, { 'Baseline start': t['Start date'], 'Baseline end': t['End date'] }))), 'Baseline set');
        break;
      }
      case 'add-dep': {
        const pred = $('#dep-pred').value;
        if (!pred) { toast('Pick a predecessor first.', true); break; }
        await addDependency(pred, S.panelTask, $('#dep-type').value, Number($('#dep-lag').value) || 0);
        break;
      }
      case 'edit-dep': depDialog(id); break;
      case 'set-default-owner':
        setDefaultOwner(el.dataset.name); peopleDialog();
        if (!$('#panel').hidden) renderPanel();
        toast(`${el.dataset.name} is now the default owner`);
        break;
      case 'holidays': holidaysDialog(); break;
      case 'del-holiday': {
        const h = S.rows.Holidays.find(x => x['Holiday ID'] === id);
        if (h && await save(() => deleteRows('Holidays', [h]), 'Removed')) holidaysDialog();
        break;
      }
      case 'create-holidays': {
        if (await save(createHolidaysTab, 'Holidays tab created')) holidaysDialog();
        break;
      }
      case 'adopt-person': {
        const o = { 'Person ID': newId('People'), Nickname: el.dataset.name, Role: el.dataset.name === ME ? 'Me' : '' };
        if (await save(() => appendRows('People', [o]), 'Added')) peopleDialog();
        break;
      }
      case 'more':
        openDialog(`<form class="dlg menu"><h2>More</h2>
          ${S.planId ? `<button type="button" class="btn" data-action="edit-plan" data-closedlg="1">Edit plan</button>
          <button type="button" class="btn" data-action="baseline" data-closedlg="1">Set baseline</button>` : ''}
          <button type="button" class="btn" data-action="people" data-closedlg="1">People</button>
          <button type="button" class="btn" data-action="holidays" data-closedlg="1">Holidays</button>
          <button type="button" class="btn" data-action="refresh" data-closedlg="1">↻ Refresh from sheet</button>
          <button type="button" class="btn" data-action="signout" data-closedlg="1">Sign out</button>
          <div class="dlg-actions"><button class="btn" value="cancel" formnovalidate>Close</button></div></form>`, () => {});
        break;
      case 'del-dep': {
        const d = S.rows.Dependencies.find(x => x['Dependency ID'] === id);
        if (d) await save(() => deleteRows('Dependencies', [d]), 'Dependency removed');
        break;
      }
      case 'add-comment': {
        const text = $('#com-text').value.trim();
        if (!text) break;
        const c = { 'Comment ID': newId('Comments'), 'Task ID': S.panelTask, 'Date and time': C.nowStamp(), Author: ME, Comment: text };
        await save(() => appendRows('Comments', [c]), 'Update posted');
        break;
      }
      case 'del-person': {
        const p = S.rows.People.find(x => x['Person ID'] === id);
        if (p && await save(() => deleteRows('People', [p]))) peopleDialog();
        break;
      }
    }
  });

  document.addEventListener('change', async e => {
    const el = e.target;
    if (el.dataset.change === 'archived') { S.showArchived = el.checked; render(); }
    else if (el.dataset.change === 'hidedone') { S.hideDone = el.checked; render(); }
    else if (el.dataset.change === 'boardby') { S.boardBy = el.value; render(); }
    else if (el.dataset.dep) {
      const d = S.rows.Dependencies.find(x => x['Dependency ID'] === el.dataset.dep);
      if (!d) return;
      const o = Object.assign({}, d, { [el.dataset.depfield]: el.type === 'number' ? (Number(el.value) || 0) : el.value });
      if (await save(() => updateRows('Dependencies', [o]), 'Dependency updated')) {
        const props = C.proposals(S.m);
        if (props.length) scheduleDialog(props, 'This change means some tasks now start too early.');
      }
    }
  });

  // Command bar: Compare runs the change locally, Ask Claude hands it over.
  document.addEventListener('submit', e => {
    if (e.target.id !== 'cmd-form') return;
    e.preventDefault();
    const text = $('#cmd').value.trim();
    S.cmd = text;
    if (e.submitter && e.submitter.value === 'claude') { askClaude(text); return; }
    if (!text) { $('#cmd').focus(); return; }
    runCommand(text);
  });

  document.addEventListener('input', e => {
    if (e.target.id === 'cmd') { S.cmd = e.target.value; return; }
    if (e.target.dataset.input !== 'search') return;
    const q = e.target.value.trim().toLowerCase();
    $$('table.grid tbody tr').forEach(tr => { tr.hidden = q && !tr.dataset.name.includes(q); });
  });

  // Board drag and drop.
  document.addEventListener('dragstart', e => {
    const c = e.target.closest && e.target.closest('[data-drag]');
    if (c) { e.dataTransfer.setData('text/plain', c.dataset.drag); c.classList.add('dragging'); }
  });
  document.addEventListener('dragend', e => { const c = e.target.closest && e.target.closest('[data-drag]'); if (c) c.classList.remove('dragging'); });
  document.addEventListener('dragover', e => { const col = e.target.closest && e.target.closest('[data-drop]'); if (col) { e.preventDefault(); col.classList.add('over'); } });
  document.addEventListener('dragleave', e => { const col = e.target.closest && e.target.closest('[data-drop]'); if (col && !col.contains(e.relatedTarget)) col.classList.remove('over'); });
  document.addEventListener('drop', async e => {
    const col = e.target.closest && e.target.closest('[data-drop]');
    if (!col) return;
    e.preventDefault();
    col.classList.remove('over');
    const t = task(e.dataTransfer.getData('text/plain'));
    const key = col.dataset.drop;
    const field = S.boardBy;
    if (!t || String(t[field] || (field === 'Status' ? 'Not started' : '')) === key) return;
    const o = Object.assign({}, t, { [field]: key, 'Last updated': C.nowStamp() });
    if (field === 'Status' && key === 'Completed') o['% complete'] = 100;
    if (field === 'Status' && key === 'In progress' && !(+o['% complete'] > 0)) o['% complete'] = 0;
    await save(() => updateRows('Tasks', [o]), `Moved to ${key || '(none)'}`);
  });

  document.addEventListener('keydown', e => {
    const host = e.target.closest && e.target.closest('[data-edit]');
    if (host && e.target === host && (e.key === 'Enter' || e.key === 'F2')) { e.preventDefault(); startEdit(host); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#panel').hidden && !$('#dlg').open) closePanel(); });

  // Pick up changes Claude made in the sheet when you come back to the tab.
  window.addEventListener('focus', async () => {
    if ($('#app').hidden) return;
    if (!tokenValid()) { showReconnect(); return; }
    if (Date.now() - S.loadedAt < 60000) return;
    if (!$('#panel').hidden || $('#dlg').open || editing) return;
    try { await loadAll(); render(); } catch (_) { /* shown on next action */ }
  });

  async function openApp() {
    await loadAll();
    $('#signin').hidden = true;
    $('#app').hidden = false;
    readHash();
    render();
  }

  $('#signin-btn').addEventListener('click', async () => {
    try {
      $('#signin-btn').disabled = true;
      setSigninMsg('Signing in…');
      await requestToken();
      await openApp();
    } catch (e) {
      setSigninMsg(e.message);
    } finally {
      $('#signin-btn').disabled = false;
    }
  });
  $('#reconnect-btn').addEventListener('click', () => {
    requestToken().catch(e => toast(e.message, true));
  });

  if (window.google && google.accounts && google.accounts.oauth2) gisReady();
  else window.__gisLoaded = gisReady;

  // Still signed in from last time: go straight in.
  if (tokenValid()) {
    $('#signin').hidden = true;
    $('#app').hidden = false;
    setStatus('Loading…');
    openApp().catch(e => { showSignin(e.message); });
  } else {
    showSignin(hint ? 'Welcome back. Tap to continue.' : '');
    if (!hint) setSigninMsg('Sign in with Google to open your plans.');
  }
})();
