'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, session, fp } = require('./crossPeriodRestReassessmentExecutionStore.test');
const { createCrossPeriodRestReassessmentEvidenceVerifier: create } = require('./crossPeriodRestReassessmentEvidenceVerifier');
function facts() {
    const f = fixture(), a = f.p;
    a.periods[0].fingerprints = { input: 'e'.repeat(64) };
    const audit = { _id: 'audit-1', ...a.scope, request_id: a.requestId, command_identity: a.commandIdentity,
        action: 'STAGE3_DAILY_RESOLVED', final_classification: 'REST_REPO', employee_id: a.employeeId,
        performed_by_user_id: a.actor.id, performed_by_user_role: a.actor.role, reason_or_notes: a.reason,
        week_start: a.weekStart, week_end: a.weekEnd, decision_date: a.dates[0],
        input_fingerprint: 'e'.repeat(64), new_completion_fingerprint: 'f'.repeat(64),
        period_write_fence_version: 2, prodhlomena_oraria_id: 'row-1' };
    const control = { status: 'OPEN', write_fence_version: 2 };
    const row = { kodikos: '001', hmeromhnia: a.dates[0], repo_apologistika: true, kathgoria_ergasias_apologistika: 'ΑΝ' };
    let found = true;
    // Read fixtures only. These do not simulate database transactions or commit durability.
    const model = value => ({ findOne() { return { session(s) { assert.equal(s, session); return this; },
        async lean() { return found ? value : null; } }; } });
    const verify = create({ periodModel: model(control), stage3AuditModel: model(audit),
        employeeModel: model({ kodikos: '001' }), dailyModel: model(row) });
    return { f, audit, control, row, verify, missing() { found = false; },
        evidence: { kind: 'PHASE1', auditIds: ['audit-1'], referenceId: a.requestId,
            before: { input: audit.input_fingerprint }, after: { completion: audit.new_completion_fingerprint } } };
}
test('1 valid stored action evidence read in exact transaction', async () => { const x = facts(), c = await x.f.store().claim(x.f.p);
    assert.equal(await x.verify({ record: c.record, evidence: x.evidence, session }), true); });
for (const [name, mutate] of [
    ['2 wrong proof', x => { x.evidence.after.completion = '0'.repeat(64); }],
    ['3 other company', x => { x.audit.company_kod = 'OTHER'; }],
    ['4 wrong execution', x => { x.evidence.referenceId = 'different-request'; }],
    ['13 finalized period', x => { x.control.status = 'FINALIZED'; }],
    ['13b frozen period independently', x => { x.control.frozen_snapshot_id = 'snapshot-1'; }]
]) test(name, async () => { const x = facts(), c = await x.f.store().claim(x.f.p); mutate(x);
    assert.equal(await x.verify({ record: c.record, evidence: x.evidence, session }), false); });
test('2b nonexistent evidence', async () => { const x = facts(), c = await x.f.store().claim(x.f.p); x.missing();
    assert.equal(await x.verify({ record: c.record, evidence: x.evidence, session }), false); });
test('5 session mismatch prevents business callback', async () => { const f = fixture(), s = f.store(), c = await s.claim(f.p); let writes = 0;
    await assert.rejects(s.withBusinessWrite(c.token, { session, businessSession: {}, periodFence: async () => {},
        work: async () => { writes++; } }), { code: 'EXECUTION_SESSION_MISMATCH' }); assert.equal(writes, 0); });
test('6-7 lost ownership prevents actual supplied writer invocation', async () => { const f = fixture(), s = f.store(), c = await s.claim(f.p); let writes = 0;
    f.rows[c.token._id].owner_id = 'new-owner';
    await assert.rejects(s.withBusinessWrite(c.token, { session, businessSession: session, periodFence: async () => {},
        work: async () => { writes++; } }), { code: 'EXECUTION_OWNERSHIP_LOST' }); assert.equal(writes, 0); });
test('8 proven never-started failure', async () => { const f = fixture(), s = f.store(), c = await s.claim(f.p);
    await s.failBeforeWrite(c.token, 'VALIDATION_FAILED', session); const r = await s.read(c.token._id);
    assert.equal(r.state, 'FAILED'); assert.equal(r.result.actionSaved, false); });
test('9 failure after saved action cannot claim nothing saved', async () => { const f = fixture(), s = f.store(), c = await s.claim(f.p);
    const t = await s.commitPhase1(c.token, f.evidence, session);
    await assert.rejects(s.failBeforeWrite(t, 'FAILED', session), { code: 'EXECUTION_FAILURE_UNPROVEN' });
    await s.stop(t, 'AUDIT_FAILED'); const r = await s.read(t._id); assert.equal(r.phase1, 'COMMITTED'); assert.equal(r.state, 'COMMIT_UNKNOWN'); });
test('10 not-required periods finalize without claiming a calculation', async () => { const f = fixture(), s = f.store(), c = await s.claim(f.p);
    let t = await s.commitPhase1(c.token, f.evidence, session);
    for (const p of c.record.periods) t = await s.noReassessment(t, { ...f.evidence, auditIds: [], periodKey: p.key }, session);
    await s.finalize(t, { outcome: 'SAVED_NO_REASSESSMENT' }, session);
    const r = await s.read(t._id); assert.deepEqual(r.result.completedPeriods, []); assert.equal(r.result.notRequiredPeriods.length, 2); });
test('12 completed response replay does not rerun callback', async () => { const f = fixture(), s = f.store(), c = await s.claim(f.p);
    let t = await s.commitPhase1(c.token, f.evidence, session);
    for (const p of c.record.periods) t = await s.noReassessment(t, { ...f.evidence, auditIds: [], periodKey: p.key }, session);
    await s.finalize(t, { outcome: 'SAVED_NO_REASSESSMENT' }, session); let calls = 0;
    assert.equal((await s.runOnce(f.command, async () => { calls++; })).outcome, 'SAVED_NO_REASSESSMENT'); assert.equal(calls, 0); });
test('real verifier reads matching period fingerprints for NOT_REQUIRED', async () => {
    const f = fixture(), full = { source: 'a'.repeat(64), dependency: 'b'.repeat(64), holiday: 'c'.repeat(64), result: 'd'.repeat(64) };
    f.p.periods[0].fingerprints = full;
    const c = await f.store().claim(f.p), periodKey = c.record.periods[0].key;
    const control = { status: 'OPEN', historical_reconstruction_status: 'COMPLETED',
        historical_source_fingerprint: full.source, historical_dependency_fingerprint: full.dependency,
        historical_holiday_dependency_fingerprint: full.holiday, historical_result_fingerprint: full.result };
    const verify = create({ periodModel: { findOne() { return { session(s) { assert.equal(s, session); return this; }, lean: async () => control }; } },
        fingerprintResolver: async ({ session: s }) => { assert.equal(s, session); return { source_fingerprint: full.source,
            dependency_fingerprint: full.dependency, holiday_dependency_fingerprint: full.holiday, result_fingerprint: full.result }; } });
    const args = { record: c.record, session, evidence: { kind: 'NOT_REQUIRED', periodKey, auditIds: [], before: full, after: full } };
    assert.equal(await verify(args), true);
    control.historical_result_fingerprint = '0'.repeat(64); assert.equal(await verify(args), false);
});
