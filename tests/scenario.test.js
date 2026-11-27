const C = require('../core.js');
const assert = require('assert');
const { tasks, deps } = require('./fixture.js');
const m = C.model(tasks, deps, 'P');
const D = s => C.dnum('2026-' + s);
const by = (sc, k) => sc.find(x => x.key === k);
const mv = (sc, id) => sc.moves.find(x => x.task['Task ID'] === id);

// Parser
let r = C.parseCommand(m, 'Creative +3', '2026-11-27');
assert(!r.error, r.error); assert.equal(r.seeds.size, 5); assert.equal(r.seeds.get('X13').s, D('12-08'));
r = C.parseCommand(m, 'Launch → Dec 14', '2026-11-27'); assert(!r.error, r.error); assert.equal(r.seeds.get('X24').s, D('12-14'));
r = C.parseCommand(m, 'move campaign launch to 14 Dec', '2026-11-27'); assert.equal(r.seeds.get('X24').s, D('12-14'));
r = C.parseCommand(m, 'Key visual ends Dec 5', '2026-11-27'); assert.equal(r.seeds.get('X12').e, D('12-05')); assert.equal(r.seeds.get('X12').s, D('12-03'));
r = C.parseCommand(m, 'delay key visual 2 days', '2026-11-27'); assert.equal(r.seeds.get('X12').s, D('12-05'));
r = C.parseCommand(m, 'pull in final sign-off by 1', '2026-11-27'); assert.equal(r.seeds.get('X18').s, D('12-08'));
r = C.parseCommand(m, 'Creative slips 3 days', '2026-11-27'); assert.equal(r.seeds.get('X16').e, D('12-10'));
r = C.parseCommand(m, 'Email setup takes 2 days', '2026-11-27'); assert.equal(r.seeds.get('X19').e, D('12-09'));
r = C.parseCommand(m, 'key visual 2026-12-06', '2026-11-27'); assert.equal(r.seeds.get('X12').s, D('12-06'));
r = C.parseCommand(m, 'Launch 1 week later', '2026-11-27'); assert.equal(r.seeds.get('X24').s, D('12-17'));
r = C.parseCommand(m, 'setup +1', '2026-11-27'); assert(r.error && r.candidates.length === 3, JSON.stringify(r.error));
r = C.parseCommand(m, 'Key visual 3', '2026-11-27'); assert(/\+ or/.test(r.error));
r = C.parseCommand(m, 'banana +2', '2026-11-27'); assert(/No task/.test(r.error));
assert.equal(C.parseLooseDate('Jan 5', C.dnum('2026-12-20')), C.dnum('2027-01-05'));

// Creative slips 3 days
let sc = C.scenarios(m, C.parseCommand(m, 'Creative +3', '2026-11-27').seeds);
assert.deepEqual(sc.map(x => x.key), ['slide', 'push', 'hold', 'only']);
let s = by(sc, 'slide');
assert.equal(s.milestone.new, D('12-13')); assert.equal(mv(s, 'X25').newE, D('12-27'));  // in-market shifts too
let p = by(sc, 'push');
assert.equal(p.milestone.new, D('12-13')); assert.equal(mv(p, 'X25').newE, D('12-27'));
let h = by(sc, 'hold');
assert(!h.feasible && /2026-12-13/.test(h.note), h.note);   // creative ends Dec 10, launch can't stay on Dec 10
let o = by(sc, 'only');
assert.equal(o.moves.length, 5); assert(o.conflicts.length >= 4);
assert(s.conflicts.length === 0 && p.conflicts.length === 0);

// Key visual slips 1 day: hold launch by squeezing creative
sc = C.scenarios(m, C.parseCommand(m, 'Key visual +1', '2026-11-27').seeds);
h = by(sc, 'hold');
assert(h.feasible, h.note); assert.equal(h.milestone.new, D('12-10')); assert(h.shortened >= 1);
assert.equal(h.conflicts.length, 0, JSON.stringify(h.conflicts.map(c => c.succ['Task name'])));
assert(h.moves.every(x => x.newE <= D('12-09') || x.seed || x.task['Task ID'] > 'X23'));

// Launch moved: slide carries in-market and wrap-up, push only moves what must
sc = C.scenarios(m, C.parseCommand(m, 'Launch → Dec 14', '2026-11-27').seeds);
s = by(sc, 'slide'); assert.equal(mv(s, 'X30').newS, D('12-30')); assert.equal(s.finish.new, D('01-03') + 365);
h = by(sc, 'hold'); assert(h.feasible && h.title === 'Hold the finish date' && h.finish.new === D('12-30'), JSON.stringify([h.title,h.note,C.fromDnum(h.finish.new)]));
assert(mv(h, 'X25').newS === D('12-14') && mv(h, 'X25').newE < D('12-28'));
// Pulling earlier: slide pulls successors earlier but never before a dependency allows
sc = C.scenarios(m, C.parseCommand(m, 'Launch -1', '2026-11-27').seeds);
s = by(sc, 'slide'); assert.equal(mv(s, 'X25').newS, D('12-09'));
o = by(sc, 'only'); assert(o.conflicts.some(c => c.succ['Task ID'] === 'X24'));
assert.equal(C.weekendDays(D('12-05'), D('12-07')), 2);
console.log('all scenario tests passed');
