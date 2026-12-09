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
