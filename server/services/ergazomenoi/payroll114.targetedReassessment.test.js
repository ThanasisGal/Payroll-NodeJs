'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const H=require('./apasxoliseisHistoricalPeriodReconstructionService');
const {normalizeScope,projectPeriodControl}=require('./apasxoliseisPeriodControlService');
const scope=normalizeScope({team:'THA',company_kod:'610000000000000000000001',ypokatasthma:'0000',period_start:'2026-08-01',period_end:'2026-08-31'});
function fixture(status='OPEN') {
 let state={record:{...scope,status,version:4,historical_reconstruction_status:'COMPLETED',historical_reconstruction_version:1,
  historical_dependency_fingerprint:'dep',historical_source_fingerprint:'src',historical_result_fingerprint:'res'},audits:[]},draft;
 const model={findOne:()=>({session(){return this;},lean:async()=>structuredClone(draft.record)}),
  async findOneAndUpdate(filter,change){assert.equal(filter.status,'OPEN');Object.assign(draft.record,change.$set);draft.record.version++;return structuredClone(draft.record);}};
 const input={scope,session:{userRole:'HR',userId:'630000000000000000000001'},reason:'Επανεκτίμηση επιλεγμένης περιόδου',
  requestId:'targeted-114-001',confirmation:true,now:new Date('2026-12-09'),periodControlModel:model,
  fingerprintResolver:async()=>({dependency_fingerprint:'dep',source_fingerprint:'src',result_fingerprint:'res'}),
  auditModel:{async create(rows){draft.audits.push(...structuredClone(rows));}},
  transactionRunner:async work=>{draft=structuredClone(state);const out=await work({});state=draft;return out;}};
 return{input,state:()=>state};
}
test('CURRENT v6 is explicitly reassessable only with documented impact; fingerprints remain unchanged and no false STALE audit',async()=>{
 const f=fixture();
 const projected=projectPeriodControl({scope,record:f.state().record,now:new Date('2026-12-09'),dependencyFingerprint:'dep'});
 assert.equal(projected.dependency_status,'CURRENT');assert.equal(projected.can_historical_reassess,true);
 await assert.rejects(H.authorizeHistoricalReconstruction(f.input),{code:'HISTORICAL_RECONSTRUCTION_DEPENDENCY_CURRENT'});
 assert.equal(f.state().audits.length,0);
 await H.authorizeHistoricalReconstruction({...f.input,calculationImpactEvidence:'Έλεγχος συγκεκριμένης ημέρας 13/08: τεκμηριωμένη πίστωση εξωτερικού διαλείμματος.'});
 assert.equal(f.state().record.historical_reconstruction_status,'AUTHORIZED');
 assert.equal(f.state().record.historical_dependency_fingerprint,'dep');
 assert.equal(f.state().record.historical_source_fingerprint,'src');
 assert.equal(f.state().record.historical_result_fingerprint,'res');
 assert.equal(f.state().audits.some(a=>a.event_type==='HISTORICAL_RECONSTRUCTION_STALE'),false);
 assert.match(f.state().audits[0].details.calculation_impact_evidence,/13\/08/);
 assert.equal(f.state().audits[0].details.target_calculation_semantics,'employment-calculation-semantics:v7');
 assert.equal(H.EMPLOYMENT_CALCULATION_SEMANTICS_VERSION,'employment-calculation-semantics:v6');
});
test('targeted authorization preserves LOCKED/FINALIZED guards and rolls back audit failure',async()=>{
 for(const status of ['LOCKED','FINALIZED']) {
  const f=fixture(status),before=JSON.stringify(f.state());
  assert.equal(projectPeriodControl({scope,record:f.state().record,now:new Date('2026-12-09'),dependencyFingerprint:'dep'}).can_historical_reassess,false);
  await assert.rejects(H.authorizeHistoricalReconstruction({...f.input,calculationImpactEvidence:'Τεκμηριωμένη αριθμητική επίπτωση'}),{code:'PERIOD_CONTROL_'+status});
  assert.equal(JSON.stringify(f.state()),before);
 }
 const f=fixture(),before=JSON.stringify(f.state());f.input.auditModel.create=async()=>{throw Error('AUDIT_FAILURE');};
 await assert.rejects(H.authorizeHistoricalReconstruction({...f.input,calculationImpactEvidence:'Τεκμηριωμένη αριθμητική επίπτωση'}));
 assert.equal(JSON.stringify(f.state()),before);
});
