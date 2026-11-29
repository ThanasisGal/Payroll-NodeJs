"use strict";
const {test}=require('node:test');
const assert=require('node:assert/strict');
const F=require('../../../test/fixtures/employeeHistoryResolvedProposal');
const Archive=require('./employeeHistoryArchiveStateService');
const Cases=require('./employeeHistoryProposalCaseService');
const C=require('./employeeHistoryAutomaticReconstructionContract');
const Read=require('./employeeHistoryProposalReadService');
const Validation=require('./employeeHistorySaveValidationService');
const A=require('./employeeHistoryAutomaticReconstructionApplyContract');
const {ENABLED}=require('../../utils/ergazomenoi/employmentProfileContract');
function fixture({unrecordedArrangement=false, legacyBreak=false, explicit={nomimosMisthos:1900}}={}){
 const input=F.resolvedProposalFixture({independent:false});
 // Two identical recorded events; a later approved salary makes the projected
 // pair disagree without changing either physical source or its boundaries.
 const first=input.completeHistoryRows[0], second=input.completeHistoryRows[2];
 Object.assign(first,{...second,_id:first._id,aa_eggrafhs:'0001'});
 second.aa_eggrafhs='0002';
 input.completeHistoryRows=[first,second];
 if(unrecordedArrangement) delete first[ENABLED];
 if(legacyBreak) for(const row of input.completeHistoryRows) row.dialleima_se_lepta=0;
 for(const row of input.completeHistoryRows){row[C.START]=row[C.HIRE];row[C.END]=null;}
 input.currentEmployee[C.START]=first[C.HIRE];input.currentEmployee[C.END]=null;
 const selected=Cases.selectEmployeeHistoryProposalCase(input,{status:'REVIEW_REQUIRED'});
 const audit={employeeScope:{...input.scope,employee_id:input.currentEmployee._id},mutationSource:Archive.OPERATION,
 diagnostics:{version:Archive.VERSION,newState:Archive.STATUS,outcome:'COMMITTED',actorUserId:'synthetic',
 targetHistoryId:String(second._id),originalRowHash:Archive.rowHash(second),contextHash:Archive.contextHash(input),
 acceptedFindings:[...selected.cases,...selected.reviewFindings].filter(i=>i.sourceHistoryIds.includes(String(second._id))).map(i=>Archive.findingHash(input,i)),
 acceptedIssues:[]}};
 input.archiveAudits=[audit];
 F.approveSyntheticEdition(input,explicit);
 return input;
}
const selection=input=>Cases.selectEmployeeHistoryProposalCase(input,{status:'REVIEW_REQUIRED'});
const inspect=(input,currentEmployee=input.currentEmployee)=>Validation.inspectEmployeeHistorySave({
 scope:input.scope,currentEmployee,historyRows:Read.proposalHistoryState(input).historyRows,
 approvedHistoryInput:input,includeIssueDetails:true});
test('Verified deletion excludes its exact physical source before all new conflicts, including approved corrections',()=>{
 const input=fixture(), before=A.stringify(input), state=Read.proposalHistoryState(input);
 assert.equal(state.historyRows.length,1);
 assert.equal(String(state.historyRows[0]._id),String(input.completeHistoryRows[0]._id));
 assert.equal(state.historyRows[0].nomimosMisthos,1900);
 assert.equal(selection(input).total,0);
 assert.equal(selection(input).reviewFindings.length,0);
 assert.equal(selection(input).historyStatus,'MANAGEMENT_RESOLVED');
 assert.equal(inspect(input).issues.length,0);
 assert.equal(A.stringify(input),before);
});
test('A changed active event, new active conflict or altered archived source remains strict',()=>{
 for(const alter of [i=>i.completeHistoryRows[1].nomimosMisthos=2001,
 i=>{const r={...i.completeHistoryRows[0],_id:'670000000000000000000099',aa_eggrafhs:'0099',nomimosMisthos:2003};
 i.completeHistoryRows.push(r);i.protectedReferenceSummary[String(r._id)]=[];},
 i=>{i.approvedHistoryDecisions=[];F.approveSyntheticEdition(i,{nomimosMisthos:1900,[C.START]:new Date('2026-01-01')});}]){
 const input=fixture();alter(input);const checked=selection(input);
 assert.ok(checked.cases.length+checked.reviewFindings.length>0,JSON.stringify(checked));
 }
});
test('An invalid approval grants no corrected values and does not revoke an independently verified deletion',()=>{
 const input=fixture();input.approvedHistoryDecisions[0].diagnostics.rowApproval.verification.approvedContentHash='invalid';
 const state=Read.proposalHistoryState(input);
 assert.equal(state.decisions.length,0);assert.equal(state.historyRows.length,1);
 assert.deepEqual(state.historyRows[0],input.completeHistoryRows[0]);
});
test('Later verified corrections, dates and arrangement flags never revive a deleted different source',()=>{
 for(const explicit of [{[ENABLED]:false},{[ENABLED]:true},
 {[ENABLED]:false,[C.START]:new Date('2026-01-01')},{[ENABLED]:false,afora_allagh_dialleimatos:false}]){
 const input=fixture({unrecordedArrangement:true,explicit:{nomimosMisthos:1900,...explicit}});
 const state=Read.proposalHistoryState(input);
 assert.equal(state.historyRows.length,1);
 assert.equal(Archive.archivedIds(input).has(String(input.completeHistoryRows[1]._id)),true);
 assert.ok(![...selection(input).cases,...selection(input).reviewFindings].some(finding=>
 finding.sourceHistoryIds.includes(String(input.completeHistoryRows[1]._id))));
 const permitted=require('./employeeHistoryApprovedProposalContract').permittedFields;
 if(Object.keys(explicit).every(field=>permitted.includes(field))) {
  assert.equal(state.decisions.length,1);
  for(const [field,value]of Object.entries(explicit))assert.deepEqual(state.historyRows[0][field],value);
 } else { assert.equal(state.decisions.length,0);assert.deepEqual(state.historyRows[0],input.completeHistoryRows[0]); }
 }
});
test('A historical archive context change does not revoke deletion; row hash and scope must still match',()=>{
 const input=fixture();input.archiveAudits[0].diagnostics.contextHash='old-context';
 input.currentEmployee.thlefono='2100000000';
 assert.equal(Read.proposalHistoryState(input).historyRows.length,1);
 for(const alter of [a=>a.employeeScope.team='OTHER',a=>a.employeeScope.company_kod='OTHER',
 a=>a.employeeScope.employee_id='OTHER',a=>a.diagnostics.originalRowHash='invalid',a=>a.diagnostics.outcome='PENDING']){
 const forged=structuredClone(input);alter(forged.archiveAudits[0]);
 assert.equal(Archive.archivedIds(forged).size,0);
 assert.equal(Read.proposalHistoryState(forged).historyRows.length,2);
 }
});
test('Verified break correction keeps its source and prior approval immutable, with only the active row inspected',()=>{
 const input=fixture({unrecordedArrangement:true,legacyBreak:true,explicit:{dialleima_se_lepta:30,[ENABLED]:false}});
 const before=A.stringify(input),checked=inspect(input);
 assert.equal(checked.status,'MANAGEMENT_RESOLVED',JSON.stringify(checked.issues));
 assert.equal(checked.issues.length,0);assert.equal(checked.historyCertified,false);
 assert.equal(Read.proposalHistoryState(input).historyRows[0].dialleima_se_lepta,30);
 assert.equal(A.stringify(input),before);
});
test('New current terms are compared strictly against the verified baseline, without archived witnesses',()=>{
 const input=fixture({unrecordedArrangement:true,legacyBreak:true,explicit:{dialleima_se_lepta:30,[ENABLED]:false}});
 const current={...input.currentEmployee,dialleima_se_lepta:20};
 const checked=inspect(input,current);
 assert.ok(checked.issues.some(issue=>issue.reason==='CURRENT_PROFILE_MISMATCH'&&issue.field==='dialleima_se_lepta'));
 assert.equal(checked.status,'LEGACY_REVIEW_REQUIRED');
 assert.equal(Read.proposalHistoryState(input).historyRows.length,1);
});

test('Reconstruction preview and stale binding share verified deletion while retaining every physical original',()=>{
 const input=fixture(), before=A.stringify(input);
 const planner=require('./employeeHistoryAutomaticReconstructionPlannerService').planEmployeeHistoryAutomaticReconstruction;
 const plan=planner(input), retired=input.completeHistoryRows[1];
 assert.deepEqual(plan.proposedRows.find(row=>String(row._id)===String(retired._id)),retired);
 assert.ok(!plan.rowDiffs.some(diff=>diff.historyId===String(retired._id)));
 assert.ok(!A.stringify(plan.logicalPeriods).includes(String(retired._id)));
 const dto=require('./employeeHistoryReconstructionPreviewService').buildEmployeeHistoryReconstructionPreview({...input,plan});
 assert.deepEqual(dto.originalRows.map(row=>row.label),['0001']);
 const token=A.buildAutomaticReconstructionPreviewToken({...input,plan});
 assert.notEqual(token,A.buildAutomaticReconstructionPreviewToken({...input,plan,archiveAudits:[]}));
 assert.equal(A.stringify(input),before);
});
test('Deleting every event preserves originals but never recreates terms or certifies empty active History',()=>{
 const input=fixture();
 input.archiveAudits.push({...input.archiveAudits[0],diagnostics:{...input.archiveAudits[0].diagnostics,
  targetHistoryId:String(input.completeHistoryRows[0]._id),originalRowHash:Archive.rowHash(input.completeHistoryRows[0])}});
 const before=A.stringify(input);
 const plan=require('./employeeHistoryAutomaticReconstructionPlannerService').planEmployeeHistoryAutomaticReconstruction(input);
 assert.deepEqual(Read.proposalHistoryState(input).historyRows,[]);
 assert.deepEqual(plan.proposedRows,input.completeHistoryRows);
 assert.deepEqual(plan.logicalPeriods,[]);assert.deepEqual(plan.rowDiffs,[]);
 assert.equal(plan.status,'NO_HISTORY');
 assert.equal(A.historyCompletionStatus({...input,plan}),'REVIEW_REQUIRED');
 assert.equal(Archive.managementPreview(input).managementResolved,false);
 assert.equal(A.stringify(input),before);
});

test('A retired successor stays available only as immutable boundary proof; its old predecessor never silently reopens',()=>{
 const input=fixture(); input.approvedHistoryDecisions=[];
 const prior=input.completeHistoryRows[0], successor={...prior,_id:'670000000000000000000098',aa_eggrafhs:'0003',
  [C.START]:new Date('2026-11-23'),afora_proslhpsh:false};
 input.completeHistoryRows.push(successor);
 const B=require('./employeeApprovedHistoryImmutableBoundaryService');
 input.atomicBoundaryAudits=[{mutationSource:B.OPERATION,employeeScope:{...input.scope,employee_id:input.currentEmployee._id},
  diagnostics:{version:B.WRITER_VERSION,outcome:'COMMITTED',operation:'NEW_CHANGE',actorUserId:'synthetic',
   fromHistoryId:String(prior._id),insertedHistoryId:String(successor._id),effectiveFrom:'2026-11-23',
   boundary:B.receipt({scope:input.scope,currentEmployee:input.currentEmployee,prior,successor,effectiveFrom:'2026-11-23'})},
  historyBefore:[prior],historyAfter:[prior,successor]}];
 input.archiveAudits.push({...input.archiveAudits[0],diagnostics:{...input.archiveAudits[0].diagnostics,
  targetHistoryId:String(successor._id),originalRowHash:Archive.rowHash(successor)}});
 const full=Read.proposalHistoryState(input), active=Read.proposalHistoryState(Archive.activeCheckInput(input));
 assert.equal(full.historyRows.length,1);assert.equal(full.atomicBoundaries.length,1);
 assert.equal(full.historyRows[0][C.END].toISOString().slice(0,10),'2026-11-22');
 assert.deepEqual(active,full);
 assert.equal(prior[C.END],null);
});
