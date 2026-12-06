'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCrossPeriodRestReassessmentCoordinator: create, OUTCOMES: O } = require('./crossPeriodRestReassessmentCoordinator');
const scope = { team: 'T', company_kod: 'C', ypokatasthma: '0000',
    period_start: new Date('2026-10-01'), period_end: new Date('2026-10-31') };
const query = rows => ({ select() { return this; }, sort() { return this; }, async lean() { return rows; } });
test('coordinator forwards durable execution token to the disconnected action adapter', async () => {
    const f = fixture(), executionToken = { _id: 'synthetic-parent', owner_epoch: 1, version: 1 };
    f.deps.executionStore.runOnce = async (_, work) => work(executionToken);
    const apply = f.deps.applyAction;
    f.deps.applyAction = async envelope => { assert.equal(envelope.executionToken, executionToken); return apply(envelope); };
    assert.equal((await f.run()).outcome, O.COMPLETE);
});
function fixture(mode = '') {
    const calls = [], actorSession = { userRole: 'HR' }, claims = new Map();
    const period = { scope, current: true, reconstructed: true, status: 'OPEN',
        permissions: true, fingerprints: { dependency: 'before' }, version: 1 };
    const plan = { confirmed: true, reason: 'Approved rest action', employeeId: '0002',
        action: 'CLASSIFY', requestId: 'request-0001', commandIdentity: 'a'.repeat(64), scope, periods: [period] };
    const deps = {
        // Synthetic stand-in ONLY; this is not a production persistence implementation.
        executionStore: { runOnce(command, run) {
            const id = command.requestId;
            if (!claims.has(id)) claims.set(id, Promise.resolve().then(run));
            return claims.get(id);
        } },
        async prepareApproval() { return plan; },
        async readBefore() { calls.push('before'); return { actionAllowed: true, previewMatches: true,
            permissions: mode !== 'permission', periods: [{ ...period, frozen: mode === 'frozen',
                current: mode !== 'already-stale' }] }; },
        async applyAction() { calls.push('action'); if (mode === 'phase1' || mode === 'unknown') throw new Error('commit failed'); return { saved: true }; },
        async resolveActionCommit() { return { saved: mode === 'unknown' ? null : false }; },
        async readAfter() { calls.push('after'); return { actionSaved: true, permissions: true,
            affectedPeriods: [{ ...period, scope: mode === 'unapproved' ? { ...scope, company_kod: 'other' } : scope,
                needsReassessment: mode !== 'not-required', fingerprints: { dependency: 'after' } }] }; },
        async assertExplainedChanges() { if (mode === 'third-party') throw Object.assign(new Error('changed'), { code: 'UNEXPLAINED_CHANGE' }); },
        async authorizeReassessment() { calls.push('authorize'); if (mode === 'phase2') throw new Error('authorization failed'); },
        async buildCalculationArguments({ requestId }) { return {
            input: { apo_hmeromhnia: '2026-10-01', eos_hmeromhnia: '2026-10-31', historical_reconstruction_request_id: requestId },
            accessScope: { effectiveTeam: 'T', companyId: 'C', ypokatasthma: '0000', dateRange: { startDate: scope.period_start, endDate: scope.period_end } },
            actorSession, resolvePeriodScope: async () => scope }; },
        async verifyPeriod() { calls.push('verify-period'); return true; },
        async verifyFinal() { calls.push('verify-final'); return mode !== 'final'; },
        async audit(event) { calls.push(`audit:${event.phase}`); },
        calculationDependencies: {
            asDateOnlyUtc: value => new Date(new Date(value).toISOString().slice(0, 10)), startOfWeekMondayUtc: value => new Date(value),
            mongoose: { trusted: value => value }, finalizedEmployeeFilter: value => value,
            temporalProfile: { profileSelect: value => value }, assertCriticalEmploymentDecisionRole() {},
            async acquirePeriodCalculationOwnership() { calls.push('ownership'); return { historical: true, calculationId: 'calc', historicalRequestId: 'child' }; },
            ErgazomenoiModel: { find() { return query([]); } },
            async completeHistoricalReconstruction() { calls.push('calculation-commit');
                if (mode === 'intermediate') throw Object.assign(new Error('after committed chunk'), { code: 'AFTER_COMMIT' }); },
            async releasePeriodCalculationOwnership() { calls.push('release'); },
            async failHistoricalReconstruction() { calls.push('recover'); return { recovered: true }; }
        }
    };
    return { deps, calls, plan, run: () => create(deps)({ input: { untrusted: true }, actorSession }) };
}
test('A: both phases use the full shared calculation and final verification', async () => {
    const f = fixture(); const r = await f.run(); assert.equal(r.outcome, O.COMPLETE);
    assert.deepEqual(f.calls.filter(c => !c.startsWith('audit:')), ['before', 'action', 'after', 'authorize', 'ownership', 'calculation-commit', 'release', 'verify-period', 'verify-final']);
});
test('B: failed phase 1 is confirmed absent; no phase 2', async () => {
    const f = fixture('phase1'); const r = await f.run(); assert.equal(r.outcome, O.NOT_SAVED); assert.equal(r.actionSaved, false); assert.ok(!f.calls.includes('authorize'));
});
test('C: failed phase 2 preserves action', async () => {
    const f = fixture('phase2'); const r = await f.run(); assert.equal(r.outcome, O.PENDING); assert.equal(r.actionSaved, true);
});
test('D: failure after calculation commit is pending and recorded', async () => {
    const f = fixture('intermediate'); const r = await f.run(); assert.equal(r.outcome, O.PENDING); assert.equal(r.actionSaved, true); assert.equal(r.calculations[0].success, false); assert.ok(f.calls.includes('calculation-commit')); assert.ok(f.calls.includes('recover'));
});
test('E: no unnecessary reassessment', async () => {
    const f = fixture('not-required'); const r = await f.run(); assert.equal(r.outcome, O.NOT_REQUIRED); assert.deepEqual(r.pendingPeriods, []); assert.ok(!f.calls.includes('authorize'));
});
test('F: simultaneous repeated requests invoke action and calculation once with synthetic store', async () => {
    const f = fixture(); const [a, b] = await Promise.all([f.run(), f.run()]); assert.deepEqual(a, b);
    assert.equal(f.calls.filter(c => c === 'action').length, 1); assert.equal(f.calls.filter(c => c === 'ownership').length, 1);
});
for (const [label, mode, outcome] of [
    ['G', 'third-party', O.PENDING], ['H', 'permission', O.NOT_SAVED], ['I', 'frozen', O.NOT_SAVED],
    ['J', 'already-stale', O.PENDING], ['K', 'unapproved', O.PENDING], ['L', 'final', O.PARTIAL]
]) test(`${label}: safely stops for ${mode}`, async () => {
    const f = fixture(mode); const r = await f.run(); assert.equal(r.outcome, outcome);
    if (mode !== 'final') assert.ok(!f.calls.includes('ownership'));
    if (mode === 'final') assert.equal(r.code, 'FINAL_VERIFICATION_FAILED');
});
test('unknown commit is never retried or declared saved', async () => {
    const f = fixture('unknown'); const r = await f.run(); assert.equal(r.outcome, O.UNKNOWN); assert.equal(r.actionSaved, null); assert.equal(f.calls.filter(c => c === 'action').length, 1);
});
test('missing durable adapter fails closed', () => {
    const f = fixture(); delete f.deps.executionStore;
    assert.throws(() => create(f.deps), { code: 'DURABLE_EXECUTION_STORE_REQUIRED' });
});
test('completed first period is retained when second authorization fails', async () => {
    const f = fixture();
    const next = { ...f.plan.periods[0], scope: { ...scope, period_start: new Date('2026-11-01'), period_end: new Date('2026-11-30') } };
    f.plan.periods.push(next);
    const before = f.deps.readBefore;
    f.deps.readBefore = async (...args) => { const data = await before(...args); data.periods.push(next); return data; };
    const after = f.deps.readAfter;
    f.deps.readAfter = async (...args) => { const data = await after(...args); data.affectedPeriods.push({ ...next, needsReassessment: true }); return data; };
    f.deps.authorizeReassessment = async ({ period }) => { if (period.scope.period_start.getUTCMonth() === 10) throw new Error('second period changed'); };
    const r = await f.run(); assert.equal(r.outcome, O.PARTIAL); assert.equal(r.completedPeriods.length, 1); assert.equal(r.pendingPeriods.length, 1);
});
test('audit failure before phase 1 prevents business writes', async () => {
    const f = fixture(); f.deps.audit = async () => { throw new Error('audit unavailable'); };
    const r = await f.run(); assert.equal(r.outcome, O.NOT_SAVED); assert.equal(r.auditPending, true); assert.ok(!f.calls.includes('action'));
});
