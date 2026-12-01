// Inline edits (grid cells, board cards, Gantt rows, issues): node tests/edit.test.js
const C = require('../core.js');
const assert = require('assert');
const cal = C.calendar([{ Date: '2026-12-08', Holiday: 'Immaculate Conception', Type: 'Special non-working day' }]);
const base = { 'Task ID': 'T1', 'Task name': 'Key visual', 'Start date': '2026-12-03', 'End date': '2026-12-04', 'Due date': '2026-12-04', Status: 'Not started', '% complete': 0, Milestone: 'No' };
const ed = (f, v, t = base) => C.applyEdit(t, f, v, cal);

// Plain fields
assert.equal(ed('Task name', '  Hero visual ').task['Task name'], 'Hero visual');
assert(ed('Task name', '  ').error);
assert.equal(ed('Owner', 'Ana').task.Owner, 'Ana');
assert.equal(ed('Bucket', 'Creative').task.Bucket, 'Creative');
assert.equal(ed('Priority', 'Urgent').task.Priority, 'Urgent');
assert(ed('Notes', 'x').error);
assert.equal(base['Task name'], 'Key visual');            // never changes the original

// New start keeps the length in working days: Thu–Fri (2 days) from Mon 7th -> Mon 7, Wed 9 (Tue 8th is off)
let r = ed('Start date', '2026-12-07');
assert.deepEqual([r.task['Start date'], r.task['End date'], r.task['Duration (days)']], ['2026-12-07', '2026-12-09', 2]);
assert.equal(r.task['Due date'], '2026-12-09');            // due followed the end
// A start on a weekend snaps forward, with a note
r = ed('Start date', '2026-12-05');
assert.equal(r.task['Start date'], '2026-12-07');
assert(/weekend/.test(r.note));
// New end changes the length
r = ed('End date', '2026-12-10');
assert.deepEqual([r.task['Start date'], r.task['End date'], r.task['Duration (days)']], ['2026-12-03', '2026-12-10', 5]);
// An end on a holiday snaps back
r = ed('End date', '2026-12-08');
assert.equal(r.task['End date'], '2026-12-07');
assert(/Immaculate/.test(r.note));
// An end before the start keeps the length and moves the start back
r = ed('End date', '2026-12-02');
assert.deepEqual([r.task['Start date'], r.task['End date']], ['2026-12-01', '2026-12-02']);
// A due date set apart from the end stays put
r = ed('End date', '2026-12-10', Object.assign({}, base, { 'Due date': '2026-12-15' }));
assert.equal(r.task['Due date'], '2026-12-15');
r = ed('Due date', '2026-12-11');
assert.deepEqual([r.task['Due date'], r.task['End date']], ['2026-12-11', '2026-12-04']);
assert(ed('Due date', 'soon').error);
// Milestones stay one day
const ms = Object.assign({}, base, { Milestone: 'Yes', 'End date': '2026-12-03', 'Due date': '2026-12-03' });
r = ed('Start date', '2026-12-10', ms);
assert.deepEqual([r.task['Start date'], r.task['End date'], r.task['Due date']], ['2026-12-10', '2026-12-10', '2026-12-10']);
// Clearing a date
r = ed('End date', '');
assert.equal(r.task['End date'], '');
assert.equal(r.task['Duration (days)'], '');

// Status and % complete keep each other in step
assert.deepEqual((t => [t.Status, t['% complete']])(ed('Status', 'Completed').task), ['Completed', 100]);
assert.deepEqual((t => [t.Status, t['% complete']])(ed('% complete', '40').task), ['In progress', 40]);
assert.deepEqual((t => [t.Status, t['% complete']])(ed('% complete', '100').task), ['Completed', 100]);
const done = Object.assign({}, base, { Status: 'Completed', '% complete': 100 });
assert.deepEqual((t => [t.Status, t['% complete']])(ed('Status', 'In progress', done).task), ['In progress', 0]);
assert.deepEqual((t => [t.Status, t['% complete']])(ed('% complete', '80', done).task), ['In progress', 80]);
assert.deepEqual((t => [t.Status, t['% complete']])(ed('% complete', '150').task), ['Completed', 100]);
const half = Object.assign({}, base, { Status: 'In progress', '% complete': 50 });
assert.deepEqual((t => [t.Status, t['% complete']])(ed('Status', 'Blocked', half).task), ['Blocked', 50]);
assert(ed('% complete', 'lots').error);

console.log('edit tests passed');
