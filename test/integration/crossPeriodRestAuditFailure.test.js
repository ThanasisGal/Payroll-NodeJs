'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createCrossPeriodRestReassessmentCoordinator:create}=require('../../server/services/ergazomenoi/crossPeriodRestReassessmentCoordinator');
const {createCrossPeriodRestReassessmentExecutionStore:createStore}=require('../../server/services/ergazomenoi/crossPeriodRestReassessmentExecutionStore');
const scope={team:'test',company_kod:'test',ypokatasthma:'0000',period_start:new Date('2026-09-01'),period_end:new Date('2026-09-30')};
const fp=Object.fromEntries(['source','result','dependency','holiday'].map(k=>[k,'a'.repeat(64)]));
function plan(){return {scope,action:'CLASSIFY',confirmed:true,reason:'Synthetic audit check',employeeId:'test-employee',requestId:'test-audit:001',commandIdentity:'a'.repeat(64),actor:{id:'test-actor',role:'HR',authorization:'test'},confirmedAt:new Date(),dates:[new Date('2026-09-29')],weekStart:new Date('2026-09-28'),weekEnd:new Date('2026-10-04'),periods:[{scope,version:1,fingerprints:fp}]};}
for(const original of [Object.assign(new Error('private data and credentials must never be copied'),{code:'ORIGINAL_FAILURE'}),new Error('Cannot call `create()` with a session and multiple documents unless `ordered: true` is set')]) {
 test('STOPPED failure retains safe original cause: '+(original.code||'ordered'),async()=>{
  const p=plan();let row;
  const model={collection:{name:'Cross_Period_Rest_Reassessment_Executions'},db:{db:{listCollections:()=>({toArray:async()=>[{}]})}},create:async docs=>{row=structuredClone(docs[0]);return[row];},findOne:()=>({lean:async()=>structuredClone(row)}),findOneAndUpdate:async(filter,update)=>{assert.equal(filter.version,row.version);Object.assign(row,update.$set);row.version+=update.$inc.version;return structuredClone(row);}};
  const store=createStore({model,loadApproval:async()=>p,verifyEvidence:async()=>false,enabled:true});
  const noop=async()=>{};let writes=0,stopped=0;
  const run=create({executionStore:store,prepareApproval:async()=>p,readBefore:async()=>{throw original;},applyAction:async()=>{writes++;},resolveActionCommit:noop,readAfter:noop,assertExplainedChanges:noop,authorizeReassessment:noop,buildCalculationArguments:noop,verifyPeriod:noop,verifyFinal:noop,calculationDependencies:{},audit:async({phase})=>{assert.equal(phase,'STOPPED');stopped++;throw Object.assign(Error('secondary private text'),{code:'SECONDARY_FAILURE'});}});
  const result=await run({input:{},actorSession:{}});
  const expected=original.code||'AUDIT_CREATE_ORDER_REQUIRED';
  assert.equal(result.code,'EXECUTION_REQUIRES_RECONCILIATION');assert.equal(row.state,'COMMIT_UNKNOWN');assert.equal(row.phase1,'NOT_SAVED');assert.equal(row.failure_code,expected);assert.equal(row.result.primaryError.code,expected);assert.equal(row.result.auditPending,true);assert.match(row.result.primaryError.fingerprint,/^[a-f0-9]{64}$/);assert.equal(writes,0);assert.equal(stopped,1);
  assert.ok(!JSON.stringify(row.result).includes('private'));assert.ok(!JSON.stringify(row.result).includes('credentials'));
 });
}
