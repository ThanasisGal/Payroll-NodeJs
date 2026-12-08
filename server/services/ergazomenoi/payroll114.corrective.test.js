'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {normalizeCorrectionCommands,reconstructCorrectedHistoricalResult}=require('./apasxoliseisPeriodCorrectiveService');
const {saveCorrectiveResult}=require('./apasxoliseisPeriodLifecycleService');
const hooks=require('../../controllers/ergazomenoi/erganhController').__orphanDailyCalculationTestHooks;
const {resolveOrphanCardResolution}=require('./apasxoliseisOrphanCardResolutionService');
const {completeSyntheticEmploymentTerms}=require('../../../test/fixtures/employeeCompleteProfileFixture');
const sha=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const scope={team:'THA',company_kod:'610000000000000000000001',ypokatasthma:'0000',period_start:'2026-11-01',period_end:'2026-11-30'};
function frozen(reducesPay,tolerance){
 const profile={...completeSyntheticEmploymentTerms({dialleima_se_lepta:30,evelikth_proselefsh:120,pragmatikoOromisthio:10,nomimoOromisthio:8}),
  dialleima_entos_ektos_orarioy:false,_id:'620000000000000000000001',team:'THA',company_kod:scope.company_kod,kodikos:'0001',
  hmeromhnia_proslhpshs:'2025-09-16',hmeromhnia_isxyos_oron_ergasias_apo:'2025-09-16',energos:true};
 const policy={apoysies_meionoyn_apodoxes:reducesPay,xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta:tolerance};
 const rows=Array.from({length:7},(_,i)=>({...scope,_id:'65000000000000000000000'+i,kodikos:'0001',
  hmeromhnia:new Date(Date.UTC(2026,10,2+i)),kathgoria_ergasias:'ΜΕ',kathgoria_ergasias_apologistika:'ΜΕ',ores_ergasias:0,
  cards_ores_ergasias:0,ores_ergasias_apologistika:0,ores_pragmatikhs_ergasias_apologistika:0,ores_apoysias_apologistika:0,
  is_locked:false,effective_profile_resolved:profile}));
 let row={...rows[3],kathgoria_ergasias:'ΕΡΓ',kathgoria_ergasias_apologistika:'ΕΡΓ',apo_ora_01:'10:00',eos_ora_01:'18:00',
  cards_apo_ora_01:'10:00',cards_eos_ora_01:'',ores_ergasias:8};
 const approval=resolveOrphanCardResolution({row,contextRows:rows,effectiveEmployee:profile,manualInterval:{start:'10:00',end:'18:00'},riskAcknowledged:true});
 const derived=hooks.buildApprovedOrphanDailyDerivedUpdate({row,effectiveEmployee:profile,argiesDateSet:new Set(),approvedOrphanResolution:approval,companySettings:policy});
 row={...derived.workingRow,is_locked:true,compensation_breakdown_apologistika:{payable:{payableMinutes:0,payableHours:0}}};
 rows[3]=row;
 return require('./apasxoliseisPeriodFrozenSnapshotService').canonicalize({snapshot_schema_version:'employment-period-frozen:v3',source_calculation_version:'employment-calculation:v2',scope,
  employees:[profile],daily_results:structuredClone(rows),weekly_calculation_context:{rows:structuredClone(rows),profile_history:[profile],calendar_facts:[]},
  policy_context:{suspicious_short_card_policy:policy,rules:[]},deviations:[],payroll_results:[]});
}
const command={type:'RECALCULATE_DERIVED_RESULTS',employee_kodikos:'0001',date:'2026-11-05'};
test('derived-only frozen correction preserves cards, locks, approvals and original SHA; computes basic pay independently of premiums',()=>{
 for(const flag of [true,false])for(const tolerance of [0,30]){
  const baseline=frozen(flag,tolerance),before=sha(baseline);
  const result=reconstructCorrectedHistoricalResult({baselineSnapshot:baseline,commands:[command],runAuthoritativeWeek:hooks.runFrozenAuthoritativeEmploymentWeek});
  assert.equal(sha(baseline),before);const row=result.correctedRows.find(row=>String(row.hmeromhnia).startsWith('2026-11-05'));
  assert.ok(row);assert.equal(row.is_locked,true);assert.equal(row.cards_apo_ora_01,'10:00');assert.equal(row.cards_eos_ora_01,'');
  const pay=row.compensation_breakdown_apologistika.payable;
  assert.equal(pay.actualMinutes,450);assert.equal(pay.payableMinutes,!flag||tolerance?480:450);
  assert.equal(pay.breakToleranceCreditMinutes,tolerance?30:0);
  assert.equal(pay.paidAbsenceHours,!flag&&!tolerance?.5:0);
  assert.equal(result.correctedContext.correction_type,command.type);
  assert.equal(result.correctedRows.filter(row=>row.cards_eos_ora_01).length,0);
 }
 assert.throws(()=>normalizeCorrectionCommands({corrections:[{...command,intervals:[]}]}));
 for(const date of ['2026-99-99','2026-02-30'])assert.throws(()=>normalizeCorrectionCommands({corrections:[{...command,date}]}),{code:'INVALID_CORRECTIVE_COMMANDS'});
 const missing=frozen(false,30);delete missing.policy_context.suspicious_short_card_policy.apoysies_meionoyn_apodoxes;
 assert.throws(()=>reconstructCorrectedHistoricalResult({baselineSnapshot:missing,commands:[command],runAuthoritativeWeek:hooks.runFrozenAuthoritativeEmploymentWeek}),{code:'CORRECTIVE_FROZEN_POLICY_REQUIRED'});
});
test('derived correction requires the same authorized before/after preview; only a separate corrective record and audit commit; rollback is atomic',async()=>{
 const baseline=frozen(false,30),original=sha(baseline);let state={record:{case_id:'case114',status:'ACTIVE',result_version:0,
  baseline_snapshot_reference:'650000000000000000000099',baseline_fingerprint:original},audits:[]},active,failAudit=false;
 const query=fn=>({session(){return this;},async lean(){return structuredClone(fn());}});
 const correctiveModel={findOne:()=>query(()=>active.record),async findOneAndUpdate(_filter,change){Object.assign(active.record,change.$set);active.record.result_version++;return structuredClone(active.record);}};
 const frozenModel={findOne:()=>query(()=>({frozen_snapshot:baseline}))};
 const auditModel={async create(docs){active.audits.push(...structuredClone(docs));if(failAudit)throw Error('SYNTHETIC_AUDIT_FAILED');return docs;}};
 const transactionRunner=async work=>{active=structuredClone(state);const result=await work({});state=active;return result;};
 const input={session:{userRole:'HR',userId:'630000000000000000000001',userName:'Συνθετικός'},scope,caseId:'case114',reason:'Διόρθωση παράγωγων αποτελεσμάτων',
  requestId:'corrective-114-001',corrections:[command],runAuthoritativeWeek:hooks.runFrozenAuthoritativeEmploymentWeek,correctiveModel,frozenModel,auditModel,transactionRunner};
 await assert.rejects(saveCorrectiveResult(input),{code:'CORRECTIVE_PREVIEW_CONFIRMATION_REQUIRED'});
 const preview=await saveCorrectiveResult({...input,previewOnly:true});assert.equal(preview.preview,true);assert.equal(state.record.result_version,0);assert.equal(state.audits.length,0);
 await assert.rejects(saveCorrectiveResult({...input,confirmed:true,previewFingerprint:'Ω'.repeat(64)}),{code:'CORRECTIVE_PREVIEW_CONFIRMATION_REQUIRED'});
 assert.equal(preview.delta.totals.payable_minutes,480);failAudit=true;
 await assert.rejects(saveCorrectiveResult({...input,confirmed:true,previewFingerprint:preview.preview_fingerprint}),/SYNTHETIC_AUDIT_FAILED/);
 assert.equal(state.record.result_version,0);assert.equal(state.audits.length,0);failAudit=false;
 const applied=await saveCorrectiveResult({...input,confirmed:true,previewFingerprint:preview.preview_fingerprint});
 assert.equal(applied.record.result_version,1);assert.equal(state.audits.length,2);assert.equal(sha(baseline),original);
 assert.equal(applied.record.corrected_result.daily_results.find(row=>String(row.hmeromhnia).startsWith('2026-11-05')).compensation_breakdown_apologistika.payable.payableMinutes,480);
});
