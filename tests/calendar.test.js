const C = require('../core.js');
const assert = require('assert');
const D = s => C.dnum(s.length === 5 ? '2026-' + s : s);
const H = [
  { Date: '2026-11-30', Holiday: 'Bonifacio Day', Type: 'Regular holiday' },
  { Date: '2026-12-08', Holiday: 'Feast of the Immaculate Conception of Mary', Type: 'Special non-working day' },
  { Date: '2026-12-24', Holiday: 'Christmas Eve', Type: 'Additional special non-working day' },
  { Date: '2026-12-25', Holiday: 'Christmas Day', Type: 'Regular holiday' },
  { Date: '2026-12-30', Holiday: 'Rizal Day', Type: 'Regular holiday' },
  { Date: '2026-12-31', Holiday: 'Last Day of the Year', Type: 'Special non-working day' },
  { Date: '2027-02-25', Holiday: 'EDSA Anniversary', Type: 'Special working day' },
  { Date: '2026-12-12', Holiday: 'Make-up Saturday', Type: 'Company', 'Day off': 'No' }
];
const cal = C.calendar(H);
// Basics
assert(!cal.isWork(D('12-05')) && !cal.isWork(D('12-08')) && cal.isWork(D('12-09')) && cal.isWork(D('12-12')) && cal.isWork(C.dnum('2027-02-25')));
assert.equal(cal.count(D('12-03'), D('12-04')), 2);
assert.equal(cal.count(D('12-05'), D('12-07')), 1);           // Sat–Mon = Monday only
assert.equal(cal.count(D('12-07'), D('12-11')), 4);           // Tue 8th is a holiday
assert.equal(cal.count(D('12-10'), D('12-14')), 4);           // Thu, Fri, working Sat 12th, Mon
assert.equal(cal.count(D('12-21'), D('12-31')), 5);           // 21,22,23,28,29
for (let n = D('11-20'); n < D('2027-01-20'); n++) { if (cal.isWork(n)) assert.equal(cal.date(cal.idx(n)), n); }
assert.equal(cal.next(D('12-05')), D('12-07')); assert.equal(cal.prev(D('12-08')), D('12-07'));
assert.equal(cal.name(D('12-08')), 'Feast of the Immaculate Conception of Mary'); assert.equal(cal.name(D('12-06')), 'Weekend');

// The Christmas plan on this calendar
const { tasks, deps } = require('./fixture.js');
const m = C.model(tasks, deps, 'P', cal);
const iss = C.issues(m, '2026-11-27');
const of = id => iss.filter(i => i.task && i.task['Task ID'] === id).map(i => i.msg);
assert(of('X17').some(x => /entirely on days off/.test(x)), JSON.stringify(of('X17')));       // review on Dec 8
assert(of('X18').some(x => /too early.*Earliest start is 2026-12-10/.test(x)), JSON.stringify(of('X18')));
assert(of('X13').some(x => /Starts on a day off/.test(x)));
// Commands count working days
let r = C.parseCommand(m, 'Key visual +1', '2026-11-27');
assert.equal(r.label, 'Key visual +1 working day');
assert.deepEqual([...r.seeds.get('X12') ? [r.seeds.get('X12').s, r.seeds.get('X12').e] : []], [D('12-04'), D('12-07')]);
r = C.parseCommand(m, 'Email setup takes 2 days', '2026-11-27');   // Dec 8 holiday -> Dec 9–10
assert.deepEqual([r.seeds.get('X19').s, r.seeds.get('X19').e], [D('12-09'), D('12-10')]);
r = C.parseCommand(m, 'Launch → Dec 26', '2026-11-27');           // Saturday -> Monday 28th
assert.equal(r.seeds.get('X24').s, D('12-28'));
r = C.parseCommand(m, 'Launch 1 week later', '2026-11-27');       // 5 working days incl. the working Saturday
assert.equal(r.seeds.get('X24').s, D('12-16'));
// Check schedule proposes working-day moves past the holiday
const props = C.proposals(m);
const ps = id => props.find(p => p.task['Task ID'] === id);
assert.equal(ps('X18').newS, D('12-10'));
assert.equal(ps('X24').newS, D('12-11'));
// Scenario: launch moves past Christmas holidays, in-market keeps working-day length
const sc = C.scenarios(m, C.parseCommand(m, 'Launch +1', '2026-11-27').seeds);
const slide = sc.find(x => x.key === 'slide');
assert.equal(slide.milestone.new, D('12-11'));
const ew = slide.moves.find(x => x.task['Task ID'] === 'X25');
assert.equal(ew.newDur, ew.oldDur);
assert(cal.isWork(ew.newS) && cal.isWork(ew.newE));
console.log('all calendar tests passed');
