'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
const source = fs.readFileSync(require.resolve('./apasxoliseisWeeklyHrWorkflowStage3ResolutionService.test'), 'utf8');
const helpers = Function('require', source.slice(0, source.indexOf('(async () =>')) + '\nreturn {context,harness,actor};')(require);
const { fixture } = require('./crossPeriodRestReassessmentExecutionStore.test');
const { createCrossPeriodRestReassessmentExecutionStore: create } = require('./crossPeriodRestReassessmentExecutionStore');
const { createCrossPeriodRestReassessmentEvidenceVerifier: realVerifier } = require('./crossPeriodRestReassessmentEvidenceVerifier');
const { createCrossPeriodRestReassessmentCoordinator: coordinate } = require('./crossPeriodRestReassessmentCoordinator');
const { stage3CommandIdentity } = require('./apasxoliseisWeeklyHrWorkflowStage3ResolutionService');
const { buildStage3InputFingerprint } = require('./apasxoliseisStage3FingerprintService');
async function setup(mode = '') {
    const initial = helpers.context({ full: true });
    initial.weekRows = Array.from({ length: 7 }, (_, i) => ({ ...initial.row, _id: i === 2 ? initial.row._id : `week-${i}`,
        hmeromhnia: new Date(`2026-06-0${i + 1}`), ...(i === 2 || i === 6 ? {} : { cards_apo_ora_01: '08:00', cards_eos_ora_01: '16:00', cards_ores_ergasias: 8,
            kathgoria_ergasias_apologistika: 'ΕΡΓ', kathgoria_adeias_apologistika: '', ores_ergasias_apologistika: 8 }) }));
    const h = helpers.harness(initial), session = { inTransaction: () => true }, input = buildStage3InputFingerprint(initial).fingerprint;
    const actorSession = { userId: String(helpers.actor.user_id), userName: helpers.actor.user_name, userRole: 'HR', userTeam: initial.scope.team, companyInUse: initial.scope.company_kod };
    const scope = { team: initial.scope.team, company_kod: initial.scope.company_kod, ypokatasthma: '0000', period_start: new Date('2026-06-01'), period_end: new Date('2026-06-30') };
    const fp = { source: 'a'.repeat(64), dependency: 'b'.repeat(64) }, reason = 'Έγκριση ΡΕΠΟ';
    const plan = { scope, requestId: 'classify-unified-0001', commandIdentity: stage3CommandIdentity({ context: initial, fingerprint: input,
        finalClassification: 'REST_REPO', actor: helpers.actor, reason }), employeeId: String(initial.scope.employee_id), action: 'CLASSIFY',
        actionInputFingerprint: input, confirmed: true, reason, actor: { id: actorSession.userId, role: 'HR', authorization: 'synthetic-critical-permission' },
        confirmedAt: '2026-06-01', weekStart: initial.scope.week_start, weekEnd: initial.scope.week_end, dates: [initial.row.hmeromhnia],
        periods: [{ scope, version: 1, fingerprints: fp }] };
    const f = fixture(plan), control = { ...scope, status: 'OPEN', version: 1, write_fence_version: 2 };
    const q = value => ({ session(s) { assert.equal(s, session); return this; }, lean: async () => value });
    const periodModel = { findOne: () => q(control), find: () => q([]), async findOneAndUpdate(filter, update, options) {
        assert.equal(options.session, session); assert.equal(filter.write_fence_version, control.write_fence_version);
        control.write_fence_version += update.$inc.write_fence_version; return control;
    } };
    const verify = realVerifier({ periodModel, stage3AuditModel: { findOne: () => q(h.store.audits[0]) },
        employeeModel: { findOne: () => q({ kodikos: initial.row.kodikos }) }, dailyModel: { findOne: () => q(initial.row) } });
    const store = create({ model: f.model, enabled: true, loadApproval: async () => plan, verifyEvidence: verify });
    h.auditModel.create = async docs => { docs[0]._id = 'actual-stage3-audit'; h.store.audits.push(...docs); return docs; };
    h.writeDaily = async () => { h.store.daily.push('REST_REPO'); Object.assign(initial.row, { repo_apologistika: true, kathgoria_ergasias_apologistika: 'ΑΝ' }); return { unchanged: false }; };
    h.transactionRunner = async work => { const before = structuredClone({ row: initial.row, state: h.store, executions: f.rows });
        try { return await work({ session }); } catch (e) { Object.assign(initial.row, before.row); Object.assign(h.store, before.state);
            for (const k of Object.keys(f.rows)) delete f.rows[k]; Object.assign(f.rows, before.executions); throw e; } };
    const period = { scope, version: 1, fingerprints: fp, status: 'OPEN', permissions: true, current: true, reconstructed: true };
    const run = coordinate({ executionStore: store, prepareApproval: async () => plan,
        readBefore: async () => ({ permissions: true, actionAllowed: true, previewMatches: true, periods: [period] }),
        buildClassificationArguments: async () => ({ writerArguments: { initialContext: initial, expected_input_fingerprint: input,
            expected_stage3_version: 0, ...h }, periodControlModel: periodModel, fingerprintResolver: async () => fp,
            authorize: async () => mode !== 'denied' }),
        resolveActionCommit: async () => ({ saved: h.store.daily.length > 0 }), readAfter: async () => ({ actionSaved: true, permissions: true,
            affectedPeriods: [{ ...period, needsReassessment: true }] }), assertExplainedChanges: async () => {},
        authorizeReassessment: async () => { throw Object.assign(new Error('synthetic phase2 failure'), { code: 'PHASE2_FAILED' }); },
        buildCalculationArguments: async () => {}, verifyPeriod: async () => false, verifyFinal: async () => false, audit: async () => {}, calculationDependencies: {} });
    return { run: () => run({ input: {}, actorSession }), f, h, plan };
}
test('classification real coordinator, writer and verifier atomically retain rest when phase2 fails', async () => {
    const f = await setup(); const result = await f.run(); assert.equal(result.actionSaved, true); assert.equal(f.h.store.daily.length, 1);
    assert.equal(Object.values(f.f.rows)[0].phase1, 'COMMITTED'); await f.run(); assert.equal(f.h.store.daily.length, 1);
});
test('classification denied permission performs no business write', async () => {
    const f = await setup('denied'); await f.run(); assert.equal(f.h.store.daily.length, 0); assert.equal(Object.values(f.f.rows)[0].phase1, 'NOT_SAVED');
});
