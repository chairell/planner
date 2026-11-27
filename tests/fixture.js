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
module.exports = { tasks, deps };
