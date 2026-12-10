'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const F=require('../fixtures/employeeHistoryApprovedProposalMongo');
const {saveCorrectiveResult}=require('../../server/services/ergazomenoi/apasxoliseisPeriodLifecycleService');
const hooks=require('../../server/controllers/ergazomenoi/erganhController').__orphanDailyCalculationTestHooks;
const binary=process.env.PAYROLL_APPROVED_PROPOSAL_TEST_MONGOD;
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
test('real isolated MongoDB atomically commits historical policy and audit; audit failure rolls everything back', {skip:!binary,timeout:60000},async t=>{
 const db=await F.startApprovedProposalMongo(binary);t.after(db.close);
 const C=db.connection.model('PolicyCorrectiveCase',require('../../server/models/apasxoliseisPeriodCorrectiveCase').schema.clone());
 const A=db.connection.model('PolicyLifecycleAudit',require('../../server/models/apasxoliseisPeriodLifecycleAudit').schema.clone());
 await C.createCollection();await A.createCollection();
 const mongoose=require('mongoose'),scope={team:'THA',company_kod:String(new mongoose.Types.ObjectId()),ypokatasthma:'0000',period_start:new Date('2026-11-01'),period_end:new Date('2026-11-30')};
 const employee={...require('../fixtures/employeeCompleteProfileFixture').completeSyntheticEmploymentTerms({dialleima_se_lepta:30,pragmatikoOromisthio:10,nomimoOromisthio:8}),kodikos:'0001',dialleima_entos_ektos_orarioy:false,hmeromhnia_proslhpshs:'2025-09-16',hmeromhnia_isxyos_oron_ergasias_apo:'2025-09-16',energos:true};
 const rows=Array.from({length:7},(_,i)=>({_id:String(new mongoose.Types.ObjectId()),kodikos:'0001',ypokatasthma:'0000',hmeromhnia:new Date(Date.UTC(2026,10,2+i)).toISOString(),kathgoria_ergasias:'ΜΕ',kathgoria_ergasias_apologistika:'ΜΕ',ores_ergasias:0,cards_ores_ergasias:0,ores_ergasias_apologistika:0,ores_apoysias_apologistika:0,is_locked:true,effective_profile_resolved:employee}));
 Object.assign(rows[3],{kathgoria_ergasias:'ΕΡΓ',kathgoria_ergasias_apologistika:'ΕΡΓ',apo_ora_01:'10:00',eos_ora_01:'18:00',cards_apo_ora_01:'10:00',cards_eos_ora_01:'18:00',cards_ores_ergasias:8,ores_ergasias:8});
 const snapshot={scope,snapshot_schema_version:'employment-period-frozen:v3',source_calculation_version:'employment-calculation:v2',employees:[employee],daily_results:rows,weekly_calculation_context:{rows,profile_history:[employee],calendar_facts:[]},policy_context:{rules:[],suspicious_short_card_policy:{apoysies_meionoyn_apodoxes:false}},deviations:[],payroll_results:[]};
 const frozenId=new mongoose.Types.ObjectId(),fingerprint=hash(JSON.stringify(snapshot));
 await db.frozenModel.collection.insertOne({...scope,_id:frozenId,frozen_snapshot:snapshot,frozen_snapshot_fingerprint:fingerprint});
 await C.collection.insertOne({...scope,case_id:'isolated-policy',status:'ACTIVE',result_version:0,baseline_snapshot_reference:frozenId,baseline_fingerprint:fingerprint});
 const raw=()=>db.connection.db.collection(db.frozenModel.collection.name).findOne({_id:frozenId},{raw:true});const before=hash(await raw());
 let fail=false;
 const input={session:{userRole:'HR',userId:String(new mongoose.Types.ObjectId()),userName:'Απομονωμένη δοκιμή'},scope,caseId:'isolated-policy',reason:'Δοκιμή πραγματικής ατομικότητας',requestId:'isolated-policy-001',
  historicalPolicySupplement:{value:30,from:'2026-11-02',to:'2026-11-08',source:'Συνθετικό αποδεικτικό',reason:'Ελεγχόμενη δοκιμή',confirmed:true},
  corrections:[{type:'RECALCULATE_DERIVED_RESULTS',employee_kodikos:'0001',date:'2026-11-05'}],runAuthoritativeWeek:hooks.runFrozenAuthoritativeEmploymentWeek,
  correctiveModel:C,frozenModel:db.frozenModel,auditModel:{async create(docs,options){await A.create(docs,options);if(fail)throw Error('INJECTED_AFTER_AUDIT_INSERT');}},
  transactionRunner:async work=>{const s=await db.connection.startSession();try{let out;await s.withTransaction(async()=>{out=await work(s)});return out;}finally{await s.endSession();}}};
 const preview=await saveCorrectiveResult({...input,previewOnly:true});
 fail=true;await assert.rejects(saveCorrectiveResult({...input,confirmed:true,previewFingerprint:preview.preview_fingerprint}),/INJECTED_AFTER_AUDIT_INSERT/);
 assert.equal((await C.findOne({case_id:'isolated-policy'}).lean()).result_version,0);assert.equal(await A.countDocuments({}),0);assert.equal(hash(await raw()),before);
 fail=false;await saveCorrectiveResult({...input,confirmed:true,previewFingerprint:preview.preview_fingerprint});
 const saved=await C.findOne({case_id:'isolated-policy'}).lean();assert.equal(saved.result_version,1);assert.equal(saved.corrected_context.historical_policy_supplement.value,30);
 assert.equal(await A.countDocuments({}),2);assert.equal((await A.findOne({event_type:'CORRECTIVE_CALCULATION'}).lean()).details.historical_policy_supplement.value,30);assert.equal(hash(await raw()),before);
});

test('isolated MongoDB: concurrent opens, competing approvals, shared evidence and rollback', {skip:!binary,timeout:60000},async t=>{
 const db=await F.startApprovedProposalMongo(binary);t.after(db.close);
 const mongoose=require('mongoose');
 const {openCorrectiveCase}=require('../../server/services/ergazomenoi/apasxoliseisPeriodLifecycleService');
 const P=require('../../server/services/ergazomenoi/correctiveHistoricalPolicyService');
 const C=db.connection.model('PolicyConcurrencyCase',require('../../server/models/apasxoliseisPeriodCorrectiveCase').schema.clone());
 const A=db.connection.model('PolicyConcurrencyAudit',require('../../server/models/apasxoliseisPeriodLifecycleAudit').schema.clone());
 await C.createCollection();await C.createIndexes();await A.createCollection();
 const company=new mongoose.Types.ObjectId();
 await db.companyModel.collection.insertOne({_id:company,team:'THA',__v:0});
 const actor={userRole:'HR',userId:String(new mongoose.Types.ObjectId()),userName:'Συνθετικός εγκριτής'};
 const base={team:'THA',company_kod:String(company),period_start:new Date('2026-11-01'),period_end:new Date('2026-11-30')};
 const transactionRunner=async work=>{const s=await db.connection.startSession();try{return await s.withTransaction(()=>work(s));}finally{await s.endSession();}};
 const loadCertifiedCompanyPolicy=options=>P.loadCompanyCertifications(options,{companyModel:db.companyModel,auditModel:A});
 async function seed(scope,employee){
  const rows=Array.from({length:7},(_,i)=>({_id:String(new mongoose.Types.ObjectId()),kodikos:employee,
   ypokatasthma:scope.ypokatasthma,hmeromhnia:new Date(+scope.period_start+(1+i)*86400000).toISOString(),is_locked:true}));
  const snapshot={scope,snapshot_schema_version:'employment-period-frozen:v3',source_calculation_version:'synthetic',daily_results:rows,
   weekly_calculation_context:{rows},policy_context:{suspicious_short_card_policy:{apoysies_meionoyn_apodoxes:false}}};
  const _id=new mongoose.Types.ObjectId(),fingerprint=hash(JSON.stringify(snapshot));
  await db.frozenModel.collection.insertOne({...scope,_id,frozen_snapshot:snapshot,frozen_snapshot_fingerprint:fingerprint});
  await db.periodControlModel.collection.insertOne({...scope,status:'FINALIZED',frozen_snapshot_id:_id,frozen_snapshot_fingerprint:fingerprint});
  const open={session:actor,scope,reason:'Συνθετικό άνοιγμα',correctiveModel:C,auditModel:A,periodControlModel:db.periodControlModel,indexGuard:null,transactionRunner};
  return {open, save:{...open,frozenModel:db.frozenModel,loadCertifiedCompanyPolicy,
   corrections:[{type:'RECALCULATE_DERIVED_RESULTS',employee_kodikos:employee,date:rows[3].hmeromhnia.slice(0,10)}],
   runAuthoritativeWeek:({frozenRows})=>({correctedRows:frozenRows})},frozenId:_id,initialHash:fingerprint};
 }
 const one=await seed({...base,ypokatasthma:'0001'},'0001');
 const two=await seed({...base,ypokatasthma:'0002'},'0002');
 const opening=await Promise.allSettled([openCorrectiveCase(one.open),openCorrectiveCase(one.open)]);
 const opened=opening.find(result=>result.status==='fulfilled').value;
 assert.ok(opening.every(result=>result.status==='fulfilled'?result.value.case_id===opened.case_id:result.reason.code==='CORRECTIVE_CASE_ALREADY_ACTIVE'));
 assert.equal(await C.countDocuments({...one.open.scope,status:'ACTIVE'}),1);
 assert.equal((await openCorrectiveCase(one.open)).case_id,opened.case_id);
 assert.equal(await A.countDocuments({...one.open.scope,event_type:'CORRECTIVE_OPEN'}),1);
 await assert.rejects(openCorrectiveCase({...one.open,session:{...actor,userRole:'USER'}}),{code:'CRITICAL_EMPLOYMENT_DECISION_NOT_AUTHORIZED'});
 const second=await openCorrectiveCase(two.open);
 const first={...one.save,caseId:opened.case_id,requestId:'company-30',historicalPolicySupplement:{value:30,confirmed:true},requiresNewSubmission:true};
 const competing={...two.save,caseId:second.case_id,requestId:'company-0',historicalPolicySupplement:{value:0,confirmed:true}};
 const preview=input=>saveCorrectiveResult({...input,previewOnly:true});
 const apply=(input,p)=>saveCorrectiveResult({...input,confirmed:true,previewFingerprint:p.preview_fingerprint});
 const p1=await preview(first),p2=await preview(competing);
 assert.equal((await db.companyModel.collection.findOne({_id:company})).__v,0);
 const failedAudit={create:async (...args)=>{await A.create(...args);throw Error('INJECTED_AFTER_AUDIT');}};
 await assert.rejects(apply({...first,auditModel:failedAudit},p1),/INJECTED_AFTER_AUDIT/);
 assert.equal((await db.companyModel.collection.findOne({_id:company})).__v,0);
 assert.equal(await A.countDocuments({event_type:'CORRECTIVE_CALCULATION'}),0);
 assert.equal((await C.findOne({case_id:opened.case_id}).lean()).result_version,0);
 const attempts=await Promise.allSettled([apply(first,p1),apply(competing,p2)]);
 const winner=attempts.findIndex(result=>result.status==='fulfilled');assert.ok(winner>=0);
 assert.equal(attempts[1-winner].reason?.code,'CORRECTIVE_HISTORICAL_POLICY_INVALID');
 const records=await A.find({event_type:'CORRECTIVE_CALCULATION'}).lean();
 assert.equal(records.length,1);
 const evidence=records[0].details.historical_policy_supplement;
 assert.equal(evidence.attested_by,actor.userId);assert.match(evidence.certificate_fingerprint,/^[a-f0-9]{64}$/);
 assert.equal(evidence.value,winner===0?30:0);
 const reuse={...[competing,first][winner],requestId:'reuse-on-another-employee',historicalPolicySupplement:null,
  session:{...actor,userId:String(new mongoose.Types.ObjectId())}};
 const reused=await preview(reuse);assert.equal(reused.policy_required,undefined);
 const persisted=await apply(reuse,reused);
 assert.equal(persisted.record.requires_new_submission,winner===1);
 assert.equal(persisted.record.corrected_context.historical_policy_supplement.attested_by,actor.userId);
 assert.equal(await A.countDocuments({'details.historical_policy_supplement.confirmed':true}),1);
 assert.equal(await A.countDocuments({'details.reused_company_certificate':evidence.certificate_fingerprint}),1);
 const flags=await A.find({event_type:'SUBMISSION_NEEDED_DETERMINATION'}).lean();
 assert.deepEqual(flags.map(row=>row.details.requires_new_submission).sort(),[false,true]);
 for(const item of [one,two]){
  const document=await db.frozenModel.collection.findOne({_id:item.frozenId});
  assert.equal(hash(JSON.stringify(document.frozen_snapshot)),item.initialHash);
 }
});
