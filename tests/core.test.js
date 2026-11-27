const C = require('../core.js');
const assert = require('assert');
const T = (id, s, e, extra={}) => ({'Task ID':id,'Plan ID':'P1','Task name':id,'Start date':s,'End date':e,Status:'Not started',Owner:'Win',...extra});
const D = (a,b,type='FS',lag=0) => ({'Dependency ID':a+b,'Predecessor task ID':a,'Successor task ID':b,'Type (FS/SS/FF/SF)':type,'Lag (days)':lag});

// FS chain with a violation: B starts before A ends
let tasks=[T('A','2026-12-01','2026-12-05'),T('B','2026-12-04','2026-12-06'),T('C','2026-12-01','2026-12-02')];
let deps=[D('A','B')];
let m=C.model(tasks,deps,'P1');
let p=C.proposals(m);
assert.equal(p.length,1); assert.equal(C.fromDnum(p[0].newS),'2026-12-06'); assert.equal(C.fromDnum(p[0].newE),'2026-12-08');
let iss=C.issues(m,'2026-11-27');
assert(iss.some(i=>i.task&&i.task['Task ID']==='B'&&/too early/.test(i.msg)));
// critical path: A and B critical, C not
assert(m.critical.has('A')&&m.critical.has('B')&&!m.critical.has('C'), [...m.critical]);

// SS with lag 2
m=C.model([T('A','2026-12-01','2026-12-05'),T('B','2026-12-02','2026-12-04')],[D('A','B','SS',2)],'P1');
assert.equal(C.fromDnum(C.proposals(m)[0].newS),'2026-12-03');
// FF: B must end >= A end
m=C.model([T('A','2026-12-01','2026-12-10'),T('B','2026-12-01','2026-12-03')],[D('A','B','FF')],'P1');
assert.equal(C.fromDnum(C.proposals(m)[0].newE),'2026-12-10');
// SF: B end >= A start
m=C.model([T('A','2026-12-10','2026-12-12'),T('B','2026-12-01','2026-12-03')],[D('A','B','Start-to-finish')],'P1');
assert.equal(C.fromDnum(C.proposals(m)[0].newE),'2026-12-10');
// cascade: A->B->C
m=C.model([T('A','2026-12-01','2026-12-10'),T('B','2026-12-05','2026-12-06'),T('C','2026-12-07','2026-12-08')],[D('A','B'),D('B','C')],'P1');
p=C.proposals(m); assert.equal(p.length,2); assert.equal(C.fromDnum(p[1].newS),'2026-12-13');
// cycle and downstream
m=C.model([T('A','2026-12-01','2026-12-02'),T('B','2026-12-03','2026-12-04'),T('X','2026-12-05','2026-12-06')],[D('A','B'),D('B','A'),D('B','X')],'P1');
assert.deepEqual(m.cycleIds.sort(),['A','B']);
assert(C.createsCycle(C.model([T('A','2026-12-01','2026-12-02'),T('B','2026-12-03','2026-12-04')],[D('A','B')],'P1'),'B','A'));
// summary rollup
m=C.model([T('S','',''),T('A','2026-12-01','2026-12-04',{'Parent task ID':'S','% complete':50}),T('B','2026-12-05','2026-12-08',{'Parent task ID':'S',Status:'Completed'})],[],'P1');
const s=m.eff.get('S'); assert.equal(C.fromDnum(s.s),'2026-12-01'); assert.equal(C.fromDnum(s.e),'2026-12-08'); assert.equal(s.pct,75);
assert.deepEqual(m.order.map(o=>o.depth),[0,1,1]);
// date parsing
assert.equal(C.parseDate(46357),'2026-12-01'); assert.equal(C.parseDate('2026-1-5'),'2026-01-05');
// issues: due date, milestone, bucket review
m=C.model([T('A','2026-12-01','2026-12-10',{'Due date':'2026-12-08',Bucket:'Build'}),T('B','2026-12-01','2026-12-02',{Bucket:'Build'}),T('C','2026-12-01','2026-12-02',{Bucket:'Build',Owner:''}),T('M','2026-12-20','',{Milestone:'Yes'})],[],'P1');
iss=C.issues(m,'2026-11-27');
assert(iss.some(i=>/after its due date/.test(i.msg)));
assert(iss.some(i=>/Milestone has no tasks/.test(i.msg)));
assert(iss.some(i=>/no review/.test(i.msg)));
assert(iss.some(i=>i.msg==='No owner'));
assert(!iss.some(i=>i.task&&i.task['Task ID']==='M'&&/Missing/.test(i.msg)));
// arrow path sanity
const ap=C.arrowPath(100,10,1,200,40,1,34);
assert(ap.startsWith('M100,10') && ap.endsWith('L200,40') && (ap.match(/Q/g)||[]).length===2, ap);
const back=C.arrowPath(100,10,1,50,40,1,34);
assert((back.match(/Q/g)||[]).length===4 && back.includes(',27'), back);
const tight=C.arrowPath(100,10,1,100,44,1,34); assert((tight.match(/Q/g)||[]).length===4 && tight.includes(',27'), tight);
assert(!/NaN/.test(C.arrowPath(100,40,1,200,40,1,34)+C.arrowPath(100,10,-1,50,40,1,34)));
console.log('all core tests passed');
