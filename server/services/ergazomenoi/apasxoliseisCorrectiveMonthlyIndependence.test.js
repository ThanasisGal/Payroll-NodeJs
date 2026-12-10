'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const hooks=require('../../controllers/ergazomenoi/erganhController').__orphanDailyCalculationTestHooks;
const {completeSyntheticEmploymentTerms}=require('../../../test/fixtures/employeeCompleteProfileFixture');
const {canonicalize}=require('./apasxoliseisPeriodFrozenSnapshotService');
const {reconstructCorrectedHistoricalResult}=require('./apasxoliseisPeriodCorrectiveService');
const {saveCorrectiveResult,closeCorrectiveCase}=require('./apasxoliseisPeriodLifecycleService');
const {startOfWeekMondayUtc,addDaysUtc,dateKeyUtc}=require('../../utils/date/mondaySundayWeek');
const sha=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
function fixture(month='2026-11',last='rest'){
 const end=dateKeyUtc(new Date(Date.UTC(+month.slice(0,4),+month.slice(5,7),0)));
 const scope={team:'THA',company_kod:'610000000000000000000001',ypokatasthma:'0000',period_start:month+'-01',period_end:end};
 const profile={...completeSyntheticEmploymentTerms({pragmatikoOromisthio:10,nomimoOromisthio:8}),kodikos:'0001',hmeromhnia_proslhpshs:'2020-01-01',ypokatasthma:'0000'};
 const rows=[];
 for(let date=startOfWeekMondayUtc(scope.period_start);dateKeyUtc(date)<=end;date=addDaysUtc(date,1)){
  const key=dateKeyUtc(date),isLast=key===end;let rest=[0,6].includes(date.getUTCDay());
  if(isLast)rest=last==='rest';
  const start=isLast&&last==='night'?'21:00':'09:00';
  const finish=isLast&&last==='night'?'08:00':isLast&&last==='overtime'?'20:00':'17:00';
  rows.push({_id:'synthetic-'+key,team:scope.team,company_kod:scope.company_kod,ypokatasthma:'0000',kodikos:'0001',hmeromhnia:key,
   kathgoria_ergasias:rest?'ΑΝ':'ΕΡΓ',kathgoria_ergasias_apologistika:rest?'ΑΝ':'ΕΡΓ',repo:rest,repo_apologistika:rest,
   ores_ergasias:rest?0:8,apo_ora_01:rest?'':start,eos_ora_01:rest?'':'17:00',
   cards_apo_ora_01:rest?'':start,cards_eos_ora_01:rest?'':finish,cards_ores_ergasias:rest?0:8,
   ores_ergasias_apologistika:0,ores_pragmatikhs_ergasias_apologistika:0,is_locked:true,effective_profile_resolved:profile});
 }
 const baseline=canonicalize({snapshot_schema_version:'employment-period-frozen:v3',source_calculation_version:'employment-calculation:v2',scope,
  employees:[profile],weekly_calculation_context:{rows:structuredClone(rows),profile_history:[],calendar_facts:[...rows.map(r=>({hmeromhnia:r.hmeromhnia,is_holiday:false})),
   {hmeromhnia:dateKeyUtc(addDaysUtc(end,1)),is_holiday:false}]},
  daily_results:rows.filter(r=>r.hmeromhnia>=scope.period_start),payroll_results:[],deviations:[],
  policy_context:{rules:[],suspicious_short_card_policy:{apoysies_meionoyn_apodoxes:false,xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta:30}}});
 const corrections=baseline.daily_results.map(r=>({type:'RECALCULATE_DERIVED_RESULTS',employee_kodikos:'0001',date:r.hmeromhnia}));
 return {baseline,scope,corrections};
}
const adapters={runAuthoritativeWeek:hooks.runFrozenAuthoritativeEmploymentWeek,
 runAuthoritativeDailySlice:input=>hooks.runFrozenAuthoritativeEmploymentWeek({...input,monthlyDailySlice:true})};
function calculate(f){return reconstructCorrectedHistoricalResult({baselineSnapshot:f.baseline,commands:f.corrections,...adapters});}
test('36/30 original case: monthly daily completion, unchanged cards and locked facts, unknown December obligation, frozen SHA intact',()=>{
 const f=fixture(),before=sha(f.baseline),result=calculate(f);
 assert.equal(f.baseline.weekly_calculation_context.rows.length,36);assert.equal(result.correctedRows.length,30);
 assert.equal(result.correctedContext.result_status,'MONTHLY_COMPLETE');
 const debt=result.correctedContext.weekly_settlements[0];assert.equal(debt.amount,null);assert.equal(debt.status,'PENDING');
 assert.equal(debt.target_period_start,'2026-12-01');assert.equal(debt.week_start,'2026-11-30');
 for(const row of result.correctedRows){const original=f.baseline.daily_results.find(x=>x.hmeromhnia===row.hmeromhnia);
  for(const field of ['cards_apo_ora_01','cards_eos_ora_01','is_locked'])assert.equal(row[field],original[field]);}
 assert.equal(sha(f.baseline),before);assert.equal(result.correctedRows.at(-1).compensation_breakdown_apologistika.payable.actualMinutes,0);
});
test('last-day work, daily overtime and night work remain in November while weekly-dependent differences stay explicitly pending',()=>{
 for(const kind of ['work','overtime','night']){
  const f=fixture('2026-11',kind),result=calculate(f),row=result.correctedRows.at(-1);
  assert.equal(result.correctedContext.result_status,'MONTHLY_COMPLETE');
  assert.equal(row.compensation_breakdown_apologistika.payable.actualMinutes,kind==='work'?480:660);
  assert.equal(row.ores_nominhs_yperorias_apologistika+(row.ores_nominhs_yperorias_nyxtas_apologistika||0),kind==='work'?0:2);
  assert.equal(row.compensation_breakdown_apologistika.weekly_settlement.amount,null);
  if(kind==='night')assert.ok(row.ores_nyxtas_apologistika>0);
 }
});
test('all seven month-end weekdays and December/January rollover need no future dates',()=>{
 const seen=new Set();
 for(let month=1;month<=12;month++){
  const f=fixture('2026-'+String(month).padStart(2,'0'));const weekday=new Date(f.scope.period_end).getUTCDay();
  if(seen.has(weekday)&&month!==12)continue;seen.add(weekday);
  const result=calculate(f);assert.equal(result.correctedRows.length,f.baseline.daily_results.length);
  assert.ok(result.correctedRows.every(r=>r.hmeromhnia<=f.scope.period_end));
  if(weekday!==0)assert.equal(result.correctedContext.result_status,'MONTHLY_COMPLETE');
  if(month===12)assert.equal(result.correctedContext.weekly_settlements[0].target_period_start,'2027-01-01');
 }
 assert.equal(seen.size,7);
});
test('01/12: same ACTIVE case previews without writes, binds pending obligations, approves atomically, rolls back audit failure and closes without December data',async()=>{
 const f=fixture(),original=sha(f.baseline);let state={record:{case_id:'monthly-case',status:'ACTIVE',result_version:0,
  baseline_snapshot_reference:'650000000000000000000099',baseline_fingerprint:original},audits:[]},active,failAudit=false;
 const query=fn=>({session(){return this;},async lean(){return structuredClone(fn());}});
 const correctiveModel={findOne:()=>query(()=>active.record),async findOneAndUpdate(filter,change){
  if(filter.result_version!==active.record.result_version)return null;Object.assign(active.record,change.$set);
  active.record.result_version+=change.$inc?.result_version||0;return structuredClone(active.record);}};
 const input={session:{userRole:'HR',userId:'630000000000000000000001',userName:'Συνθετικός'},scope:f.scope,caseId:'monthly-case',
  reason:'Διορθωτική ημερήσια εκκαθάριση Νοεμβρίου',requestId:'monthly-001',corrections:f.corrections,now:new Date('2026-12-01T10:00:00Z'),...adapters,
  correctiveModel,frozenModel:{findOne:()=>query(()=>({frozen_snapshot:f.baseline}))},
  auditModel:{async create(docs){active.audits.push(...structuredClone(docs));if(failAudit)throw Error('SYNTHETIC_AUDIT_FAILED');}},
  transactionRunner:async work=>{active=structuredClone(state);const result=await work({});state=active;return result;}};
 const preview=await saveCorrectiveResult({...input,previewOnly:true});
 assert.equal(preview.result_status,'MONTHLY_COMPLETE');assert.equal(preview.can_approve,true);assert.equal(state.record.result_version,0);assert.equal(state.audits.length,0);
 await assert.rejects(saveCorrectiveResult(input),{code:'CORRECTIVE_PREVIEW_CONFIRMATION_REQUIRED'});
 failAudit=true;await assert.rejects(saveCorrectiveResult({...input,confirmed:true,previewFingerprint:preview.preview_fingerprint}),/SYNTHETIC_AUDIT_FAILED/);
 assert.equal(state.record.result_version,0);failAudit=false;
 const saved=await saveCorrectiveResult({...input,confirmed:true,previewFingerprint:preview.preview_fingerprint});
 assert.equal(saved.record.result_version,1);assert.equal(saved.record.corrected_result.weekly_settlements.length,1);
 assert.equal(state.audits[0].details.weekly_settlements[0].amount,null);
 const replay=await saveCorrectiveResult({...input,confirmed:true,previewFingerprint:preview.preview_fingerprint});assert.equal(replay.idempotent,true);
 assert.equal(state.record.result_version,1);assert.equal(state.audits.length,2);
 const closed=await closeCorrectiveCase(input);assert.equal(closed.status,'CLOSED');assert.equal(sha(f.baseline),original);
});
test('future cards cannot change November daily results or the obligation identity; internal gaps and duplicate dates still fail',()=>{
 const f=fixture('2026-11','overtime'),original=calculate(f);
 const future=structuredClone(f.baseline.weekly_calculation_context.rows.at(-1));
 for(let day=1;day<=6;day++)f.baseline.weekly_calculation_context.rows.push({...future,_id:'future-'+day,hmeromhnia:'2026-12-0'+day,
  cards_apo_ora_01:'06:00',cards_eos_ora_01:'23:00'});
 const later=calculate(f);assert.deepEqual(later.correctedRows,original.correctedRows);
 assert.deepEqual(later.correctedContext.weekly_settlements,original.correctedContext.weekly_settlements);
 for(const malformed of ['missing','duplicate']){const broken=fixture();
  if(malformed==='missing')broken.baseline.weekly_calculation_context.rows=broken.baseline.weekly_calculation_context.rows.filter(r=>r.hmeromhnia!=='2026-11-10');
  else broken.baseline.weekly_calculation_context.rows.push(structuredClone(broken.baseline.weekly_calculation_context.rows.at(-1)));
  assert.throws(()=>calculate(broken),{code:'CORRECTIVE_FROZEN_WEEK_INCOMPLETE'});
 }
});
test('an actual daily holiday dependency after midnight is reported rather than silently assumed',()=>{
 const f=fixture('2026-11','night');f.baseline.weekly_calculation_context.calendar_facts=
  f.baseline.weekly_calculation_context.calendar_facts.filter(fact=>fact.hmeromhnia!=='2026-12-01');
 assert.throws(()=>calculate(f),{code:'CORRECTIVE_DAILY_CALENDAR_REQUIRED'});
});
function economicHarness(){
 const f=fixture('2026-11','overtime'),original=sha(f.baseline);
 let state={record:{case_id:'economic-case',status:'ACTIVE',result_version:0,
  baseline_snapshot_reference:'650000000000000000000099',baseline_fingerprint:original},audits:[]},active,failAudit=false;
 const incoming=[{settlement_id:'a'.repeat(64),employee_kodikos:'0001',week_start:'2026-10-26',week_end:'2026-11-01',
  source_case_id:'october-case',source_period_start:'2026-10-01',target_period_start:'2026-11-01',
  source_result_fingerprint:'b'.repeat(64),source_baseline_fingerprint:'c'.repeat(64),amount:null,
  status:'PENDING',source_dates:['2026-10-31'],details:{yperergasiaHours:2}}];
 const query=fn=>({session(){return this;},async lean(){return structuredClone(fn());}});
 const input={session:{userRole:'HR',userId:'630000000000000000000001',userName:'Συνθετικός'},scope:f.scope,caseId:'economic-case',
  reason:'Διορθωμένες Απασχολήσεις με χωριστή οικονομική εκκρεμότητα',requestId:'economic-001',corrections:f.corrections,
  now:new Date('2026-12-01T10:00:00Z'),...adapters,
  correctiveModel:{findOne:()=>query(()=>active.record),async findOneAndUpdate(filter,change){
   if(filter.result_version!==active.record.result_version)return null;Object.assign(active.record,structuredClone(change.$set));
   active.record.result_version+=change.$inc?.result_version||0;return structuredClone(active.record);}},
  frozenModel:{findOne:()=>query(()=>({frozen_snapshot:f.baseline}))},
  auditModel:{async create(docs){active.audits.push(...structuredClone(docs));if(failAudit)throw Error('SYNTHETIC_AUDIT_FAILED');}},
  loadPendingWeeklySettlements:async()=>structuredClone(incoming),
  transactionRunner:async work=>{active=structuredClone(state);const result=await work({});state=active;return result;}};
 return {input,incoming,state:()=>state,f,original,failAudit:value=>{failAudit=value;}};
}
test('incoming financial obligation permits 01/12 preview, separate approval, atomic save and employment closure without future data',async()=>{
 const h=economicHarness(),before=sha(h.state());const p=await saveCorrectiveResult({...h.input,previewOnly:true});
 assert.equal(sha(h.state()),before);assert.equal(p.can_approve,true);assert.equal(p.result_status,'MONTHLY_COMPLETE');
 const debt=p.economic_deferral.obligations.find(x=>x.direction==='INCOMING');
 assert.equal(debt.amount,null);assert.equal(debt.details.amount,null);assert.equal(debt.source_case_id,'october-case');
 assert.deepEqual(debt.details.details,{yperergasiaHours:2});assert.equal(debt.target_period_start,'2026-11-01');assert.match(debt.fingerprint,/^[a-f0-9]{64}$/);
 await assert.rejects(saveCorrectiveResult(h.input),{code:'CORRECTIVE_PREVIEW_CONFIRMATION_REQUIRED'});
 h.failAudit(true);await assert.rejects(saveCorrectiveResult({...h.input,confirmed:true,previewFingerprint:p.preview_fingerprint}),/SYNTHETIC_AUDIT_FAILED/);
 assert.equal(sha(h.state()),before);h.failAudit(false);
 const saved=await saveCorrectiveResult({...h.input,confirmed:true,previewFingerprint:p.preview_fingerprint});
 assert.equal(saved.record.corrected_result.economic_deferral.financially_settled,false);
 assert.equal(saved.record.corrected_context.economic_deferral.fingerprint,p.economic_deferral.fingerprint);
 assert.deepEqual(h.state().audits[0].details.economic_deferral,p.economic_deferral);
 assert.equal(saved.record.corrected_result.weekly_settlements[0].amount,null);
 assert.ok(saved.record.corrected_result.daily_results.every(row=>row.hmeromhnia<='2026-11-30'));
 const closed=await closeCorrectiveCase(h.input);assert.equal(closed.status,'CLOSED');
 assert.deepEqual(closed.corrected_result.economic_deferral,p.economic_deferral);
 assert.equal(sha(h.f.baseline),h.original);
 for(const row of closed.corrected_result.daily_results){const original=h.f.baseline.daily_results.find(x=>x.hmeromhnia===row.hmeromhnia);
  for(const key of ['cards_apo_ora_01','cards_eos_ora_01','is_locked'])assert.equal(row[key],original[key]);}
 assert.equal(closed.corrected_context.weekly_settlement_receipts,undefined);
});
test('reruns retain obligations no longer returned by the loader, and changed evidence invalidates approval',async()=>{
 const h=economicHarness();let p=await saveCorrectiveResult({...h.input,previewOnly:true});
 h.incoming[0].details.yperergasiaHours=3;
 await assert.rejects(saveCorrectiveResult({...h.input,confirmed:true,previewFingerprint:p.preview_fingerprint}),{code:'CORRECTIVE_PREVIEW_CONFIRMATION_REQUIRED'});
 p=await saveCorrectiveResult({...h.input,previewOnly:true});await saveCorrectiveResult({...h.input,confirmed:true,previewFingerprint:p.preview_fingerprint});
 const retained=structuredClone(h.state().record.corrected_result.economic_deferral.obligations);h.incoming.length=0;
 delete h.state().record.corrected_context.economic_deferral; // Retain the signed result even if the context copy is absent.
 const command={...h.input,requestId:'economic-002'};const later=await saveCorrectiveResult({...command,previewOnly:true});
 assert.deepEqual(later.economic_deferral.obligations,retained);
 await saveCorrectiveResult({...command,confirmed:true,previewFingerprint:later.preview_fingerprint});
 assert.deepEqual(h.state().record.corrected_result.economic_deferral.obligations,retained);
});
test('economic-only incoming items never bypass real missing employment dates',async()=>{
 const h=economicHarness();h.f.baseline.weekly_calculation_context.rows=h.f.baseline.weekly_calculation_context.rows.filter(row=>row.hmeromhnia!=='2026-11-10');
 const before=sha(h.state());await assert.rejects(saveCorrectiveResult({...h.input,previewOnly:true}),{code:'CORRECTIVE_FROZEN_WEEK_INCOMPLETE'});
 assert.equal(sha(h.state()),before);
});
test('payroll endpoint service refuses a deferred closed case before any financial write',async()=>{
 const h=economicHarness(),p=await saveCorrectiveResult({...h.input,previewOnly:true});
 await saveCorrectiveResult({...h.input,confirmed:true,previewFingerprint:p.preview_fingerprint});await closeCorrectiveCase(h.input);
 const record=h.state().record;const query=value=>({session(){return this;},async lean(){return value;}});
 const forbidden=new Proxy({}, {get(){throw Error('FINANCIAL_ACCESS_FORBIDDEN');}});
 await assert.rejects(require('./apasxoliseisCorrectivePayrollPostingService').postCorrectivePayroll({
  session:h.input.session,scope:h.input.scope,caseId:'economic-case',employeeKodikos:'0001',typosApodoxon:'001',
  reason:'Συνθετική απόπειρα',requestId:'forbidden',indexGuard:async()=>{},transactionRunner:async work=>work({}),
  postingModel:{findOne:()=>query(null)},correctiveModel:{findOne:()=>query(record)},
  payrollModel:forbidden,balanceModel:forbidden,frozenModel:forbidden,auditModel:forbidden}),{code:'CORRECTIVE_ECONOMIC_DEFERRED_TO_PAYROLL'});
});
