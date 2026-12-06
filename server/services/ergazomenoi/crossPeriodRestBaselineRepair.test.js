'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const mongoose=require('mongoose');mongoose.set('autoIndex',false);mongoose.set('autoCreate',false);
mongoose.connect=mongoose.createConnection=()=>{throw Error('REAL_DB_FORBIDDEN');};
const historical=require('./apasxoliseisHistoricalPeriodReconstructionService');
const {getPeriodControl}=require('./apasxoliseisPeriodControlService');
const {writeCanonicalDailyClassification}=require('./apasxoliseisCanonicalDailyClassificationWriterService');
const {createCrossPeriodRestBusinessAdapters:create}=require('./crossPeriodRestBusinessAdapters');
const source=fs.readFileSync(require.resolve('./apasxoliseisHistoricalPeriodReconstructionService.test'),'utf8');
const store=Function(source.slice(source.indexOf('function matches('),source.indexOf('const transactionRunner ='))+'\nreturn store;')();
const scope={team:'T',company_kod:'C',ypokatasthma:'0000',period_start:new Date('2026-10-01'),period_end:new Date('2026-10-31')};
const raw={source_fingerprint:'a'.repeat(64),result_fingerprint:'b'.repeat(64),dependency_fingerprint:'c'.repeat(64),holiday_dependency_fingerprint:'d'.repeat(64)};
const baseline={...scope,status:'OPEN',version:8,active_calculation_id:'',historical_reconstruction_status:'COMPLETED',historical_reconstruction_version:8,historical_source_fingerprint:'e'.repeat(64),historical_result_fingerprint:'f'.repeat(64),historical_dependency_fingerprint:raw.dependency_fingerprint,historical_holiday_dependency_fingerprint:raw.holiday_dependency_fingerprint};
const q=v=>({session(){return this;},lean:async()=>v});
test('v8: explicit manual authorization creates pending v9 without rewriting historical fingerprints',async()=>{
 const s=store(baseline);
 const result=await historical.authorizeHistoricalReconstruction({scope,session:{userRole:'HR',userId:'507f191e810c19729de860ea',userName:'HR'},reason:'Αποκατάσταση βάσης μετά από χαρακτηρισμούς ΡΕΠΟ',requestId:'repair-v8-0001',confirmation:true,now:new Date('2026-12-04'),periodControlModel:s.model,auditModel:s.audit,transactionRunner:work=>work({inTransaction:()=>true}),fingerprintResolver:async()=>raw});
 assert.equal(result.record.historical_reconstruction_pending_version,9);
 assert.equal(result.record.historical_source_fingerprint,baseline.historical_source_fingerprint);
 assert.equal(result.record.historical_result_fingerprint,baseline.historical_result_fingerprint);
 assert.ok(s.audits.some(a=>a.event_type==='HISTORICAL_RECONSTRUCTION_REASSESS'));
});
test('v8: existing UI action becomes available while dependency validity remains CURRENT',async()=>{
 const state=await getPeriodControl({scope,now:new Date('2026-12-04'),periodControlModel:{findOne:()=>q(baseline)},historicalFingerprintResolver:async()=>raw});
 assert.equal(state.dependency_status,'CURRENT');assert.equal(state.can_historical_reassess,true);
});
test('new canonical decision records lock transition in the same transaction audit',async()=>{
 const session={},row={...scope,_id:'day',kodikos:'001',hmeromhnia:new Date('2026-10-02'),is_locked:false,repo_apologistika:false,kathgoria_ergasias_apologistika:'ΕΡΓ'};
 let audit;
 await writeCanonicalDailyClassification({row,classification:'REST_REPO',reason:'HR',actor_name:'HR',session,prodhlomenaModel:{updateOne:async(f,u,o)=>{assert.equal(o.session,session);assert.equal(u.$set.is_locked,true);return{matchedCount:1};}},prodhlomenaAuditModel:{create:async(a,o)=>{assert.equal(o.session,session);audit=a[0];}}});
 assert.equal(audit.oldValues.is_locked,false);assert.equal(audit.newValues.is_locked,true);
});
test('coordinator selects only reconstructed periods with actual changed fingerprints',async()=>{
 let changed=false;
 const control={...baseline,historical_source_fingerprint:raw.source_fingerprint,historical_result_fingerprint:raw.result_fingerprint};
 const a=create({models:{period:{find:()=>q([control])},privileges:{findOne:()=>q({privileges:{read:true}})},employee:{findOne:()=>q({})},daily:{find:()=>q([])}},loadStage3Context:async()=>{},writerBuilders:{Classification:async()=>{},Undo:async()=>{},Transfer:async()=>{}},readTransaction:work=>work({}),fingerprintResolver:async()=>({...raw,source_fingerprint:changed?'9'.repeat(64):raw.source_fingerprint}),coordinatorDependencies:{executionStore:{read:async()=>({phase1:'COMMITTED'})}}});
 const args={plan:{scope,dates:['2026-10-02'],employeeId:'employee',actor:{id:'507f191e810c19729de860ea',role:'HR'}},actorSession:{userId:'507f191e810c19729de860ea',userName:'HR',userRole:'HR',userStatus:'A',userTeam:'T',companyInUse:'C'},executionToken:{}};
 assert.equal((await a.readAfter(args)).affectedPeriods[0].needsReassessment,false);
 changed=true;assert.equal((await a.readAfter(args)).affectedPeriods[0].needsReassessment,true);
});
