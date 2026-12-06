 'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
const mongoose = require('mongoose'); mongoose.set('autoIndex',false);mongoose.set('autoCreate',false);
mongoose.connect=mongoose.createConnection=()=>{throw Error('REAL_DB_FORBIDDEN');};
const coordModule=require('./crossPeriodRestReassessmentCoordinator');
const storeModule=require('./crossPeriodRestReassessmentExecutionStore');
const {createCrossPeriodRestBusinessAdapters:createAdapters}=require('./crossPeriodRestBusinessAdapters');
const {fingerprintRows,SOURCE_FIELDS,DEPENDENCY_FIELDS,RESULT_FIELDS}=require('./apasxoliseisHistoricalPeriodReconstructionService');
const {buildStage3InputFingerprint}=require('./apasxoliseisStage3FingerprintService');
const {writeCanonicalDailyClassification}=require('./apasxoliseisCanonicalDailyClassificationWriterService');
const storeFixture=Function('require',fs.readFileSync(require.resolve('./crossPeriodRestReassessmentExecutionStore.test'),'utf8').split("test('1 initial")[0]+'\nreturn fixture;')(require);
function scenarioSource(file,name,transform) {
 let captured, storeArgs;
 let source=fs.readFileSync(require.resolve(file),'utf8'); source=source.slice(0,source.search(/^test\(/m));
 source=transform(source);
 const localRequire=p=>p==='./crossPeriodRestReassessmentExecutionStore.test'?{fixture:storeFixture}:
  p==='./crossPeriodRestReassessmentCoordinator'?{...coordModule,createCrossPeriodRestReassessmentCoordinator:deps=>{captured=deps;return coordModule.createCrossPeriodRestReassessmentCoordinator(deps);}}:
  p==='./crossPeriodRestReassessmentExecutionStore'?{...storeModule,createCrossPeriodRestReassessmentExecutionStore:args=>{storeArgs=args;return storeModule.createCrossPeriodRestReassessmentExecutionStore(args);}}:require(p);
 localRequire.resolve=require.resolve;
 const setup=Function('require',source+`\nreturn ${name};`)(localRequire);
 return async()=>({value:await setup(),deps:captured,storeArgs});
}
const classify=scenarioSource('./crossPeriodRestClassification.test','setup',s=>s);
const undo=scenarioSource('./crossPeriodRestUndoIntegration.test','setup',s=>s.replace('return { run: () => run(', 'return { plan, writerArguments, periods, session, row, run: () => run('));
const transfer=scenarioSource('./crossPeriodRestUndoTransfer.test','transfer',s=>s.replace('const result = await run({ input: {}, actorSession });','const result = null;').replace('return { result, h, f,','return { result, h, f, control, periods, plan, actorSession,'));
const copy=v=>v?.toHexString?v.toHexString():v instanceof Date?new Date(v):Array.isArray(v)?v.map(copy):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,copy(x)])):v;
const q=v=>({session(){return this;},sort(){return this;},lean:async()=>copy(v)});

// Load the already validated full-calculation fixture without registering its
// standalone tests, opening an HTTP listener or executing its parity suite.
const Module=require('node:module');
const parityPath=require.resolve('./employmentPeriodCalculationService.parity.test');
let paritySource=fs.readFileSync(parityPath,'utf8').split('const manualBaseline=')[0]+'\nmodule.exports=h;';
const parityModule=new Module(parityPath,module);parityModule.filename=parityPath;parityModule.paths=module.paths;
parityModule._compile(paritySource,parityPath);const calculationFixture=parityModule.exports;
calculationFixture.initialize();
const periodService=require('./apasxoliseisPeriodControlService');
const historical=require('./apasxoliseisHistoricalPeriodReconstructionService');
const {createCrossPeriodRestReassessmentEvidenceVerifier}=require('./crossPeriodRestReassessmentEvidenceVerifier');
const compact=f=>({source:f.source_fingerprint,dependency:f.dependency_fingerprint,holiday:f.holiday_dependency_fingerprint,result:f.result_fingerprint});
for(const action of ['CLASSIFY','UNDO','TRANSFER'])test(`unified real business adapters / writer / coordinator / durable store / evidence: ${action}`,async()=>{
 const s=await ({CLASSIFY:classify,UNDO:undo,TRANSFER:transfer}[action])();
 const family={CLASSIFY:'Classification',UNDO:'Undo',TRANSFER:'Transfer'}[action];
 const originalPlan=s.value.plan || s.value.f.p;
 const args=await s.deps[`build${family}Arguments`]({});
 const wa=args.writerArguments;
 const rows=action==='CLASSIFY'?[wa.initialContext.row]:action==='UNDO'?[s.value.row]:Object.values(s.value.h.committed.rows);
 const periodScope=originalPlan.periods[0].scope;
 let transactionRows, pendingExecution; const transactionAudits=[];
 if(action==='TRANSFER'){
  const originalAuditCreate=wa.auditModel.create;wa.auditModel.create=async(docs,options)=>{const result=await originalAuditCreate(docs,options);transactionAudits.push(...docs);return result;};
  const originalExecutionCreate=wa.executionModel.create;wa.executionModel.create=async(docs,options)=>{const result=await originalExecutionCreate(docs,options);pendingExecution=result[0];return result;};
  const model=wa.prodhlomenaModel,original=model.updateOne;
  model.updateOne=async(filter,update,options)=>{const result=await original(filter,update,options);transactionRows ||= copy(Object.values(s.value.h.committed.rows));const fresh=await model.findOne({_id:filter._id}).session(options.session).lean();transactionRows[transactionRows.findIndex(r=>String(r._id)===String(filter._id))]=fresh;return result;};
  const start=wa.connection.startSession;wa.connection.startSession=async()=>{const session=await start();const end=session.endSession;session.endSession=async()=>{transactionRows=undefined;return end();};return session;};
 }
 const getRows=()=>action==='TRANSFER'?(transactionRows||Object.values(s.value.h.committed.rows)):rows;
 const raw=()=>({source_fingerprint:fingerprintRows(getRows(),SOURCE_FIELDS),dependency_fingerprint:fingerprintRows([],DEPENDENCY_FIELDS),holiday_dependency_fingerprint:'e'.repeat(64),result_fingerprint:fingerprintRows(getRows(),RESULT_FIELDS)});
 const control={...periodScope,status:'OPEN',version:1,write_fence_version:2,active_calculation_id:'',historical_reconstruction_version:1,historical_reconstruction_pending_version:0,historical_reconstruction_status:'COMPLETED',historical_source_fingerprint:raw().source_fingerprint,historical_dependency_fingerprint:raw().dependency_fingerprint,historical_holiday_dependency_fingerprint:raw().holiday_dependency_fingerprint,historical_result_fingerprint:raw().result_fingerprint};
 // Reuse each existing synthetic transactional model; only its read collection is exposed.
 const periodModel=args.periodControlModel;
 periodModel.find=()=>q([control]);
 const oldFind=periodModel.findOne;periodModel.findOne=()=>q(control);
 const oldUpdate=periodModel.findOneAndUpdate;periodModel.findOneAndUpdate=async(filter,update,options)=>{const r=await oldUpdate(filter,update,options);if(r)control.write_fence_version++;return r;};
 const actorSession={userId:originalPlan.actor.id,userName:originalPlan.actorName||wa.initialContext?.actor?.user_name||'HR User',userRole:originalPlan.actor.role,userStatus:'A',userTeam:originalPlan.scope.team,companyInUse:originalPlan.scope.company_kod};
 if(!mongoose.isValidObjectId(actorSession.userId)){actorSession.userId='507f191e810c19729de860ea';originalPlan.actor.id=actorSession.userId;}
 if(action==='UNDO')actorSession.userName='Human';
 const daily=action==='TRANSFER'?s.value.h.args.prodhlomenaModel:wa.ProdhlomenaOrariaModel||{findOne:()=>q(rows[0]),updateOne:async(f,u)=>{Object.assign(rows[0],u.$set);return{matchedCount:1};}};
 daily.find=()=>q(getRows());
 const audits=action==='UNDO'?s.value.audits:[];
 const auditModel=action==='UNDO'?wa.ProdhlomenaOrariaAuditModel:action==='TRANSFER'?s.value.h.args.auditModel:{create:async docs=>{audits.push(...docs);return docs;}};
 auditModel.find=()=>q(audits);
 const oldAuditFind=auditModel.findOne;auditModel.findOne=filter=>oldAuditFind?oldAuditFind(filter):q(audits.find(a=>String(a._id)===String(filter._id)));
 if(action==='CLASSIFY')wa.writeDaily=options=>writeCanonicalDailyClassification({...options,prodhlomenaModel:daily,prodhlomenaAuditModel:auditModel});
 const stage3Model=action==='UNDO'?{findOne:()=>q({ _id:originalPlan.actionBinding.decisionId,...originalPlan.scope, employee_id:originalPlan.employeeId,prodhlomena_oraria_id:rows[0]._id,action:'STAGE3_DAILY_RESOLVED',final_classification:'REST_REPO',reason_or_notes:'original reason',performed_by_user_name:'Human',performed_at:new Date('2026-09-30T00:00:01Z') })}:null;
 let context=wa.initialContext;
 if(action==='UNDO') {
  const helperSource=fs.readFileSync(require.resolve('./apasxoliseisWeeklyHrWorkflowStage3ResolutionService.test'),'utf8').split('(async () =>')[0];
  context=Function('require',helperSource+'\nreturn context;')(require)({full:true});context.row=rows[0];context.scope={...context.scope,...originalPlan.scope,employee_id:originalPlan.employeeId,week_start:originalPlan.weekStart,week_end:originalPlan.weekEnd};
 }
 let transferModels={}, transferReconstruct;
 if(action==='TRANSFER'){
  const prefix=fs.readFileSync(require.resolve('./apasxoliseisWeeklyRepoTransferApplyPreflightService.test'),'utf8').split('(async () =>')[0];
  const template=Function('require',prefix+'\nreturn setup();')(require);
  const p=wa.plan, snap=template.decision.canonical_snapshot;
  snap.source.current_values={...p.source.expected_current};snap.target.current_values={...p.target.expected_current};
  snap.source.proposed_values=p.source.after;snap.target.proposed_values=p.target.after;
  const {fingerprintSnapshot}=require('./apasxoliseisWeeklyRepoTransferDecisionReconstructionService');
  Object.assign(p.decision,template.decision,{canonical_snapshot:snap,snapshot_fingerprint:fingerprintSnapshot(snap)});
  p.command_identity=require('./apasxoliseisWeeklyRepoTransferApplyCommandService').commandIdentity({decision_id:String(p.decision._id)});
  originalPlan.commandIdentity=p.command_identity;originalPlan.actionBinding.decisionFingerprint=p.decision.snapshot_fingerprint;
  transferModels={transferDecision:{findOne:()=>q(p.decision)},transferExecution:{findOne:()=>q(null)}};
  transferReconstruct=async()=>({snapshot:snap,fingerprint:fingerprintSnapshot(snap)});
 }
 let approved,afterProved=false;
 const priorResolve=s.deps.resolveActionCommit;s.deps.resolveActionCommit=async envelope=>{return priorResolve(envelope);};

 const lifecycleRows=[{_id:'baseline',...periodScope,event_type:'HISTORICAL_RECONSTRUCTION_COMPLETE',reference_id:'previous',details:{reconstruction_version:1,...raw()}}];
 const phase2Session={inTransaction:()=>true,endSession:async()=>{},withTransaction:async work=>work()};
 const completionSource=fs.readFileSync(require.resolve('./crossPeriodRestReassessmentCompletion.test'),'utf8');
 const modelStart=completionSource.indexOf('    const at = (o, k)'),modelEnd=completionSource.indexOf('    const executionModel =',modelStart);
 const phaseModels=Function('assert','session',(completionSource.slice(modelStart,completionSource.indexOf('    const session =',modelStart))+completionSource.slice(completionSource.indexOf('    const model =',modelStart),modelEnd))+'\nreturn {model,matches};')(assert,phase2Session);

 const matches=(object,filter)=>Object.entries(filter).every(([k,v])=>{
  if(k==='$or')return v.some(f=>matches(object,f));
  const a=k.split('.').reduce((x,p)=>x?.[p],object);
  if(v instanceof Date)return +new Date(a)===+v;
  if(v&&typeof v==='object')return Object.entries(v).every(([op,x])=>op==='$in'?x.includes(a):op==='$exists'?(a!==undefined)===x:false);
  return a===v;
 });
 const p2Model={findOne:filter=>q(matches(control,filter)?control:null),findOneAndUpdate:async(filter,update)=>{
  if(!matches(control,filter))return null;Object.assign(control,update.$set||{});for(const[k,v]of Object.entries(update.$inc||{}))control[k]=(control[k]||0)+v;return copy(control);
 }};

 const lifecycle={...phaseModels.model(()=>lifecycleRows),create:async docs=>{const out=docs.map(d=>({...d,_id:'lifecycle-'+lifecycleRows.length+'-'+Math.random()}));lifecycleRows.push(...out);return out;}};
 const phase1Verifier=s.storeArgs.verifyEvidence;
 const fullVerifier=createCrossPeriodRestReassessmentEvidenceVerifier({periodModel:p2Model,lifecycleAuditModel:lifecycle,
  stage3AuditModel:action==='UNDO'?stage3Model:{findOne:filter=>q((s.value.h.store.audits||[]).find(a=>String(a._id)===String(filter._id)))},
  employeeModel:{findOne:()=>q({kodikos:rows[0].kodikos})},
  dailyModel:{findOne:filter=>q(getRows().find(r=>String(r._id)===String(filter._id)))},
  dailyAuditModel:{findOne:filter=>q((action==='TRANSFER'?transactionAudits:audits).find(a=>filter._id?String(a._id)===String(filter._id):String(a.prodhlomena_oraria_id)===String(filter.prodhlomena_oraria_id)))},
  transferDecisionModel:transferModels.transferDecision,
  transferExecutionModel:{findOne:()=>q(action==='TRANSFER'?pendingExecution:null)},
  fingerprintResolver:async()=>raw(),readTransaction:async work=>work(phase2Session)});
 const verifyEvidence=fullVerifier;
 s.storeArgs.model.db.startSession=async()=>phase2Session;
 const store=storeModule.createCrossPeriodRestReassessmentExecutionStore({...s.storeArgs,verifyEvidence,loadApproval:async()=>approved});
 const transaction=async work=>work(phase2Session);
 const synthetic=calculationFixture.data('clean');synthetic.scope={...originalPlan.scope,kodikos:rows[0].kodikos};
 synthetic.employee={...synthetic.employee,...synthetic.scope,_id:originalPlan.employeeId,ypokatasthma:originalPlan.scope.ypokatasthma};
 synthetic.history=synthetic.history.map(h=>({...h,...synthetic.scope,hmeromhnia_isxyos_oron_ergasias_apo:'2026-01-01',hmeromhnia_isxyos_oron_ergasias_eos:null}));
 synthetic.rows=getRows();
 const calculation=await calculationFixture.start(synthetic,{fullWeekly:true}),calculationDeps=calculation.deps;
 calculationDeps.ProdhlomenaOrariaModel.bulkWrite=async ops=>{let modifiedCount=0;for(const op of ops){const r=getRows().find(r=>String(r._id)===String(op.updateOne.filter._id));if(r){Object.assign(r,op.updateOne.update.$set);modifiedCount++;}}return{modifiedCount};};
 if(action==='TRANSFER') calculationDeps.loadAppliedRepoTransferProtectionContext=async()=>require('./apasxoliseisWeeklyRepoTransferAppliedProtectionService').buildAppliedRepoTransferProtectionContext({executions:s.value.h.committed.executions.map(e=>({...e,_id:'507f1f77bcf86cd799439099'})),scope:originalPlan.scope,loadedRowIds:getRows().map(r=>String(r._id))});
 calculationDeps.assertCriticalEmploymentDecisionRole=require('./apasxoliseisCriticalActionAuthorizationService').assertCriticalEmploymentDecisionRole;
 calculationDeps.acquirePeriodCalculationOwnership=options=>periodService.acquirePeriodCalculationOwnership({...options,periodControlModel:p2Model,indexGuard:null});
 calculationDeps.runWithPeriodCalculationWriteFence=options=>periodService.runWithPeriodCalculationWriteFence({...options,periodControlModel:p2Model,indexGuard:null,transactionRunner:transaction});
 calculationDeps.completeHistoricalReconstruction=options=>historical.completeHistoricalReconstruction({...options,periodControlModel:p2Model,auditModel:lifecycle,fingerprintResolver:async()=>raw()});
 calculationDeps.releasePeriodCalculationOwnership=options=>periodService.releasePeriodCalculationOwnership({...options,periodControlModel:p2Model,indexGuard:null});
 const controllerSource=fs.readFileSync(require.resolve('../../controllers/ergazomenoi/erganhController'),'utf8');
 for(const[name,next]of [['replaceWeeklyRepoDeviations','completeBulkSafePairTransfer'],['runWeeklyRepoPostCheck','replaceWeeklyRepoDeviations']]){
  const start=controllerSource.indexOf('async function '+name+'('),end=controllerSource.indexOf('async function '+next+'(',start);
  calculationDeps[name]=Function(...Object.keys(calculationDeps),controllerSource.slice(start,end)+';return '+name+';')(...Object.values(calculationDeps));
 }
 let recorder;
 const phase2Bindings={calculationDependencies:calculationDeps,
  authorizeReassessment:async({executionToken,requestId,plan})=>{
   const r=await store.read(executionToken._id);let t={_id:r._id,owner_id:r.owner_id,owner_epoch:r.owner_epoch,version:r.version};
   t=await store.beginPeriod(t,r.periods[0].key,phase2Session);
   // Only the existing branded recorder authorizes this composite continuation.
   recorder=await store.createChunkRecorder({token:t,scope:periodScope,calculationId:'unified-real-'+action,periodControlModel:p2Model,lifecycleAuditModel:lifecycle,fingerprintResolver:async()=>compact(raw())});
   await historical.authorizeHistoricalReconstruction({session:actorSession,scope:periodScope,reason:plan.reason,requestId,confirmation:true,transactionEvidence:recorder,periodControlModel:p2Model,auditModel:lifecycle,transactionRunner:transaction,fingerprintResolver:async()=>raw()});
  },
  buildCalculationArguments:async({requestId})=>({input:{apo_hmeromhnia:new Date(periodScope.period_start).toISOString().slice(0,10),eos_hmeromhnia:new Date(periodScope.period_end).toISOString().slice(0,10),historical_reconstruction_request_id:requestId},actorSession,
   accessScope:{effectiveTeam:originalPlan.scope.team,companyId:originalPlan.scope.company_kod,ypokatasthma:originalPlan.scope.ypokatasthma,dateRange:{startDate:new Date(periodScope.period_start),endDate:new Date(periodScope.period_end)}},resolvePeriodScope:async()=>periodScope,transactionEvidence:recorder}),
  verifyPeriod:async()=> (await recorder.recover()).periodVerified,
  verifyFinal:async()=> (await recorder.recover()).state==='COMPLETE'
 };

 const builders=Object.fromEntries(['Classification','Undo','Transfer'].map(k=>[k,async()=>args]));
 const adapters=createAdapters({models:{...transferModels,period:periodModel,daily,dailyAudit:auditModel,stage3Audit:stage3Model,privileges:{findOne:()=>q({privileges:{read:true}})},employee:{findOne:()=>q({kodikos:rows[0].kodikos})}},
  transferReconstruct,loadStage3Context:async()=>context,writerBuilders:builders,readTransaction:async work=>work(action==='UNDO'?s.value.session:{inTransaction:()=>true}),fingerprintResolver:async()=>raw(),coordinatorDependencies:{executionStore:store}});
 const input={action,decision_id:originalPlan.actionBinding?.decisionId,request_id:originalPlan.requestId,confirmed:true,reason:originalPlan.reason,expected_input_fingerprint:context?buildStage3InputFingerprint(context).fingerprint:undefined};
 const run=coordModule.createCrossPeriodRestReassessmentCoordinator({...s.deps,...adapters,...phase2Bindings,executionStore:store,
  prepareApproval:async options=>{approved=await adapters.prepareApproval(options);return approved;},
  assertExplainedChanges:async envelope=>{await adapters.assertExplainedChanges(envelope);afterProved=true;},
  audit:async e=>{if(e.phase==='STOPPED')console.log(action,e.errorCode);}});
 const result=await run({input,actorSession});
 assert.equal(result.actionSaved,true,JSON.stringify({result,record:Object.values(s.value.f.rows)[0]}));assert.equal(afterProved,true,'exact before/after evidence must be verified');
 const record=Object.values(s.value.f.rows)[0];assert.equal(record.phase1,'COMMITTED');assert.equal(result.outcome,'SAVED_REASSESSED',JSON.stringify(result));assert.equal(record.state,'COMPLETE');assert.equal(control.active_calculation_id,'');assert.equal(control.historical_reconstruction_version,2);
});
