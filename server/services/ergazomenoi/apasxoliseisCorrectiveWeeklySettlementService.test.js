'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {settleCorrectiveWeeklyDifference}=require('./apasxoliseisCorrectiveWeeklySettlementService');
const AuditModel=require('../../models/apasxoliseisPeriodLifecycleAudit');
const sha=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
function harness(){
 const Ledger=require('../../models/apasxoliseisCorrectiveWeeklySettlement');
 const {canonicalize}=require('./apasxoliseisPeriodFrozenSnapshotService');
 const canonicalHash=x=>sha(canonicalize(x));
 const sourceScope={team:'THA',company_kod:'610000000000000000000001',ypokatasthma:'0000',period_start:'2026-11-01',period_end:'2026-11-30'};
 const targetScope={...sourceScope,period_start:'2026-12-01',period_end:'2026-12-31'},settlementId='a'.repeat(64);
 const record={case_id:'source-case',status:'CLOSED',result_version:1,corrected_result_fingerprint:'b'.repeat(64),
  baseline_fingerprint:'e'.repeat(64),baseline_snapshot_reference:'650000000000000000000001',
  corrected_result:{weekly_settlements:[{settlement_id:settlementId,employee_kodikos:'0001',week_start:'2026-11-30',week_end:'2026-12-06',
   source_period_start:'2026-11-01',target_period_start:'2026-12-01',status:'PENDING',amount:null}]},corrected_context:{}};
 let state={records:{'source-case':record},ledger:{},target:[],audits:[]},version=0;
 Object.defineProperty(state,'record',{get(){return this.records['source-case'];},enumerable:false});
 const plan={weekRows:Array.from({length:7},(_,i)=>({team:sourceScope.team,company_kod:sourceScope.company_kod,kodikos:'0001',ypokatasthma:'0000',hmeromhnia:new Date(Date.UTC(2026,10,30+i)).toISOString().slice(0,10)})),
  weeklyAnalysis:{complete:true,status:'READY',weekStart:'2026-11-30',weekEnd:'2026-12-06'},amount:12.5,authoritativeRevision:1,dailyBaseAdjustment:0,evidenceFingerprint:'c'.repeat(64)};
 const identityProof={verified:true,team:'THA',company_id:sourceScope.company_kod,ypokatasthma:'0000',employee_kodikos:'0001',
  employee_id:'620000000000000000000001',branch_id:'640000000000000000000001',employment_relation_id:'660000000000000000000001',
  baseline_fingerprint:record.baseline_fingerprint,baseline_snapshot_reference:record.baseline_snapshot_reference};
 let failAudit=false,conflict=false,paidAmount=0,paidVerified=true;
 const query=fn=>({session(session){this.tx=session;return this;},async lean(){return structuredClone(fn(this.tx));}});
 const input={session:{userRole:'HR',userId:'630000000000000000000001',userName:'Συνθετικός'},sourceScope,targetScope,sourceCaseId:'source-case',settlementId,
  reason:'Συνθετική μεταγενέστερη εβδομαδιαία εκκαθάριση',requestId:'weekly-001',now:new Date('2026-12-07'),
  correctiveModel:{findOne:filter=>query(tx=>tx.data.records[filter.case_id]),async findOneAndUpdate(filter,change,options){
   const rec=options.session.data.records[filter.case_id];if(conflict||filter.result_version!==rec.result_version)return null;
   const receipt=Object.values(change.$set).find(x=>x?.settlement_id);rec.corrected_context.weekly_settlement_receipts={[settlementId]:structuredClone(receipt)};
   rec.result_version++;return structuredClone(rec);}},
  settlementModel:{collection:{async indexes(){return [{name:'_id_',key:{_id:1}}];}},
   findOne:filter=>query(tx=>tx.data.ledger[filter._id]||null),
   async create(docs,{session}){for(const doc of docs){if(session.data.ledger[doc._id])throw Object.assign(Error('duplicate'),{code:11000});
    await new Ledger(doc).validate();session.data.ledger[doc._id]=structuredClone(doc);}return docs;},
   async findOneAndUpdate(filter,change,{session}){const doc=session.data.ledger[filter._id];if(!doc||doc.version!==filter.version)return null;
    Object.assign(doc,structuredClone(change.$set));return structuredClone(doc);},
   async updateOne(filter,change,{session}){const doc=session.data.ledger[filter._id];assert.equal(doc.version,filter.version);Object.assign(doc,change.$set);}},
  auditModel:{async create(docs,{session}){for(const doc of docs)await new AuditModel(doc).validate();session.data.audits.push(...structuredClone(docs));if(failAudit)throw Error('SYNTHETIC_AUDIT_FAILED');}},
  buildAuthoritativeSettlement:async()=>structuredClone(plan),
  resolveSettlementIdentity:async()=>structuredClone(identityProof),
  loadPreviouslySettled:async({identity})=>({verified:paidVerified,identity_fingerprint:canonicalHash(identity),amount_minor:paidAmount,
   reference:'synthetic-verified-external-postings',evidence_fingerprint:'f'.repeat(64)}),
  applyTargetSettlement:async({plan:adjustment,idempotencyKey,session})=>{assert.equal(session.inTransaction(),true);assert.match(idempotencyKey,/^[a-f0-9]{64}$/);
   session.data.target.push(adjustment.amount);return {reference:'synthetic-target-approval'};},
  transactionRunner:async work=>{const revision=version,tx={data:structuredClone(state),inTransaction:()=>true};
   const result=await work(tx);if(revision!==version)throw Object.assign(Error('SYNTHETIC_WRITE_CONFLICT'),{code:112});
   if(sha(tx.data)!==sha(state)){state=tx.data;Object.defineProperty(state,'record',{get(){return this.records['source-case'];},enumerable:false});version++;}return result;}};
 return {input,plan,identityProof,state:()=>state,failAudit:()=>{failAudit=true;},allowAudit:()=>{failAudit=false;},conflict:()=>{conflict=true;},
  setPaid:n=>{paidAmount=n;},unprovePaid:()=>{paidVerified=false;},
  addCase:id=>{const copy=structuredClone(record);copy.case_id=id;copy.corrected_context={};copy.result_version=1;state.records[id]=copy;
   return {...input,sourceCaseId:id,requestId:id};}};
}

test('weekly obligation stays unknown until full READY week; separate before/after preview writes nothing',async()=>{
 const h=harness(),before=sha(h.state());const p=await settleCorrectiveWeeklyDifference({...h.input,previewOnly:true});
 assert.equal(p.before,null);assert.equal(p.after,12.5);assert.equal(p.saved,false);assert.equal(sha(h.state()),before);
 await assert.rejects(settleCorrectiveWeeklyDifference(h.input),{code:'CORRECTIVE_WEEKLY_SETTLEMENT_APPROVAL_REQUIRED'});
 assert.equal(sha(h.state()),before);
});
test('subsequent December settlement commits once with audit and replay cannot pay again',async()=>{
 const h=harness(),original=sha(h.state().record.corrected_result);const p=await settleCorrectiveWeeklyDifference({...h.input,previewOnly:true});
 const saved=await settleCorrectiveWeeklyDifference({...h.input,confirmed:true,previewFingerprint:p.preview_fingerprint});
 assert.equal(saved.receipt.status,'SETTLED');assert.equal(saved.receipt.amount,12.5);assert.equal(h.state().audits.length,1);
 assert.equal(sha(h.state().record.corrected_result),original);
 const replay=await settleCorrectiveWeeklyDifference({...h.input,confirmed:true,previewFingerprint:p.preview_fingerprint});
 assert.equal(replay.idempotent,true);assert.deepEqual(h.state().target,[12.5]);assert.equal(h.state().audits.length,1);
});
test('audit failure and source version conflict roll back target adjustment and receipt together',async()=>{
 for(const conflict of [false,true]){const h=harness(),before=sha(h.state());const p=await settleCorrectiveWeeklyDifference({...h.input,previewOnly:true});
  if(conflict)h.conflict();else h.failAudit();
  await assert.rejects(settleCorrectiveWeeklyDifference({...h.input,confirmed:true,previewFingerprint:p.preview_fingerprint}),
   conflict?{code:'CORRECTIVE_WEEKLY_SETTLEMENT_CONFLICT'}:/SYNTHETIC_AUDIT_FAILED/);
  assert.equal(sha(h.state()),before);
 }
});
test('six days, duplicate dates, unresolved weekly analysis, unknown amount and daily-base changes cannot settle',async()=>{
 for(const change of [p=>p.weekRows.pop(),p=>p.weekRows[6]=p.weekRows[0],p=>p.weeklyAnalysis.complete=false,
  p=>p.weeklyAnalysis.status='NEEDS_HR_DECISION',p=>p.amount=null,p=>p.dailyBaseAdjustment=1]){
  const h=harness();change(h.plan);const before=sha(h.state());
  await assert.rejects(settleCorrectiveWeeklyDifference({...h.input,previewOnly:true}),{code:'CORRECTIVE_WEEKLY_SETTLEMENT_INCOMPLETE'});
  assert.equal(sha(h.state()),before);
 }
});
test('changed evidence invalidates approval; premature or other-period settlement is refused',async()=>{
 const h=harness(),p=await settleCorrectiveWeeklyDifference({...h.input,previewOnly:true});h.plan.evidenceFingerprint='d'.repeat(64);
 await assert.rejects(settleCorrectiveWeeklyDifference({...h.input,confirmed:true,previewFingerprint:p.preview_fingerprint}),{code:'CORRECTIVE_WEEKLY_SETTLEMENT_APPROVAL_REQUIRED'});
 await assert.rejects(settleCorrectiveWeeklyDifference({...h.input,now:new Date('2026-12-01'),previewOnly:true}),{code:'CORRECTIVE_WEEKLY_SETTLEMENT_SCOPE_INVALID'});
 await assert.rejects(settleCorrectiveWeeklyDifference({...h.input,targetScope:{...h.input.targetScope,period_start:'2027-01-01',period_end:'2027-01-31'},previewOnly:true}),{code:'CORRECTIVE_WEEKLY_SETTLEMENT_SCOPE_INVALID'});
});
test('a determined zero is recorded only after complete READY analysis and is not settled twice',async()=>{
 const h=harness();h.plan.amount=0;const p=await settleCorrectiveWeeklyDifference({...h.input,previewOnly:true});
 assert.equal(p.before,null);assert.equal(p.after,0);assert.deepEqual(h.state().target,[]);
 await settleCorrectiveWeeklyDifference({...h.input,confirmed:true,previewFingerprint:p.preview_fingerprint});
 await settleCorrectiveWeeklyDifference({...h.input,confirmed:true,previewFingerprint:p.preview_fingerprint});
 assert.deepEqual(h.state().target,[]);assert.equal(h.state().audits.length,1);
});

async function approve(input){const p=await settleCorrectiveWeeklyDifference({...input,previewOnly:true});
 return settleCorrectiveWeeklyDifference({...input,confirmed:true,previewFingerprint:p.preview_fingerprint});}
test('different cases settle 12.50 + 0; stable business identity and immutable frozen results',async()=>{
 const h=harness(),original=sha(h.state().record.corrected_result);const second=h.addCase('second');
 const first=await approve(h.input),next=await approve(second);
 assert.equal(first.receipt.amount,12.5);assert.equal(next.receipt.amount,0);
 assert.equal(first.receipt.business_key,next.receipt.business_key);assert.deepEqual(h.state().target,[12.5]);
 assert.equal(h.state().audits.length,2);assert.equal(Object.keys(h.state().ledger).length,1);
 assert.equal(sha(h.state().record.corrected_result),original);assert.equal(h.state().record.corrected_result.weekly_settlements[0].amount,null);
});
test('later authoritative revisions post only +2.50 then -5.00; stale cases cannot undo newer settlement',async()=>{
 const h=harness();await approve(h.input);
 h.plan.amount=15;h.plan.authoritativeRevision=2;h.plan.evidenceFingerprint='1'.repeat(64);
 assert.equal((await approve(h.addCase('increase'))).receipt.amount,2.5);
 h.plan.amount=10;h.plan.authoritativeRevision=3;h.plan.evidenceFingerprint='2'.repeat(64);
 assert.equal((await approve(h.addCase('decrease'))).receipt.amount,-5);
 assert.deepEqual(h.state().target,[12.5,2.5,-5]);assert.equal(Object.values(h.state().ledger)[0].settled_amount_minor,1000);
 h.plan.amount=15;h.plan.authoritativeRevision=2;
 await assert.rejects(approve(h.addCase('stale')),{code:'CORRECTIVE_WEEKLY_SETTLEMENT_STALE_RESULT'});
});
test('concurrent cases: at most one transaction commits; loser re-previews and records zero',async()=>{
 const h=harness(),second=h.addCase('parallel');
 const previews=await Promise.all([h.input,second].map(input=>settleCorrectiveWeeklyDifference({...input,previewOnly:true})));
 const results=await Promise.allSettled([h.input,second].map((input,i)=>settleCorrectiveWeeklyDifference({...input,confirmed:true,previewFingerprint:previews[i].preview_fingerprint})));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 const rejected=results.findIndex(r=>r.status==='rejected');assert.equal(results[rejected].reason.code,'CORRECTIVE_WEEKLY_SETTLEMENT_CONFLICT');
 assert.equal((await approve([h.input,second][rejected])).receipt.amount,0);assert.deepEqual(h.state().target,[12.5]);
});
test('proven external payment is subtracted; missing proof and changed external baseline stop without writes',async()=>{
 const h=harness();h.setPaid(1250);assert.equal((await approve(h.input)).receipt.amount,0);assert.deepEqual(h.state().target,[]);
 h.setPaid(1500);const second=h.addCase('changed-baseline'),before=sha(h.state());
 await assert.rejects(approve(second),{code:'CORRECTIVE_WEEKLY_SETTLEMENT_BASELINE_CHANGED'});assert.equal(sha(h.state()),before);
 const missing=harness();missing.unprovePaid();const original=sha(missing.state());
 await assert.rejects(approve(missing.input),{code:'CORRECTIVE_WEEKLY_SETTLEMENT_PREVIOUS_AMOUNT_UNPROVEN'});assert.equal(sha(missing.state()),original);
});
test('changed branch or relation cannot reopen a paid person/week under another identity',async()=>{
 for(const field of ['branch_id','employment_relation_id']){const h=harness();await approve(h.input);const second=h.addCase(field);
  h.identityProof[field]='670000000000000000000001';const before=sha(h.state());
  await assert.rejects(approve(second),{code:'CORRECTIVE_WEEKLY_SETTLEMENT_IDENTITY_CONFLICT'});assert.equal(sha(h.state()),before);}
});
test('mutable employee code aliases resolve to the same person/week, never a new payment',async()=>{
 const h=harness();await approve(h.input);const second=h.addCase('alias');
 h.state().records.alias.corrected_result.weekly_settlements[0].employee_kodikos='0099';
 h.identityProof.employee_kodikos='0099';h.plan.weekRows.forEach(row=>row.kodikos='0099');
 assert.equal((await approve(second)).receipt.amount,0);assert.deepEqual(h.state().target,[12.5]);
});
test('database uniqueness collision aborts before target posting; missing storage and nontransactions fail closed',async()=>{
 const h=harness();h.input.settlementModel.create=async()=>{throw Object.assign(Error('duplicate'),{code:11000});};
 await assert.rejects(approve(h.input),{code:'CORRECTIVE_WEEKLY_SETTLEMENT_CONFLICT'});assert.deepEqual(h.state().target,[]);
 const missing=harness();missing.input.settlementModel.collection.indexes=async()=>[];
 await assert.rejects(approve(missing.input),{code:'CORRECTIVE_WEEKLY_SETTLEMENT_STORAGE_NOT_READY'});
 const noTx=harness();noTx.input.transactionRunner=work=>work({inTransaction:()=>false});
 await assert.rejects(approve(noTx.input),{code:'CORRECTIVE_WEEKLY_SETTLEMENT_TRANSACTION_REQUIRED'});
});
test('missing identity evidence, fractional money and altered period boundaries cannot create another balance',async()=>{
 for(const [change,code] of [
  [h=>{h.input.resolveSettlementIdentity=undefined;},'CORRECTIVE_WEEKLY_SETTLEMENT_EVIDENCE_REQUIRED'],
  [h=>{h.identityProof.verified=false;},'CORRECTIVE_WEEKLY_SETTLEMENT_IDENTITY_UNPROVEN'],
  [h=>{h.plan.amount=12.505;},'CORRECTIVE_WEEKLY_SETTLEMENT_AMOUNT_INVALID'],
  [h=>{h.input.targetScope={...h.input.targetScope,period_end:'2026-12-30'};},'CORRECTIVE_WEEKLY_SETTLEMENT_SCOPE_INVALID']]){
  const h=harness();change(h);const before=sha(h.state());await assert.rejects(approve(h.input),{code});assert.equal(sha(h.state()),before);
 }
});
