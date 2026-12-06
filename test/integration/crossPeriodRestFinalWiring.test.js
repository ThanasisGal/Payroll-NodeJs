'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const read = p => fs.readFileSync(path.join(root,p),'utf8');
const source = read('server/controllers/ergazomenoi/erganhController.js');
const method = (name,next) => source.slice(source.indexOf('    static '+name+' ='),source.indexOf('    static '+next+' ='));
const q = value => ({ session(){return this;},lean:async()=>value });
const scope={team:'team',company_kod:'company',ypokatasthma:'0001',period_start:new Date('2026-09-01'),period_end:new Date('2026-09-30')};
const fps={source:'a'.repeat(64),dependency:'b'.repeat(64),holiday:'c'.repeat(64),result:'d'.repeat(64)};
function plan(reconstructed=false){return {scope,employeeId:'employee',rowId:'row',actor:{id:'actor',role:'HR',authorization:'ElegxosApasxolhseonPeriodoy'},actorName:'Actor',action:'CLASSIFY',confirmed:true,confirmedAt:new Date(),reason:'reason',requestId:'rest:request-001',commandIdentity:'e'.repeat(64),actionInputFingerprint:'f'.repeat(64),dates:[new Date('2026-09-30')],weekStart:new Date('2026-09-28'),weekEnd:new Date('2026-10-04'),periods:[{scope,version:1,reconstructed,fingerprints:fps}]};}
const storeFile='server/services/ergazomenoi/crossPeriodRestReassessmentExecutionStore.js';
const storeModule={exports:{}};
vm.runInNewContext(read(storeFile),{module:storeModule,exports:storeModule.exports,require:p=>{if(p==='node:crypto')return crypto;throw Error('Unexpected dependency '+p);},Buffer,Date,JSON,WeakSet});
const normalize=storeModule.exports.normalize;
function workflowFixture(){
 let deps,commits=0;
 const modules={
  '../../services/ergazomenoi/apasxoliseisHistoricalPeriodReconstructionService':{},
  '../../models/apasxoliseisPeriodControl':{},'../../models/apasxoliseisPeriodLifecycleAudit':{},'../../models/crossPeriodRestReassessmentExecution':{},
  '../../services/ergazomenoi/crossPeriodRestReassessmentExecutionStore':{normalize,createCrossPeriodRestReassessmentExecutionStore:()=>({})},
  '../../services/ergazomenoi/crossPeriodRestReassessmentEvidenceVerifier':{createCrossPeriodRestReassessmentEvidenceVerifier:()=>async()=>true},
  '../../services/ergazomenoi/crossPeriodRestReassessmentCoordinator':{createCrossPeriodRestReassessmentCoordinator:d=>{deps=d;return async({input,actorSession})=>{await d.prepareApproval({input,actorSession});commits++;return{outcome:'SAVED_NO_REASSESSMENT',actionSaved:true};};}}
 };
 const env={NODE_ENV:'development',PAYROLL_CROSS_PERIOD_REST_ENABLED:'true',SESSION_SECRET:'test-secret'};
 const cls=vm.runInNewContext('(class erganhController {'+method('crossPeriodRestEnabled','createCrossPeriodRestBusinessAdapters')+'})',{
  process:{env},Buffer,Date,JSON,require:p=>p==='node:crypto'?crypto:modules[p]||(()=>{throw Error(p);})(),
  assertCriticalEmploymentDecisionRole:s=>{if(s.userRole!=='HR')throw Error('DENIED');},weeklyHrApiError:(code,statusCode,message)=>Object.assign(Error(message),{code,statusCode}),
  mongoose:{},ProdhlomenaOrariaModel:{},ProdhlomenaOrariaAuditModel:{},ApasxoliseisWeeklyHrWorkflowAuditModel:{},ErgazomenoiModel:{},UserPrivilegesModel:{},ApasxoliseisWeeklyRepoTransferDecisionModel:{},ApasxoliseisWeeklyRepoTransferExecutionModel:{},
  assertWeeklyHrWorkflowIndexesReady:async()=>{},assertPeriodControlIndexesReady:async()=>{},dateKeyUtc:v=>new Date(v).toISOString().slice(0,10)
 });
 let current=plan();
 cls.employmentPeriodCalculationDependencies=()=>({shared:true});
 cls.createCrossPeriodRestBusinessAdapters=()=>({prepareApproval:async()=>structuredClone(current)});
 const req={body:{expected_input_fingerprint:'f'.repeat(64),request_id:current.requestId},params:{},sessionID:'session',session:{userRole:'HR'}};
 async function call(body){req.body={...req.body,...body};let output,status=200;const res={status:n=>{status=n;return res;},json:r=>{output=r;return r;}};await cls.runCrossPeriodRestWorkflow(req,res,'CLASSIFY');return{status,...output};}
 return {cls,env,req,call,get deps(){return deps;},get commits(){return commits;},change:()=>{current.periods[0].version++;}};
}
test('controller composition accepts signed approval, binds periods, rejects changed session and production',async()=>{
 const f=workflowFixture();delete f.env.PAYROLL_CROSS_PERIOD_REST_ENABLED;assert.equal(f.cls.crossPeriodRestEnabled(),true);const preview=await f.call({commit:false});assert.equal(preview.success,true);assert.equal(preview.affectedPeriods[0].needsReassessment,false);
 const done=await f.call({commit:true,approval:preview.approval,reason:'reason'});assert.equal(done.outcome,'SAVED_NO_REASSESSMENT');assert.equal(f.commits,1);assert.equal(f.deps.calculationDependencies.shared,true);
 for(const name of ['authorizeReassessment','buildCalculationArguments','verifyPeriod','verifyFinal','audit','resolveActionCommit'])assert.equal(typeof f.deps[name],'function');
 f.change();assert.equal((await f.call({commit:true})).code,'REST_APPROVAL_CHANGED');assert.equal(f.commits,1);
 f.req.sessionID='different';assert.equal((await f.call({commit:true})).code,'REST_APPROVAL_CHANGED');
 f.env.NODE_ENV='production';assert.equal(f.cls.crossPeriodRestEnabled(),false);assert.equal((await f.call({commit:true})).code,'REST_WORKFLOW_DISABLED');
});
test('previous-period loader uses authoritative previous month and preserves employee/company/week/session',async()=>{
 let loaded;
 const req={session:{userTeam:'team',companyInUse:'company',yearInUse:2026,periodInUse:'10'}};
 let protectedStatus='OPEN';
 const C=vm.runInNewContext('(class erganhController {'+method('loadCrossPeriodRestDecisionContext','crossPeriodRestEnabled')+'})',{
  Date,Number,String,require:p=>p.includes('models/apasxoliseisPeriodControl')?{findOne:()=>q({status:protectedStatus})}:{assessWeeklyRestEvidence:()=>({confirmable_dates:['2026-09-30']}),isReviewPossibleLeave:()=>true},
  dateKeyUtc:v=>new Date(v).toISOString().slice(0,10),normalizeNaturalWeek:()=>({startKey:'2026-09-28',endKey:'2026-10-04'}),mongoose:{trusted:v=>v},
  activeEmploymentReviewPeriodScope:async r=>({...scope,period_start:new Date(r.session.periodInUse==='09'?'2026-09-01':'2026-10-01'),period_end:new Date(r.session.periodInUse==='09'?'2026-09-30':'2026-10-31')}),
  PeriodsModel:{findOne:()=>q({kodikos:'09'})},weeklyHrApiError:(code,statusCode,message)=>Object.assign(Error(message),{code,statusCode}),
  loadWeeklyHrStage3DecisionContext:async args=>{loaded=args;return{weekRows:[],simulation_inputs:{},lifecycle:{stages:{stage2:{}}}};}
 });
 const input={employee_id:'employee',row_id:'row',ypokatasthma:'0001',week_start:'2026-09-28',week_end:'2026-10-04',decision_date:'2026-09-30'};
 await C.loadCrossPeriodRestDecisionContext({req,input});assert.equal(loaded.req.session.periodInUse,'09');assert.equal(loaded.input.period_start,'2026-09-01');assert.equal(loaded.input.employee_id,'employee');assert.equal(loaded.req.session.companyInUse,'company');assert.equal(loaded.input.week_start,input.week_start);assert.equal(req.session.periodInUse,'10');
 protectedStatus='FINALIZED';await assert.rejects(C.loadCrossPeriodRestDecisionContext({req,input}),{code:'PERIOD_PROTECTED'});
});
test('routes retain access/role middleware, CSRF headers and one common Swal confirmation',()=>{
 const routes=read('server/routes/usersRoute.js');
 for(const handler of ['resolveCrossPeriodRestDay','applyWeeklyRepoTransferDecision']){
  const end=routes.indexOf('erganhController.'+handler);const chunk=routes.slice(routes.lastIndexOf('router.post(',end),end);
  for(const name of ['checkAuth','requireEmploymentReviewAccess','requireCriticalEmploymentDecisionRole'])assert.ok(chunk.includes(name));
 }
 const ui=read('public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js');const chunk=ui.slice(ui.indexOf('async function runCrossPeriodRestDialog('),ui.indexOf('async function submitRepoTransferApply('));assert.ok(chunk.includes("'CSRF-Token': csrfToken"));assert.ok(chunk.includes('window.createCrossPeriodRestSwal('));
 const swal=read('public/js/ergazomenoi/programmata/crossPeriodRestSwal.js');assert.equal((swal.match(/if \(!answer.isConfirmed\)/g)||[]).length,1);assert.ok(swal.includes("['SAVED_REASSESSED','SAVED_NO_REASSESSMENT']"));
 assert.ok(read('app.js').includes('if (!validateSimpleCsrfToken(req))'));
 const parser=read('server/middlewares/repoTransferApplyBodyParser.js');assert.ok(parser.includes("process.env.NODE_ENV === 'development'"));
});
test('non-reconstructed period proves action and actual fingerprints without requiring historical reconstruction',async()=>{
 const {normalize:normalizeReal}=require('../../server/services/ergazomenoi/crossPeriodRestReassessmentExecutionStore');
 const {createCrossPeriodRestReassessmentEvidenceVerifier:create}=require('../../server/services/ergazomenoi/crossPeriodRestReassessmentEvidenceVerifier');
 const p=plan(false),r={...normalizeReal(p),phase1:'COMMITTED',evidence:[]};
 const control={...scope,status:'OPEN',version:1,write_fence_version:2,historical_reconstruction_status:''};
 const audit={...scope,_id:'audit',action:'STAGE3_DAILY_RESOLVED',final_classification:'REST_REPO',request_id:p.requestId,command_identity:p.commandIdentity,employee_id:p.employeeId,performed_by_user_id:p.actor.id,performed_by_user_role:'HR',reason_or_notes:p.reason,week_start:p.weekStart,week_end:p.weekEnd,decision_date:p.dates[0],input_fingerprint:p.actionInputFingerprint,new_completion_fingerprint:'0'.repeat(64),period_write_fence_version:2,prodhlomena_oraria_id:'row'};
 const phase1={kind:'PHASE1',referenceId:p.requestId,auditIds:['audit'],before:{input:p.actionInputFingerprint},after:{completion:audit.new_completion_fingerprint}};r.evidence.push(phase1);
 const after={...fps,source:'9'.repeat(64)};
 const evidence={kind:'NOT_REQUIRED',periodKey:r.approval.periods[0].key,referenceId:p.requestId,auditIds:[],before:fps,after};
 const session={inTransaction:()=>true};
 const verify=create({periodModel:{findOne:()=>q(control)},stage3AuditModel:{findOne:()=>q(audit)},employeeModel:{findOne:()=>q({kodikos:'E'})},dailyModel:{findOne:()=>q({kodikos:'E',hmeromhnia:p.dates[0],repo_apologistika:true,kathgoria_ergasias_apologistika:'ΑΝ'})},fingerprintResolver:async()=>({source_fingerprint:after.source,dependency_fingerprint:after.dependency,holiday_dependency_fingerprint:after.holiday,result_fingerprint:after.result})});
 assert.equal(await verify({record:r,evidence,session}),true);
 control.status='FINALIZED';assert.equal(await verify({record:r,evidence,session}),false);control.status='OPEN';
 control.historical_reconstruction_status='COMPLETED';assert.equal(await verify({record:r,evidence,session}),false);control.historical_reconstruction_status='';
 assert.equal(await verify({record:r,evidence:{...evidence,after:fps},session}),false);
 r.evidence=[];assert.equal(await verify({record:r,evidence,session}),false);
});
test('coordinator wiring only authorizes reassessment for reconstructed stale periods',()=>{
 const adapters=read('server/services/ergazomenoi/crossPeriodRestBusinessAdapters.js');assert.ok(adapters.includes('needsReassessment: p.reconstructed && !p.current'));
 const c=read('server/services/ergazomenoi/crossPeriodRestReassessmentCoordinator.js');assert.ok(c.includes('if (!period.needsReassessment) continue;'));assert.ok(c.includes("if (!previous?.current || !previous.reconstructed) fail('PREEXISTING_STALE_PERIOD')"));
});
test('CURRENT reconstructed period keeps separate historical and live fingerprints without an artificial reassessment',async()=>{
 const {normalize:normalizeReal}=require('../../server/services/ergazomenoi/crossPeriodRestReassessmentExecutionStore');
 const {createCrossPeriodRestReassessmentEvidenceVerifier:create}=require('../../server/services/ergazomenoi/crossPeriodRestReassessmentEvidenceVerifier');
 const p=plan(true);p.periods[0].historicalFingerprints={...fps,source:'8'.repeat(64),result:'7'.repeat(64)};const r={...normalizeReal(p),phase1:'COMMITTED',evidence:[]};
 const control={...scope,status:'OPEN',version:1,write_fence_version:2,historical_reconstruction_status:'COMPLETED',historical_source_fingerprint:p.periods[0].historicalFingerprints.source,historical_result_fingerprint:p.periods[0].historicalFingerprints.result,historical_dependency_fingerprint:fps.dependency,historical_holiday_dependency_fingerprint:fps.holiday};
 const audit={...scope,_id:'audit',action:'STAGE3_DAILY_RESOLVED',final_classification:'REST_REPO',request_id:p.requestId,command_identity:p.commandIdentity,employee_id:p.employeeId,performed_by_user_id:p.actor.id,performed_by_user_role:'HR',reason_or_notes:p.reason,week_start:p.weekStart,week_end:p.weekEnd,decision_date:p.dates[0],input_fingerprint:p.actionInputFingerprint,new_completion_fingerprint:'0'.repeat(64),period_write_fence_version:2,prodhlomena_oraria_id:'row'};
 const phase1={kind:'PHASE1',referenceId:p.requestId,auditIds:['audit'],before:{input:p.actionInputFingerprint},after:{completion:audit.new_completion_fingerprint}};r.evidence.push(phase1);
 const after={...fps,source:'9'.repeat(64)};
 const evidence={kind:'NOT_REQUIRED',periodKey:r.approval.periods[0].key,referenceId:p.requestId,auditIds:[],before:fps,after};
 const session={inTransaction:()=>true};
 const verify=create({periodModel:{findOne:()=>q(control)},stage3AuditModel:{findOne:()=>q(audit)},employeeModel:{findOne:()=>q({kodikos:'E'})},dailyModel:{findOne:()=>q({kodikos:'E',hmeromhnia:p.dates[0],repo_apologistika:true,kathgoria_ergasias_apologistika:'ΑΝ'})},fingerprintResolver:async()=>({source_fingerprint:after.source,dependency_fingerprint:after.dependency,holiday_dependency_fingerprint:after.holiday,result_fingerprint:after.result})});
 assert.equal(await verify({record:r,evidence,session}),true);
 control.status='FINALIZED';assert.equal(await verify({record:r,evidence,session}),false);control.status='OPEN';
 control.historical_dependency_fingerprint='6'.repeat(64);assert.equal(await verify({record:r,evidence,session}),false);control.historical_dependency_fingerprint=fps.dependency;control.historical_source_fingerprint='5'.repeat(64);assert.equal(await verify({record:r,evidence,session}),false);control.historical_source_fingerprint=p.periods[0].historicalFingerprints.source;
 assert.equal(await verify({record:r,evidence:{...evidence,after:fps},session}),false);
 r.evidence=[];assert.equal(await verify({record:r,evidence,session}),false);
});
