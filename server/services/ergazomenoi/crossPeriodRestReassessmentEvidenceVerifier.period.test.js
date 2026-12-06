'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalize } = require('./crossPeriodRestReassessmentExecutionStore');
const { childRequestId } = require('./crossPeriodRestReassessmentCoordinator');
const { createCrossPeriodRestReassessmentEvidenceVerifier: create } = require('./crossPeriodRestReassessmentEvidenceVerifier');
const full = c => Object.fromEntries(['source', 'dependency', 'holiday', 'result'].map(k => [k, c.repeat(64)]));
const fields = f => ({ source_fingerprint: f.source, dependency_fingerprint: f.dependency,
    holiday_dependency_fingerprint: f.holiday, result_fingerprint: f.result });
function fixture() {
    const scope = { team: 'T', company_kod: 'C', ypokatasthma: '0000', period_start: new Date('2026-10-01'), period_end: new Date('2026-10-31') };
    const before = full('a'), after = full('b');
    const record = normalize({ scope, requestId: 'approval-0001', commandIdentity: 'c'.repeat(64), action: 'CLASSIFY',
        employeeId: 'employee-1', reason: 'Συνθετική επανεκτίμηση', confirmed: true,
        actor: { id: 'user-1', role: 'HR', authorization: 'authorization-1' }, confirmedAt: '2026-11-01',
        weekStart: '2026-09-28', weekEnd: '2026-10-04', dates: ['2026-09-29'],
        periods: [{ scope, version: 5, fingerprints: before }] });
    const reference = childRequestId(record.request_id, scope);
    const control = { ...scope, status: 'OPEN', historical_reconstruction_status: 'COMPLETED',
        historical_reconstruction_version: 2, historical_reconstruction_pending_version: 0,
        version: 9, write_fence_version: 4, active_calculation_id: 'calc-1',
        last_historical_reconstruction_request_id: reference,
        historical_source_fingerprint: after.source, historical_dependency_fingerprint: after.dependency,
        historical_holiday_dependency_fingerprint: after.holiday, historical_result_fingerprint: after.result };
    const base = { ...scope, actor_user_id: 'user-1', actor_user_role: 'HR', reason: record.approval.reason };
    const audits = [
        { ...base, _id: 'baseline', event_type: 'HISTORICAL_RECONSTRUCTION_COMPLETE', reference_id: 'previous-request', details: { reconstruction_version: 1, ...fields(before) } },
        { ...base, _id: 'calculation', event_type: 'HISTORICAL_RECONSTRUCTION_CALCULATION', reference_id: reference, details: { reconstruction_version: 2, calculation_id: 'calc-1' } },
        { ...base, _id: 'complete', event_type: 'HISTORICAL_RECONSTRUCTION_COMPLETE', reference_id: reference, details: { reconstruction_version: 2, ...fields(after) } }
    ];
    const session = { inTransaction: () => true };
    let ambiguous = false;
    const at = (o, k) => k.split('.').reduce((v, key) => v?.[key], o);
    const equal = (a, b) => a instanceof Date || b instanceof Date ? +new Date(a) === +new Date(b) : a === b;
    const model = rows => ({ findOne(filter) { return { session(s) { assert.equal(s, session); return this; },
        async lean() { if (ambiguous) throw new Error('Uncertain read');
            return structuredClone(rows.find(r => Object.entries(filter).every(([k, v]) => equal(at(r, k), v))) || null); } }; } });
    const verify = create({ periodModel: model([control]), lifecycleAuditModel: model(audits),
        fingerprintResolver: async ({ scope: actual, session: s }) => { assert.deepEqual(actual, scope); assert.equal(s, session); return fields(after); } });
    const evidence = { kind: 'PERIOD', periodKey: record.approval.periods[0].key, auditIds: ['calculation', 'complete'],
        referenceId: reference, calculationId: 'calc-1', before, after: structuredClone(after) };
    return { record, control, audits, evidence, session, verify,
        run: () => verify({ record, evidence, session }), ambiguous() { ambiguous = true; } };
}
test('PERIOD valid persisted baseline, both completion audits, ownership and real digests', async () => { assert.equal(await fixture().run(), true); });
for (const [label, mutate] of [
    ['missing completion audit', f => f.audits.pop()],
    ['other period', f => { f.audits[2].period_end = new Date('2026-11-30'); }],
    ['other company', f => { f.audits[2].company_kod = 'OTHER'; }],
    ['other branch', f => { f.control.ypokatasthma = '0001'; }],
    ['other execution', f => { f.evidence.referenceId = 'different-execution'; }],
    ['wrong parent execution identity', f => { f.record._id = 'unrelated-execution'; }],
    ['mutated approved baseline', f => { f.record.approval.reason = 'Unapproved content'; }],
    ['unrelated reconstruction', f => { f.audits[2].reference_id = 'unrelated'; }],
    ['wrong reconstruction version', f => { f.audits[2].details.reconstruction_version = 1; }],
    ['lost ownership', f => { f.control.active_calculation_id = 'another-calculation'; }],
    ['wrong successful calculation after release', f => { f.control.active_calculation_id = ''; f.control.last_successful_calculation_id = 'other'; }],
    ['missing fence', f => { delete f.control.write_fence_version; }],
    ['stale control version', f => { f.control.version = 5; }],
    ['wrong actual after fingerprint', f => { f.evidence.after.result = '0'.repeat(64); }],
    ['wrong before fingerprint', f => { f.evidence.before = full('d'); }],
    ['missing historical before witness', f => f.audits.shift()],
    ['partial reconstruction', f => { f.control.historical_reconstruction_status = 'AUTHORIZED'; f.control.historical_reconstruction_pending_version = 3; }],
    ['completion flag without audits', f => { f.audits.length = 0; }],
    ['finalized period', f => { f.control.status = 'FINALIZED'; }],
    ['frozen period separately', f => { f.control.frozen_snapshot_id = 'snapshot-1'; }],
    ['duplicate audit references', f => { f.evidence.auditIds = ['complete', 'complete']; }],
    ['ambiguous persisted reads', f => f.ambiguous()]
]) test(`PERIOD rejects ${label}`, async () => { const f = fixture(); mutate(f); assert.equal(await f.run(), false); });
test('PERIOD released ownership requires matching successful calculation', async () => { const f = fixture();
    f.control.active_calculation_id = ''; f.control.last_successful_calculation_id = 'calc-1'; assert.equal(await f.run(), true); });
test('PERIOD no session cannot prove a transaction', async () => { const f = fixture(); assert.equal(await f.verify({ record: f.record, evidence: f.evidence }), false); });
test('PERIOD repeated fingerprints select exact previous version, not an older matching audit', async () => {
    const f = fixture(), older = structuredClone(f.audits[0]);
    older._id = 'older-baseline'; f.control.historical_reconstruction_version = 3;
    f.audits[0].details.reconstruction_version = 2;
    f.audits[1].details.reconstruction_version = 3; f.audits[2].details.reconstruction_version = 3;
    f.audits.unshift(older); assert.equal(await f.run(), true);
});
