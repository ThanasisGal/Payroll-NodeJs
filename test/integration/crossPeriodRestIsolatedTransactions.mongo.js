'use strict';
// Explicit opt-in local runner. No app bootstrap, dotenv, default connection or cleanup.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { fork } = require('node:child_process');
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
const partialOpenWeek = process.argv.includes('--partial-open-week');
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
  code += ' return {deps}; }\nmodule.exports={start,data,initialize};';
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
  return { store: create({ model: m.execution, enabled: true, loadApproval: async () => plan, verifyEvidence: verify }), resolver, compact, verify };
}
async function worker() {
  const data = await new Promise(resolve => process.once('message', resolve));
  const c = await connect();
  try {
    const m = models(c, data.run), { store } = storeFor(c, m, data.plan);
    if (data.mode === 'race') {
      process.send({ ready: true }); await new Promise(resolve => process.once('message', resolve));
      const claim = await store.claim(data.plan);
      process.send({ acquired: claim.acquired, token: claim.token });
    } else {
      let replayed = false;
      const result = await store.runOnce({ scope: data.plan.scope, requestId: data.plan.requestId,
        commandIdentity: data.plan.commandIdentity }, async () => { replayed = true; });
      process.send({ replayed, result });
    }
  } finally { await c.close(); process.disconnect(); }
}
async function main() {
  const started = Date.now(), c = await connect(), run = randomUUID().replaceAll('-', '');
  console.log('ISOLATION PASS', DBPATH, 'autoIndex=false autoCreate=false');
  const m = models(c, run), results = {};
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
  initial.row._id = String(initial.row._id); initial.scope.employee_id = String(initial.scope.employee_id);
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
  const period = { ...scope, period_start: new Date('2026-06-01'), period_end: new Date('2026-06-30') };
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
  await check('D_ROLLBACK', async () => {
    // Throw after business action, audit and receipt have all been written, before commit.
    const rollbackArgs = { ...applyArgs, writerArguments: { ...writerArguments,
      transactionRunner: work => transaction(c, async session => { await work({ session }); throw new Error('ISOLATED_ABORT'); }) } };
    await assert.rejects(store.applyClassification(rollbackArgs), /ISOLATED_ABORT/);
    assert.notEqual((await m.daily.findById(initial.row._id).lean()).repo_apologistika, true);
    assert.equal(await m.stageAudit.countDocuments({}), 0);
    assert.equal(await m.dailyAudit.countDocuments({}), 0);
    assert.equal((await store.read(claim.token._id)).phase1, 'NOT_SAVED');
  });
  await check(partialOpenWeek ? 'PARTIAL_OPEN_WEEK' : 'A_ACTION', async () => {
    assert.equal((await store.applyClassification(applyArgs)).saved, true);
    assert.equal((await m.daily.findById(initial.row._id).lean()).repo_apologistika, true);
    assert.equal((await store.read(claim.token._id)).phase1, 'COMMITTED');
    if (partialOpenWeek) {
      const a = await m.stageAudit.findOne({ request_id: plan.requestId }).lean();
      assert.equal(a.new_completion_fingerprint, ''); assert.equal(a.after_stage.status, 'OPEN');
      const record = await store.read(claim.token._id), receipt = record.evidence.find(e => e.kind === 'PHASE1');
      assert.equal(receipt.weeklyCompletion, 'OPEN');
      for (const bad of [ { ...receipt, before: { input: '' } }, { ...receipt, after: { command: '' } },
          { ...receipt, weeklyCompletion: undefined, after: { completion: '' } } ]) {
        await assert.rejects(transaction(c, session => store.commitPhase1(tokenOf(record), bad, session)), { code: 'INVALID_EXECUTION_FINGERPRINTS' });
      }
      await transaction(c, async session => {
        assert.equal(await verify({ record, evidence: receipt, session }), true);
        assert.equal(await verify({ record, evidence: { ...receipt, weeklyCompletion: undefined }, session }), false);
      });
      await assert.rejects(transaction(c, async session => {
        await m.state.updateOne({ ...scope, employee_id: initial.scope.employee_id }, { $set: { 'stage3.status': 'COMPLETED' } }, { session });
        assert.equal(await verify({ record, evidence: receipt, session }), false);
        throw new Error('ISOLATED_NEGATIVE_CHECK_ABORT');
      }), /ISOLATED_NEGATIVE_CHECK_ABORT/);
      console.log('MANDATORY_FINGERPRINTS_AND_WEEK_STATE_REJECTION PASS');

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
    const { deps } = await fixture.start(seed, { fullWeekly: true });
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
    const source = fs.readFileSync(path.resolve(base, '../../controllers/ergazomenoi/erganhController.js'), 'utf8');
    for (const [name, next] of [['replaceWeeklyRepoDeviations', 'completeBulkSafePairTransfer'], ['runWeeklyRepoPostCheck', 'replaceWeeklyRepoDeviations']]) {
      const start = source.indexOf('async function ' + name + '('), end = source.indexOf('async function ' + next + '(', start);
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
    const outcome = await calculate({ input: { apo_hmeromhnia: p.period_start.toISOString().slice(0, 10),
      eos_hmeromhnia: p.period_end.toISOString().slice(0, 10), historical_reconstruction_request_id: requestId },
      actorSession: { ...actorSession, yearInUse: '2026', appDate: '2026-12-02' },
      accessScope: { effectiveTeam: approved.scope.team, companyId: approved.scope.company_kod, ypokatasthma: approved.scope.ypokatasthma,
        dateRange: { startDate: p.period_start, endDate: p.period_end } }, resolvePeriodScope: async () => p, transactionEvidence: recorder });
    assert.equal(outcome.result.success, true, JSON.stringify(outcome));
    assert.ok(outcome.result.recordsChecked > 0, 'Must calculate actual persisted rows');
    assert.equal((await recorder.recover()).state, 'COMPLETE');
    assert.equal((await executionStore.read(r._id)).result.outcome, 'SAVED_REASSESSED');
    console.log(approved.action, 'FULL_REASSESSMENT PASS', outcome.result.recordsChecked);
  }
  function tokenOf(r) { return { _id: r._id, owner_id: r.owner_id, owner_epoch: r.owner_epoch, version: r.version }; }
  let token = tokenOf(await store.read(claim.token._id));
  await check('ST_COMPLETION_RECEIPTS', async () => {
    token = await transaction(c, session => store.beginPeriod(token, claim.record.periods[0].key, session));
    const calc = 'isolated-calculation-' + run, referenceId = childRequestId(plan.requestId, period);
    await m.period.updateOne(period, { $set: { active_calculation_id: calc, historical_reconstruction_status: 'AUTHORIZED',
      historical_reconstruction_pending_version: 2, last_historical_reconstruction_request_id: referenceId,
      historical_reconstruction_pending_by_user_id: plan.actor.id, historical_reconstruction_pending_by_user_role: 'HR',
      historical_reconstruction_pending_by_user_name: actor.user_name, historical_reconstruction_pending_reason: reason } });
    const rec = await store.createChunkRecorder({ token, scope: period, calculationId: calc, periodControlModel: m.period,
      lifecycleAuditModel: m.lifecycle, fingerprintResolver: async args => compact(await resolver(args)) });
    await check('TH_PHASE2_WRITER_FAILURE', async () => {
      await assert.rejects(rec.run({ chunkId: 'daily:failure', calculationId: calc, planFingerprint: digest('failure'),
        runTransaction: work => transaction(c, session => work({ session })),
        work: async ({ session }) => {
          await m.daily.updateOne({ _id: initial.row._id }, { $set: { repo_apologistika: false } }, { session });
          throw new Error('ISOLATED_PHASE2_FAILURE');
        } }), /ISOLATED_PHASE2_FAILURE/);
      assert.equal((await m.daily.findById(initial.row._id).lean()).repo_apologistika, true);
      assert.equal((await store.read(token._id)).phase1, 'COMMITTED');
    });
    // A recorder stops after failure. Recovery uses a new recorder, never replays the failed chunk.
    const resumed = await store.createChunkRecorder({ token, scope: period, calculationId: calc, periodControlModel: m.period,
      lifecycleAuditModel: m.lifecycle, fingerprintResolver: async args => compact(await resolver(args)) });
    await history.completeHistoricalReconstruction({ scope: period, calculationId: calc, requestId: referenceId,
      periodControlModel: m.period, auditModel: m.lifecycle, fingerprintResolver: resolver, transactionRunner: resumed.historicalRunner });
    await req('./apasxoliseisPeriodControlService').releasePeriodCalculationOwnership({ scope: period, calculationId: calc,
      successful: true, periodControlModel: m.period, indexGuard: null, transactionRunner: resumed.releaseRunner });
    assert.equal((await resumed.recover()).state, 'COMPLETE');
  });
  await check('ST_DUPLICATE', async () => {
    const count = await m.stageAudit.countDocuments({});
    assert.equal((await store.claim(plan)).acquired, false);
    await assert.rejects(store.applyClassification(applyArgs));
    assert.equal(await m.stageAudit.countDocuments({}), count);
  });
  await check('H_STALE_EXECUTOR', async () => {
    await assert.rejects(transaction(c, session => store.fence(claim.token, session)), { code: 'EXECUTION_OWNERSHIP_LOST' });
  });
  function spawn(data) {
    const child = fork(__filename, ['--worker'], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    child.send({ ...data, run }); return child;
  }
  function message(child) { return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('WORKER_TIMEOUT')); }, 12000);
    child.once('message', value => { clearTimeout(timer); resolve(value); });
    child.once('error', e => { clearTimeout(timer); reject(e); });
    child.once('exit', code => { if (code) { clearTimeout(timer); reject(new Error('WORKER_EXIT_' + code)); } });
  }); }
  await check('E_TWO_PROCESSES', async () => {
    const racePlan = { ...plan, requestId: 'race-' + run };
    const a = spawn({ mode: 'race', plan: racePlan }), b = spawn({ mode: 'race', plan: racePlan });
    await Promise.all([message(a), message(b)]);
    const replies = Promise.all([message(a), message(b)]); a.send('go'); b.send('go');
    const values = await replies; assert.equal(values.filter(v => v.acquired).length, 1);
    assert.equal(await m.execution.countDocuments({ team: scope.team, request_id: racePlan.requestId }), 1);
  });
  await check('Z_PROCESS_RESTART_RECOVERY', async () => {
    const reply = await message(spawn({ mode: 'recover', plan }));
    assert.equal(reply.replayed, false); assert.equal(reply.result.actionSaved, true);
    assert.equal(reply.result.outcome, 'SAVED_REASSESSED');
  });
  await check('TH_PHASE2_FAILURE_RETAINS_REPO', async () => {
    await assert.rejects(transaction(c, async session => {
      await m.daily.updateOne({ _id: initial.row._id }, { $set: { repo_apologistika: false } }, { session });
      throw new Error('ISOLATED_PHASE2_FAILURE');
    }));
    assert.equal((await m.daily.findById(initial.row._id).lean()).repo_apologistika, true);
    assert.equal((await store.read(claim.token._id)).phase1, 'COMMITTED');
  });
  await check('B_UNDO_ACTION', async () => {
    const original = await m.dailyAudit.findOne({ prodhlomena_oraria_id: initial.row._id }).lean();
    const decision = await m.stageAudit.findOne({ request_id: plan.requestId }).lean();
    const row = await m.daily.findById(initial.row._id).lean();
    const undoService = req('./apasxoliseisStage3RepoUndoService');
    undoService.planStage3RepoUndo({ row, decision, audits: [original] });
    const control = await m.period.findOne(period).lean();
    const undoPlan = { ...plan, action: 'UNDO', requestId: 'undo-' + run, commandIdentity: digest(['undo', run]), actorName: actor.user_name,
      periods: [{ scope: period, version: control.version, fingerprints: compact(await resolver({ scope: period })) }],
      actionBinding: { sourceId: row._id, originalAuditId: original._id, decisionId: decision._id } };
    const { store: undoStore } = storeFor(c, m, undoPlan), acquired = await undoStore.claim(undoPlan);
    const protect = req('./apasxoliseisWeeklyRepoTransferAppliedProtectionService');
    await undoStore.applyUndo({ plan: undoPlan, executionToken: acquired.token, actorSession,
      periodControlModel: m.period, fingerprintResolver: async args => compact(await resolver(args)), authorize: async () => true,
      writerArguments: { id: row._id, auditId: original._id, sessionTeam: scope.team, companyId: scope.company_kod,
        oldRecord: row, changedBy: actor.user_name, requestedRestoreValues: original.oldValues,
        unsetProtectionInput: {}, previouslyMissingKeys: [], assertAuditRepresentable: value => assert.notEqual(typeof value, 'function'),
        ProdhlomenaOrariaModel: m.daily, ProdhlomenaOrariaAuditModel: m.dailyAudit,
        loadAppliedRepoTransferProtectionContext: args => req('./apasxoliseisWeeklyRepoTransferAppliedProtectionContextService')
          .loadAppliedRepoTransferProtectionContext({ ...args, executionModel: m.transfer }),
        sanitizeAppliedRepoTransferUpdate: protect.sanitizeAppliedRepoTransferUpdate,
        blocksInteractiveAppliedIdentityChange: result => result.blockedIdentityFields.length > 0 ||
          ((result.removedIdentityFields.length > 0) && result.diagnostics.includes(protect.DIAGNOSTIC.CURRENT_IDENTITY_DIFFERS_FROM_APPLIED_EXECUTION)),
        transactionRunner: work => transaction(c, session => work({ session })),
        req: { repoUndo: { validate: async ({ fresh, session }) => undoService.planStage3RepoUndo({ row: fresh, decision,
          audits: await m.dailyAudit.find({ prodhlomena_oraria_id: row._id }).session(session).lean() }), afterWrite: async () => {} } } } });
    assert.equal((await undoStore.read(acquired.token._id)).phase1, 'COMMITTED');
    assert.notEqual((await m.daily.findById(row._id).lean()).repo_apologistika, true);
    if (abcOnly) await reassess(undoPlan, undoStore);
  });
  await check('C_TRANSFER_ACTION', async () => {
    const data = extract('apasxoliseisWeeklyRepoTransferAtomicWriterService.test.js', 'harness()');
    data.p.scope.team = scope.team; data.p.request_id = 'transfer-' + run;
    if (abcOnly) {
      data.p.scope.company_kod = scope.company_kod; data.p.decision.ypokatasthma = scope.ypokatasthma;
      data.p.decision.employee_id = plan.employeeId; data.p.decision.employee_kodikos = initial.row.kodikos;
      data.p.actor = { id: plan.actor.id, name: actor.user_name, role: 'HR' };
      const p = { ...scope, period_start: new Date('2026-07-01'), period_end: new Date('2026-07-31') };
      for (const row of Object.values(data.committed.rows)) Object.assign(row, scope, { kodikos: initial.row.kodikos });
      await m.daily.insertMany(Object.values(data.committed.rows));
      await m.period.create({ ...p, version: 1, status: 'OPEN', write_fence_version: 1, active_calculation_id: '',
        historical_reconstruction_version: 1, historical_reconstruction_status: 'COMPLETED' });
      const raw = await resolver({ scope: p });
      await m.lifecycle.create({ ...p, event_type: 'HISTORICAL_RECONSTRUCTION_COMPLETE', reference_id: 'baseline-transfer-' + run,
        details: { reconstruction_version: 1, ...raw } });
      Object.assign(data.p.decision, scope, { decision_status: 'RECORDED', source_prodhlomena_oraria_id: data.p.source.id, target_prodhlomena_oraria_id: data.p.target.id });
      await m.decision.create(data.p.decision);
      const transferPlan = { ...plan, action: 'TRANSFER', requestId: data.p.request_id, commandIdentity: data.p.command_identity,
        weekStart: data.p.decision.week_start, weekEnd: data.p.decision.week_end, dates: [data.p.source.date, data.p.target.date],
        periods: [{ scope: p, version: 1, fingerprints: compact(raw) }],
        actionBinding: { decisionId: data.p.decision._id, decisionFingerprint: data.p.decision.snapshot_fingerprint,
          sourceId: data.p.source.id, targetId: data.p.target.id } };
      const { store: transferStore } = storeFor(c, m, transferPlan), acquired = await transferStore.claim(transferPlan);
      await transferStore.applyTransfer({ plan: transferPlan, executionToken: acquired.token, actorSession,
        periodControlModel: m.period, fingerprintResolver: async args => compact(await resolver(args)), authorize: async () => true,
        writerArguments: { plan: data.p, connection: c, prodhlomenaModel: m.daily, auditModel: m.dailyAudit, executionModel: m.transfer } });
      await reassess(transferPlan, transferStore); return;
    }
    for (const row of Object.values(data.committed.rows)) row.team = scope.team;
    await m.daily.insertMany(Object.values(data.committed.rows));
    const outcome = await req('./apasxoliseisWeeklyRepoTransferAtomicWriterService').writeWeeklyRepoTransferAtomically({
      plan: data.p, connection: c, prodhlomenaModel: m.daily, auditModel: m.dailyAudit, executionModel: m.transfer });
    assert.equal(outcome.execution_status, 'APPLIED');
    assert.equal((await m.daily.findById(data.p.source.id).lean()).repo_apologistika, false);
    assert.equal((await m.daily.findById(data.p.target.id).lean()).repo_apologistika, true);
    assert.equal(await m.dailyAudit.countDocuments({ prodhlomena_oraria_id: { $in: [data.p.source.id, data.p.target.id] } }), 2);
  });
  // A full calculation pipeline is deliberately not substituted by the completion routine.
  if (partialOpenWeek) { console.log(JSON.stringify({ results, elapsedMs: Date.now() - started })); await c.close(); if (Object.values(results).includes('FAIL')) process.exitCode = 1; return; }
  if (abcOnly) Object.assign(results, { A: results.A_ACTION, B: results.B_UNDO_ACTION, C: results.C_TRANSFER_ACTION });
  else results.A = results.B = results.C = 'NOT VERIFIED';
  console.log(JSON.stringify({ run, results, limitation: abcOnly ? 'Only A-C executed; real persisted rows and historical fingerprints' : 'Full reassessment not executed in legacy mode', elapsedMs: Date.now() - started }, null, 2));
  await c.close();
  if (Object.values(results).includes('FAIL')) process.exitCode = 1;
}
if (process.argv.includes('--worker')) worker().catch(e => { console.error(e); process.exit(1); });
else main().catch(e => { console.error('STOP: no further writes', e); process.exit(1); });
