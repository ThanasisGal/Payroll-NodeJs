'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),Module=require('node:module');
const mongoose=require('mongoose');mongoose.connect=mongoose.createConnection=()=>{throw Error('DATABASE_FORBIDDEN');};
mongoose.Query.prototype.exec=()=>{throw Error('DATABASE_FORBIDDEN');};
const load=Module._load;let hooks;
try{Module._load=function(r,p,m){if(r==='libxmljs2')return{};if(r==='../../config/aws')return{s3Client:{}};return load.call(this,r,p,m);};
 hooks=require('./erganhController').__orphanDailyCalculationTestHooks;}finally{Module._load=load;}
const {buildEmploymentDailyCalculationUpdate:daily}=require('../../services/ergazomenoi/apasxoliseisEmploymentDailyCalculationAdapterService');
const {resolveOrphanCardResolution:resolve,isApprovedOrphanResolution}=require('../../services/ergazomenoi/apasxoliseisOrphanCardResolutionService');
const {recordedFlexibleArrival}=require('../../utils/ergazomenoi/recordedFlexibleArrival');
const {completeSyntheticEmploymentTerms}=require('../../../test/fixtures/employeeCompleteProfileFixture');
const numbers=require('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers');
const profile={...completeSyntheticEmploymentTerms({dialleima_se_lepta:0,evelikth_proselefsh:120}),dialleima_entos_ektos_orarioy:false};
const row={kodikos:'0001',hmeromhnia:'2026-11-28',kathgoria_ergasias:'ΕΡΓ',kathgoria_ergasias_apologistika:'ΕΡΓ',ores_ergasias:8,
 apo_ora_01:'10:00',eos_ora_01:'18:00',is_locked:false};
const split={...row,apo_ora_01:'10:00',eos_ora_01:'13:00',apo_ora_02:'16:00',eos_ora_02:'21:00'};
const run=(rec,flex=120,extra={})=>daily({row:rec,effectiveEmployee:{...profile,evelikth_proselefsh:flex},argiesDateSet:new Set(),
 operations:hooks.AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS,...extra});
const hasBook=plan=>['01','02','03'].some(p=>plan.update[`apo_ora_${p}_apologistika`]&&plan.update[`eos_ora_${p}_apologistika`]);
const sha=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
test('#4 approved entry-only and exit-only: 09:57–17:57 gives 8h or 7.5h with external break; raw cards and approval preserved',()=>{
 for(const [start,end]of [['09:57',''],['','17:57']])for(const minutes of [0,30]){
  const rec={...row,hmeromhnia:'2026-11-27',cards_apo_ora_01:start,cards_eos_ora_01:end},before=sha(rec),employee={...profile,dialleima_se_lepta:minutes};
  const approval=resolve({row:rec,contextRows:[rec],effectiveEmployee:employee,manualInterval:{start:'09:57',end:'17:57'},riskAcknowledged:true});
  const result=hooks.buildApprovedOrphanDailyDerivedUpdate({row:rec,effectiveEmployee:employee,argiesDateSet:new Set(),approvedOrphanResolution:approval,
   companySettings:{xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta:0}});
  const out={...result.workingRow,...result.derivedUpdate};assert.equal(isApprovedOrphanResolution(out),true);
  assert.equal(out.ores_ergasias_apologistika,minutes?7.5:8);assert.equal(numbers.dailyNumber(out,'ores_ergasias_apologistika'),minutes?7.5:8);
  assert.equal(out.cards_apo_ora_01,start);assert.equal(out.cards_eos_ora_01,end);assert.equal(sha(rec),before);
  const unapproved={...out};delete unapproved.orphan_card_resolution;assert.equal(isApprovedOrphanResolution(unapproved),false);
  assert.equal(hooks.getPayrollDailyWorkMinutes(unapproved,employee),0);
 }
});
test('#4 stale locked frozen zero remains zero: reads must not repair or reinterpret historical results',()=>{
 const frozen={...row,is_locked:true,cards_apo_ora_01:'09:57',cards_eos_ora_01:'',apo_ora_01_apologistika:'09:57',eos_ora_01_apologistika:'17:57',
  ores_ergasias_apologistika:0,compensation_breakdown_apologistika:{payable:{payableHours:0}}};const before=sha(frozen);
 assert.equal(numbers.dailyNumber(frozen,'ores_ergasias_apologistika'),0);assert.deepEqual(run(frozen).sanitizedUpdate,{});assert.equal(sha(frozen),before);
});
test('#5 exact user split TEST 1 requires accounting and TEST 2 remains empty',()=>{
 const first=run({...split,cards_apo_ora_01:'12:30',cards_eos_ora_01:'16:00',cards_apo_ora_02:'19:00',cards_eos_ora_02:'23:00'});
 assert.equal(hasBook(first),true);assert.ok(first.update.apo_ora_02_apologistika);
 const second=run({...split,cards_apo_ora_01:'10:30',cards_eos_ora_01:'13:30',cards_apo_ora_02:'16:30',cards_eos_ora_02:'21:30'});
 assert.equal(hasBook(second),false);assert.equal(second.update.ores_ergasias_apologistika,8);
});
test('#5 continuous: zero, inclusive limit, one minute over and early arrival',()=>{
 for(const [start,end,flex,expected]of [['10:00','18:00',0,false],['10:01','18:01',0,true],['12:00','20:00',120,false],['12:01','20:01',120,true],['09:59','17:59',120,true]]){
  assert.equal(hasBook(run({...row,cards_apo_ora_01:start,cards_eos_ora_01:end},flex)),expected,start);
 }
});
test('#5 28/11: permitted arrival does not alone declare accounting; actual 7h59 and different duration remain measured',()=>{
 const out=run({...row,cards_apo_ora_01:'10:04',cards_eos_ora_01:'18:03'},120,{proorhApoxorhshMinutes:30});
 assert.equal(hasBook(out),false);assert.equal(out.update.ores_pragmatikhs_ergasias_apologistika,479/60);
 const longer=run({...row,cards_apo_ora_01:'10:30',cards_eos_ora_01:'19:30'});
 assert.equal(longer.update.ores_pragmatikhs_ergasias_apologistika,9);
 assert.equal(hasBook(run({...row,cards_apo_ora_01:'10:04',cards_eos_ora_01:'18:03'},0)),true);
});
test('#5 continuous/split, split/continuous and two/three pair structure changes require accounting',()=>{
 for(const rec of [{...row,cards_apo_ora_01:'10:30',cards_eos_ora_01:'13:30',cards_apo_ora_02:'16:30',cards_eos_ora_02:'21:30'},
 {...split,cards_apo_ora_01:'10:30',cards_eos_ora_01:'18:30'},
 {...split,cards_apo_ora_01:'10:30',cards_eos_ora_01:'13:30',cards_apo_ora_02:'16:30',cards_eos_ora_02:'21:30',cards_apo_ora_03:'23:00',cards_eos_ora_03:'23:30'}])assert.equal(hasBook(run(rec)),true);
});
test('#5 historical flexibility wins over current value; separate approved leave still requires accounting',()=>{
 const hire='2025-01-01',history=[{hmeromhnia_proslhpshs:hire,hmeromhnia_allaghs_orarioy_apo:'2025-01-01',evelikth_proselefsh:120}];
 const current={hmeromhnia_proslhpshs:hire,hmeromhnia_allaghs_orarioy_apo:'2026-12-01',evelikth_proselefsh:0};
 const flex=recordedFlexibleArrival('2026-11-28',history,current);assert.equal(flex,120);
 const rec={...row,cards_apo_ora_01:'10:30',cards_eos_ora_01:'18:30'};assert.equal(hasBook(run(rec,flex)),false);
 assert.equal(hasBook(run(rec,flex,{approvedHourlyLeave:{creditedMinutes:30,arrangementEffective:true,protected:false,
  unexplainedMinutes:0,decision:{},workIntervals:[],creditedIntervals:[],creditedHours:0}})),true);
});

test('#5 split compliance: four exact cases use one daily shift and preserve raw work minutes',()=>{
 for(const [a,b,c,d,expected]of [['10:30','13:30','16:30','21:30',false],['12:30','16:00','19:00','23:00',true],
  ['10:30','13:30','17:00','22:00',true],['12:00','15:00','18:00','23:00',false]]){
  const rec={...split,cards_apo_ora_01:a,cards_eos_ora_01:b,cards_apo_ora_02:c,cards_eos_ora_02:d};
  const before=sha(rec),minutes=hooks.getPayrollDailyWorkMinutes(rec,profile);const result=run(rec);
  assert.equal(hasBook(result),expected,a+'/'+c);assert.equal(result.update.ores_pragmatikhs_ergasias_apologistika,minutes/60);
  assert.equal(sha(rec),before);if(expected)assert.ok(result.update.apo_ora_02_apologistika);
 }
});
test('#5 split compliance: extra, missing and differently indexed pairs retain structure checks',()=>{
 const cards={...split,cards_apo_ora_01:'10:30',cards_eos_ora_01:'13:30',cards_apo_ora_02:'16:30',cards_eos_ora_02:'21:30'};
 for(const rec of [{...cards,cards_apo_ora_03:'23:00',cards_eos_ora_03:'23:30'},
  {...cards,cards_apo_ora_02:'',cards_eos_ora_02:''},
  {...cards,apo_ora_03:'23:00',eos_ora_03:'23:30'},
  {...cards,cards_apo_ora_02:'',cards_eos_ora_02:'',cards_apo_ora_03:'16:30',cards_eos_ora_03:'21:30'}])assert.equal(hasBook(run(rec)),true);
});
test('#5 split compliance: existing final early-departure tolerance, duration and intermediate rest stay distinct',()=>{
 const cards={...split,cards_apo_ora_01:'10:30',cards_eos_ora_01:'13:30',cards_apo_ora_02:'16:30',cards_eos_ora_02:'21:29'};
 const tolerated=run(cards,120,{proorhApoxorhshMinutes:1});assert.equal(hasBook(tolerated),false);
 assert.equal(tolerated.update.ores_pragmatikhs_ergasias_apologistika,479/60);
 assert.equal(hasBook(run(cards,120,{proorhApoxorhshMinutes:0})),true);
 assert.equal(hasBook(run({...cards,cards_eos_ora_02:'21:28'},120,{proorhApoxorhshMinutes:1})),true);
 assert.equal(hasBook(run({...cards,cards_eos_ora_01:'13:29',cards_eos_ora_02:'21:30'},120,{proorhApoxorhshMinutes:30})),true);
 assert.equal(hasBook(run({...cards,cards_eos_ora_02:'21:31'})),true);
 const shortenedGap=run({...cards,cards_eos_ora_01:'13:31',cards_eos_ora_02:'21:30'});
 assert.equal(hasBook(shortenedGap),true);assert.equal(shortenedGap.update.apo_ora_02_apologistika,'16:30');
 assert.equal(shortenedGap.update.eos_ora_01_apologistika,'13:31');
});
test('#5 split compliance: historical daily limit, zero, boundary and a separate cause remain authoritative',()=>{
 const hire='2025-01-01',history=[{hmeromhnia_proslhpshs:hire,hmeromhnia_allaghs_orarioy_apo:hire,evelikth_proselefsh:120}];
 const flex=recordedFlexibleArrival('2026-11-28',history,{hmeromhnia_proslhpshs:hire,hmeromhnia_allaghs_orarioy_apo:'2026-12-01',evelikth_proselefsh:0});
 const rec={...split,cards_apo_ora_01:'12:00',cards_eos_ora_01:'15:00',cards_apo_ora_02:'18:00',cards_eos_ora_02:'23:00'};
 assert.equal(flex,120);assert.equal(hasBook(run(rec,flex)),false);assert.equal(hasBook(run(rec,0)),true);
 assert.equal(hasBook(run({...rec,cards_apo_ora_01:'12:01',cards_eos_ora_01:'15:01',cards_apo_ora_02:'18:01',cards_eos_ora_02:'23:01'},flex)),true);
 assert.equal(hasBook(run(rec,flex,{approvedHourlyLeave:{creditedMinutes:30,arrangementEffective:true,protected:false,
  unexplainedMinutes:0,creditedIntervals:[],creditedHours:0}})),true);
 const locked={...rec,is_locked:true,ores_ergasias_apologistika:0};const before=sha(locked);
 assert.deepEqual(run(locked).sanitizedUpdate,{});assert.equal(sha(locked),before);
});
