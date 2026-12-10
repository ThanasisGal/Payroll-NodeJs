'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const P=require('./correctiveHistoricalPolicyService');
const {openCorrectiveCase}=require('./apasxoliseisPeriodLifecycleService');
const {correctionSubmissionCapability}=require('./apasxoliseisPeriodCorrectiveService');
const scope={team:'THA',company_kod:'610000000000000000000001',ypokatasthma:'0000',period_start:'2026-11-01',period_end:'2026-11-30'};
const session={userRole:'HR',userId:'630000000000000000000001',userName:'Συνθετικός χρήστης'};
test('#7 repeated opening returns existing ACTIVE case without writes; CLOSED allows a new case',async()=>{
 let active={case_id:'existing',status:'ACTIVE'},creates=0,audits=0;
 const query=value=>({session(){return this},async lean(){return value}});
 const input={session,scope,reason:'Συνθετική δοκιμή',indexGuard:null,transactionRunner:fn=>fn({}),
 periodControlModel:{findOne:()=>query({frozen_snapshot_id:'id',frozen_snapshot_fingerprint:'a'.repeat(64)})},
 correctiveModel:{findOne:filter=>{assert.equal(filter.status,'ACTIVE');return query(active)},create:async docs=>{creates++;active=docs[0];return docs}},auditModel:{create:async()=>{audits++}}};
 assert.equal((await openCorrectiveCase(input)).case_id,'existing');assert.equal(creates,0);assert.equal(audits,0);
 active=null;await openCorrectiveCase(input);assert.equal(creates,1);assert.equal(audits,1);
 await openCorrectiveCase(input);assert.equal(creates,1);
 await assert.rejects(openCorrectiveCase({...input,session:{...session,userRole:'USER'}}));
});
test('#14 explicit period confirmation creates bounded evidence; reuse is company-period based and zero remains valid',()=>{
 const evidence=P.periodConfirmation(scope,{value:0,confirmed:true});
 assert.equal(evidence.from,'2026-11-01');assert.equal(evidence.to,'2026-11-30');assert.match(evidence.reason,/0 λεπτών/);
 const record={...evidence,field:P.FIELD,attested_by:session.userId,attested_at:new Date().toISOString()};
 assert.deepEqual(P.certifiedForPeriod([record],{...scope,ypokatasthma:'0001',employee_kodikos:'0002'}),evidence);
 assert.equal(P.certifiedForPeriod([record],{...scope,period_start:'2026-12-01',period_end:'2026-12-31'}),null);
 assert.equal(P.certifiedForPeriod([{...record,attested_by:null}],scope),null);
 assert.throws(()=>P.periodConfirmation(scope,{value:30,confirmed:false}));
 assert.throws(()=>P.certifiedForPeriod([record,{...record,value:30}],scope));
});
test('#12 selected and unselected record distinct intent without calling any submit operation',()=>{
 for(const selected of [false,true]){
  const value=correctionSubmissionCapability({requiresNewSubmission:selected,deadline:'2026-12-31',isPastDeadline:()=>false});
  assert.equal(value.requires_new_submission,selected);assert.equal(value.can_submit_correction,selected);
  assert.equal(Object.keys(value).length,2);
 }
});
test('#16 Stage 4 omits informational history warnings without mutating original evidence',()=>{
 const fs=require('fs'),vm=require('vm'),acorn=require('acorn');
 const source=fs.readFileSync('public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js','utf8');
 const node=acorn.parse(source,{ecmaVersion:'latest'}).body.find(n=>n.id?.name==='renderStage4ClassificationPill');
 const context=vm.createContext({AccountingControlResult:()=>({text:''}),EmploymentReviewNumbers:{historyPending:row=>row.history_terms_unavailable},escapeHtml:x=>x});
 vm.runInContext(source.slice(node.start,node.end),context);
 const row={history_terms_unavailable:true,period_finalized:true},before=JSON.stringify(row);
 const text=context.renderStage4ClassificationPill('',row);assert.equal(text,'');assert.equal(JSON.stringify(row),before);
});

test('#12 the transmission service never calls its sender without separate preview proof and affirmative approval', async () => {
 const {submitApprovedRevision}=require('./wtoDailyRevisionTransmissionService');
 let sent=0;
 const base={scope,session:{...session,userTeam:scope.team,companyInUse:scope.company_kod},releaseEnabled:true,send:async()=>{sent++}};
 const command={revision_id:'a'.repeat(64),expected_preview_fingerprint:'b'.repeat(64),request_id:'synthetic',
  approve_submission:true,previous_attempt_not_accepted:true,previous_attempt_evidence:'Συνθετικό',reviewed_entire_payload:true,boundary_reviewed:true};
 for(const field of ['approve_submission','expected_preview_fingerprint','reviewed_entire_payload']){
  const incomplete={...command};delete incomplete[field];
  await assert.rejects(submitApprovedRevision({...base,command:incomplete}),{code:'WTODAILY_REVISION_SUBMISSION_APPROVAL_REQUIRED'});
 }
 await assert.rejects(submitApprovedRevision({...base,command:{requires_new_submission:true}}),{code:'WTODAILY_REVISION_SUBMISSION_APPROVAL_REQUIRED'});
 assert.equal(sent,0);
});
