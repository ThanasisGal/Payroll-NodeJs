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
const DBPATH = '/tmp/payroll-cross-period-mongo.GvIzaAVK/db';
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
async function main() {
  const started = Date.now(), c = await connect(), run = randomUUID().replaceAll('-', '');
  console.log('ISOLATION PASS', DBPATH, 'autoIndex=false autoCreate=false');
  const m = models(c, run), results = {}; const Evidence=c.model('FinalEvidence',req('../../models/crossPeriodRestReassessmentEvidence').schema,'Cross_Period_Rest_Reassessment_Evidence');
  // Explicit provisioning only in the verified disposable database. No application index changes.
  for (const model of Object.values(m)) {
    if (!(await c.db.listCollections({ name: model.collection.name }).toArray()).length)
      await c.db.createCollection(model.collection.name);
  }
  async function check(name, work) {
    if (partialOpenWeek && name !== 'PARTIAL_OPEN_WEEK') return;
    if (!partialOpenWeek && abcOnly && !['A_ACTION', 'B_UNDO_ACTION', 'C_TRANSFER_ACTION'].includes(name)) return;
    try { await work(); results[name] = 'PASS'; }
    catch (e) { results[name] = 'FAIL'; console.error(name, e.stack); }
    console.log(name, results[name]);
  }
  const { context, actor } = extract('apasxoliseisWeeklyHrWorkflowStage3ResolutionService.test.js', '{context,actor}');
  const initial = context({ full: true });
  initial.row._id = new mongoose.Types.ObjectId().toString(); initial.scope.employee_id = String(initial.scope.employee_id);
  initial.scope.team = 'isolated_' + run; initial.row.team = initial.scope.team;
  if (abcOnly) {
    initial.scope.company_kod = new mongoose.Types.ObjectId().toString(); initial.row.company_kod = initial.scope.company_kod;
    await m.companies.create({ _id: initial.scope.company_kod, team: initial.scope.team, kod: 'ISOLATED' });
  }
  initial.weekRows = Array.from({ length: 7 }, (_, i) => ({ ...initial.row,
    _id: i === 2 ? initial.row._id : new mongoose.Types.ObjectId().toString(), hmeromhnia: new Date('2026-06-0' + (i + 1)),
    ...(i === 2 || i === (partialOpenWeek ? 3 : 6) ? {} : { cards_apo_ora_01: '08:00', cards_eos_ora_01: '16:00', cards_ores_ergasias: 8,
      kathgoria_ergasias_apologistika: 'ΕΡΓ', kathgoria_adeias_apologistika: '', ores_ergasias_apologistika: 8 }) }));
  if (partialOpenWeek) initial.remaining_dates = ['2026-06-03', '2026-06-04'];
  const scope = { team: initial.scope.team, company_kod: initial.scope.company_kod, ypokatasthma: '0000' };
  const period = { ...scope, period_start: new Date('2026-06-01'), period_end: new Date('2026-07-02') };
  initial.row.is_locked=false;initial.weekRows.forEach(r=>{r.is_locked=false;if(r.hmeromhnia.getUTCDay()===0)Object.assign(r,{cards_apo_ora_01:'',cards_eos_ora_01:'',cards_ores_ergasias:0});});
  await m.daily.create(initial.row);
  await m.employee.create({ _id: initial.scope.employee_id, ...scope, kodikos: initial.row.kodikos });
  if (abcOnly) {
    const seed = fullCalculationFixture().data('clean');
    for (const row of [seed.employee, ...seed.history]) for (const [k,v] of Object.entries(row)) if (k.startsWith('hmeromhnia_')) row[k] = v ? new Date(v) : null;
    await m.employee.updateOne({ _id: initial.scope.employee_id }, { $set: { ...seed.employee, _id: initial.scope.employee_id,
      ...scope, kodikos: initial.row.kodikos, ypokatasthma: scope.ypokatasthma } });
    await m.history.insertMany(seed.history.map(h => ({ ...h, ...scope, kodikos: initial.row.kodikos,
      hmeromhnia_isxyos_oron_ergasias_apo: new Date('2026-01-01'), hmeromhnia_isxyos_oron_ergasias_eos: null })));
    await m.daily.insertMany(initial.weekRows.filter(r => r._id !== initial.row._id).map(r => r.hmeromhnia.getUTCDay() === 0 ? { ...r, kathgoria_ergasias: 'ΑΝ', ores_ergasias: 0, repo: true } : r));
  }

  const datesToBson=row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,k.startsWith('hmeromhnia_')&&v?new Date(v):v]));
  const extra=fullCalculationFixture().uniqueTransferData('clean');
  for(let i=0;i<10;i++) {
    const eid=new mongoose.Types.ObjectId().toString(), kod='CAP'+i;
    await m.employee.create({...datesToBson(extra.employee),_id:eid,...scope,kodikos:kod});
    await m.history.insertMany(extra.history.map(h=>({...datesToBson(h),_id:new mongoose.Types.ObjectId().toString(),...scope,kodikos:kod})));
    await m.daily.insertMany(extra.rows.map(r=>({...r,_id:new mongoose.Types.ObjectId().toString(),...scope,kodikos:kod,is_locked:false,hmeromhnia:new Date(r.hmeromhnia.getTime()+35*86400000)})));
  }
  const have=await m.daily.find({kodikos:initial.row.kodikos}).lean();
  const dates=new Set(have.map(r=>r.hmeromhnia.toISOString().slice(0,10)));
  await m.daily.insertMany(Array.from({length:32},(_,i)=>new Date(Date.UTC(2026,5,1+i))).filter(d=>!dates.has(d.toISOString().slice(0,10))).map(d=>({...initial.weekRows[0],_id:new mongoose.Types.ObjectId().toString(),hmeromhnia:d,is_locked:false})));
  assert.equal(await m.employee.countDocuments({}),11);
  assert.ok(await m.daily.countDocuments({})>=343);
  assert.ok((await m.daily.find({}).select('_id').lean()).every(row => mongoose.isValidObjectId(row._id)));
  console.log('CAPACITY_SEED',await m.daily.countDocuments({}));
  await m.state.create({ ...initial.scope, stage1: { status: 'COMPLETED', version: 1,
    completion_fingerprint: initial.upstream.stage1_completion_fingerprint,
    effective_fingerprint: initial.upstream.stage1_effective_fingerprint } });
  await m.period.create({ ...period, version: 1, status: 'OPEN', write_fence_version: 1,
    active_calculation_id: '', historical_reconstruction_version: 1, historical_reconstruction_status: 'COMPLETED' });
  const input = req('./apasxoliseisStage3FingerprintService').buildStage3InputFingerprint(initial).fingerprint;
  const reason = 'Απομονωμένη συναλλακτική δοκιμή';
  const plan = { scope, requestId: 'classify-' + run, employeeId: initial.scope.employee_id, action: 'CLASSIFY',
    actionInputFingerprint: input, confirmed: true, reason, actor: { id: String(actor.user_id), role: 'HR', authorization: 'isolated-fixture' },
    confirmedAt: new Date(), weekStart: initial.scope.week_start, weekEnd: initial.scope.week_end, dates: [initial.row.hmeromhnia],
    commandIdentity: req('./apasxoliseisWeeklyHrWorkflowStage3ResolutionService').stage3CommandIdentity({ context: initial,
      fingerprint: input, finalClassification: 'REST_REPO', actor, reason }), periods: [] };
  const { store, resolver, compact, verify } = storeFor(c, m, plan);
  const before = compact(await resolver({ scope: period }));
  plan.periods = [{ scope: period, version: 1, fingerprints: before }];
  await m.lifecycle.create({ ...period, event_type: 'HISTORICAL_RECONSTRUCTION_COMPLETE', reference_id: 'baseline-' + run,
    details: { reconstruction_version: 1, ...(await resolver({ scope: period })) } });
  const claim = await store.claim(plan);
  const actorSession = { userId: plan.actor.id, userName: actor.user_name, userRole: 'HR', userTeam: scope.team, companyInUse: scope.company_kod };
  const writerArguments = { initialContext: initial, expected_input_fingerprint: input, expected_stage3_version: 0,
    stateModel: m.state, auditModel: m.stageAudit,
    transactionRunner: work => transaction(c, session => work({ session })),
    loadFreshContext: async ({ session }) => ({ ...initial, row: await m.daily.findById(initial.row._id).session(session).lean() }),
    loadPostWriteContext: async ({ session }) => ({ ...initial, remaining_dates: partialOpenWeek
      ? (await m.daily.find({ ...scope, hmeromhnia: { $gte: initial.scope.week_start, $lte: initial.scope.week_end }, kathgoria_adeias_apologistika: 'POSSIBLE_LEAVE', repo_apologistika: { $ne: true } }).session(session).lean()).map(r => r.hmeromhnia.toISOString().slice(0,10)) : [],
      row: await m.daily.findById(initial.row._id).session(session).lean() }),
    writeDaily: args => req('./apasxoliseisCanonicalDailyClassificationWriterService').writeCanonicalDailyClassification({
      ...args, prodhlomenaModel: m.daily, prodhlomenaAuditModel: m.dailyAudit }) };
  const applyArgs = { plan, executionToken: claim.token, actorSession, writerArguments, periodControlModel: m.period,
    fingerprintResolver: async args => compact(await resolver(args)), authorize: async () => true };
  await check(partialOpenWeek ? 'PARTIAL_OPEN_WEEK' : 'A_ACTION', async () => {
    assert.equal((await store.applyClassification(applyArgs)).saved, true);
    assert.equal((await m.daily.findById(initial.row._id).lean()).repo_apologistika, true);
    assert.equal((await store.read(claim.token._id)).phase1, 'COMMITTED');
    if (partialOpenWeek) {
      const a = await m.stageAudit.findOne({ request_id: plan.requestId }).lean();
      assert.equal(a.new_completion_fingerprint, ''); assert.equal(a.after_stage.status, 'OPEN');
      const record = await store.read(claim.token._id), receipt = record.evidence.find(e => e.kind === 'PHASE1');
      assert.equal(receipt.weeklyCompletion, 'OPEN');

    }
    if (abcOnly) await reassess(plan, store);
    if (partialOpenWeek) {
      const state = await m.state.findOne({ ...scope, employee_id: initial.scope.employee_id }).lean();
      assert.equal(state.stage3.status, 'OPEN'); assert.equal(state.stage3.completion_fingerprint, '');
      const second = await m.daily.findOne({ ...scope, hmeromhnia: new Date('2026-06-04') }).lean();
      assert.equal(second.kathgoria_adeias_apologistika, 'POSSIBLE_LEAVE'); assert.notEqual(second.repo_apologistika, true);
      console.log('PARTIAL_REPO_AND_FULL_REASSESSMENT PASS; SECOND_DAY_PENDING; WEEK_OPEN');
    }
  });
  async function reassess(approved, executionStore) {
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
    const r = await executionStore.read(req('./crossPeriodRestReassessmentExecutionStore').normalize(approved)._id);
    let t = tokenOf(r); t = await transaction(c, session => executionStore.beginPeriod(t, r.periods[0].key, session));
    const calc = 'full-' + approved.requestId, requestId = childRequestId(approved.requestId, p);
    const recorder = await executionStore.createChunkRecorder({ token: t, scope: p, calculationId: calc,
      periodControlModel: m.period, lifecycleAuditModel: m.lifecycle, fingerprintResolver: async args => compact(await resolver(args)) });
    await history.authorizeHistoricalReconstruction({ session: actorSession, scope: p, reason: approved.reason, requestId,
      confirmation: true, transactionEvidence: recorder, periodControlModel: m.period, auditModel: m.lifecycle,
      transactionRunner: work => transaction(c, work), fingerprintResolver: resolver });
    const calculate = req('./employmentPeriodCalculationService').createEmploymentPeriodCalculationService(deps);
    // BSON dates are required: the loose isolated schema deliberately performs no Date casting.
    let calculatedEmployees=0;const actualFind=m.employee.find.bind(m.employee);m.employee.find=(filter,...args)=>{const q=actualFind(filter,...args);if(filter?.$and){const lean=q.lean.bind(q);q.lean=async()=>{const rows=await lean();calculatedEmployees=rows.length;console.log('CALCULATED_EMPLOYEES',rows.length);assert.equal(rows.length,11);return rows;};}return q;};

    const fingerprintsBefore=compact(await resolver({scope:p}));
    const outcome = await calculate({ input: { apo_hmeromhnia: p.period_start.toISOString().slice(0, 10),
      eos_hmeromhnia: p.period_end.toISOString().slice(0, 10), historical_reconstruction_request_id: requestId },
      actorSession: { ...actorSession, userStatus:'A',companyKodikos:'ISOLATED', yearInUse: '2026', appDate: '2026-12-02' },
      accessScope: { effectiveTeam: approved.scope.team, companyId: approved.scope.company_kod, ypokatasthma: approved.scope.ypokatasthma,
        dateRange: { startDate: p.period_start, endDate: p.period_end } }, resolvePeriodScope: async () => p, transactionEvidence: recorder });
    assert.equal(outcome.result.success, true, JSON.stringify(outcome));
    assert.ok(outcome.result.recordsChecked>=343);assert.equal(calculatedEmployees,11);
    const transfers=await m.transfer.find({execution_status:'APPLIED'}).lean();console.log('AUTOMATIC_TRANSFERS',transfers.length);assert.ok(transfers.length>0);

    assert.ok(outcome.result.recordsChecked > 0, 'Must calculate actual persisted rows');
    assert.equal((await recorder.recover()).state, 'COMPLETE');
    assert.equal((await executionStore.read(r._id)).result.outcome, 'SAVED_REASSESSED');
    console.log(approved.action, 'FULL_REASSESSMENT PASS', outcome.result.recordsChecked);const final=await executionStore.read(r._id);assert.equal(final.state,'COMPLETE');const transferRows=await m.transfer.find({execution_status:'APPLIED'}).lean();for(const tr of transferRows){assert.equal(tr.authorization_metadata.authority,'BASED_ON_REUSABLE_HR_APPROVAL');assert.ok(await m.dailyAudit.countDocuments({prodhlomena_oraria_id:{$in:[tr.source_prodhlomena_oraria_id,tr.target_prodhlomena_oraria_id]},reason:'AUTO_REPO_TRANSFER_BASED_ON_REUSABLE_HR_APPROVAL'})>=2);}assert.equal((await m.period.findOne(p).lean()).active_calculation_id,'');assert.equal((await m.execution.findById(r._id).lean()).evidence.length,0);console.log('FINAL',JSON.stringify({state:final.state,evidence:final.evidence.length,ownership:'released',transfers:await m.transfer.countDocuments({execution_status:'APPLIED'})}));
  }
  function tokenOf(r) { return { _id: r._id, owner_id: r.owner_id, owner_epoch: r.owner_epoch, version: r.version }; }
  console.log(JSON.stringify({ run, results, elapsedMs: Date.now() - started }));
  await c.close();
  if (Object.values(results).includes('FAIL')) process.exitCode = 1;
}
main().catch(e => { console.error('STOP: no further writes', e); process.exit(1); });
