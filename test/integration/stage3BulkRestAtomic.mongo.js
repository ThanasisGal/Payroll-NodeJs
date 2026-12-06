'use strict';
// Actual MongoDB transaction test of the bulk service seam; no route/coordinator activation.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const mongoose=require('mongoose');mongoose.set('autoIndex',false);mongoose.set('autoCreate',false);
const base=path.resolve(__dirname,'../../server/services/ergazomenoi');
const bulk=require(base+'/apasxoliseisWeeklyHrWorkflowStage3BulkApplyService');
const preview=require(base+'/apasxoliseisWeeklyHrStage3BulkPreviewService').buildWeeklyHrStage3BulkPreview;
const fp=require(base+'/apasxoliseisStage3FingerprintService').buildStage3InputFingerprint;
const write=require(base+'/apasxoliseisCanonicalDailyClassificationWriterService').writeCanonicalDailyClassification;
const fixtureFile=base+'/apasxoliseisWeeklyHrWorkflowStage3ResolutionService.test.js';
const context=Function('require',fs.readFileSync(fixtureFile,'utf8').split('(async () =>')[0]+';return context;')(require('node:module').createRequire(fixtureFile));
(async()=>{
 const started=Date.now(),c=await mongoose.createConnection('mongodb://127.0.0.1:27187/payroll_cross_period_test?replicaSet=payrollCrossPeriodTest&directConnection=true',{autoIndex:false,autoCreate:false,serverSelectionTimeoutMS:1500}).asPromise();
 try{
 const opts=(await c.db.admin().command({getCmdLineOpts:1})).parsed,hello=await c.db.admin().command({hello:1});
 assert.equal(c.host,'127.0.0.1');assert.equal(c.port,27187);assert.equal(c.name,'payroll_cross_period_test');assert.equal(hello.setName,'payrollCrossPeriodTest');assert.equal(opts.storage.dbPath,path.join(os.homedir(),'.local/share/payroll-test-mongodb/db'));
 const prior=fs.readFileSync('/tmp/payroll-two-period-after.log','utf8').split('\n').map(l=>{try{return JSON.parse(l)}catch{return null}}).find(v=>v?.run),prefix='isolated_'+prior.run+'_';
 const model=n=>c.model(n,new mongoose.Schema({_id:{type:String,default:()=>new mongoose.Types.ObjectId().toString()}},{strict:false,autoCreate:false,autoIndex:false}),prefix+n);
 const daily=model('daily'),audit=model('stageAudit'),dailyAudit=model('dailyAudit');
 for(const failAfter of [0,2]){
  const scope={team:'bulk_synthetic_'+new mongoose.Types.ObjectId(),company_kod:'synthetic',ypokatasthma:'0000'},contexts=[];
  for(let i=0;i<2;i++){
   const ctx=context({full:true,date:i?'2026-06-03':'2026-05-27'}),start=new Date(i?'2026-06-01':'2026-05-25');
   Object.assign(ctx.scope,scope,{employee_id:new mongoose.Types.ObjectId().toString(),employee_kodikos:'BULK'+i,week_start:start,week_end:new Date(+start+6*86400000)});
   Object.assign(ctx.row,scope,{_id:new mongoose.Types.ObjectId().toString(),kodikos:'BULK'+i,is_locked:false});
   ctx.weekRows=Array.from({length:7},(_,d)=>d===2?ctx.row:{...ctx.row,_id:new mongoose.Types.ObjectId().toString(),hmeromhnia:new Date(+start+d*86400000),...(d===6?{}:{cards_apo_ora_01:'08:00',cards_eos_ora_01:'16:00',cards_ores_ergasias:8})});
   const date=ctx.row.hmeromhnia.toISOString().slice(0,10);
   ctx.lifecycle={employment_date_scope:{authoritative_date_set:[date],context_only_dates:[]},stages:{stage3:{pending_items:[{row_id:ctx.row._id,date,allowed_classifications:['REST_REPO']}]}}};
   contexts.push(ctx);await daily.create(ctx.row);
  }
  const items=contexts.map(ctx=>({employee_id:String(ctx.scope.employee_id),row_id:ctx.row._id,week_start:ctx.scope.week_start.toISOString().slice(0,10),week_end:ctx.scope.week_end.toISOString().slice(0,10),decision_date:ctx.row.hmeromhnia.toISOString().slice(0,10),expected_input_fingerprint:fp(ctx).fingerprint,expected_stage3_version:0}));
  const command={ypokatasthma:'0000',period_start:'2026-06-01',period_end:'2026-06-30',final_classification:'REST_REPO',items};
  const load=async item=>contexts.find(ctx=>ctx.row._id===item.row_id);
  const p=await preview({command,requestScope:scope,loadAuthoritativeContext:load});assert.equal(p.can_apply,true,JSON.stringify(p));
  let approvals=0,writes=0,commits=0;
  const actor={user_id:new mongoose.Types.ObjectId().toString(),user_name:'Synthetic HR',role:'HR'};
  const apply=()=>bulk.applyWeeklyHrStage3Bulk({command:{...command,bulk_request_id:'bulk-'+new mongoose.Types.ObjectId(),reason_or_notes:'Synthetic bulk selection',expected_preview_fingerprint:p.preview_fingerprint},requestScope:scope,actor,auditModel:audit,loadAuthoritativeContext:load,
   runAtomic:async work=>{const s=await c.startSession();try{let result;await s.withTransaction(async()=>{result=await work({session:s});});return result;}finally{await s.endSession();}},
   batchExecution:{begin:async({session,contexts:all})=>{assert.equal(all.size,2);assert.ok(session.inTransaction());approvals++;return{};},committed:async({audits})=>{assert.equal(audits.length,2);commits++;}},
   resolveOne:async args=>{const binding=await args.phase1Execution.begin(args.envelope.session);await write({row:args.current.row,classification:'REST_REPO',reason:'Synthetic',actor_name:actor.user_name,session:args.envelope.session,prodhlomenaModel:daily,prodhlomenaAuditModel:dailyAudit});
    const [a]=await audit.create([{...scope,request_id:args.request_id,command_identity:args.command_identity,action:'STAGE3_DAILY_RESOLVED',prodhlomena_oraria_id:args.item.row_id,final_classification:'REST_REPO',after_stage:{status:'OPEN'},stage_version:1}],{session:args.envelope.session});
    await args.phase1Execution.committed(binding,args.envelope.session,a);if(++writes===failAfter)throw Error('INJECTED_BULK_FAILURE');return{stage3_status:'OPEN',stage3_version:1,remaining_count:1};}});
  if(failAfter){await assert.rejects(apply(),/INJECTED_BULK_FAILURE/);assert.equal(await daily.countDocuments({...scope,repo_apologistika:true}),0);assert.equal(await audit.countDocuments(scope),0);assert.equal(commits,0);}else{const result=await apply();assert.equal(result.applied_count,2);assert.equal(await daily.countDocuments({...scope,repo_apologistika:true}),2);assert.equal(commits,1);}
  assert.equal(approvals,1);console.log('REAL_BULK_ATOMIC_PASS',JSON.stringify({failAfter,approvals,commits,workers:2,periods:2}));
 }
 console.log('ELAPSED_MS',Date.now()-started);
 }finally{await c.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
