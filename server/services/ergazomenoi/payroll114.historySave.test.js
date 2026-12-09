'use strict';
const {test,before,after,mock}=require('node:test');const assert=require('node:assert/strict'),crypto=require('node:crypto');
const Models=require('../../models/ergazomenoi'),{store}=require('../../../test/fixtures/employeeProfileTransactionStore');
const {clone}=require('./employeeHistoryAutomaticSettlementPreparationContract');
const {completeSyntheticEmploymentTerms}=require('../../../test/fixtures/employeeCompleteProfileFixture');
const {buildCompleteProfileSnapshot}=require('../../utils/ergazomenoi/employmentProfileHistory');
const Atomic=require('./employeeApprovedHistoryAtomicMaintenanceService');
const T=require('../../utils/ergazomenoi/historicalProfileChange');
const {resolveEffectiveEmploymentProfileForReviewDate}=require('./apasxoliseisBorrowedEmploymentProfileResolverService');
const {proposalHistoryState}=require('./employeeHistoryProposalReadService');
before(()=>require('../../../test/fixtures/forbidRealSettlementMongo').forbidRealSettlementMongo(mock));after(()=>mock.restoreAll());
const sha=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function memory(){
 const scope={team:'THA',company_kod:'610000000000000000000001',kodikos:'0001'};
 const source={...completeSyntheticEmploymentTerms({evelikth_proselefsh:120}),...scope,hmeromhnia_proslhpshs:new Date('2025-09-16'),
  hmeromhnia_allaghs_symbashs:new Date('2026-04-01'),hmeromhnia_allaghs_orarioy_apo:new Date('2026-04-01'),
  hmeromhnia_allaghs_orarioy_eos:new Date('2026-04-07'),hmeromhnia_lhxhs_symbashs:new Date('2026-09-30'),
  energos:true,oristikh_enhmerosh:true,apasxolhsh_basei_symbashs:'5'};
 // A clean single-row baseline covers hire onward. This is deliberately not
 // claimed to reproduce the unavailable Atlas approvals for an April baseline.
 const row={...buildCompleteProfileSnapshot({current:source,effectiveFrom:'2025-09-16'}),...scope,
  _id:'620000000000000000000001',aa_eggrafhs:'0001',afora_proslhpsh:true,updatedAt:new Date('2026-04-01')};
 const employee={...source,...row,_id:'620000000000000000000099'};
 const db=store([{employee,history:[row]}],{cloneFn:clone});
 const read=fn=>({select(){return this;},sort(){return this;},session(s){this.s=s;return this;},async lean(){return clone(fn(this.s?.draft||db.state()));}});
 db.deps.auditModel.find=filter=>read(state=>state.audits.filter(audit=>!filter.mutationSource || audit.mutationSource===filter.mutationSource));
 const protectedData={controls:[{_id:'oct',status:'FINALIZED'},{_id:'nov',status:'FINALIZED'}],
  snapshots:[{_id:'oct',payableMinutes:8100},{_id:'nov',payableMinutes:8125}],
  submissions:[{protocol:'ΟΡ89370460',payload:{original:true}},{protocol:'ΟΡ89370631',payload:{original:true}}]};
 const serviceOptions={...db.deps,enabled:()=>true,secret:'synthetic-114-history-save-only',
  employeeModel:{...db.deps.employeeModel,schema:Models.ErgazomenoiModel.schema},
  historyModel:{...db.deps.historyModel,create:(documents,options)=>db.deps.historyModel.create(documents.map(document=>document.toObject()),options)},
  userModel:{findById:()=>read(()=>({_id:'630000000000000000000001',team:'THA',situation:'A'}))},
  privilegeModel:{findOne:()=>read(()=>({privileges:{update:true}}))},
  decisionsLoader:async()=>[],atomicAuditsLoader:async(_input,_model,session)=>clone(session.draft.audits),
  referenceChecker:async()=>[],auditReady:async()=>true,capabilityProbe:async()=>true,
  periodProtection:async()=>({...clone(protectedData),uncertain:false,wire:[]}),
  claimCompanyPeriod:async()=>{},claimPeriodProtection:async()=>assert.fail('NEW_CHANGE must never write to protected periods'),
  buildHistoryDocument:(_model,value)=>new Models.IstorikoProslhpseonAllagonModel(value,null,{defaults:false})};
 const service=Atomic.createApprovedHistoryAtomicMaintenanceService(serviceOptions);
 const request={params:{id:employee._id},sessionID:'synthetic-114',session:{userId:'630000000000000000000001',userTeam:'THA',companyInUse:scope.company_kod}};
 const run=(change,confirmation)=>require('./employeeEmploymentProfileWriter').writeEmployeeMaintenance({
    ...db.deps,employeeModel:{...db.deps.employeeModel,schema:Models.ErgazomenoiModel.schema},
    capabilityProbe:async()=>true,auditCollectionChecker:async()=>true,
    userModel:serviceOptions.userModel,privilegeModel:serviceOptions.privilegeModel,
    referenceChecker:async()=>[],correctionCatalogLoader:async()=>require('../../../test/fixtures/employeeHistoryResolvedProposal').catalogs,
    approvedHistoryServiceFactory:options=>Atomic.createApprovedHistoryAtomicMaintenanceService({...options,...serviceOptions}),
    scope,employeeId:employee._id,actorUserId:request.session.userId,confirmationSession:request.sessionID,
    change,historyPreflight:!confirmation,historyDecision:confirmation?'COMBINED_SAVE':undefined,historyConfirmation:confirmation,
    input:{},maintenance:{employeeChanges:change.correctedTerms,historyChanges:change.correctedTerms,
        submittedHistoryChanges:change.correctedTerms,submittedEmployeeFields:Object.keys(change.correctedTerms),
        submittedFormValues:change.correctedTerms},externalIntent:{isPermanent:false,erganiUploadMethod:'xml'}});
 return {db,service,request,protectedData,scope,run};
}
const terms={hmeromhnia_allaghs_symbashs:'2026-10-01',hmeromhnia_allaghs_orarioy_apo:'2026-10-01',
 hmeromhnia_allaghs_orarioy_eos:'2026-10-07',hmeromhnia_isxyos_oron_ergasias_apo:'2026-10-01',hmeromhnia_lhxhs_symbashs:''};
test('new contract without end appends atomically despite FINALIZED periods; frozen/submitted SHA-256 stays identical; December reads new terms',async()=>{
 const m=memory(),before=m.db.state(),frozenHash=sha(m.protectedData);
 const change=T.normalizeProfileChange({kind:'NEW_CHANGE',effectiveFrom:'2026-10-01',correctedTerms:terms},before.employees[0]);
 assert.ok(change);assert.equal(change.correctedTerms.hmeromhnia_lhxhs_symbashs,null);
 const preview=await m.run(change);assert.equal(preview.success,true,JSON.stringify(preview));assert.equal(m.db.state().history.length,1);
 const saved=await m.run(change,preview.historyConfirmation);assert.equal(saved.historyUpdated,true);
 const after=m.db.state();assert.equal(after.history.length,2);assert.equal(sha(m.protectedData),frozenHash);
 assert.equal(sha(after.history[0]),sha(before.history[0]));
 assert.equal(after.history[1].hmeromhnia_lhxhs_symbashs,null);
 assert.equal(+new Date(after.employees[0].hmeromhnia_proslhpshs),+new Date('2025-09-16'));
 const projected=proposalHistoryState({scope:m.scope,currentEmployee:after.employees[0],completeHistoryRows:after.history,
  approvedHistoryDecisions:[],atomicBoundaryAudits:after.audits,protectedReferenceSummary:{}}).historyRows;
 assert.equal(+new Date(projected[0].hmeromhnia_isxyos_oron_ergasias_eos),+new Date('2026-09-30'));
 const december=resolveEffectiveEmploymentProfileForReviewDate({reviewDate:'2026-12-01',normalEmployee:after.employees[0],normalHistory:projected});
 assert.equal(december.evelikth_proselefsh,120);assert.notEqual(december.history_terms_unavailable,true);
 await assert.rejects(m.run(change,preview.historyConfirmation));
});
test('new History retains strict invalid-date/overlap/required-field checks and full rollback',async()=>{
 const m=memory(),before=sha(m.db.state());
 const datesOnly=T.normalizeProfileChange({kind:'NEW_CHANGE',effectiveFrom:'2026-10-01',correctedTerms:{
  hmeromhnia_allaghs_symbashs:'2026-10-01',hmeromhnia_isxyos_oron_ergasias_apo:'2026-10-01'}},m.db.state().employees[0]);
 assert.equal((await m.run(datesOnly)).success,false);assert.equal(sha(m.db.state()),before);
 assert.equal(T.normalizeProfileChange({kind:'NEW_CHANGE',effectiveFrom:'2026-10-01',correctedTerms:{
  ...terms,employment_contract_end_change:{version:'contract-end-change:v1'}}},m.db.state().employees[0]),null);
 assert.equal(T.normalizeProfileChange({kind:'NEW_CHANGE',effectiveFrom:'2026-10-01',correctedTerms:{...terms,hmeromhnia_allaghs_symbashs:'2026-02-30'}},m.db.state().employees[0]),null);
 const overlap=T.normalizeProfileChange({kind:'NEW_CHANGE',effectiveFrom:'2025-09-16',correctedTerms:terms},m.db.state().employees[0]);
 assert.equal((await m.run(overlap)).success,false);assert.equal(sha(m.db.state()),before);
 const change=T.normalizeProfileChange({kind:'NEW_CHANGE',effectiveFrom:'2026-10-01',correctedTerms:terms},m.db.state().employees[0]);
 const preview=await m.run(change);assert.equal(preview.success,true,JSON.stringify(preview));
 m.db.deps.auditModel.create=async()=>{throw Error('SYNTHETIC_AUDIT_FAILED');};
 await assert.rejects(m.run(change,preview.historyConfirmation),/SYNTHETIC_AUDIT_FAILED/);
 assert.equal(sha(m.db.state()),before);
});
