const C = require('../core.js');
const assert = require('assert');
// The Christmas campaign as it stands in the sheet (launch Dec 10).
const rows = [
  ['X01','Christmas campaign','','','',''],['X02','Planning','','','','X01'],['X03','Creative','','','','X01'],['X04','Review','','','','X01'],
  ['X05','Build','','','','X01'],['X06','Launch','','','','X01'],['X07','In market','','','','X01'],['X08','Wrap-up','','','','X01'],
  ['X09','Campaign brief','12-01','12-01','','X02'],['X10','Offer and audience','12-02','12-02','','X02'],['X11','Budget sign-off','12-03','12-03','','X02'],
  ['X12','Key visual','12-03','12-04','','X03'],['X13','Email copy and design','12-05','12-07','','X03'],['X14','SMS copy','12-05','12-06','','X03'],
  ['X15','Ad creatives','12-05','12-07','','X03'],['X16','Social content','12-05','12-07','','X03'],['X17','Brand and compliance review','12-08','12-08','','X04'],
  ['X18','Final sign-off','12-09','12-09','','X04'],['X19','Email setup','12-08','12-08','','X05'],['X20','SMS setup','12-08','12-08','','X05'],
  ['X21','Ad campaign setup','12-08','12-08','','X05'],['X22','Social content calendar','12-08','12-08','','X05'],['X23','Test sends and tracking check','12-09','12-09','','X05'],
  ['X24','Campaign launch','12-10','12-10','Yes','X06'],['X25','Email waves','12-10','12-24','','X07'],['X26','SMS waves','12-10','12-24','','X07'],
  ['X27','Ads running','12-10','12-25','','X07'],['X28','Social posting','12-10','12-25','','X07'],['X29','Weekly performance checks','12-13','12-26','','X07'],
  ['X30','Results report','12-26','12-30','','X08']];
const tasks = rows.map(([id,n,s,e,ms,p]) => ({'Task ID':id,'Plan ID':'P','Task name':n,'Start date':s?'2026-'+s:'','End date':e?'2026-'+e:'',Milestone:ms||'No','Parent task ID':p,Status:'Not started',Owner:'Winston'}));
const L = [['09','10'],['10','11'],['10','12'],['12','13'],['13','17'],['12','14'],['14','17'],['12','15'],['15','17'],['12','16'],['16','17'],['17','18'],['13','19'],['19','23'],['14','20'],['20','23'],['15','21'],['21','23'],['16','22'],['22','23'],['11','21'],['18','24'],['23','24'],['24','25','SS'],['24','26','SS'],['24','27','SS'],['24','28','SS'],['24','29','SS',3],['27','30'],['28','30']];
const deps = L.map(([a,b,t,l]) => ({'Dependency ID':a+b,'Predecessor task ID':'X'+a,'Successor task ID':'X'+b,'Type (FS/SS/FF/SF)':t||'FS','Lag (days)':l||0}));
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
