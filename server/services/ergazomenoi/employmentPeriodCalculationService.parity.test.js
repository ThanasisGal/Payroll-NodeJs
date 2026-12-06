 'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), Module = require('node:module');
const path = require('node:path');
const { createEmploymentPeriodCalculationService } = require('./employmentPeriodCalculationService');
const filename = path.resolve(__dirname, '../../controllers/ergazomenoi/erganhController.legacyHistoryCompatibility.http.test.js');
let code = fs.readFileSync(filename, 'utf8');
code = code.slice(0, code.indexOf("test('real card-calculation HTTP"));
code = code.replace("const {test,before,after,mock}=require('node:test');", "const {mock}=require('node:test');");
code = code.replace('before(()=>{', 'function initialize(){');
code = code.replace("});\nafter(()=>{console.log('Synthetic HTTP requests:',httpRequests);mock.restoreAll();});", '}');
const network = code.indexOf(' const app=express();');
assert.ok(network > 0);
code = code.slice(0, network) + ' return {f,before,writes,historyQueries,historyReads,decisionRecords,deps,calc,review}; }\nmodule.exports={start,data,initialize,mock};';
const fixture = new Module(filename, module); fixture.filename=filename; fixture.paths=Module._nodeModulePaths(path.dirname(filename));
fixture._compile(code, filename);
const h = fixture.exports;
const manualBaseline=fs.readFileSync(path.resolve(__dirname,'../../../test/fixtures/employmentPeriodCalculation.manual-baseline.txt'),'utf8');
const manual=deps=>Function(...Object.keys(deps),'return ('+manualBaseline.slice(manualBaseline.indexOf('=')+1).trim().replace(/;$/,'')+');')(...Object.values(deps));
const input = {apo_hmeromhnia:'2026-05-01',eos_hmeromhnia:'2026-05-31'};
const session = {userId:'507f191e810c19729de860ea',userRole:'HR',userStatus:'A',userName:'Synthetic HR',companyKodikos:'SYNTHETIC',yearInUse:'2026',appDate:'2026-05-31'};
const request = f => ({body:input,query:{},session:{...session,userTeam:f.scope.team,companyInUse:f.scope.company_kod},programmataAccessScope:{effectiveTeam:f.scope.team,companyId:f.scope.company_kod,ypokatasthma:'0000',dateRange:{startDate:new Date('2026-05-01'),endDate:new Date('2026-05-31')}}});
async function invoke(handler, req){let status=200,body;await handler(req,{status(value){status=value;return this;},json(value){body=value;return value;}});return {status,body};}
(async()=>{
 h.initialize();
 let cases=0;
 for(const kind of ['clean','legacy','overlap','ambiguous-selection','missing-workdays','missing-weekly-hours','uncertain-departure','no-verified-history','no-history-no-terms']){
  const seed=h.data(kind),a=await h.start(structuredClone(seed),{fullWeekly:true}),b=await h.start(structuredClone(seed),{fullWeekly:true});
  const expected=await invoke(manual(a.deps),request(a.f));
  const req=request(b.f),actual=await createEmploymentPeriodCalculationService(b.deps)({input:req.body,accessScope:req.programmataAccessScope,actorSession:req.session,resolvePeriodScope:branch=>b.deps.activeEmploymentReviewPeriodScope(req,branch)});
  assert.deepEqual(actual,{statusCode:expected.status,result:expected.body},kind+' result');
  assert.deepEqual(b.writes,a.writes,kind+' exact write plans/order');
  const {fingerprintRows, SOURCE_FIELDS, DEPENDENCY_FIELDS, RESULT_FIELDS}=require('./apasxoliseisHistoricalPeriodReconstructionService');
  for(const fields of [SOURCE_FIELDS,DEPENDENCY_FIELDS,RESULT_FIELDS]) assert.equal(fingerprintRows(b.f.rows,fields),fingerprintRows(a.f.rows,fields));
  const report=require('./apasxoliseisEmploymentReviewReportService');
  assert.deepEqual(report.buildEmploymentReviewReportProjection({rows:b.f.rows}).summary.totals,report.buildEmploymentReviewReportProjection({rows:a.f.rows}).summary.totals);
  assert.deepEqual(b.f.rows,a.f.rows,kind+' daily and monthly inputs');
  assert.deepEqual(b.f.history,b.before.history,kind+' immutable history');
  assert.deepEqual(b.f.oldFinalized,b.before.oldFinalized,kind+' frozen evidence');cases++;
 }
 for(const mode of ['initial-historical','reassessment','partial-failure']) {
  const left=await h.start(h.data('clean'),{fullWeekly:true}),right=await h.start(h.data('clean'),{fullWeekly:true});
  const traces=[];
  for(const fixture of [left,right]) {
   const trace=[];traces.push(trace);
   for(const name of ['acquirePeriodCalculationOwnership','runWithPeriodCalculationWriteFence','releasePeriodCalculationOwnership']) {
    const original=fixture.deps[name];fixture.deps[name]=async options=>{
     trace.push({name,scope:options.scope,calculationId:options.calculationId,successful:options.successful});
     const result=await original(options);
     return name==='acquirePeriodCalculationOwnership'?{...result,historical:true,historicalRequestId:'historical-parity-01'}:result;
    };
   }
   fixture.deps.assertCriticalEmploymentDecisionRole=require('./apasxoliseisCriticalActionAuthorizationService').assertCriticalEmploymentDecisionRole;
   fixture.deps.completeHistoricalReconstruction=async options=>{trace.push({name:'complete',...options});};
   fixture.deps.failHistoricalReconstruction=async options=>{trace.push({name:'recover',...options});return {recovered:true};};
   if(mode==='partial-failure')fixture.deps.runWeeklyRepoPostCheck=async()=>{throw new Error('SYNTHETIC_FAILURE_AFTER_DAILY_COMMIT');};
  }
  // Rebind after instrumenting dependencies, as the real old handler captures them.
  const original=manual(left.deps);
  const req=request(right.f);req.body={...input,historical_reconstruction_request_id:'historical-parity-01'};
  const expected=await invoke(original,{...request(left.f),body:req.body});
  const actual=await createEmploymentPeriodCalculationService(right.deps)({input:req.body,accessScope:req.programmataAccessScope,actorSession:req.session,resolvePeriodScope:branch=>right.deps.activeEmploymentReviewPeriodScope(req,branch)});
  assert.deepEqual(actual,{statusCode:expected.status,result:expected.body},mode);
  assert.deepEqual(traces[1],traces[0],mode+' transaction/ownership/completion order');
  assert.deepEqual(right.writes,left.writes,mode+' exact committed plans');
  assert.ok(right.writes.length>0,mode+' must exercise actual synthetic daily plans');
  if(mode==='partial-failure'){assert.equal(actual.result.success,false);assert.ok(traces[1].some(event=>event.name==='recover'));}
  else assert.equal(actual.result.success,true);
  cases++;
 }
 const adapter=await h.start(h.data('clean'),{fullWeekly:true}),reference=await h.start(h.data('clean'),{fullWeekly:true});
 assert.deepEqual(await invoke(adapter.calc,request(adapter.f)),await invoke(manual(reference.deps),request(reference.f)));
 assert.deepEqual(adapter.writes,reference.writes);
 const finalized=await h.start(h.data('clean'),{finalized:true});
 const req=request(finalized.f),blocked=await createEmploymentPeriodCalculationService(finalized.deps)({input:req.body,accessScope:req.programmataAccessScope,actorSession:req.session,resolvePeriodScope:branch=>finalized.deps.activeEmploymentReviewPeriodScope(req,branch)});
 assert.equal(blocked.statusCode,409);assert.equal(finalized.writes.length,0);
 const review=await h.start(h.data('clean'));
 const reviewRequest={...request(review.f),method:'GET',path:'/api/prodhlomena-oraria/review',query:{...input,ypokatasthma:'0000'}};
 let header, reviewPayload, reviewStatus=200;
 await review.review(reviewRequest,{setHeader(name,value){if(name==='Server-Timing')header=value;},status(value){reviewStatus=value;return this;},json(value){reviewPayload=value;return value;}});
 assert.equal(reviewStatus,200,review.f.lastError);assert.equal(reviewPayload.success,true,review.f.lastError);
 assert.ok(header.includes('request_ram_coalesced'));assert.ok(header.includes('review_read;dur='));
 assert.ok(reviewRequest.__employmentReviewPeriodReadCache);assert.equal(review.writes.length,0);
 console.log(JSON.stringify({parityCases:cases,finalizedBlocked:true,reviewDiagnosticsAndRequestCache:true}));
 h.mock.restoreAll(); process.exit(0);
})().catch(error=>{h.mock.restoreAll();console.error(error);process.exit(1);});
