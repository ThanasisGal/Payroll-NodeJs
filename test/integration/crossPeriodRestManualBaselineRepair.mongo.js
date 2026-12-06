'use strict';
// Explicit opt-in local runner. No app bootstrap, dotenv, default connection or cleanup.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { randomUUID, createHash } = require('node:crypto');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false); mongoose.set('autoCreate', false);
const URI = 'mongodb://127.0.0.1:27187/payroll_cross_period_test?replicaSet=payrollCrossPeriodTest&directConnection=true';
const DBPATH = '/home/thanasis/.local/share/payroll-test-mongodb/db';
const base = path.resolve(__dirname, '../../server/services/ergazomenoi');
const req = createRequire(path.join(base, 'crossPeriodRestReassessmentExecutionStore.js'));
const { createCrossPeriodRestReassessmentExecutionStore: create, COLLECTION } = req('./crossPeriodRestReassessmentExecutionStore');
const ExecutionSchema = req('../../models/crossPeriodRestReassessmentExecution').schema;
const { createCrossPeriodRestReassessmentEvidenceVerifier: makeVerifier } = req('./crossPeriodRestReassessmentEvidenceVerifier');
const history = req('./apasxoliseisHistoricalPeriodReconstructionService');
const { childRequestId } = req('./crossPeriodRestReassessmentCoordinator');
const digest = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
// Explicit local-only capacity scenario. No application bootstrap or dotenv.
process.env.ALLOW_REPO_TRANSFER_APPLY = 'true';
const deadline = setTimeout(() => process.exit(124), 225000);
deadline.unref();
const partialOpenWeek = true;
const abcOnly = partialOpenWeek || process.argv.includes('--abc');
let calculationFixture;
function fullCalculationFixture() {
  if (calculationFixture) return calculationFixture;
  const Module = require('node:module');
  const filename = path.resolve(base, '../../controllers/ergazomenoi/erganhController.legacyHistoryCompatibility.http.test.js');
  let code = fs.readFileSync(filename, 'utf8');
  code = code.slice(0, code.indexOf(' const app=express();'));
  code = code.replace("const {test,before,after,mock}=require('node:test');", "const {mock}=require('node:test');");
  code = code.replace('before(()=>{', 'function initialize(){');
  code = code.replace(" require('../../../test/fixtures/forbidRealSettlementMongo').forbidRealSettlementMongo(mock);", '');
  code = code.replace("});\nafter(()=>{console.log('Synthetic HTTP requests:',httpRequests);mock.restoreAll();});", '}');
  code = code.replace("if(request==='libxmljs2')", "if(request==='dotenv')return {config:()=>({})};if(request==='libxmljs2')");
  const fixtureSource = fs.readFileSync(filename, 'utf8');
  const fixtureFunctions = fixtureSource.slice(fixtureSource.indexOf('function fullWeekData('), fixtureSource.indexOf('for(const [days,weekendWork]')) +
    ['reusableSourceApproval', 'uniqueTransferData'].map(name => {
      const start = fixtureSource.indexOf('function ' + name + '(');
      return fixtureSource.slice(start, fixtureSource.indexOf('\n', start));
    }).join('\n');
  code += ' return {deps}; }\n' + fixtureFunctions + '\nmodule.exports={start,data,initialize,uniqueTransferData,reusableSourceApproval};';
  const fixture = new Module(filename, module); fixture.filename = filename;
  fixture.paths = Module._nodeModulePaths(path.dirname(filename)); fixture._compile(code, filename);
  calculationFixture = fixture.exports; calculationFixture.initialize(); return calculationFixture;
}
function extract(file, expression) {
  const source = fs.readFileSync(path.join(base, file), 'utf8');
  const prefix = source.slice(0, source.indexOf('(async () =>'));
  return Function('require', prefix + '\nreturn ' + expression + ';')(req);
}
async function connect() {
  const u = new URL(URI);
  assert.equal(u.hostname, '127.0.0.1'); assert.equal(u.port, '27187');
  assert.equal(u.pathname, '/payroll_cross_period_test');
  assert.equal(u.searchParams.get('replicaSet'), 'payrollCrossPeriodTest');
  const c = await mongoose.createConnection(URI, { autoIndex: false, autoCreate: false,
    serverSelectionTimeoutMS: 1500, connectTimeoutMS: 1500, maxPoolSize: 4 }).asPromise();
  try {
    const hello = await c.db.admin().command({ hello: 1 });
    const opts = (await c.db.admin().command({ getCmdLineOpts: 1 })).parsed;
    assert.equal(c.name, 'payroll_cross_period_test');
    assert.equal(c.host, '127.0.0.1'); assert.equal(c.port, 27187);
    assert.equal(hello.setName, 'payrollCrossPeriodTest'); assert.equal(hello.isWritablePrimary, true);
    assert.equal(opts.net.port, 27187); assert.equal(opts.net.bindIp, '127.0.0.1');
    assert.equal(opts.replication.replSet, 'payrollCrossPeriodTest');
    assert.equal(opts.storage.dbPath, DBPATH);
    return c;
  } catch (e) { await c.close(); throw e; }
}
function models(c, run) {
  const loose = n => new mongoose.Schema({ _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    ...(n === 'dailyAudit' ? { changedAt: { type: Date, default: Date.now } } : {}) },
    { strict: false, autoCreate: false, autoIndex: false, versionKey: false, bufferCommands: false });
  const names = ['daily', 'dailyAudit', 'stageAudit', 'period', 'lifecycle', 'employee', 'state', 'transfer', 'decision', 'probe', 'history', 'aux', 'deviations', 'holidays'];
  return Object.fromEntries([['execution', c.model('IsolatedExecution', ExecutionSchema, COLLECTION)],
    ['companies', c.model('IsolatedCompanies', new mongoose.Schema({}, { strict: false, autoIndex: false, autoCreate: false }), 'Companies')],
    ...names.map(n => [n, c.model(n, loose(n), 'isolated_' + run + '_' + n)])]);
}
async function transaction(c, work) {
  const s = await c.startSession();
  try { let out; await s.withTransaction(async () => { out = await work(s); },
    { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }); return out; }
  finally { await s.endSession(); }
}
function storeFor(c, m, plan) {
  const resolver = async ({ scope, session }) => {
    if (abcOnly) return history.calculateHistoricalFingerprints({ scope, session, prodhlomenaModel: m.daily,
      models: { employeeModel: m.employee, historyModel: m.history, companiesModel: m.companies, argiesModel: m.holidays } });
    const rows = await m.daily.find({ team: scope.team, company_kod: scope.company_kod,
      hmeromhnia: { $gte: scope.period_start, $lte: scope.period_end } }).session(session || null).lean();
    return { source_fingerprint: history.fingerprintRows(rows, history.SOURCE_FIELDS),
      dependency_fingerprint: history.fingerprintRows(rows, history.DEPENDENCY_FIELDS),
      holiday_dependency_fingerprint: digest('isolated-fixture-calendar'),
      result_fingerprint: history.fingerprintRows(rows, history.RESULT_FIELDS) };
  };
  const compact = f => ({ source: f.source_fingerprint, dependency: f.dependency_fingerprint,
    holiday: f.holiday_dependency_fingerprint, result: f.result_fingerprint });
  const verify = makeVerifier({ periodModel: m.period, lifecycleAuditModel: m.lifecycle,
    stage3AuditModel: m.stageAudit, stage3StateModel: m.state, dailyAuditModel: m.dailyAudit, employeeModel: m.employee,
    dailyModel: m.daily, transferDecisionModel: m.decision, transferExecutionModel: m.transfer,
    fingerprintResolver: resolver, readTransaction: work => transaction(c, work) });
  return { store: create({ model: m.execution, evidenceModel:c.model('FinalEvidence'), enabled: true, loadApproval: async () => plan, verifyEvidence: verify }), resolver, compact, verify };
}

(async()=>{
const {performance}=require('node:perf_hooks'),timing=req('../../utils/operationTiming');
const boot=performance.now();
const init=await mongoose.createConnection(URI,{autoIndex:false,autoCreate:false,serverSelectionTimeoutMS:1500,directConnection:true}).asPromise();
try{await init.db.admin().command({replSetGetStatus:1});}catch(e){if(e.code!==94)throw e;await init.db.admin().command({replSetInitiate:{_id:'payrollCrossPeriodTest',members:[{_id:0,host:'127.0.0.1:27187'}]}});}
for(let i=0;i<60;i++){if((await init.db.admin().command({hello:1})).isWritablePrimary)break;await new Promise(r=>setTimeout(r,200));}await init.close();
const c=await connect();console.log('MongoDB READY PRIMARY',Math.round(performance.now()-boot)+'ms');
try{
 const run=randomUUID().replaceAll('-',''),m=models(c,run);
 for(const model of Object.values(m))if(!(await c.db.listCollections({name:model.collection.name}).toArray()).length)await c.db.createCollection(model.collection.name);
 const fixture=fullCalculationFixture(),seed=fixture.data('clean');
 const scope={team:'baseline_test_'+run,company_kod:new mongoose.Types.ObjectId().toString(),ypokatasthma:'0000'};
 const p={...scope,period_start:new Date('2026-10-01'),period_end:new Date('2026-10-31')};
 const employeeId=new mongoose.Types.ObjectId().toString(),kodikos=seed.employee.kodikos;
 const employee={...seed.employee,...scope,_id:employeeId};
 for(const k of Object.keys(employee))if(k.startsWith('hmeromhnia_'))employee[k]=employee[k]?new Date(employee[k]):null;
 await m.companies.create({_id:scope.company_kod,team:scope.team,kod:'ISOLATED'});
 await m.employee.create(employee);
 await m.history.insertMany(seed.history.map(h=>{const row={...h,...scope,_id:new mongoose.Types.ObjectId().toString(),kodikos,hmeromhnia_isxyos_oron_ergasias_apo:new Date('2026-01-01'),hmeromhnia_isxyos_oron_ergasias_eos:null};for(const k of Object.keys(row))if(k.startsWith('hmeromhnia_'))row[k]=row[k]?new Date(row[k]):null;return row;}));
 const rows=Array.from({length:31},(_,i)=>({...seed.rows[0],...scope,_id:new mongoose.Types.ObjectId().toString(),kodikos,hmeromhnia:new Date(Date.UTC(2026,9,i+1)),is_locked:i===1,ores_ergasias_apologistika:i===1?7.25:0}));
 await m.daily.insertMany(rows);
 const resolver=args=>history.calculateHistoricalFingerprints({...args,prodhlomenaModel:m.daily,models:{employeeModel:m.employee,historyModel:m.history,companiesModel:m.companies,argiesModel:m.holidays}});
 const raw=await resolver({scope:p});
 await m.period.create({...p,status:'OPEN',version:8,write_fence_version:8,active_calculation_id:'',historical_reconstruction_status:'COMPLETED',historical_reconstruction_version:8,historical_reconstruction_pending_version:0,historical_source_fingerprint:raw.source_fingerprint,historical_result_fingerprint:raw.result_fingerprint,historical_dependency_fingerprint:raw.dependency_fingerprint,historical_holiday_dependency_fingerprint:raw.holiday_dependency_fingerprint});
 await m.lifecycle.create({...p,event_type:'HISTORICAL_RECONSTRUCTION_COMPLETE',reference_id:'fixture-v8',details:{reconstruction_version:8,...raw}});
 await transaction(c,session=>req('./apasxoliseisCanonicalDailyClassificationWriterService').writeCanonicalDailyClassification({row:rows[3],classification:'REST_REPO',reason:'Synthetic HR decision',actor_name:'Isolated HR',session,prodhlomenaModel:m.daily,prodhlomenaAuditModel:m.dailyAudit}));
 const saved=await m.daily.find({...scope,is_locked:true}).lean();
 assert.ok(saved.some(r=>r.repo_apologistika===true));
 const drift=await resolver({scope:p});assert.notEqual(raw.source_fingerprint,drift.source_fingerprint);assert.notEqual(raw.result_fingerprint,drift.result_fingerprint);assert.equal(raw.dependency_fingerprint,drift.dependency_fingerprint);assert.equal(raw.holiday_dependency_fingerprint,drift.holiday_dependency_fingerprint);
 const initial={row:{kodikos}},approved={scope,employeeId,periods:[{scope:p}]};
 const actorSession={userId:'507f191e810c19729de860ea',userRole:'HR',userName:'Isolated HR',userStatus:'A',userTeam:scope.team,companyInUse:scope.company_kod,companyKodikos:'ISOLATED',yearInUse:'2026',appDate:'2026-12-04'};
   async function calculationDependencies(approved) {
    const p = approved.periods[0].scope, fixture = fullCalculationFixture();
    const seed = fixture.data('clean');
    seed.scope = { ...approved.scope, kodikos: initial.row.kodikos };
    seed.employee = await m.employee.findById(approved.employeeId).lean();
    seed.rows = await m.daily.find(approved.scope).lean(); seed.history = await m.history.find(approved.scope).lean();
    const { deps } = await fixture.start(seed, { fullWeekly: true, automatic:true, approvals:[fixture.reusableSourceApproval(seed)] });
    // Replace every synthetic storage adapter before any calculation is invoked.
    for (const key of Object.keys(deps)) if (/Model$/.test(key)) deps[key] = m.aux;
    Object.assign(deps, { mongoose, ErgazomenoiModel: m.employee, CompaniesModel: m.companies,
      IstorikoProslhpseonAllagonModel: m.history, ProdhlomenaOrariaModel: m.daily,
      ProdhlomenaOrariaAuditModel: m.dailyAudit, ProdhlomenaOrariaDeviationsModel: m.deviations,
      ApasxoliseisWeeklyRepoTransferExecutionModel: m.transfer, ApasxoliseisWeeklyRepoTransferDecisionModel: m.decision,
      ApasxoliseisWeeklyHrWorkflowStateModel: m.state, ApasxoliseisWeeklyHrWorkflowAuditModel: m.stageAudit,
      Models_A: { KathgoriesAdeiasModel: m.aux },
      assertCriticalEmploymentDecisionRole: req('./apasxoliseisCriticalActionAuthorizationService').assertCriticalEmploymentDecisionRole,
      fenceEmployeeHistoryReferences: args => req('./employeeHistoryReferenceWriteFenceService').fenceEmployeeHistoryReferences({ ...args, historyModel: m.history }),
      loadAppliedRepoTransferProtectionContext: args => req('./apasxoliseisWeeklyRepoTransferAppliedProtectionContextService').loadAppliedRepoTransferProtectionContext({ ...args, executionModel: m.transfer }) });
    deps.applyEmploymentDepartureScopeToFilters=async()=>({employees:await m.employee.find(scope).lean()});
    const holiday = req('./apasxoliseisEffectiveHolidayContextProviderService');
    const read = req('./apasxoliseisWeeklyRepoTransferAuthoritativeContextService');
    deps.buildNoCardsDisplayContext = args => read.buildNoCardsDisplayContext({ ...args, companiesModel: m.companies, argiesModel: m.holidays });
    deps.preloadBorrowedEmploymentProfileContexts = args => req('./apasxoliseisBorrowedEmploymentProfileResolverService')
      .preloadBorrowedEmploymentProfileContexts({ ...args, models: { companiesModel: m.companies, employeeModel: m.employee, historyModel: m.history } });
    deps.preloadEffectiveHolidayContextProvider = args => holiday.preloadEffectiveHolidayContextProvider({ ...args,
      models: { companiesModel: m.companies, argiesModel: m.holidays }, loadHolidayContext: deps.buildNoCardsDisplayContext });
    const periodService = req('./apasxoliseisPeriodControlService');
    deps.acquirePeriodCalculationOwnership = args => periodService.acquirePeriodCalculationOwnership({ ...args, periodControlModel: m.period,
      indexGuard: null, transactionRunner: args.transactionRunner || (work => transaction(c, work)) });
    deps.runWithPeriodCalculationWriteFence = args => periodService.runWithPeriodCalculationWriteFence({ ...args,
      periodControlModel: m.period, indexGuard: null, transactionRunner: work => transaction(c, work) });
    deps.completeHistoricalReconstruction = args => history.completeHistoricalReconstruction({ ...args,
      periodControlModel: m.period, auditModel: m.lifecycle, fingerprintResolver: resolver });
    deps.releasePeriodCalculationOwnership = args => periodService.releasePeriodCalculationOwnership({ ...args, periodControlModel: m.period, indexGuard: null });
    deps.failHistoricalReconstruction=args=>history.failHistoricalReconstruction({...args,periodControlModel:m.period,auditModel:m.lifecycle,fingerprintResolver:resolver,transactionRunner:work=>transaction(c,work)});
    deps.fencePeriodCalculationForWrite=args=>periodService.fencePeriodCalculationForWrite({...args,periodControlModel:m.period,indexGuard:null});
    const Module=require('node:module'),cache=new Map();
    const names=new Set(['apasxoliseisWeeklyRepoTransferDecisionService','apasxoliseisWeeklyRepoTransferDecisionReconstructionService','apasxoliseisWeeklyRepoTransferApplyService','apasxoliseisWeeklyRepoTransferApplyPreflightService','apasxoliseisWeeklyRepoTransferAtomicWriterService','apasxoliseisWeeklyRepoTransferInputWriteFenceService','employeeHistoryReferenceWriteFenceService']);
    function load(name){if(cache.has(name))return cache.get(name).exports;const file=path.join(base,name+'.js'),mod={exports:{}};cache.set(name,mod);const native=Module.createRequire(file);Function('require','module',fs.readFileSync(file,'utf8'))(request=>{if(request==='../../models/ergazomenoi')return {ProdhlomenaOrariaModel:m.daily,ErgazomenoiModel:m.employee,IstorikoProslhpseonAllagonModel:m.history,ProdhlomenaOrariaAuditModel:m.dailyAudit};const local=path.basename(request,'.js');return request.startsWith('./')&&names.has(local)?load(local):native(request);},mod);if(name==='apasxoliseisWeeklyRepoTransferDecisionReconstructionService'){const original=mod.exports.reconstructWeeklyRepoTransferDecision;mod.exports.reconstructWeeklyRepoTransferDecision=args=>original({...args,contextLoader:ctx=>mod.exports.defaultContextLoader({...ctx,models:{prodhlomenaModel:m.daily,employeeModel:m.employee,historyModel:m.history,auditModel:m.dailyAudit,companiesModel:m.companies,argiesModel:m.holidays},holidayContextBuilder:deps.buildNoCardsDisplayContext})});}return mod.exports;}
    deps.createWeeklyRepoTransferDecision=args=>load('apasxoliseisWeeklyRepoTransferDecisionService').createWeeklyRepoTransferDecision({...args,decisionModel:m.decision,approvalModel:m.aux});
    deps.applyWeeklyRepoTransfer=args=>load('apasxoliseisWeeklyRepoTransferApplyService').applyWeeklyRepoTransfer({...args,decisionModel:m.decision,executionModel:m.transfer,writerOptions:{...args.writerOptions,connection:c,prodhlomenaModel:m.daily,auditModel:m.dailyAudit,executionModel:m.transfer}});
    const originalUpdate=m.daily.updateOne.bind(m.daily);m.daily.updateOne=async(f,u,o)=>{const r=await originalUpdate(f,u,o);if(r.matchedCount===0&&f._id){const row=await m.daily.findById(f._id).session(o?.session||null).lean();console.log('GUARD_MISMATCH',JSON.stringify({filter:f,row}));}return r;};

    const source = fs.readFileSync(path.resolve(base, '../../controllers/ergazomenoi/erganhController.js'), 'utf8');
    for (const [name, next] of [['buildAtomicRepoTransferPolicyPreviewProjection','getWeekRangesInsidePeriod'],['automaticRepoTransferCallbacks','getDailyDeclaredMinutes'],['replaceWeeklyRepoDeviations', 'completeBulkSafePairTransfer'], ['runWeeklyRepoPostCheck', 'replaceWeeklyRepoDeviations']]) {
      const start = source.indexOf((name==='automaticRepoTransferCallbacks'?'function ':'async function ') + name + '('), end = source.indexOf((['getDailyDeclaredMinutes','getWeekRangesInsidePeriod'].includes(next)?'function ':'async function ') + next + '(', start);
      deps[name] = Function(...Object.keys(deps), source.slice(start, end) + ';return ' + name + ';')(...Object.values(deps));
    }
    return deps;
  }

 const deps=await calculationDependencies(approved);
 deps.completeHistoricalReconstruction=args=>history.completeHistoricalReconstruction({...args,periodControlModel:m.period,auditModel:m.lifecycle,fingerprintResolver:resolver,transactionRunner:work=>transaction(c,work)});
 deps.releasePeriodCalculationOwnership=args=>req('./apasxoliseisPeriodControlService').releasePeriodCalculationOwnership({...args,periodControlModel:m.period,indexGuard:null,transactionRunner:work=>transaction(c,work)});
 const requestId='manual-v8-v9-'+run;
 const started=performance.now();
 const result=await timing.run(async()=>{
 await timing.measure('manual_authorization',()=>history.authorizeHistoricalReconstruction({scope:p,session:actorSession,reason:'Synthetic manual baseline repair',requestId,confirmation:true,now:new Date('2026-12-04'),periodControlModel:m.period,auditModel:m.lifecycle,fingerprintResolver:resolver,transactionRunner:work=>transaction(c,work)}));
 return timing.measure('reassessment',()=>req('./employmentPeriodCalculationService').createEmploymentPeriodCalculationService(deps)({input:{apo_hmeromhnia:'2026-10-01',eos_hmeromhnia:'2026-10-31',historical_reconstruction_request_id:requestId},actorSession,accessScope:{effectiveTeam:scope.team,companyId:scope.company_kod,ypokatasthma:'0000',dateRange:{startDate:p.period_start,endDate:p.period_end}},resolvePeriodScope:async()=>p}));});
 assert.equal(result.result.success,true,JSON.stringify(result));assert.ok(result.result.recordsChecked>0);
 const control=await m.period.findOne(p).lean(),after=await resolver({scope:p});assert.equal(control.historical_reconstruction_version,9);
 for(const name of ['source','result','dependency','holiday_dependency'])assert.equal(control['historical_'+name+'_fingerprint'],after[name+'_fingerprint']);
 for(const row of saved)assert.deepEqual(await m.daily.findById(row._id).lean(),row);
 const adapters=req('./crossPeriodRestBusinessAdapters').createCrossPeriodRestBusinessAdapters({models:{period:m.period},loadStage3Context:async()=>{},writerBuilders:{Classification:async()=>{},Undo:async()=>{},Transfer:async()=>{}},readTransaction:work=>transaction(c,work),fingerprintResolver:resolver});
 const periods=await transaction(c,session=>adapters.affected({scope,dates:['2026-10-05'],session}));adapters.assertActionPeriodsReady(periods,['2026-10-05']);
 console.log(JSON.stringify({result:'PASS',version:control.historical_reconstruction_version,recordsChecked:result.result.recordsChecked,lockedRowsPreserved:saved.length,nextActionBaselineReady:true,elapsedMs:performance.now()-started,run}));
}finally{await c.close();}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
