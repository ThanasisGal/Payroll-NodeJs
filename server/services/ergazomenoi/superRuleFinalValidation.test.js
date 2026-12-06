'use strict';
const {test,before,after,mock}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),Module=require('node:module');
const mongoose=require('mongoose');mongoose.set('autoIndex',false);mongoose.set('autoCreate',false);
let hooks;
before(()=>{require('../../../test/fixtures/forbidRealSettlementMongo').forbidRealSettlementMongo(mock);
 const load=Module._load;try{Module._load=function(r,p,m){if(r==='libxmljs2')return {};if(r==='../../config/aws')return {s3Client:{}};return load.call(this,r,p,m);};hooks=require('../../controllers/ergazomenoi/erganhController').__orphanDailyCalculationTestHooks;}finally{Module._load=load;}});
after(()=>mock.restoreAll());
const terms={kodikos:'SYNTHETIC',hmeres_ergasias_ebdomadas:5,ores_ergasias_ebdomadas:40,mo_oron_hmerhsias_ergasias:8,kathestos_apasxolhshs:'0',typos_apasxolhshs:'0',typos_ebdomadas:'5HMERH',dialleima_se_lepta:0,evelikth_proselefsh:0,pososto_prosayxhshs_6hs_hmeras:40,nomimoOromisthio:10,pragmatikoOromisthio:10};
const row=(date='2026-09-28',start='08:00',end='16:00')=>({_id:'507f1f77bcf86cd799439101',kodikos:'SYNTHETIC',hmeromhnia:date,kathgoria_ergasias:'ΕΡΓ',repo:false,ores_ergasias:8,apo_ora_01:'08:00',eos_ora_01:'16:00',cards_apo_ora_01:start,cards_eos_ora_01:end,cards_ores_ergasias:8,is_locked:false});
function calculate(r,p=terms,total=2400){const plan = require('./apasxoliseisEmploymentDailyCalculationAdapterService').buildEmploymentDailyCalculationUpdate({row:r,effectiveEmployee:p,argiesDateSet:new Set(),weeklyState:{weeklyRegularCardsMinutes:total,processedRegularMinutes:0,weeklyOverworkCapMinutes:300,weeklyLegalLimitMinutes:2400,usedOverworkMinutes:0,isFirstPartialWeek:false},operations:hooks.AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS});return {...r,...plan.sanitizedUpdate};}
test('independent clock expectations: eight work hours, one absent hour, eight night hours and eight Sunday hours',()=>{
 let r=calculate(row());assert.equal(r.ores_ergasias_apologistika,8);assert.equal(r.ores_apoysias_apologistika,0);
 r=calculate({...row('2026-09-28','08:00','15:00'),cards_ores_ergasias:7});assert.equal(r.ores_ergasias_apologistika,7);assert.equal(r.ores_apoysias_apologistika,1);
 r=calculate({...row('2026-09-28','22:00','06:00'),apo_ora_01:'22:00',eos_ora_01:'06:00'});assert.equal(r.ores_nyxtas_apologistika,8);
 r=calculate(row('2026-10-04'));assert.equal(r.ores_argion_prosayxhsh_apologistika,8);
 for(const field of ['ores_prostheths_ergasias_apologistika','ores_yperergasias_apologistika','ores_nominhs_yperorias_apologistika','ores_paranomhs_yperorias_apologistika'])assert.equal(calculate(row())[field],0,field);
});
test('a four-hour contract and five actual hours produce one additional hour',()=>{
 const r=calculate({...row('2026-09-28','08:00','13:00'),eos_ora_01:'12:00',ores_ergasias:4,cards_ores_ergasias:5},{...terms,kathestos_apasxolhshs:'1',typos_apasxolhshs:'1',ores_ergasias_ebdomadas:20,mo_oron_hmerhsias_ergasias:4});assert.equal(r.ores_prostheths_ergasias_apologistika,1);
});
test('28 September through 4 October: seven actual days make the seventh hour illegal in its entirety',()=>{
 const rows=Array.from({length:7},(_,i)=>({...row(new Date(Date.UTC(2026,8,28+i)).toISOString().slice(0,10),'08:00',i===6?'09:00':'16:00'),repo:i===6,kathgoria_ergasias:i===6?'ΑΝ':'ΕΡΓ',cards_ores_ergasias:i===6?1:8}));
 const result=require('./apasxoliseisWeeklySixthSeventhDayPolicyService').analyzeWeeklySixthSeventhDay({weekRows:rows,effectiveProfile:{...terms,hmeres_ergasias_ebdomadas:6,typos_ebdomadas:'6HMERH'},hourlyRate:10});assert.equal(result.seventhDay.hmeromhnia,'2026-10-04');assert.equal(result.seventhDay.actualWorkHours,1);assert.equal(result.seventhDay.illegalOvertimeHours,1);
});
test('Chromium uses production number formatting, provisional indication and separate HR completion',async()=>{
 const browser=await require('playwright').chromium.launch({headless:true});try{const page=await browser.newPage();await page.setContent('<div id="employmentReviewStage4Summary"></div><main></main>');
 await page.addScriptTag({path:require.resolve('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers')});await page.addScriptTag({path:require.resolve('../../../public/js/ergazomenoi/programmata/accountingControlResult')});
 const source=fs.readFileSync(require.resolve('../../../public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy'),'utf8');const section=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
 await page.addScriptTag({content:section('function num(value)', 'function hasMeaningfulValue')+section('function renderStage4Summary(', 'function workflowStagePendingText(')});
 const result=await page.evaluate(()=>{const n=EmploymentReviewNumbers,f='ores_nominhs_yperorias_apologistika';const rows=[{[f]:2,history_terms_unavailable:true},{[f]:0},{[f]:null}];document.querySelector('main').textContent=rows.map(r=>hours(n.dailyNumber(r,f))+' '+n.validity(r,f)).join(' | ');renderStage4Summary([{lifecycle_projection:{stages:{stage4:{business_status:'COMPLETED',pending_count:0,history_pending:true,all_results_documented:false}}}}]);return {text:document.querySelector('main').textContent,status:document.querySelector('#employmentReviewStage4Summary').textContent};});
 assert.match(result.text,/2\.00 PROVISIONAL/);assert.match(result.text,/0\.00 DOCUMENTED/);assert.match(result.text,/Μη διαθέσιμο UNAVAILABLE/);assert.match(result.status,/τεκμηρίωση δεν έχει ολοκληρωθεί/);
 }finally{await browser.close();}
});

test('independent long-day limits: one overwork hour, three legal hours and one illegal hour',()=>{
 const r=calculate({...row('2026-09-28','08:00','21:00'),cards_ores_ergasias:13},terms,3000);
 assert.equal(r.ores_ergasias_apologistika,13);
 assert.equal(r.ores_yperergasias_apologistika,1);
 assert.equal(r.ores_nominhs_yperorias_apologistika,3);
 assert.equal(r.ores_paranomhs_yperorias_apologistika,1);
});
test('independent sixth-day duration in the September/October week is eight hours',()=>{
 const rows=Array.from({length:7},(_,i)=>({...row(new Date(Date.UTC(2026,8,28+i)).toISOString().slice(0,10)),repo:i>=5,kathgoria_ergasias:i>=5?'ΑΝ':'ΕΡΓ',cards_ores_ergasias:i===6?0:8,cards_apo_ora_01:i===6?'':'08:00',cards_eos_ora_01:i===6?'':'16:00'}));
 const result=require('./apasxoliseisWeeklySixthSeventhDayPolicyService').analyzeWeeklySixthSeventhDay({weekRows:rows,effectiveProfile:terms,hourlyRate:10});assert.equal(result.sixthDay.sixthDayHours,8);
});
test('same recorded cross-month week: initial daily work and frozen reassessment agree with forty known hours',()=>{
 const f=require('../../../test/fixtures/employeeActiveHistoryFixture').employeeActiveHistoryFixture('SYNTHETIC');
 const employee={...f.employee,...terms};
 const rows=Array.from({length:7},(_,i)=>({...row(new Date(Date.UTC(2026,8,28+i)).toISOString().slice(0,10)),_id:String(i+1).padStart(24,'0'),ypokatasthma:'0000',repo:i>=5,kathgoria_ergasias:i>=5?'ΑΝ':'ΕΡΓ',ores_ergasias:i>=5?0:8,cards_ores_ergasias:i>=5?0:8,apo_ora_01:i>=5?'':'08:00',eos_ora_01:i>=5?'':'16:00',cards_apo_ora_01:i>=5?'':'08:00',cards_eos_ora_01:i>=5?'':'16:00',effective_profile_resolved:employee}));
 const snapshot={scope:{...f.scope,ypokatasthma:'0000',period_start:'2026-09-28',period_end:'2026-10-04'},employees:[employee],weekly_calculation_context:{profile_history:f.history,calendar_facts:[]},applied_repo_transfers:[]};
 const before=structuredClone(rows);const final=hooks.runFrozenAuthoritativeEmploymentWeek({employeeKodikos:'SYNTHETIC',weekStart:'2026-09-28',frozenRows:rows,baselineSnapshot:snapshot});
 for(let i=0;i<7;i++){const initial=calculate(rows[i],employee);assert.equal(initial.ores_ergasias_apologistika,i<5?8:0);assert.equal(final.correctedRows[i].ores_ergasias_apologistika,i<5?8:0);for(const field of ['ores_apoysias_apologistika','ores_nyxtas_apologistika','ores_argion_prosayxhsh_apologistika','ores_prostheths_ergasias_apologistika','ores_yperergasias_apologistika','ores_nominhs_yperorias_apologistika','ores_paranomhs_yperorias_apologistika']) {assert.equal(initial[field],0,'initial '+field);assert.equal(final.correctedRows[i][field],0,'reassessment '+field);}}
 assert.deepEqual(rows,before);
});
