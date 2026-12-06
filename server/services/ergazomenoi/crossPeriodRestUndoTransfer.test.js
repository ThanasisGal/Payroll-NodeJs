'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false); mongoose.set('autoCreate', false);
mongoose.connect = mongoose.createConnection = () => { throw new Error('REAL_DB_FORBIDDEN'); };
const extract = (file, marker, result) => Function('require', fs.readFileSync(require.resolve(file), 'utf8').split(marker)[0] + `\nreturn ${result};`)(require);
const harness = extract('./apasxoliseisWeeklyRepoTransferAtomicWriterService.test', '(async () =>', 'harness');
const fixture = extract('./crossPeriodRestReassessmentExecutionStore.test', "test('1 initial", 'fixture');
const { createCrossPeriodRestReassessmentExecutionStore: create } = require('./crossPeriodRestReassessmentExecutionStore');
const { createCrossPeriodRestReassessmentEvidenceVerifier: verifier } = require('./crossPeriodRestReassessmentEvidenceVerifier');
const { createCrossPeriodRestReassessmentCoordinator: coordinator } = require('./crossPeriodRestReassessmentCoordinator');
async function transfer(mode = '') {
    const h = harness(); let pending, audits = [];
    const startSession = h.args.connection.startSession;
    h.args.connection.startSession = async () => { const s = await startSession(); s.inTransaction = () => true; return s; };
    const p = h.p, scope = { ...p.scope, ypokatasthma: p.decision.ypokatasthma };
    p.decision.decision_status = 'RECORDED'; p.decision.source_prodhlomena_oraria_id = p.source.id; p.decision.target_prodhlomena_oraria_id = p.target.id;
    const fp = { source: 'a'.repeat(64) }, periodScope = { ...scope, period_start: new Date('2026-07-01'), period_end: new Date('2026-07-31') };
    const plan = { scope, requestId: p.request_id, commandIdentity: p.command_identity, action: 'TRANSFER', employeeId: p.decision.employee_id,
        confirmed: true, reason: 'Συνθετική μεταφορά', actor: { id: p.actor.id, role: p.actor.role, authorization: 'synthetic' }, confirmedAt: '2026-07-14',
        weekStart: p.decision.week_start, weekEnd: p.decision.week_end, dates: [p.source.date, p.target.date],
        periods: [{ scope: periodScope, version: 1, fingerprints: fp }], actionBinding: { decisionId: p.decision._id, decisionFingerprint: p.decision.snapshot_fingerprint, sourceId: p.source.id, targetId: p.target.id } };
    const f = fixture(plan), query = v => ({ session() { return this; }, lean: async () => v });
    const control = { status: 'OPEN', version: 1, write_fence_version: 2 };
    const periods = { findOne: () => query(control), find: () => query([]), findOneAndUpdate: async () => ({ ...control, write_fence_version: 3 }) };
    const createAudit = h.args.auditModel.create;
    h.args.auditModel.create = async (docs, meta) => { audits.push(...docs); return createAudit(docs, meta); };
    const createExecution = h.args.executionModel.create;
    h.args.executionModel.create = async (docs, meta) => { const r = await createExecution(docs, meta); pending = r[0]; return r; };
    const verify = verifier({ periodModel: periods, employeeModel: { findOne: () => query({ kodikos: p.decision.employee_kodikos }) },
        transferDecisionModel: { findOne: () => query(p.decision) }, transferExecutionModel: { findOne: () => query(pending) },
        dailyModel: h.args.prodhlomenaModel, dailyAuditModel: { findOne: filter => query(audits.find(a => a.prodhlomena_oraria_id === filter.prodhlomena_oraria_id)) } });
    const store = create({ model: f.model, enabled: true, loadApproval: async () => plan,
        verifyEvidence: async args => mode === 'proof' ? false : verify(args) });
    const actorSession = { userId: p.actor.id, userRole: p.actor.role, userTeam: scope.team, companyInUse: scope.company_kod };
    const run = coordinator({ executionStore: store, prepareApproval: async () => plan,
        readBefore: async () => ({ permissions: true, actionAllowed: true, previewMatches: true, periods: [{ scope: periodScope, version: 1, fingerprints: fp, status: 'OPEN', permissions: true }] }),
        buildTransferArguments: async () => ({ writerArguments: h.args, periodControlModel: periods, fingerprintResolver: async () => fp, authorize: async () => mode !== 'denied' }),
        resolveActionCommit: async () => ({ saved: h.committed.executions.length > 0 }), readAfter: async () => { throw new Error('synthetic phase2 stop'); },
        assertExplainedChanges: async () => {}, authorizeReassessment: async () => {}, buildCalculationArguments: async () => {}, verifyPeriod: async () => false,
        verifyFinal: async () => false, audit: async () => {}, calculationDependencies: {} });
    const result = await run({ input: {}, actorSession });
    return { result, h, f, run: () => run({ input: {}, actorSession }) };
}
test('real transfer writer, coordinator, durable adapter and verifier commit both days once', async () => {
    const f = await transfer(); assert.equal(f.result.actionSaved, true, JSON.stringify({ result: f.result, rows: f.f.rows })); assert.equal(f.h.committed.executions.length, 1);
    assert.equal(Object.values(f.f.rows)[0].phase1, 'COMMITTED'); await f.run(); assert.equal(f.h.committed.executions.length, 1);
});
for (const mode of ['proof', 'denied']) test(`transfer ${mode} stops both daily writes`, async () => {
    const f = await transfer(mode); assert.equal(f.h.committed.executions.length, 0); assert.equal(f.h.committed.audits.length, 0);
    assert.equal(f.h.committed.rows[f.h.p.source.id].repo_apologistika, true);
});
